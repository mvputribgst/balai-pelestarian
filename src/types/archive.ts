export type FeedSortMode =
  | 'untuk-anda'
  | 'populer'
  | 'tren'
  | 'terbaru'
  | 'durasi-tonton'
  | 'terpanjang';

export type ReactionType = 'like' | 'dislike' | null;

export interface Channel {
  id: string;
  name: string;
  handle: string;
  region: string;
  description: string;
  followersCount: number;
  verified: boolean;
  foundedYear: number;
}

export interface FaceDetection {
  id: string;
  personId: string | null;
  personName: string | null;
  role?: string;
  /** Visual trait signature used for cross-video similarity matching */
  traitSignature: string[];
  /** Normalized 12-D facial/visual descriptor vector for prototype learning */
  embedding?: number[];
  /** Model's top suggested identity before community verification */
  suggestedPersonId?: string | null;
  suggestedPersonName?: string | null;
  /** Person IDs explicitly rejected by users for this face detection */
  rejectedPersonIds?: string[];
  /** Normalized frame bounding box in percentage (0-100) */
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  firstSeenSec: number;
  confidence: number;
  verifiedByCommunity: boolean;
  labelCount: number;
}

export interface PersonProfile {
  id: string;
  name: string;
  role: string;
  region: string;
  /** Short editorial biographical summary */
  bio?: string;
  /** Known alternative names, titles, nicknames, or spelling variants */
  aliases?: string[];
  /** Number of users following this person directly (independent of upload channels) */
  followersCount?: number;
  /** Active archival period (e.g. '1970–1995') */
  activeEra?: string;
  knownTraits: string[];
  /** Online-updated 12-D normalized centroid prototype vector */
  prototypeVector?: number[];
  /** Learned per-trait positive/negative weights */
  traitWeights?: Record<string, number>;
  sampleCount: number;
  confirmedCount?: number;
  correctedCount?: number;
  accuracyScore: number;
  lastTrainedAt?: string;
}

export type FaceTrainingAction =
  | 'confirm'
  | 'correct'
  | 'new_label'
  | 'reject_suggestion'
  | 'batch_retrain';

export interface FaceTrainingEvent {
  id: string;
  timestamp: string;
  videoId: string;
  videoTitle: string;
  faceId: string;
  personId: string | null;
  personName: string;
  action: FaceTrainingAction;
  previousPrediction?: string | null;
  confidenceBefore: number;
  confidenceAfter: number;
  estimatedAccuracyBefore: number;
  estimatedAccuracyAfter: number;
  affectedUnlabeledCount: number;
  modelVersion: number;
}

export interface FaceModelState {
  version: number;
  estimatedAccuracy: number;
  totalLabeledSamples: number;
  verifiedFacesCount: number;
  pendingFacesCount: number;
  lastTrainedAt: string;
  history: FaceTrainingEvent[];
}

export type EvaluationOutcome = 'TP' | 'FP' | 'FN' | 'TN';

export interface FaceEvaluationCase {
  id: string;
  videoId: string;
  videoTitle: string;
  faceId: string;
  trialType: 'genuine' | 'impostor';
  expectedName: string | null;
  predictedName: string | null;
  confidence: number;
  outcome: EvaluationOutcome;
}

export interface PersonEvaluationMetric {
  personId: string;
  personName: string;
  sampleCount: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1Score: number;
}

export interface ThresholdSweepPoint {
  threshold: number;
  precision: number;
  recall: number;
  f1Score: number;
  far: number;
  frr: number;
}

export interface FaceEvaluationReport {
  evaluatedAt: string;
  modelVersion: number;
  threshold: number;
  recommendedThreshold: number;
  totalGenuineTrials: number;
  totalImpostorTrials: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1Score: number;
  accuracy: number;
  far: number;
  frr: number;
  perPerson: PersonEvaluationMetric[];
  thresholdSweep: ThresholdSweepPoint[];
  cases: FaceEvaluationCase[];
}

export interface TimestampChapter {
  id: string;
  timeSec: number;
  title: string;
  stageType: string;
  description?: string;
  source: 'manual' | 'ai-learned';
  contributor?: string;
}

export interface CommentItem {
  id: string;
  author: string;
  role?: string;
  text: string;
  createdAt: string;
  timestampRefSec?: number;
}

