import type {
  ArchiveState,
  AuthSessionUser,
  AuthStatusResponse,
  Channel,
  Collection,
  CommentItem,
  DuplicateScanReport,
  FaceDetection,
  FaceEvaluationReport,
  FaceModelState,
  FaceTrainingEvent,
  PersonProfile,
  ProviderIntegrationsStatus,
  PublicContributorAccount,
  ReactionType,
  SemanticSearchHit,
  SyncLogEntry,
  SyncWebhookTarget,
  TimestampChapter,
  TimestampTemplate,
  UserInteractionState,
  UserPlaybackPreferences,
  VideoIssueReason,
  VideoIssueReport,
  VideoItem,
  VideoOrientation,
  VideoSourceMirror,
  VideoSourceProvider,
} from '../types/archive';
import { getFirebaseIdToken, logOutFirebase } from './firebase';

export interface BootstrapResponse extends ArchiveState {
  timestampTemplates: TimestampTemplate[];
  auth: AuthStatusResponse;
  providerStatus?: ProviderIntegrationsStatus;
}

export interface AuthActionResponse {
  token: string;
  user: AuthSessionUser;
  auth: AuthStatusResponse;
}

// Session token is held strictly in JS memory (never persisted to localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token && token.trim() ? token.trim() : null;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export async function requestJson<T>(
  url: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? (url.startsWith('/api/ai/') ? 45000 : 15000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const { timeoutMs: _ignored, ...fetchOptions } = options ?? {};
    const resolvedToken = inMemoryAuthToken || (await getFirebaseIdToken());
    const authHeaders: Record<string, string> = resolvedToken
      ? { Authorization: `Bearer ${resolvedToken}` }
      : {};
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'include',
      ...fetchOptions,
      signal: fetchOptions.signal ?? controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'BalaiPelestarian',
        ...authHeaders,
        ...(fetchOptions.headers ?? {}),
      },
    });
    let data: Record<string, unknown> | null = null;
    let jsonParseFailed = false;
    try {
      const parsed = await res.json();
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      } else {
        jsonParseFailed = true;
      }
    } catch {
      jsonParseFailed = true;
    }

    if (!res.ok) {
      const err = new Error(
        (typeof data?.error === 'string' && data.error) || `Permintaan gagal (${res.status})`
      ) as Error & {
        fallbackHits?: SemanticSearchHit[];
        status?: number;
      };
      err.status = res.status;
      if (Array.isArray(data?.fallbackHits)) {
        err.fallbackHits = data.fallbackHits as SemanticSearchHit[];
      }
      throw err;
    }

    if (jsonParseFailed || !data) {
      throw new Error(
        'Respons server tidak valid (bukan JSON). Muat ulang halaman atau coba kembali.'
      );
    }

    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Permintaan melewati batas waktu tunggu. Silakan coba kembali.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Koneksi ke server terputus. Silakan coba kembali.');
  } finally {
    clearTimeout(timer);
  }
}

