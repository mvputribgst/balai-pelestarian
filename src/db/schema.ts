import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  FaceDetection,
  VideoMetadata,
  VideoTechnicalSpec,
} from '../types/archive.ts';

/**
 * Authenticated application users linked to Firebase Authentication UID.
 */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('contributor'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Persistent server-side sessions for local Contributor and Admin Kurator logins.
 * Stores only SHA-256 hashes of opaque session tokens (never plaintext tokens).
 */
export const authSessions = pgTable('auth_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull(),
  username: text('username').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Archival publishing channels (institutions, communities, regional archives).
 */
export const channels = pgTable('channels', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  handle: text('handle').notNull().unique(),
  region: text('region').notNull(),
  description: text('description').notNull(),
  followersCount: integer('followers_count').notNull().default(0),
  verified: boolean('verified').notNull().default(false),
  foundedYear: integer('founded_year').notNull(),
});

/**
 * Cultural figures / people appearing across archival videos.
 */
export const people = pgTable('people', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  region: text('region').notNull(),
  bio: text('bio'),
  aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
  followersCount: integer('followers_count').notNull().default(0),
  activeEra: text('active_era'),
  knownTraits: jsonb('known_traits').$type<string[]>().notNull().default([]),
  prototypeVector: jsonb('prototype_vector').$type<number[] | null>(),
  traitWeights: jsonb('trait_weights').$type<Record<string, number> | null>(),
  sampleCount: integer('sample_count').notNull().default(0),
  confirmedCount: integer('confirmed_count').notNull().default(0),
  correctedCount: integer('corrected_count').notNull().default(0),
  accuracyScore: real('accuracy_score').notNull().default(0.8),
  lastTrainedAt: text('last_trained_at'),
});

/**
 * Core archival video catalog records.
 */
export const videos = pgTable('videos', {
  id: text('id').primaryKey(),
  externalId: text('external_id'),
  accessionCode: text('accession_code').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  channelId: text('channel_id')
    .notNull()
    .references(() => channels.id, { onDelete: 'cascade' }),
  thumbnailUrl: text('thumbnail_url').notNull().default(''),
  customThumbnailUrl: text('custom_thumbnail_url'),
  videoFrameTimeSec: integer('video_frame_time_sec'),
  videoFrameThumbnailUrl: text('video_frame_thumbnail_url'),
  replayHeatmap: jsonb('replay_heatmap').$type<number[] | null>(),
  videoUrl: text('video_url'),
  orientation: text('orientation').default('landscape'),
  aspectRatio: real('aspect_ratio'),
  technical: jsonb('technical').$type<VideoTechnicalSpec | null>(),
  archivedDuplicateOf: text('archived_duplicate_of'),
  durationSec: integer('duration_sec').notNull(),
  avgWatchSec: integer('avg_watch_sec').notNull().default(0),
  views: integer('views').notNull().default(0),
  recentMomentum: integer('recent_momentum').notNull().default(50),
  likes: integer('likes').notNull().default(0),
  dislikes: integer('dislikes').notNull().default(0),
  uploadedAt: text('uploaded_at').notNull(),
  region: text('region').notNull(),
  province: text('province').notNull(),
  eventYear: integer('event_year').notNull(),
  eventDate: text('event_date'),
  metadata: jsonb('metadata').$type<VideoMetadata>().notNull(),
});

/**
 * External & hybrid playback mirrors linked to each video
 * (DoodStream, Filemoon, Vidara, Streamtape, Direct CDN/R2).
 */
export const videoSources = pgTable('video_sources', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  label: text('label').notNull(),
  playbackType: text('playback_type').notNull(),
  url: text('url').notNull(),
  fileCode: text('file_code'),
  qualityLabel: text('quality_label'),
  addedBy: text('added_by'),
  addedAt: text('added_at').notNull(),
});

/**
 * Face detections & community identity labels linking videos and people.
 */
