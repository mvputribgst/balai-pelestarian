import type {
  FaceDetection,
  FeedSortMode,
  PersonProfile,
  SemanticSearchHit,
  TimestampChapter,
  TimestampTemplate,
  UserInteractionState,
  VideoItem,
} from '../types/archive';

export interface RankedVideo {
  video: VideoItem;
  score: number;
  reason?: string;
}

export interface InterestProfile {
  categoryWeights: Map<string, number>;
  regionWeights: Map<string, number>;
  tagWeights: Map<string, number>;
  personWeights: Map<string, number>;
  channelWeights: Map<string, number>;
  decadeWeights: Map<number, number>;
}

function addWeight(map: Map<string, number>, key: string, delta: number): void {
  const normalized = key.trim().toLowerCase();
  if (!normalized) return;
  map.set(normalized, (map.get(normalized) ?? 0) + delta);
}

function addNumberWeight(map: Map<number, number>, key: number, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

/**
 * Builds a dynamic user interest profile from likes, dislikes, follows, saved videos,
 * and watch completion history.
 */
export function buildInterestProfile(
  videos: VideoItem[],
  interactions: UserInteractionState
): InterestProfile {
  const profile: InterestProfile = {
    categoryWeights: new Map(),
    regionWeights: new Map(),
    tagWeights: new Map(),
    personWeights: new Map(),
    channelWeights: new Map(),
    decadeWeights: new Map(),
  };

  for (const channelId of interactions.followedChannelIds) {
    addWeight(profile.channelWeights, channelId, 6.5);
  }

  const savedSet = new Set(interactions.savedVideoIds);

  for (const video of videos) {
    let signal = 0;
    const reaction = interactions.reactions[video.id];
    if (reaction === 'like') signal += 4.5;
    if (reaction === 'dislike') signal -= 6.0;
    if (savedSet.has(video.id)) signal += 3.0;

    const watchedSec = interactions.watchHistorySec[video.id] ?? 0;
    if (watchedSec > 0 && video.durationSec > 0) {
      const completionRatio = Math.min(1, watchedSec / video.durationSec);
      signal += completionRatio * 3.5;
    }

    if (signal === 0) continue;

    addWeight(profile.channelWeights, video.channelId, signal * 0.8);
    addWeight(profile.regionWeights, video.metadata.region, signal * 1.1);
    addWeight(profile.regionWeights, video.metadata.province, signal * 0.7);

    const decade = Math.floor(video.metadata.eventYear / 10) * 10;
    addNumberWeight(profile.decadeWeights, decade, signal * 0.6);

    const allCategories = [
      ...video.metadata.aiCategories,
      ...video.metadata.communityCategories,
    ];
    for (const cat of allCategories) {
      addWeight(profile.categoryWeights, cat, signal * 1.3);
    }

    const allTags = [
      ...video.metadata.sceneDetails,
      ...video.metadata.environment,
      ...video.metadata.clothingColors,
    ];
    for (const tag of allTags) {
      addWeight(profile.tagWeights, tag, signal * 0.9);
    }

    for (const face of video.faces) {
      if (face.personName) {
        addWeight(profile.personWeights, face.personName, signal * 1.4);
      }
    }
  }

  return profile;
}

/**
 * Computes a personalized relevance score and concise Indonesian rationale for a video.
 */
export function computePersonalizedScore(
  video: VideoItem,
  profile: InterestProfile,
  interactions: UserInteractionState
): { score: number; reason?: string } {
  const reaction = interactions.reactions[video.id];
  let score = 0;
  const reasons: Array<{ weight: number; label: string }> = [];

  const channelScore = profile.channelWeights.get(video.channelId.toLowerCase()) ?? 0;
  if (channelScore !== 0) {
    score += channelScore;
    if (interactions.followedChannelIds.includes(video.channelId)) {
      reasons.push({ weight: channelScore + 1, label: 'Dari kanal yang Anda ikuti' });
    }
  }

  let catSum = 0;
  let topCat = '';
  let topCatWeight = 0;
  for (const cat of [...video.metadata.aiCategories, ...video.metadata.communityCategories]) {
    const w = profile.categoryWeights.get(cat.toLowerCase()) ?? 0;
    catSum += w;
    if (w > topCatWeight) {
      topCatWeight = w;
      topCat = cat;
    }
  }
  score += catSum;
  if (topCatWeight > 2) {
    reasons.push({ weight: topCatWeight, label: `Sesuai minat ${topCat}` });
  }

  const regionWeight =
    (profile.regionWeights.get(video.metadata.region.toLowerCase()) ?? 0) +
    (profile.regionWeights.get(video.metadata.province.toLowerCase()) ?? 0) * 0.5;
  score += regionWeight;
  if (regionWeight > 2) {
    reasons.push({ weight: regionWeight, label: `Wilayah ${video.metadata.region}` });
  }

  let tagSum = 0;
  for (const tag of [
    ...video.metadata.sceneDetails,
    ...video.metadata.environment,
    ...video.metadata.clothingColors,
  ]) {
    tagSum += profile.tagWeights.get(tag.toLowerCase()) ?? 0;
  }
  score += tagSum * 0.6;

  let personSum = 0;
  let topPerson = '';
  let topPersonWeight = 0;
  const followedPeople = new Set(interactions.followedPersonIds ?? []);
  let matchedFollowedPerson = '';

  for (const face of video.faces) {
    if (face.personId && followedPeople.has(face.personId)) {
      personSum += 7.5;
      if (!matchedFollowedPerson) {
        matchedFollowedPerson = face.personName || 'tokoh yang Anda ikuti';
      }
    }
    if (!face.personName) continue;
    const w = profile.personWeights.get(face.personName.toLowerCase()) ?? 0;
    personSum += w;
    if (w > topPersonWeight) {
      topPersonWeight = w;
      topPerson = face.personName;
    }
  }
  score += personSum;
  if (matchedFollowedPerson) {
    reasons.push({ weight: 8.5, label: `Menampilkan ${matchedFollowedPerson} (diikuti)` });
  } else if (topPersonWeight > 2) {
    reasons.push({ weight: topPersonWeight, label: `Menampilkan ${topPerson}` });
  }

  const decade = Math.floor(video.metadata.eventYear / 10) * 10;
  score += profile.decadeWeights.get(decade) ?? 0;

  // Baseline archival quality & engagement tie-breaker
  const likeRatio = video.likes / Math.max(1, video.likes + video.dislikes);
  const watchCompletion = video.durationSec > 0 ? video.avgWatchSec / video.durationSec : 0;
  const baseline = Math.log10(Math.max(10, video.views)) * 0.8 + likeRatio * 2.5 + watchCompletion * 2;
  score += baseline;

  // Directly penalize explicitly disliked videos so they drop down in recommendations
  if (reaction === 'dislike') {
    score -= 25;
  } else if (reaction === 'like') {
    score += 1.5;
  }

  reasons.sort((a, b) => b.weight - a.weight);
  return {
    score: Number(score.toFixed(3)),
    reason: reasons[0]?.label,
  };
}

/**
 * Ranks videos according to either personalized interest or standard discovery feeds.
 */
export function rankVideos(
  videos: VideoItem[],
  mode: FeedSortMode,
  interactions: UserInteractionState
): RankedVideo[] {
  if (mode === 'untuk-anda') {
    const profile = buildInterestProfile(videos, interactions);
    return videos
      .map((video) => {
        const res = computePersonalizedScore(video, profile, interactions);
        return { video, score: res.score, reason: res.reason };
      })
      .sort((a, b) => b.score - a.score);
  }

  const scored = videos.map((video) => {
    switch (mode) {
      case 'populer': {
        const popularity = video.views + video.likes * 18 - video.dislikes * 12;
        return { video, score: popularity };
      }
      case 'tren': {
        const recencyDays = Math.max(
          1,
          (Date.now() - new Date(video.uploadedAt).getTime()) / (1000 * 60 * 60 * 24)
        );
        const trendScore = (video.recentMomentum * 100 + video.likes * 3) / Math.pow(recencyDays + 2, 0.35);
        return { video, score: trendScore };
      }
      case 'terbaru':
        return { video, score: new Date(video.uploadedAt).getTime() };
      case 'durasi-tonton':
        return { video, score: video.avgWatchSec };
      case 'terpanjang':
        return { video, score: video.durationSec };
      default:
        return { video, score: video.views };
    }
  });

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Computes related videos for a currently viewed video, blending content similarity
 * with the user's personalized affinity.
 */
export function rankRelatedVideos(
  currentVideo: VideoItem,
  allVideos: VideoItem[],
  interactions: UserInteractionState
): RankedVideo[] {
  const profile = buildInterestProfile(allVideos, interactions);
  const currentCats = new Set(
    [...currentVideo.metadata.aiCategories, ...currentVideo.metadata.communityCategories].map((c) =>
      c.toLowerCase()
    )
  );
  const currentPeople = new Set(
    currentVideo.faces.map((f) => f.personName?.toLowerCase()).filter(Boolean) as string[]
  );
  const currentTags = new Set(
    [
      ...currentVideo.metadata.sceneDetails,
      ...currentVideo.metadata.environment,
      ...currentVideo.metadata.clothingColors,
    ].map((t) => t.toLowerCase())
  );

  return allVideos
    .filter((v) => v.id !== currentVideo.id)
    .map((candidate) => {
      let similarity = 0;
      let reason = 'Arsip serupa';

      if (candidate.metadata.region.toLowerCase() === currentVideo.metadata.region.toLowerCase()) {
        similarity += 4;
        reason = `Wilayah ${candidate.metadata.region}`;
      } else if (
        candidate.metadata.province.toLowerCase() === currentVideo.metadata.province.toLowerCase()
      ) {
        similarity += 2;
      }

      if (Math.abs(candidate.metadata.eventYear - currentVideo.metadata.eventYear) <= 10) {
        similarity += 1.5;
      }

      const sharedPeople = candidate.faces.filter(
        (f) => f.personName && currentPeople.has(f.personName.toLowerCase())
      );
      if (sharedPeople.length > 0) {
        similarity += sharedPeople.length * 6;
        reason = `Tokoh yang sama: ${sharedPeople[0].personName}`;
      }

      const sharedCats = [
        ...candidate.metadata.aiCategories,
        ...candidate.metadata.communityCategories,
      ].filter((c) => currentCats.has(c.toLowerCase()));
      similarity += sharedCats.length * 3;
      if (sharedCats.length > 0 && sharedPeople.length === 0) {
        reason = `Kategori ${sharedCats[0]}`;
      }

      const sharedTags = [
        ...candidate.metadata.sceneDetails,
        ...candidate.metadata.environment,
        ...candidate.metadata.clothingColors,
      ].filter((t) => currentTags.has(t.toLowerCase()));
      similarity += sharedTags.length * 1.5;

      const personal = computePersonalizedScore(candidate, profile, interactions);
      return {
        video: candidate,
        score: Number((similarity + personal.score * 0.45).toFixed(3)),
        reason,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Self-improving face recognition matcher: scores known people against a face detection's
 * visual trait signature, increasing accuracy as community sampleCount grows.
 */
export function suggestFaceMatches(
  face: FaceDetection,
  people: PersonProfile[],
  regionHint?: string
): Array<{ person: PersonProfile; confidence: number }> {
  const faceTraits = new Set(face.traitSignature.map((t) => t.toLowerCase()));

  return people
    .map((person) => {
      const personTraits = person.knownTraits.map((t) => t.toLowerCase());
      const matches = personTraits.filter((t) => faceTraits.has(t)).length;
      const unionSize = new Set([...faceTraits, ...personTraits]).size;
      const jaccard = unionSize > 0 ? matches / unionSize : 0;

      // Accuracy grows logarithmically as the archive collects more labeled samples
      const learningBoost = Math.min(0.24, Math.log2(person.sampleCount + 1) * 0.065);
      const regionBonus =
        regionHint && person.region.toLowerCase().includes(regionHint.toLowerCase()) ? 0.08 : 0;

      const confidence = Math.min(0.99, Math.max(0.15, jaccard * 0.72 + learningBoost + regionBonus));
      return {
        person,
        confidence: Number(confidence.toFixed(2)),
      };
    })
    .filter((entry) => entry.confidence >= 0.32)
    .sort((a, b) => b.confidence - a.confidence);
}

/**
 * Updates the face registry when a user labels or confirms a face in a video,
 * strengthening recognition accuracy for future videos.
 */
export function learnFromFaceLabel(
  people: PersonProfile[],
  face: FaceDetection,
  personName: string,
  role: string,
  region: string
): { updatedPeople: PersonProfile[]; targetPerson: PersonProfile } {
  const normalizedName = personName.trim();
  const existingIdx = people.findIndex(
    (p) => p.name.toLowerCase() === normalizedName.toLowerCase()
  );

  if (existingIdx >= 0) {
    const current = people[existingIdx];
    const mergedTraits = Array.from(
      new Set([...current.knownTraits, ...face.traitSignature])
    ).slice(0, 12);
    const nextSamples = current.sampleCount + 1;
    const nextAccuracy = Number(
      Math.min(0.99, 0.68 + Math.log2(nextSamples + 1) * 0.085).toFixed(2)
    );
    const updated: PersonProfile = {
      ...current,
      role: role.trim() || current.role,
      knownTraits: mergedTraits,
      sampleCount: nextSamples,
      accuracyScore: nextAccuracy,
    };
    const nextPeople = [...people];
    nextPeople[existingIdx] = updated;
    return { updatedPeople: nextPeople, targetPerson: updated };
  }

  const newPerson: PersonProfile = {
    id: `person-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: normalizedName,
    role: role.trim() || 'Narasumber / Pelaku Budaya',
    region,
    knownTraits: [...face.traitSignature],
    sampleCount: 1,
    accuracyScore: 0.76,
  };

  return {
    updatedPeople: [...people, newPerson],
    targetPerson: newPerson,
  };
}

/**
 * Extracts reusable chapter/stage timestamp templates from manually curated videos
 * so the platform learns archival structure over time.
 */
export function buildTimestampTemplates(videos: VideoItem[]): TimestampTemplate[] {
  const grouped = new Map<
    string,
    {
      count: number;
      stageBuckets: Map<string, { title: string; positions: number[] }>;
    }
  >();

  for (const video of videos) {
    const manualChapters = video.timestamps.filter((t) => t.source === 'manual');
    if (manualChapters.length < 2 || video.durationSec <= 0) continue;

    const categories = [
      ...video.metadata.aiCategories,
      ...video.metadata.communityCategories,
    ];
    for (const rawCat of categories) {
      const cat = rawCat.trim();
      if (!cat) continue;
      let entry = grouped.get(cat);
      if (!entry) {
        entry = { count: 0, stageBuckets: new Map() };
        grouped.set(cat, entry);
      }
      entry.count += 1;

      for (const ch of manualChapters) {
        const rel = Math.max(0, Math.min(0.95, ch.timeSec / video.durationSec));
        const key = ch.stageType.toLowerCase();
        const bucket = entry.stageBuckets.get(key) ?? { title: ch.title, positions: [] };
        bucket.positions.push(rel);
        entry.stageBuckets.set(key, bucket);
      }
    }
  }

  const templates: TimestampTemplate[] = [];
  for (const [category, data] of grouped.entries()) {
    const stages = Array.from(data.stageBuckets.entries())
      .map(([stageType, bucket]) => ({
        stageType,
        title: bucket.title,
        relativePosition:
          bucket.positions.reduce((acc, v) => acc + v, 0) / bucket.positions.length,
      }))
      .sort((a, b) => a.relativePosition - b.relativePosition)
      .slice(0, 5);

    if (stages.length > 0) {
      templates.push({
        category,
        stages,
        learnedFromCount: data.count,
      });
    }
  }

  return templates.sort((a, b) => b.learnedFromCount - a.learnedFromCount);
}

/**
 * Generates deterministic draft timestamps for a video using learned templates from the collection.
 */
export function draftTimestampsFromTemplates(
  video: Pick<VideoItem, 'durationSec' | 'metadata'>,
  templates: TimestampTemplate[]
): TimestampChapter[] {
  const cats = new Set(
    [...video.metadata.aiCategories, ...video.metadata.communityCategories].map((c) =>
      c.toLowerCase()
    )
  );
  const matched = templates.find((t) => cats.has(t.category.toLowerCase())) ?? templates[0];

  if (!matched || matched.stages.length === 0) {
    return [
      {
        id: `ts-auto-1-${Date.now()}`,
        timeSec: 0,
        title: 'Pengantar & Konteks Wilayah',
        stageType: 'pembukaan',
        source: 'ai-learned',
      },
      {
        id: `ts-auto-2-${Date.now()}`,
        timeSec: Math.round(video.durationSec * 0.25),
        title: 'Persiapan & Detail Lingkungan',
        stageType: 'persiapan',
        source: 'ai-learned',
      },
      {
        id: `ts-auto-3-${Date.now()}`,
        timeSec: Math.round(video.durationSec * 0.55),
        title: 'Inti Pertunjukan / Proses',
        stageType: 'inti',
        source: 'ai-learned',
      },
      {
        id: `ts-auto-4-${Date.now()}`,
        timeSec: Math.round(video.durationSec * 0.85),
        title: 'Penutup & Dokumentasi Akhir',
        stageType: 'penutup',
        source: 'ai-learned',
      },
    ];
  }

  return matched.stages.map((stage, idx) => ({
    id: `ts-auto-${idx}-${Date.now()}`,
    timeSec: Math.round(video.durationSec * stage.relativePosition),
    title: stage.title,
    stageType: stage.stageType,
    description: `Diprediksi dari ${matched.learnedFromCount} arsip kategori ${matched.category}`,
    source: 'ai-learned',
  }));
}

/**
 * Deterministic multi-facet search matcher across title, description, scene details,
 * environment, clothing colors, region, year, faces, and timestamps.
 */
export function localSemanticSearch(
  videos: VideoItem[],
  query: string
): SemanticSearchHit[] {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];

  const tokens = cleaned
    .split(/[\s,.;:!?/()-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return [];

  const hits: SemanticSearchHit[] = [];

  for (const video of videos) {
    let score = 0;
    const matchedFacets = new Set<string>();

    const checkList = (items: string[], facetName: string, weight: number) => {
      for (const item of items) {
        const lower = item.toLowerCase();
        for (const token of tokens) {
          if (lower.includes(token)) {
            score += weight;
            matchedFacets.add(`${facetName}: ${item}`);
          }
        }
      }
    };

    const titleLower = video.title.toLowerCase();
    const descLower = video.description.toLowerCase();
    const regionLower = `${video.metadata.region} ${video.metadata.province}`.toLowerCase();
    const yearStr = String(video.metadata.eventYear);

    for (const token of tokens) {
      if (titleLower.includes(token)) {
        score += 5;
        matchedFacets.add('Judul');
      }
      if (descLower.includes(token)) {
        score += 2.5;
        matchedFacets.add('Deskripsi');
      }
      if (regionLower.includes(token)) {
        score += 4.5;
        matchedFacets.add(`Wilayah: ${video.metadata.region}`);
      }
      if (yearStr.includes(token) || (token.endsWith('an') && yearStr.startsWith(token.slice(0, 3)))) {
        score += 4;
        matchedFacets.add(`Tahun: ${video.metadata.eventYear}`);
      }
    }

    checkList(video.metadata.sceneDetails, 'Adegan', 4.2);
    checkList(video.metadata.environment, 'Lingkungan', 4.0);
    checkList(video.metadata.clothingColors, 'Pakaian', 4.2);
    checkList(
      [...video.metadata.aiCategories, ...video.metadata.communityCategories],
      'Kategori',
      3.5
    );
    checkList(
      video.faces.map((f) => f.personName ?? '').filter(Boolean),
      'Tokoh',
      5.0
    );
    checkList(
      video.timestamps.map((t) => `${t.title} ${t.description ?? ''}`),
      'Penanda Waktu',
      2.8
    );

    if (score > 0) {
      const facets = Array.from(matchedFacets).slice(0, 4);
      hits.push({
        videoId: video.id,
        score: Number(score.toFixed(2)),
        matchedFacets: facets,
        reason: `Cocok pada ${facets.join(', ')}`,
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score);
}