export interface VideoMetadata {
  region: string;
  province: string;
  eventYear: number;
  /** Exact or approximate archival recording date (YYYY-MM-DD) */
  eventDate?: string;
  sceneDetails: string[];
  environment: string[];
  clothingColors: string[];
  aiCategories: string[];
  communityCategories: string[];
}

export interface VideoTechnicalSpec {
  fileName: string;
  fileExtension: string;
  width: number;
  height: number;
  bitrateKbps: number;
  codec: string;
  fileSizeMb: number;
  /** Percentage of frame cropped relative to master framing (0 = uncropped) */
  cropPercent: number;
  hasWatermark: boolean;
  watermarkLabel?: string;
  /** 64-bit hex perceptual visual signature resilient to re-encoding, scaling, cropping, and watermarks */
  visualFingerprint: string;
}

export type DuplicateDifferenceType =
  | 'extension'
  | 'duration'
  | 'resolution'
  | 'crop'
  | 'watermark';

export interface DuplicateDifference {
  type: DuplicateDifferenceType;
  label: string;
  detail: string;
}

export interface VideoQualityAssessment {
  videoId: string;
  score: number;
  resolutionLabel: string;
  strengths: string[];
  drawbacks: string[];
}

export interface DuplicatePairMatch {
  pairKey: string;
  videoAId: string;
  videoBId: string;
  similarityScore: number;
  visualSimilarity: number;
  metadataSimilarity: number;
  durationRatio: number;
  differences: DuplicateDifference[];
  qualityA: VideoQualityAssessment;
  qualityB: VideoQualityAssessment;
  recommendedVideoId: string;
  discardCandidateId: string;
  recommendationSummary: string;
  potentialSavingsMb: number;
}

export interface DuplicateScanReport {
  scannedAt: string;
  activeVideosCount: number;
  archivedDuplicatesCount: number;
  duplicatePairs: DuplicatePairMatch[];
  potentialSavingsMb: number;
  byDifferenceType: Record<DuplicateDifferenceType, number>;
}

export type PersonVideoSortMode =
  | 'terpopuler'
  | 'tanggal-upload'
  | 'tanggal-kejadian'
  | 'tahun';

export type VideoOrientation = 'landscape' | 'portrait' | 'square';

export type HorizontalFullscreenBehavior =
  | 'auto-rotate'
  | 'auto-rotate-ccw'
  | 'keep-portrait';

export interface UserPlaybackPreferences {
  horizontalFullscreenMode: HorizontalFullscreenBehavior;
}

export type VideoIssueReason =
  | 'tidak-dapat-diputar'
  | 'video-rusak'
  | 'audio-bermasalah'
  | 'tautan-hilang'
  | 'lainnya';

export interface VideoIssueReport {
  id: string;
  reason: VideoIssueReason;
  details: string;
  reporterName: string;
  timestampSec?: number;
  createdAt: string;
  status: 'tercatat' | 'ditinjau';
}

export type VideoSourceProvider =
  | 'local'
  | 'direct'
  | 'doodstream'
  | 'filemoon'
  | 'vidara'
  | 'streamtape';

export type VideoSourcePlaybackType = 'native' | 'iframe';

export interface VideoSourceMirror {
  id: string;
  provider: VideoSourceProvider;
  label: string;
  playbackType: VideoSourcePlaybackType;
  url: string;
  fileCode?: string;
  qualityLabel?: string;
  addedBy?: string;
  addedAt: string;
}

export interface ProviderIntegrationsStatus {
  doodstreamConfigured: boolean;
  filemoonConfigured: boolean;
  vidaraConfigured: boolean;
  streamtapeConfigured: boolean;
}

