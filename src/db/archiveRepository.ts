import fs from 'node:fs';
import { and, eq, notInArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  archiveSettings,
  channels,
  collections,
  collectionVideos,
  people,
  videoComments,
  videoFaces,
  videoReports,
  videos,
  videoSources,
  videoTimestamps,
} from './schema.ts';
import type {
  ArchiveAuthStore,
  ArchiveState,
  Channel,
  Collection,
  CommentItem,
  FaceDetection,
  FaceModelState,
  PersonProfile,
  SyncLogEntry,
  SyncWebhookTarget,
  TimestampChapter,
  UserInteractionState,
  UserPlaybackPreferences,
  VideoIssueReason,
  VideoIssueReport,
  VideoItem,
  VideoOrientation,
  VideoSourceMirror,
  VideoSourcePlaybackType,
  VideoSourceProvider,
} from '../types/archive.ts';

function normalizeOrientation(value: string | null | undefined): VideoOrientation {
  if (value === 'portrait' || value === 'square' || value === 'landscape') {
    return value;
  }
  return 'landscape';
}

function normalizeSourceProvider(value: string): VideoSourceProvider {
  if (
    value === 'local' ||
    value === 'direct' ||
    value === 'doodstream' ||
    value === 'filemoon' ||
    value === 'vidara' ||
    value === 'streamtape'
  ) {
    return value;
  }
  return 'direct';
}

function normalizePlaybackType(value: string): VideoSourcePlaybackType {
  return value === 'iframe' ? 'iframe' : 'native';
}

function normalizeIssueReason(value: string): VideoIssueReason {
  if (
    value === 'tidak-dapat-diputar' ||
    value === 'video-rusak' ||
    value === 'audio-bermasalah' ||
    value === 'tautan-hilang' ||
    value === 'lainnya'
  ) {
    return value;
  }
  return 'lainnya';
}

function mapSourceRow(row: typeof videoSources.$inferSelect): VideoSourceMirror {
  return {
    id: row.id,
    provider: normalizeSourceProvider(row.provider),
    label: row.label,
    playbackType: normalizePlaybackType(row.playbackType),
    url: row.url,
    fileCode: row.fileCode ?? undefined,
    qualityLabel: row.qualityLabel ?? undefined,
    addedBy: row.addedBy ?? undefined,
    addedAt: row.addedAt,
  };
}

/**
 * Loads the full archive catalog and operational metadata from Cloud SQL PostgreSQL.
 * If the database is empty on first run, migrates existing legacy JSON data (if present)
 * or seeds initial catalog records transactionally.
 */