export const videoFaces = pgTable('video_faces', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  personId: text('person_id').references(() => people.id, { onDelete: 'set null' }),
  personName: text('person_name'),
  role: text('role'),
  traitSignature: jsonb('trait_signature').$type<string[]>().notNull().default([]),
  embedding: jsonb('embedding').$type<number[] | null>(),
  suggestedPersonId: text('suggested_person_id'),
  suggestedPersonName: text('suggested_person_name'),
  rejectedPersonIds: jsonb('rejected_person_ids').$type<string[]>().notNull().default([]),
  box: jsonb('box').$type<FaceDetection['box']>().notNull(),
  firstSeenSec: integer('first_seen_sec').notNull().default(0),
  confidence: real('confidence').notNull().default(0.5),
  verifiedByCommunity: boolean('verified_by_community').notNull().default(false),
  labelCount: integer('label_count').notNull().default(0),
});

/**
 * Chronological chapters / timestamps for each video.
 */
export const videoTimestamps = pgTable('video_timestamps', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  timeSec: integer('time_sec').notNull(),
  title: text('title').notNull(),
  stageType: text('stage_type').notNull(),
  description: text('description'),
  source: text('source').notNull().default('manual'),
  contributor: text('contributor'),
});

/**
 * Community comments anchored to videos (and optional timestamps).
 */
export const videoComments = pgTable('video_comments', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  author: text('author').notNull(),
  role: text('role'),
  text: text('text').notNull(),
  timestampRefSec: integer('timestamp_ref_sec'),
  createdAt: text('created_at').notNull(),
});

/**
 * Broken / unplayable video issue reports.
 */
export const videoReports = pgTable('video_reports', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  reporterName: text('reporter_name').notNull(),
  timestampSec: integer('timestamp_sec'),
  status: text('status').notNull().default('tercatat'),
  createdAt: text('created_at').notNull(),
});

/**
 * Curated collections and their many-to-many video memberships.
 */
export const collections = pgTable('collections', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  createdAt: text('created_at').notNull(),
});

export const collectionVideos = pgTable(
  'collection_videos',
  {
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.collectionId, table.videoId] })]
);

/**
 * Archive singleton settings & operational metadata (interactions, preferences,
 * face model state, duplicate dismissals, sync logs, webhooks, auth credentials).
 */
export const archiveSettings = pgTable('archive_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ==================== DRIZZLE RELATIONS ====================

export const channelsRelations = relations(channels, ({ many }) => ({
  videos: many(videos),
}));

export const peopleRelations = relations(people, ({ many }) => ({
  faces: many(videoFaces),
}));

export const videosRelations = relations(videos, ({ one, many }) => ({
  channel: one(channels, {
    fields: [videos.channelId],
    references: [channels.id],
  }),
  sources: many(videoSources),
  faces: many(videoFaces),
  timestamps: many(videoTimestamps),
  comments: many(videoComments),
  reports: many(videoReports),
  collectionLinks: many(collectionVideos),
}));

export const videoSourcesRelations = relations(videoSources, ({ one }) => ({
  video: one(videos, {
    fields: [videoSources.videoId],
    references: [videos.id],
  }),
}));

export const videoFacesRelations = relations(videoFaces, ({ one }) => ({
  video: one(videos, {
    fields: [videoFaces.videoId],
    references: [videos.id],
  }),
  person: one(people, {
    fields: [videoFaces.personId],
    references: [people.id],
  }),
}));

export const videoTimestampsRelations = relations(videoTimestamps, ({ one }) => ({
  video: one(videos, {
    fields: [videoTimestamps.videoId],
    references: [videos.id],
  }),
}));

export const videoCommentsRelations = relations(videoComments, ({ one }) => ({
  video: one(videos, {
    fields: [videoComments.videoId],
    references: [videos.id],
  }),
}));

export const videoReportsRelations = relations(videoReports, ({ one }) => ({
  video: one(videos, {
    fields: [videoReports.videoId],
    references: [videos.id],
  }),
}));

export const collectionsRelations = relations(collections, ({ many }) => ({
  videoLinks: many(collectionVideos),
}));

export const collectionVideosRelations = relations(collectionVideos, ({ one }) => ({
  collection: one(collections, {
    fields: [collectionVideos.collectionId],
    references: [collections.id],
  }),
  video: one(videos, {
    fields: [collectionVideos.videoId],
    references: [videos.id],
  }),
}));