export const archiveApi = {
  bootstrap: () => requestJson<BootstrapResponse>('/api/bootstrap'),

  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),

  registerContributor: async (payload: { name: string; username: string; password: string }) => {
    const res = await requestJson<AuthActionResponse>('/api/auth/register-contributor', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res;
  },

  loginContributor: async (payload: { username: string; password: string }) => {
    const res = await requestJson<AuthActionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res;
  },

  setupAdmin: async (payload: { name?: string; password: string }) => {
    const res = await requestJson<AuthActionResponse>('/api/auth/admin-setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res;
  },

  loginAdmin: async (payload: { password: string }) => {
    const res = await requestJson<AuthActionResponse>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res;
  },

  syncFirebaseAuth: async (idToken?: string) => {
    const token = idToken ?? (await getFirebaseIdToken());
    if (!token) {
      throw new Error('Sesi Google tidak ditemukan. Silakan masuk kembali dengan Google.');
    }
    setAuthToken(null);
    return requestJson<{ user: AuthSessionUser; auth: AuthStatusResponse }>(
      '/api/auth/firebase-sync',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
  },

  logout: async () => {
    setAuthToken(null);
    try {
      await logOutFirebase();
    } catch {
      // Ignore when no Firebase Auth session is active
    }
    return requestJson<{ user: AuthSessionUser; auth: AuthStatusResponse }>('/api/auth/logout', {
      method: 'POST',
    });
  },

  getAdminUsers: () =>
    requestJson<{ contributors: PublicContributorAccount[] }>('/api/admin/users'),

  getPreferences: () =>
    requestJson<{ userPreferences: UserPlaybackPreferences }>('/api/preferences'),

  updatePreferences: (payload: UserPlaybackPreferences) =>
    requestJson<{ userPreferences: UserPlaybackPreferences }>('/api/preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  uploadMediaFile: async (file: File) => {
    const headers: Record<string, string> = {
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': file.name,
      'X-Requested-With': 'BalaiPelestarian',
    };
    const resolvedToken = inMemoryAuthToken || (await getFirebaseIdToken());
    if (resolvedToken) {
      headers.Authorization = `Bearer ${resolvedToken}`;
    }
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Gagal mengunggah berkas video (${res.status})`);
    }
    return data as { videoUrl: string; fileName: string; sizeBytes: number };
  },

  uploadVideo: (payload: {
    title: string;
    description: string;
    channelId: string;
    region: string;
    province: string;
    eventYear: number;
    eventDate?: string;
    durationSec: number;
    thumbnailUrl?: string;
    videoUrl?: string;
    sources?: Array<{
      provider: Exclude<VideoSourceProvider, 'local'>;
      url: string;
      label?: string;
      qualityLabel?: string;
    }>;
    customThumbnailUrl?: string;
    videoFrameTimeSec?: number;
    videoFrameThumbnailUrl?: string;
    orientation?: VideoOrientation;
    aspectRatio?: number;
    fileName?: string;
    fileExtension?: string;
    width?: number;
    height?: number;
    cropPercent?: number;
    hasWatermark?: boolean;
    watermarkLabel?: string;
    sceneDetails: string[];
    environment: string[];
    clothingColors: string[];
    aiCategories: string[];
    communityCategories: string[];
    faces: Array<{ personName?: string; role?: string; firstSeenSec?: number }>;
    timestamps: Array<{ timeSec: number; title: string; stageType: string; source: 'manual' | 'ai-learned' }>;
  }) =>
    requestJson<{
      video: VideoItem;
      people: PersonProfile[];
      timestampTemplates: TimestampTemplate[];
    }>('/api/videos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reactVideo: (videoId: string, reaction: ReactionType) =>
    requestJson<{ video: VideoItem; interactions: UserInteractionState }>(
      `/api/videos/${encodeURIComponent(videoId)}/react`,
      { method: 'POST', body: JSON.stringify({ reaction }) }
    ),

  recordWatch: (videoId: string, watchedSec: number) =>
    requestJson<{ video: VideoItem; interactions: UserInteractionState }>(
      `/api/videos/${encodeURIComponent(videoId)}/watch`,
      { method: 'POST', body: JSON.stringify({ watchedSec }) }
    ),

  updateVideoThumbnailFrame: (
    videoId: string,
    payload: {
      videoFrameTimeSec?: number;
      videoFrameThumbnailUrl?: string | null;
      customThumbnailUrl?: string | null;
    }
  ) =>
    requestJson<{ video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/thumbnail-frame`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  reportVideoIssue: (
    videoId: string,
    payload: {
      reason: VideoIssueReason;
      details?: string;
      reporterName?: string;
      timestampSec?: number;
    }
  ) =>
    requestJson<{ report: VideoIssueReport; video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/reports`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getVideoDownloadUrl: (videoId: string) =>
    `/api/videos/${encodeURIComponent(videoId)}/download`,

  getProviderStatus: () =>
    requestJson<{ providerStatus: ProviderIntegrationsStatus }>('/api/providers/status'),

  getVideoSources: (videoId: string) =>
    requestJson<{ videoId: string; videoUrl: string | null; sources: VideoSourceMirror[] }>(
      `/api/videos/${encodeURIComponent(videoId)}/sources`
    ),

  addVideoSource: (
    videoId: string,
    payload: {
      provider: Exclude<VideoSourceProvider, 'local'>;
      input: string;
      label?: string;
      qualityLabel?: string;
    }
  ) =>
    requestJson<{ source: VideoSourceMirror; video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/sources`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteVideoSource: (videoId: string, sourceId: string) =>
    requestJson<{ video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/sources/${encodeURIComponent(sourceId)}`,
      { method: 'DELETE' }
    ),

  pushVideoSource: (
    videoId: string,
    payload: {
      provider: 'doodstream' | 'filemoon' | 'vidara' | 'streamtape';
      label?: string;
      qualityLabel?: string;
    }
  ) =>
    requestJson<{ source: VideoSourceMirror; video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/sources/push`,
      { method: 'POST', timeoutMs: 120000, body: JSON.stringify(payload) }
    ),

  addComment: (videoId: string, payload: { author: string; text: string; timestampRefSec?: number }) =>
    requestJson<{ comment: CommentItem; video: VideoItem }>(
      `/api/videos/${encodeURIComponent(videoId)}/comments`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  addTimestamps: (
    videoId: string,
    chapters: Array<{
      timeSec: number;
      title: string;
      stageType: string;
      description?: string;
      source?: 'manual' | 'ai-learned';
      contributor?: string;
    }>
  ) =>
    requestJson<{ video: VideoItem; timestampTemplates: TimestampTemplate[] }>(
      `/api/videos/${encodeURIComponent(videoId)}/timestamps`,
      { method: 'POST', body: JSON.stringify({ chapters }) }
    ),

  labelFace: (
    videoId: string,
    faceId: string,
    payload: { personName: string; role: string; additionalTraits?: string[] }
  ) =>
    requestJson<{
      video: VideoItem;
      videos: VideoItem[];
      people: PersonProfile[];
      faceModel: FaceModelState;
      event: FaceTrainingEvent;
    }>(`/api/videos/${encodeURIComponent(videoId)}/faces/${encodeURIComponent(faceId)}/label`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rejectFaceSuggestion: (videoId: string, faceId: string, rejectedPersonId: string) =>
    requestJson<{
      video: VideoItem;
      videos: VideoItem[];
      people: PersonProfile[];
      faceModel: FaceModelState;
      event: FaceTrainingEvent;
    }>(`/api/videos/${encodeURIComponent(videoId)}/faces/${encodeURIComponent(faceId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ rejectedPersonId }),
    }),

  addFaceMarker: (
    videoId: string,
    payload: {
      personName: string;
      role: string;
      firstSeenSec: number;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      additionalTraits?: string[];
    }
  ) =>
    requestJson<{
      video: VideoItem;
      videos: VideoItem[];
      people: PersonProfile[];
      faceModel: FaceModelState;
      event: FaceTrainingEvent;
    }>(`/api/videos/${encodeURIComponent(videoId)}/faces`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retrainFaceModel: () =>
    requestJson<{
      videos: VideoItem[];
      people: PersonProfile[];
      faceModel: FaceModelState;
      event: FaceTrainingEvent;
    }>('/api/face-model/retrain', { method: 'POST' }),

  evaluateFaceModel: (threshold?: number) => {
    const qs = threshold !== undefined ? `?threshold=${encodeURIComponent(String(threshold))}` : '';
    return requestJson<{ report: FaceEvaluationReport }>(`/api/face-model/evaluate${qs}`);
  },

  detectFacesVision: (
    videoId: string,
    payload?: {
      imageBase64?: string;
      mimeType?: string;
      firstSeenSec?: number;
    }
  ) =>
    requestJson<{
      video: VideoItem;
      videos: VideoItem[];
      people: PersonProfile[];
      faceModel: FaceModelState;
      source: 'uploaded-frame' | 'archive-still';
      detectedCount: number;
      addedCount: number;
      skippedDuplicateCount: number;
      detections: FaceDetection[];
    }>(`/api/videos/${encodeURIComponent(videoId)}/faces/detect-vision`, {
      method: 'POST',
      timeoutMs: 45000,
      body: JSON.stringify(payload ?? {}),
    }),

  updateTags: (
    videoId: string,
    payload: {
      sceneDetails?: string[];
      environment?: string[];
      clothingColors?: string[];
      communityCategories?: string[];
      aiCategories?: string[];
    }
  ) =>
    requestJson<{ video: VideoItem }>(`/api/videos/${encodeURIComponent(videoId)}/tags`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  toggleFollowChannel: (channelId: string) =>
    requestJson<{ channel: Channel; interactions: UserInteractionState }>(
      `/api/channels/${encodeURIComponent(channelId)}/follow`,
      { method: 'POST' }
    ),

  toggleFollowPerson: (personId: string) =>
    requestJson<{
      person: PersonProfile;
      people: PersonProfile[];
      interactions: UserInteractionState;
    }>(`/api/people/${encodeURIComponent(personId)}/follow`, { method: 'POST' }),

  updatePersonProfile: (
    personId: string,
    payload: {
      bio?: string;
      activeEra?: string;
      role?: string;
      aliases?: string[];
      addAlias?: string;
      removeAlias?: string;
    }
  ) =>
    requestJson<{ person: PersonProfile; people: PersonProfile[] }>(
      `/api/people/${encodeURIComponent(personId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  getDuplicates: () =>
    requestJson<{ report: DuplicateScanReport; dismissedDuplicatePairs: string[] }>(
      '/api/duplicates'
    ),

  resolveDuplicate: (payload: {
    keepVideoId: string;
    archiveVideoId: string;
    mergeMetadata?: boolean;
  }) =>
    requestJson<{
      keepVideo: VideoItem;
      archivedVideo: VideoItem;
      videos: VideoItem[];
      collections: Collection[];
      interactions: UserInteractionState;
      report: DuplicateScanReport;
    }>('/api/duplicates/resolve', { method: 'POST', body: JSON.stringify(payload) }),

  dismissDuplicate: (payload: { pairKey: string }) =>
    requestJson<{ dismissedDuplicatePairs: string[]; report: DuplicateScanReport }>(
      '/api/duplicates/dismiss',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  restoreDuplicate: (videoId: string) =>
    requestJson<{ video: VideoItem; videos: VideoItem[]; report: DuplicateScanReport }>(
      '/api/duplicates/restore',
      { method: 'POST', body: JSON.stringify({ videoId }) }
    ),

  createCollection: (payload: { name: string; description: string }) =>
    requestJson<{ collection: Collection; collections: Collection[] }>('/api/collections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleVideoInCollection: (collectionId: string, videoId: string) =>
    requestJson<{ collections: Collection[]; interactions: UserInteractionState }>(
      `/api/collections/${encodeURIComponent(collectionId)}/toggle`,
      { method: 'POST', body: JSON.stringify({ videoId }) }
    ),

  analyzeMetadataAi: (payload: {
    title: string;
    description: string;
    region: string;
    eventYear: number;
  }) =>
    requestJson<{
      aiCategories: string[];
      sceneDetails: string[];
      environment: string[];
      clothingColors: string[];
    }>('/api/ai/analyze-metadata', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  suggestTimestampsAi: (payload: {
    title: string;
    description: string;
    durationSec: number;
    categories: string[];
  }) =>
    requestJson<{ chapters: TimestampChapter[]; learnedTemplateCount: number }>(
      '/api/ai/suggest-timestamps',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  semanticSearchAi: (query: string) =>
    requestJson<{
      query: string;
      mode: string;
      embeddingModel?: string;
      hits: SemanticSearchHit[];
    }>('/api/ai/semantic-search', { method: 'POST', body: JSON.stringify({ query }) }),

  hybridSearch: (query: string) =>
    requestJson<{
      query: string;
      mode: string;
      embeddingModel?: string;
      hits: SemanticSearchHit[];
    }>('/api/search/hybrid', { method: 'POST', body: JSON.stringify({ query }) }),

  exportSyncCatalog: (params?: { region?: string; year?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.region) qs.set('region', params.region);
    if (params?.year) qs.set('year', params.year);
    if (params?.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<Record<string, unknown>>(`/api/v1/sync/catalog${suffix}`);
  },

  pushSyncRecords: (payload: { platform: string; videos: unknown[] }) =>
    requestJson<{
      created: number;
      updated: number;
      log: SyncLogEntry;
      videos: VideoItem[];
      syncLogs: SyncLogEntry[];
    }>('/api/v1/sync/push', { method: 'POST', body: JSON.stringify(payload) }),

  addWebhook: (payload: { name: string; url: string; events: string[] }) =>
    requestJson<{
      webhook: SyncWebhookTarget;
      webhooks: SyncWebhookTarget[];
      syncLogs: SyncLogEntry[];
    }>('/api/v1/sync/webhooks', { method: 'POST', body: JSON.stringify(payload) }),

  deleteWebhook: (id: string) =>
    requestJson<{ webhooks: SyncWebhookTarget[] }>(
      `/api/v1/sync/webhooks/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