export async function loadArchiveFromDb(options: {
  seedFactory: () => ArchiveState;
  hydrate: (state: ArchiveState) => ArchiveState;
  legacyJsonPath?: string;
}): Promise<ArchiveState> {
  try {
    const channelRows = await db.select().from(channels);

    if (channelRows.length === 0) {
      let initialState: ArchiveState | null = null;
      if (options.legacyJsonPath && fs.existsSync(options.legacyJsonPath)) {
        try {
          const raw = fs.readFileSync(options.legacyJsonPath, 'utf-8');
          const parsed = JSON.parse(raw) as ArchiveState;
          if (
            parsed &&
            Array.isArray(parsed.channels) &&
            parsed.channels.length > 0 &&
            Array.isArray(parsed.videos) &&
            parsed.videos.length > 0
          ) {
            initialState = options.hydrate(parsed);
          }
        } catch (err) {
          console.error('Gagal membaca berkas JSON lama saat migrasi awal ke Cloud SQL:', err);
        }
      }

      if (!initialState) {
        initialState = options.hydrate(options.seedFactory());
      }

      await saveArchiveToDb(initialState);
      return initialState;
    }

    const [
      peopleRows,
      videoRows,
      sourceRows,
      faceRows,
      timestampRows,
      commentRows,
      reportRows,
      collectionRows,
      collectionLinkRows,
      settingRows,
    ] = await Promise.all([
      db.select().from(people),
      db.select().from(videos),
      db.select().from(videoSources),
      db.select().from(videoFaces),
      db.select().from(videoTimestamps),
      db.select().from(videoComments),
      db.select().from(videoReports),
      db.select().from(collections),
      db.select().from(collectionVideos),
      db.select().from(archiveSettings),
    ]);

    const settingsMap = new Map<string, unknown>(
      settingRows.map((row) => [row.key, row.value])
    );

    const sourcesByVideo = new Map<string, VideoSourceMirror[]>();
    for (const row of sourceRows) {
      const list = sourcesByVideo.get(row.videoId) ?? [];
      list.push(mapSourceRow(row));
      sourcesByVideo.set(row.videoId, list);
    }

    const facesByVideo = new Map<string, FaceDetection[]>();
    for (const row of faceRows) {
      const list = facesByVideo.get(row.videoId) ?? [];
      list.push({
        id: row.id,
        personId: row.personId ?? null,
        personName: row.personName ?? null,
        role: row.role ?? undefined,
        traitSignature: Array.isArray(row.traitSignature) ? row.traitSignature : [],
        embedding: Array.isArray(row.embedding) ? row.embedding : undefined,
        suggestedPersonId: row.suggestedPersonId ?? null,
        suggestedPersonName: row.suggestedPersonName ?? null,
        rejectedPersonIds: Array.isArray(row.rejectedPersonIds) ? row.rejectedPersonIds : [],
        box: row.box,
        firstSeenSec: row.firstSeenSec,
        confidence: row.confidence,
        verifiedByCommunity: row.verifiedByCommunity,
        labelCount: row.labelCount,
      });
      facesByVideo.set(row.videoId, list);
    }

    const timestampsByVideo = new Map<string, TimestampChapter[]>();
    for (const row of timestampRows) {
      const list = timestampsByVideo.get(row.videoId) ?? [];
      list.push({
        id: row.id,
        timeSec: row.timeSec,
        title: row.title,
        stageType: row.stageType,
        description: row.description ?? undefined,
        source: row.source === 'ai-learned' ? 'ai-learned' : 'manual',
        contributor: row.contributor ?? undefined,
      });
      timestampsByVideo.set(row.videoId, list);
    }
    for (const list of timestampsByVideo.values()) {
      list.sort((a, b) => a.timeSec - b.timeSec);
    }

    const commentsByVideo = new Map<string, CommentItem[]>();
    for (const row of commentRows) {
      const list = commentsByVideo.get(row.videoId) ?? [];
      list.push({
        id: row.id,
        author: row.author,
        role: row.role ?? undefined,
        text: row.text,
        createdAt: row.createdAt,
        timestampRefSec: row.timestampRefSec ?? undefined,
      });
      commentsByVideo.set(row.videoId, list);
    }
    for (const list of commentsByVideo.values()) {
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const reportsByVideo = new Map<string, VideoIssueReport[]>();
    for (const row of reportRows) {
      const list = reportsByVideo.get(row.videoId) ?? [];
      list.push({
        id: row.id,
        reason: normalizeIssueReason(row.reason),
        details: row.details,
        reporterName: row.reporterName,
        timestampSec: row.timestampSec ?? undefined,
        createdAt: row.createdAt,
        status: row.status === 'ditinjau' ? 'ditinjau' : 'tercatat',
      });
      reportsByVideo.set(row.videoId, list);
    }
    for (const list of reportsByVideo.values()) {
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const videosByCollection = new Map<string, string[]>();
    for (const row of collectionLinkRows) {
      const list = videosByCollection.get(row.collectionId) ?? [];
      list.push(row.videoId);
      videosByCollection.set(row.collectionId, list);
    }

    const mappedChannels: Channel[] = channelRows.map((row) => ({
      id: row.id,
      name: row.name,
      handle: row.handle,
      region: row.region,
      description: row.description,
      followersCount: row.followersCount,
      verified: row.verified,
      foundedYear: row.foundedYear,
    }));

    const mappedPeople: PersonProfile[] = peopleRows.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      region: row.region,
      bio: row.bio ?? undefined,
      aliases: Array.isArray(row.aliases) ? row.aliases : [],
      followersCount: row.followersCount,
      activeEra: row.activeEra ?? undefined,
      knownTraits: Array.isArray(row.knownTraits) ? row.knownTraits : [],
      prototypeVector: Array.isArray(row.prototypeVector) ? row.prototypeVector : undefined,
      traitWeights: row.traitWeights ?? undefined,
      sampleCount: row.sampleCount,
      confirmedCount: row.confirmedCount,
      correctedCount: row.correctedCount,
      accuracyScore: row.accuracyScore,
      lastTrainedAt: row.lastTrainedAt ?? undefined,
    }));

    const mappedVideos: VideoItem[] = videoRows.map((row) => {
      const vidSources = sourcesByVideo.get(row.id) ?? [];
      return {
        id: row.id,
        externalId: row.externalId ?? undefined,
        accessionCode: row.accessionCode,
        title: row.title,
        description: row.description,
        channelId: row.channelId,
        thumbnailUrl: row.thumbnailUrl,
        customThumbnailUrl: row.customThumbnailUrl ?? undefined,
        videoFrameTimeSec: row.videoFrameTimeSec ?? undefined,
        videoFrameThumbnailUrl: row.videoFrameThumbnailUrl ?? undefined,
        replayHeatmap: Array.isArray(row.replayHeatmap) ? row.replayHeatmap : undefined,
        videoUrl: row.videoUrl ?? undefined,
        sources: vidSources.length > 0 ? vidSources : [],
        orientation: normalizeOrientation(row.orientation),
        aspectRatio: row.aspectRatio ?? undefined,
        technical: row.technical ?? undefined,
        archivedDuplicateOf: row.archivedDuplicateOf ?? null,
        durationSec: row.durationSec,
        avgWatchSec: row.avgWatchSec,
        views: row.views,
        recentMomentum: row.recentMomentum,
        likes: row.likes,
        dislikes: row.dislikes,
        uploadedAt: row.uploadedAt,
        metadata: row.metadata,
        faces: facesByVideo.get(row.id) ?? [],
        timestamps: timestampsByVideo.get(row.id) ?? [],
        comments: commentsByVideo.get(row.id) ?? [],
        reports: reportsByVideo.get(row.id) ?? [],
      };
    });

    // Preserve explicit catalog ordering if saved, otherwise newest upload first
    const savedVideoOrder = settingsMap.get('videoOrder');
    if (Array.isArray(savedVideoOrder)) {
      const orderIndex = new Map<string, number>();
      savedVideoOrder.forEach((id, idx) => {
        if (typeof id === 'string') orderIndex.set(id, idx);
      });
      mappedVideos.sort((a, b) => {
        const idxA = orderIndex.get(a.id);
        const idxB = orderIndex.get(b.id);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return b.uploadedAt.localeCompare(a.uploadedAt);
      });
    } else {
      mappedVideos.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    }

    const mappedCollections: Collection[] = collectionRows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      videoIds: videosByCollection.get(row.id) ?? [],
      createdAt: row.createdAt,
    }));

    const assembled: ArchiveState = {
      videos: mappedVideos,
      channels: mappedChannels,
      people: mappedPeople,
      faceModel: settingsMap.get('faceModel') as FaceModelState | undefined,
      collections: mappedCollections,
      interactions: (settingsMap.get('interactions') as UserInteractionState | undefined) ?? {
        reactions: {},
        followedChannelIds: [],
        followedPersonIds: [],
        watchHistorySec: {},
        savedVideoIds: [],
      },
      userPreferences: settingsMap.get('userPreferences') as UserPlaybackPreferences | undefined,
      dismissedDuplicatePairs: Array.isArray(settingsMap.get('dismissedDuplicatePairs'))
        ? (settingsMap.get('dismissedDuplicatePairs') as string[])
        : [],
      webhooks: Array.isArray(settingsMap.get('webhooks'))
        ? (settingsMap.get('webhooks') as SyncWebhookTarget[])
        : [],
      syncLogs: Array.isArray(settingsMap.get('syncLogs'))
        ? (settingsMap.get('syncLogs') as SyncLogEntry[])
        : [],
      authStore: settingsMap.get('authStore') as ArchiveAuthStore | undefined,
      lastUpdated:
        typeof settingsMap.get('lastUpdated') === 'string'
          ? (settingsMap.get('lastUpdated') as string)
          : new Date().toISOString(),
    };

    return options.hydrate(assembled);
  } catch (error) {
    console.error('Database loadArchiveFromDb failed:', error);
    throw new Error('Gagal memuat katalog arsip dari database PostgreSQL.', { cause: error });
  }
}