export interface VideoItem {
  id: string;
  externalId?: string;
  title: string;
  description: string;
  channelId: string;
  /** Default / master archival still image */
  thumbnailUrl: string;
  /** Optional custom thumbnail uploaded for catalog cards & lists (never overrides video-page frame) */
  customThumbnailUrl?: string;
  /** Timestamp (in seconds) within the video selected as the video-page frame thumbnail */
  videoFrameTimeSec?: number;
  /** Optional extracted raster data URL of the selected video frame */
  videoFrameThumbnailUrl?: string;
  /** 16-bucket replay/popularity histogram across video duration for popular-segment hover previews */
  replayHeatmap?: number[];
  /** Broken / unplayable video issue reports submitted by users */
  reports?: VideoIssueReport[];
  /** Optional real playable video URL (uploaded or local blob) */
  videoUrl?: string;
  /** Hybrid multi-source playback mirrors (direct MP4/R2/CDN, DoodStream, Filemoon) */
  sources?: VideoSourceMirror[];
  /** Video frame orientation for vertical/horizontal playback & smart mobile fullscreen */
  orientation?: VideoOrientation;
  /** Optional width/height ratio (e.g. 16/9 = 1.778, 9/16 = 0.5625) */
  aspectRatio?: number;
  /** Technical file specification & perceptual fingerprint for near-duplicate detection */
  technical?: VideoTechnicalSpec;
  /** If resolved as a duplicate copy, points to the master archival video ID */
  archivedDuplicateOf?: string | null;
  /** Archival accession code for catalog clarity */
  accessionCode: string;
  durationSec: number;
  avgWatchSec: number;
  views: number;
  recentMomentum: number;
  likes: number;
  dislikes: number;
  uploadedAt: string;
  metadata: VideoMetadata;
  faces: FaceDetection[];
  timestamps: TimestampChapter[];
  comments: CommentItem[];
}

export interface Collection {
  id: string;
  name: string;
  description: string;
  videoIds: string[];
  createdAt: string;
}

export interface UserInteractionState {
  reactions: Record<string, 'like' | 'dislike'>;
  followedChannelIds: string[];
  followedPersonIds?: string[];
  watchHistorySec: Record<string, number>;
  savedVideoIds: string[];
}

export interface TimestampTemplate {
  category: string;
  stages: Array<{
    stageType: string;
    title: string;
    relativePosition: number;
  }>;
  learnedFromCount: number;
}

export interface SyncWebhookTarget {
  id: string;
  name: string;
  url: string;
  events: string[];
  createdAt: string;
  lastStatus: 'siap' | 'terkirim' | 'gagal';
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  direction: 'ekspor' | 'impor' | 'webhook';
  platform: string;
  recordsAffected: number;
  status: 'berhasil' | 'gagal';
  summary: string;
}

export interface SemanticSearchHit {
  videoId: string;
  score: number;
  reason: string;
  matchedFacets: string[];
  /** Indicates whether the hit matched via hybrid (semantic + keyword), exact keyword, or semantic vector similarity */
  matchType?: 'hybrid' | 'exact' | 'semantic';
  /** Normalized embedding cosine similarity [0..1] when vector search was active */
  semanticScore?: number;
  /** Normalized keyword relevance score [0..1] */
  keywordScore?: number;
  /** Additional ranking boost applied for exact keyword / phrase / code / alias matches */
  exactBoost?: number;
}

export type UserRole = 'viewer' | 'contributor' | 'admin';

export interface AuthSessionUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
}

export interface StoredUserAccount {
  id: string;
  username: string;
  name: string;
  role: 'contributor';
  passwordHash: string;
  createdAt: string;
}

export interface PublicContributorAccount {
  id: string;
  username: string;
  name: string;
  role: 'contributor';
  createdAt: string;
}

export interface StoredSessionRecord {
  tokenHash: string;
  userId: string;
  username: string;
  name: string;
  role: UserRole;
  expiresAt: string;
  createdAt: string;
}

export interface ArchiveAuthStore {
  /** One-time claimed scrypt hash when ADMIN_PASSCODE env var is not configured */
  adminCredentialHash?: string;
  adminClaimedAt?: string;
  contributors: StoredUserAccount[];
  /** Hashed persistent sessions used when running in isolated file-store mode (never sent to clients) */
  sessions?: StoredSessionRecord[];
}

export interface AuthStatusResponse {
  user: AuthSessionUser;
  adminSetupRequired: boolean;
  adminEnvConfigured: boolean;
  contributorCount: number;
}

export interface ArchiveState {
  videos: VideoItem[];
  channels: Channel[];
  people: PersonProfile[];
  faceModel?: FaceModelState;
  collections: Collection[];
  interactions: UserInteractionState;
  userPreferences?: UserPlaybackPreferences;
  dismissedDuplicatePairs?: string[];
  webhooks: SyncWebhookTarget[];
  syncLogs: SyncLogEntry[];
  /** Server-persisted authentication records (never serialized to client responses) */
  authStore?: ArchiveAuthStore;
  lastUpdated: string;
}