/**
 * Atomically persists the full relational archive state into Cloud SQL PostgreSQL.
 */
export async function saveArchiveToDb(state: ArchiveState): Promise<void> {
  state.lastUpdated = new Date().toISOString();

  try {
    await db.transaction(async (tx) => {
      // 1. Upsert channels
      const validChannelIds = new Set<string>();
      for (const ch of state.channels) {
        validChannelIds.add(ch.id);
        await tx
          .insert(channels)
          .values({
            id: ch.id,
            name: ch.name,
            handle: ch.handle,
            region: ch.region,
            description: ch.description,
            followersCount: ch.followersCount,
            verified: ch.verified,
            foundedYear: ch.foundedYear,
          })
          .onConflictDoUpdate({
            target: channels.id,
            set: {
              name: ch.name,
              handle: ch.handle,
              region: ch.region,
              description: ch.description,
              followersCount: ch.followersCount,
              verified: ch.verified,
              foundedYear: ch.foundedYear,
            },
          });
      }

      // 2. Upsert people
      const validPersonIds = new Set<string>();
      for (const p of state.people) {
        validPersonIds.add(p.id);
        await tx
          .insert(people)
          .values({
            id: p.id,
            name: p.name,
            role: p.role,
            region: p.region,
            bio: p.bio ?? null,
            aliases: p.aliases ?? [],
            followersCount: p.followersCount ?? 0,
            activeEra: p.activeEra ?? null,
            knownTraits: p.knownTraits ?? [],
            prototypeVector: p.prototypeVector ?? null,
            traitWeights: p.traitWeights ?? null,
            sampleCount: p.sampleCount ?? 0,
            confirmedCount: p.confirmedCount ?? 0,
            correctedCount: p.correctedCount ?? 0,
            accuracyScore: p.accuracyScore ?? 0.8,
            lastTrainedAt: p.lastTrainedAt ?? null,
          })
          .onConflictDoUpdate({
            target: people.id,
            set: {
              name: p.name,
              role: p.role,
              region: p.region,
              bio: p.bio ?? null,
              aliases: p.aliases ?? [],
              followersCount: p.followersCount ?? 0,
              activeEra: p.activeEra ?? null,
              knownTraits: p.knownTraits ?? [],
              prototypeVector: p.prototypeVector ?? null,
              traitWeights: p.traitWeights ?? null,
              sampleCount: p.sampleCount ?? 0,
              confirmedCount: p.confirmedCount ?? 0,
              correctedCount: p.correctedCount ?? 0,
              accuracyScore: p.accuracyScore ?? 0.8,
              lastTrainedAt: p.lastTrainedAt ?? null,
            },
          });
      }

      // 3. Upsert videos and collect child rows
      const fallbackChannelId = state.channels[0]?.id ?? '';
      const validVideoIds = new Set<string>();
      const allSourceIds: string[] = [];
      const allFaceIds: string[] = [];
      const allTimestampIds: string[] = [];
      const allCommentIds: string[] = [];
      const allReportIds: string[] = [];

      for (const v of state.videos) {
        const channelId = validChannelIds.has(v.channelId) ? v.channelId : fallbackChannelId;
        if (!channelId) continue;
        validVideoIds.add(v.id);

        await tx
          .insert(videos)
          .values({
            id: v.id,
            externalId: v.externalId ?? null,
            accessionCode: v.accessionCode,
            title: v.title,
            description: v.description,
            channelId,
            thumbnailUrl: v.thumbnailUrl ?? '',
            customThumbnailUrl: v.customThumbnailUrl ?? null,
            videoFrameTimeSec: v.videoFrameTimeSec ?? null,
            videoFrameThumbnailUrl: v.videoFrameThumbnailUrl ?? null,
            replayHeatmap: v.replayHeatmap ?? null,
            videoUrl: v.videoUrl ?? null,
            orientation: v.orientation ?? 'landscape',
            aspectRatio: v.aspectRatio ?? null,
            technical: v.technical ?? null,
            archivedDuplicateOf: v.archivedDuplicateOf ?? null,
            durationSec: v.durationSec,
            avgWatchSec: v.avgWatchSec,
            views: v.views,
            recentMomentum: v.recentMomentum,
            likes: v.likes,
            dislikes: v.dislikes,
            uploadedAt: v.uploadedAt,
            region: v.metadata.region,
            province: v.metadata.province,
            eventYear: v.metadata.eventYear,
            eventDate: v.metadata.eventDate ?? null,
            metadata: v.metadata,
          })
          .onConflictDoUpdate({
            target: videos.id,
            set: {
              externalId: v.externalId ?? null,
              accessionCode: v.accessionCode,
              title: v.title,
              description: v.description,
              channelId,
              thumbnailUrl: v.thumbnailUrl ?? '',
              customThumbnailUrl: v.customThumbnailUrl ?? null,
              videoFrameTimeSec: v.videoFrameTimeSec ?? null,
              videoFrameThumbnailUrl: v.videoFrameThumbnailUrl ?? null,
              replayHeatmap: v.replayHeatmap ?? null,
              videoUrl: v.videoUrl ?? null,
              orientation: v.orientation ?? 'landscape',
              aspectRatio: v.aspectRatio ?? null,
              technical: v.technical ?? null,
              archivedDuplicateOf: v.archivedDuplicateOf ?? null,
              durationSec: v.durationSec,
              avgWatchSec: v.avgWatchSec,
              views: v.views,
              recentMomentum: v.recentMomentum,
              likes: v.likes,
              dislikes: v.dislikes,
              uploadedAt: v.uploadedAt,
              region: v.metadata.region,
              province: v.metadata.province,
              eventYear: v.metadata.eventYear,
              eventDate: v.metadata.eventDate ?? null,
              metadata: v.metadata,
            },
          });

        // 3a. Upsert video_sources
        for (const src of v.sources ?? []) {
          allSourceIds.push(src.id);
          await tx
            .insert(videoSources)
            .values({
              id: src.id,
              videoId: v.id,
              provider: src.provider,
              label: src.label,
              playbackType: src.playbackType,
              url: src.url,
              fileCode: src.fileCode ?? null,
              qualityLabel: src.qualityLabel ?? null,
              addedBy: src.addedBy ?? null,
              addedAt: src.addedAt,
            })
            .onConflictDoUpdate({
              target: videoSources.id,
              set: {
                videoId: v.id,
                provider: src.provider,
                label: src.label,
                playbackType: src.playbackType,
                url: src.url,
                fileCode: src.fileCode ?? null,
                qualityLabel: src.qualityLabel ?? null,
                addedBy: src.addedBy ?? null,
                addedAt: src.addedAt,
              },
            });
        }

        // 3b. Upsert video_faces
        for (const face of v.faces ?? []) {
          allFaceIds.push(face.id);
          const safePersonId =
            face.personId && validPersonIds.has(face.personId) ? face.personId : null;
          await tx
            .insert(videoFaces)
            .values({
              id: face.id,
              videoId: v.id,
              personId: safePersonId,
              personName: face.personName ?? null,
              role: face.role ?? null,
              traitSignature: face.traitSignature ?? [],
              embedding: face.embedding ?? null,
              suggestedPersonId: face.suggestedPersonId ?? null,
              suggestedPersonName: face.suggestedPersonName ?? null,
              rejectedPersonIds: face.rejectedPersonIds ?? [],
              box: face.box,
              firstSeenSec: face.firstSeenSec,
              confidence: face.confidence,
              verifiedByCommunity: face.verifiedByCommunity,
              labelCount: face.labelCount,
            })
            .onConflictDoUpdate({
              target: videoFaces.id,
              set: {
                videoId: v.id,
                personId: safePersonId,
                personName: face.personName ?? null,
                role: face.role ?? null,
                traitSignature: face.traitSignature ?? [],
                embedding: face.embedding ?? null,
                suggestedPersonId: face.suggestedPersonId ?? null,
                suggestedPersonName: face.suggestedPersonName ?? null,
                rejectedPersonIds: face.rejectedPersonIds ?? [],
                box: face.box,
                firstSeenSec: face.firstSeenSec,
                confidence: face.confidence,
                verifiedByCommunity: face.verifiedByCommunity,
                labelCount: face.labelCount,
              },
            });
        }

        // 3c. Upsert video_timestamps
        for (const ts of v.timestamps ?? []) {
          allTimestampIds.push(ts.id);
          await tx
            .insert(videoTimestamps)
            .values({
              id: ts.id,
              videoId: v.id,
              timeSec: ts.timeSec,
              title: ts.title,
              stageType: ts.stageType,
              description: ts.description ?? null,
              source: ts.source,
              contributor: ts.contributor ?? null,
            })
            .onConflictDoUpdate({
              target: videoTimestamps.id,
              set: {
                videoId: v.id,
                timeSec: ts.timeSec,
                title: ts.title,
                stageType: ts.stageType,
                description: ts.description ?? null,
                source: ts.source,
                contributor: ts.contributor ?? null,
              },
            });
        }

        // 3d. Upsert video_comments
        for (const cmt of v.comments ?? []) {
          allCommentIds.push(cmt.id);
          await tx
            .insert(videoComments)
            .values({
              id: cmt.id,
              videoId: v.id,
              author: cmt.author,
              role: cmt.role ?? null,
              text: cmt.text,
              timestampRefSec: cmt.timestampRefSec ?? null,
              createdAt: cmt.createdAt,
            })
            .onConflictDoUpdate({
              target: videoComments.id,
              set: {
                videoId: v.id,
                author: cmt.author,
                role: cmt.role ?? null,
                text: cmt.text,
                timestampRefSec: cmt.timestampRefSec ?? null,
                createdAt: cmt.createdAt,
              },
            });
        }

        // 3e. Upsert video_reports
        for (const rep of v.reports ?? []) {
          allReportIds.push(rep.id);
          await tx
            .insert(videoReports)
            .values({
              id: rep.id,
              videoId: v.id,
              reason: rep.reason,
              details: rep.details ?? '',
              reporterName: rep.reporterName,
              timestampSec: rep.timestampSec ?? null,
              status: rep.status,
              createdAt: rep.createdAt,
            })
            .onConflictDoUpdate({
              target: videoReports.id,
              set: {
                videoId: v.id,
                reason: rep.reason,
                details: rep.details ?? '',
                reporterName: rep.reporterName,
                timestampSec: rep.timestampSec ?? null,
                status: rep.status,
                createdAt: rep.createdAt,
              },
            });
        }
      }

      // 4. Prune removed child rows
      if (allSourceIds.length > 0) {
        await tx.delete(videoSources).where(notInArray(videoSources.id, allSourceIds));
      } else {
        await tx.delete(videoSources);
      }

      if (allFaceIds.length > 0) {
        await tx.delete(videoFaces).where(notInArray(videoFaces.id, allFaceIds));
      } else {
        await tx.delete(videoFaces);
      }

      if (allTimestampIds.length > 0) {
        await tx.delete(videoTimestamps).where(notInArray(videoTimestamps.id, allTimestampIds));
      } else {
        await tx.delete(videoTimestamps);
      }

      if (allCommentIds.length > 0) {
        await tx.delete(videoComments).where(notInArray(videoComments.id, allCommentIds));
      } else {
        await tx.delete(videoComments);
      }

      if (allReportIds.length > 0) {
        await tx.delete(videoReports).where(notInArray(videoReports.id, allReportIds));
      } else {
        await tx.delete(videoReports);
      }

      // 5. Upsert collections and rebuild collection_videos join rows
      const collectionIds: string[] = [];
      for (const col of state.collections) {
        collectionIds.push(col.id);
        await tx
          .insert(collections)
          .values({
            id: col.id,
            name: col.name,
            description: col.description,
            createdAt: col.createdAt,
          })
          .onConflictDoUpdate({
            target: collections.id,
            set: {
              name: col.name,
              description: col.description,
              createdAt: col.createdAt,
            },
          });
      }

      await tx.delete(collectionVideos);
      for (const col of state.collections) {
        const uniqueVideoIds = Array.from(new Set(col.videoIds)).filter((vid) =>
          validVideoIds.has(vid)
        );
        for (const vid of uniqueVideoIds) {
          await tx
            .insert(collectionVideos)
            .values({
              collectionId: col.id,
              videoId: vid,
            })
            .onConflictDoNothing();
        }
      }

      if (collectionIds.length > 0) {
        await tx.delete(collections).where(notInArray(collections.id, collectionIds));
      } else {
        await tx.delete(collections);
      }

      // 6. Upsert singleton operational settings
      const settingsEntries: Array<{ key: string; value: unknown }> = [
        { key: 'interactions', value: state.interactions },
        { key: 'userPreferences', value: state.userPreferences ?? {} },
        { key: 'faceModel', value: state.faceModel ?? null },
        { key: 'dismissedDuplicatePairs', value: state.dismissedDuplicatePairs ?? [] },
        { key: 'webhooks', value: state.webhooks ?? [] },
        { key: 'syncLogs', value: state.syncLogs ?? [] },
        { key: 'authStore', value: state.authStore ?? { contributors: [] } },
        { key: 'videoOrder', value: state.videos.map((v) => v.id) },
        { key: 'lastUpdated', value: state.lastUpdated },
      ];

      const now = new Date();
      for (const entry of settingsEntries) {
        await tx
          .insert(archiveSettings)
          .values({
            key: entry.key,
            value: entry.value,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: archiveSettings.key,
            set: {
              value: entry.value,
              updatedAt: now,
            },
          });
      }
    });
  } catch (error) {
    console.error('Database saveArchiveToDb failed:', error);
    throw new Error('Gagal menyimpan perubahan arsip ke database PostgreSQL.', { cause: error });
  }
}

/**
 * Fetches all external & direct playback mirrors directly from PostgreSQL video_sources table.
 */
export async function getVideoSourcesFromDb(videoId: string): Promise<VideoSourceMirror[]> {
  try {
    const rows = await db
      .select()
      .from(videoSources)
      .where(eq(videoSources.videoId, videoId));
    return rows.map(mapSourceRow);
  } catch (error) {
    console.error('Database getVideoSourcesFromDb failed:', error);
    throw new Error('Gagal membaca daftar sumber eksternal video dari database.', { cause: error });
  }
}

/**
 * Directly inserts or updates an external video mirror row in PostgreSQL video_sources.
 */
export async function upsertVideoSourceInDb(
  videoId: string,
  source: VideoSourceMirror
): Promise<void> {
  try {
    await db
      .insert(videoSources)
      .values({
        id: source.id,
        videoId,
        provider: source.provider,
        label: source.label,
        playbackType: source.playbackType,
        url: source.url,
        fileCode: source.fileCode ?? null,
        qualityLabel: source.qualityLabel ?? null,
        addedBy: source.addedBy ?? null,
        addedAt: source.addedAt,
      })
      .onConflictDoUpdate({
        target: videoSources.id,
        set: {
          provider: source.provider,
          label: source.label,
          playbackType: source.playbackType,
          url: source.url,
          fileCode: source.fileCode ?? null,
          qualityLabel: source.qualityLabel ?? null,
          addedBy: source.addedBy ?? null,
          addedAt: source.addedAt,
        },
      });
  } catch (error) {
    console.error('Database upsertVideoSourceInDb failed:', error);
    throw new Error('Gagal menyimpan tautan sumber eksternal ke database.', { cause: error });
  }
}

/**
 * Deletes a single external video mirror row from PostgreSQL video_sources.
 */
export async function deleteVideoSourceInDb(
  videoId: string,
  sourceId: string
): Promise<boolean> {
  try {
    const deleted = await db
      .delete(videoSources)
      .where(and(eq(videoSources.videoId, videoId), eq(videoSources.id, sourceId)))
      .returning({ id: videoSources.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database deleteVideoSourceInDb failed:', error);
    throw new Error('Gagal menghapus tautan sumber eksternal dari database.', { cause: error });
  }
}
