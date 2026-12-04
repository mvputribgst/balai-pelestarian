import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { createSeedArchiveState } from '../data/seedData.ts';
import {
  buildTimestampTemplates,
  draftTimestampsFromTemplates,
  learnFromFaceLabel,
} from '../lib/recommendation.ts';
import {
  buildVideoSearchDocument,
  cosineSimilarity,
  rankHybridSearchResults,
} from '../lib/hybridSearch.ts';
import {
  computeBoxIoU,
  computeModelMetrics,
  deriveEmbeddingFromTraits,
  ensurePersonPrototype,
  evaluateFaceRecognitionModel,
  inferUnlabeledFacesAcrossArchive,
  normalizeVisionBox,
  predictFaceIdentities,
  rejectFaceSuggestion,
  retrainArchiveFaceModel,
  trainFaceRecognitionFromLabel,
} from '../lib/faceTraining.ts';
import {
  isSafeExternalUrl,
  isSafeMediaSrc,
  sanitizeStringList,
  sanitizeText,
} from '../lib/validation.ts';
import {
  detectDuplicateVideos,
  makeDuplicatePairKey,
} from '../lib/duplicateDetection.ts';
import {
  isValidHorizontalBehavior,
  sanitizePlaybackPreferences,
} from '../lib/videoFullscreen.ts';
import {
  clampFrameTimeSec,
  isSafeImageDataUrl,
  isValidIssueReason,
  recordSegmentHeat,
  sanitizeDownloadFilename,
} from '../lib/videoPreview.ts';
import {
  constantTimeCompare,
  createSessionSecret,
  extractBearerToken,
  hashPassword,
  normalizeUsername,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './auth.ts';
import type {
  ArchiveState,
  AuthSessionUser,
  AuthStatusResponse,
  SyncLogEntry,
  TimestampChapter,
  UserRole,
  VideoIssueReport,
  VideoItem,
  VideoOrientation,
} from '../types/archive.ts';

interface AuthenticatedRequest extends Request {
  auth?: AuthSessionUser;
}

const GUEST_VIEWER: AuthSessionUser = {
  id: 'guest-viewer',
  username: 'penonton',
  name: 'Penonton',
  role: 'viewer',
};

export interface CreateArchiveAppOptions {
  storePath?: string;
  getAiClient?: () => GoogleGenAI;
  /** Optional override for process.env.ADMIN_PASSCODE (primarily for tests) */
  adminPasscode?: string;
}

export interface ArchiveAppHandle {
  app: Express;
  getStore: () => ArchiveState;
  storePath: string;
}

function hydrateFaceModel(state: ArchiveState): ArchiveState {
  const safePeople = Array.isArray(state.people) ? state.people : [];
  const safeVideos = Array.isArray(state.videos) ? state.videos : [];
  const normalizedPeople = safePeople.map((p) => {
    const withProto = ensurePersonPrototype(p);
    return {
      ...withProto,
      aliases: Array.isArray(withProto.aliases) ? withProto.aliases : [],
      followersCount:
        typeof withProto.followersCount === 'number' && Number.isFinite(withProto.followersCount)
          ? Math.max(0, withProto.followersCount)
          : 0,
    };
  });
  const { updatedVideos } = inferUnlabeledFacesAcrossArchive(safeVideos, normalizedPeople);
  const faceModel = computeModelMetrics(updatedVideos, normalizedPeople, state.faceModel);
  const baseInteractions = state.interactions ?? {
    reactions: {},
    followedChannelIds: [],
    followedPersonIds: [],
    watchHistorySec: {},
    savedVideoIds: [],
  };
  return {
    ...state,
    videos: updatedVideos,
    people: normalizedPeople,
    faceModel,
    collections: Array.isArray(state.collections) ? state.collections : [],
    webhooks: Array.isArray(state.webhooks) ? state.webhooks : [],
    syncLogs: Array.isArray(state.syncLogs) ? state.syncLogs : [],
    interactions: {
      ...baseInteractions,
      followedChannelIds: Array.isArray(baseInteractions.followedChannelIds)
        ? baseInteractions.followedChannelIds
        : [],
      followedPersonIds: Array.isArray(baseInteractions.followedPersonIds)
        ? baseInteractions.followedPersonIds
        : [],
      savedVideoIds: Array.isArray(baseInteractions.savedVideoIds)
        ? baseInteractions.savedVideoIds
        : [],
      reactions: baseInteractions.reactions ?? {},
      watchHistorySec: baseInteractions.watchHistorySec ?? {},
    },
    dismissedDuplicatePairs: Array.isArray(state.dismissedDuplicatePairs)
      ? state.dismissedDuplicatePairs
      : [],
    authStore: {
      adminCredentialHash:
        typeof state.authStore?.adminCredentialHash === 'string' &&
        state.authStore.adminCredentialHash.startsWith('scrypt$')
          ? state.authStore.adminCredentialHash
          : undefined,
      adminClaimedAt:
        typeof state.authStore?.adminClaimedAt === 'string'
          ? state.authStore.adminClaimedAt
          : undefined,
      contributors: Array.isArray(state.authStore?.contributors)
        ? state.authStore.contributors.filter(
            (u) =>
              u &&
              typeof u.id === 'string' &&
              typeof u.username === 'string' &&
              typeof u.name === 'string' &&
              typeof u.passwordHash === 'string'
          )
        : [],
    },
    userPreferences: sanitizePlaybackPreferences(state.userPreferences),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function defaultGetGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function syncSavedVideoIds(state: ArchiveState): void {
  const allSaved = new Set<string>();
  for (const col of state.collections) {
    for (const vid of col.videoIds) {
      allSaved.add(vid);
    }
  }
  state.interactions.savedVideoIds = Array.from(allSaved);
}

export function createArchiveApp(options: CreateArchiveAppOptions = {}): ArchiveAppHandle {
  const defaultDir = path.resolve(process.cwd(), 'data');
  const resolvedStorePath = path.resolve(options.storePath ?? path.join(defaultDir, 'archive.json'));
  const storeDir = path.dirname(resolvedStorePath);

  if (!resolvedStorePath.startsWith(storeDir + path.sep)) {
    throw new Error('Invalid storage path boundary');
  }

  const getAiClient = options.getAiClient ?? defaultGetGeminiClient;
  const startedAt = Date.now();
  const videoEmbeddingCache = new Map<string, { hash: string; values: number[] }>();

  const saveStore = (state: ArchiveState): void => {
    if (!fs.existsSync(storeDir)) {
      fs.mkdirSync(storeDir, { recursive: true });
    }
    state.lastUpdated = new Date().toISOString();
    const tempPath = `${resolvedStorePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tempPath, resolvedStorePath);
  };

  const loadStore = (): ArchiveState => {
    try {
      if (fs.existsSync(resolvedStorePath)) {
        const raw = fs.readFileSync(resolvedStorePath, 'utf-8');
        const parsed = JSON.parse(raw) as ArchiveState;
        if (
          parsed &&
          Array.isArray(parsed.videos) &&
          Array.isArray(parsed.channels) &&
          parsed.channels.length > 0
        ) {
          return hydrateFaceModel(parsed);
        }
        throw new Error('Struktur berkas arsip tidak lengkap.');
      }
    } catch (err) {
      console.error('Gagal membaca arsip tersimpan, memulihkan dari data awal:', err);
      if (fs.existsSync(resolvedStorePath)) {
        try {
          const backupPath = `${resolvedStorePath}.corrupt.${Date.now()}`;
          fs.renameSync(resolvedStorePath, backupPath);
        } catch {
          // Ignore backup failure
        }
      }
    }
    const seed = hydrateFaceModel(createSeedArchiveState());
    saveStore(seed);
    return seed;
  };

  const store: ArchiveState = loadStore();
  if (!store.authStore) {
    store.authStore = { contributors: [] };
  }
  const sessionSecret = createSessionSecret();
  const getConfiguredAdminPasscode = (): string => {
    const raw =
      options.adminPasscode !== undefined ? options.adminPasscode : process.env.ADMIN_PASSCODE;
    return typeof raw === 'string' ? raw.trim() : '';
  };

  const buildAuthStatus = (user: AuthSessionUser): AuthStatusResponse => {
    const adminEnvConfigured = getConfiguredAdminPasscode().length > 0;
    const hasClaimedHash = Boolean(store.authStore?.adminCredentialHash);
    return {
      user,
      adminSetupRequired: !adminEnvConfigured && !hasClaimedHash,
      adminEnvConfigured,
      contributorCount: store.authStore?.contributors.length ?? 0,
    };
  };

  const getReqAuth = (req: Request): AuthSessionUser =>
    (req as AuthenticatedRequest).auth ?? GUEST_VIEWER;

  const requireRole =
    (...allowedRoles: UserRole[]) =>
    (req: Request, res: Response, next: NextFunction): void => {
      const user = getReqAuth(req);
      if (allowedRoles.includes(user.role)) {
        next();
        return;
      }
      const needsAdminOnly = allowedRoles.length === 1 && allowedRoles[0] === 'admin';
      res.status(403).json({
        error: needsAdminOnly
          ? 'Akses ditolak: fitur ini khusus Admin Kurator. Silakan masuk sebagai Admin.'
          : 'Akses ditolak: fitur ini khusus Kontributor Arsip atau Admin Kurator. Silakan masuk untuk berkontribusi.',
        requiredRoles: allowedRoles,
        currentRole: user.role,
      });
    };

  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Malformed JSON body guard
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Format payload JSON tidak valid.' });
      return;
    }
    next(err);
  });

  // Attach verified session identity (defaults safely to guest viewer)
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    const verified = token ? verifySessionToken(token, sessionSecret) : null;
    (req as AuthenticatedRequest).auth = verified ?? GUEST_VIEWER;
    next();
  });

  // ==================== AUTHENTICATION & ROLE ACCESS ====================

  app.get('/api/auth/status', (req, res) => {
    res.json(buildAuthStatus(getReqAuth(req)));
  });

  app.post('/api/auth/register-contributor', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const name = sanitizeText(body.name, 80);
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';

    if (name.length < 2) {
      res.status(400).json({ error: 'Nama tampilan kontributor minimal 2 karakter.' });
      return;
    }
    if (username.length < 3) {
      res.status(400).json({
        error: 'Nama pengguna kontributor minimal 3 karakter (huruf, angka, titik, atau strip).',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Kata sandi harus terdiri dari 8 sampai 128 karakter.' });
      return;
    }

    const authStore = store.authStore ?? (store.authStore = { contributors: [] });
    if (authStore.contributors.some((c) => c.username === username)) {
      res.status(409).json({
        error: 'Nama pengguna tersebut sudah terdaftar. Silakan masuk atau pilih nama pengguna lain.',
      });
      return;
    }

    const newAccount = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      username,
      name,
      role: 'contributor' as const,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    authStore.contributors.push(newAccount);
    saveStore(store);

    const sessionUser: AuthSessionUser = {
      id: newAccount.id,
      username: newAccount.username,
      name: newAccount.name,
      role: 'contributor',
    };
    const token = signSessionToken(sessionUser, sessionSecret);
    res.status(201).json({
      token,
      user: sessionUser,
      auth: buildAuthStatus(sessionUser),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Nama pengguna dan kata sandi wajib diisi.' });
      return;
    }

    const authStore = store.authStore ?? (store.authStore = { contributors: [] });
    const account = authStore.contributors.find((c) => c.username === username);
    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Nama pengguna atau kata sandi kontributor tidak sesuai.' });
      return;
    }

    const sessionUser: AuthSessionUser = {
      id: account.id,
      username: account.username,
      name: account.name,
      role: 'contributor',
    };
    const token = signSessionToken(sessionUser, sessionSecret);
    res.json({
      token,
      user: sessionUser,
      auth: buildAuthStatus(sessionUser),
    });
  });

  // One-time first-run Admin Kurator password claim (locks immediately after first claim or if ADMIN_PASSCODE is set)
  app.post('/api/auth/admin-setup', (req, res) => {
    const configured = getConfiguredAdminPasscode();
    const authStore = store.authStore ?? (store.authStore = { contributors: [] });
    if (configured.length > 0 || authStore.adminCredentialHash) {
      res.status(409).json({
        error: 'Kata sandi Admin Kurator sudah ditetapkan. Gunakan formulir masuk Admin.',
      });
      return;
    }

    const body = isPlainObject(req.body) ? req.body : {};
    const password = typeof body.password === 'string' ? body.password : '';
    const adminName = sanitizeText(body.name, 80) || 'Admin Kurator';

    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Kata sandi Admin Kurator minimal 8 karakter dan maksimal 128 karakter.',
      });
      return;
    }

    authStore.adminCredentialHash = hashPassword(password);
    authStore.adminClaimedAt = new Date().toISOString();
    saveStore(store);

    const sessionUser: AuthSessionUser = {
      id: 'admin-curator',
      username: 'admin',
      name: adminName,
      role: 'admin',
    };
    const token = signSessionToken(sessionUser, sessionSecret);
    res.status(201).json({
      token,
      user: sessionUser,
      auth: buildAuthStatus(sessionUser),
    });
  });

  app.post('/api/auth/admin-login', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Kata sandi Admin Kurator wajib diisi.' });
      return;
    }

    const configured = getConfiguredAdminPasscode();
    const authStore = store.authStore ?? (store.authStore = { contributors: [] });

    if (configured.length > 0) {
      if (!constantTimeCompare(password, configured)) {
        res.status(401).json({ error: 'Kata sandi Admin Kurator tidak sesuai.' });
        return;
      }
    } else if (authStore.adminCredentialHash) {
      if (!verifyPassword(password, authStore.adminCredentialHash)) {
        res.status(401).json({ error: 'Kata sandi Admin Kurator tidak sesuai.' });
        return;
      }
    } else {
      res.status(409).json({
        error: 'Kata sandi Admin Kurator belum ditetapkan. Selesaikan klaim Admin pertama terlebih dahulu.',
      });
      return;
    }

    const sessionUser: AuthSessionUser = {
      id: 'admin-curator',
      username: 'admin',
      name: 'Admin Kurator',
      role: 'admin',
    };
    const token = signSessionToken(sessionUser, sessionSecret);
    res.json({
      token,
      user: sessionUser,
      auth: buildAuthStatus(sessionUser),
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({
      user: GUEST_VIEWER,
      auth: buildAuthStatus(GUEST_VIEWER),
    });
  });

  app.get('/api/admin/users', requireRole('admin'), (_req, res) => {
    const contributors = (store.authStore?.contributors ?? []).map((c) => ({
      id: c.id,
      username: c.username,
      name: c.name,
      role: c.role,
      createdAt: c.createdAt,
    }));
    res.json({ contributors });
  });

  // Health & diagnostics endpoint
  app.get('/api/health', (_req, res) => {
    const faceModel = computeModelMetrics(store.videos, store.people, store.faceModel);
    res.json({
      status: 'ok',
      service: 'Balai Pelestarian',
      videosCount: store.videos.length,
      peopleCount: store.people.length,
      faceModelVersion: faceModel.version,
      estimatedAccuracy: faceModel.estimatedAccuracy,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  // Bootstrap archive state (strips private authStore & restricts admin-only arrays to admin role)
  app.get('/api/bootstrap', (req, res) => {
    const authUser = getReqAuth(req);
    const isAdmin = authUser.role === 'admin';
    const templates = buildTimestampTemplates(store.videos);
    const { authStore: _omittedAuthStore, ...publicArchive } = store;
    res.json({
      ...publicArchive,
      webhooks: isAdmin ? store.webhooks : [],
      syncLogs: isAdmin ? store.syncLogs : [],
      dismissedDuplicatePairs: isAdmin ? store.dismissedDuplicatePairs ?? [] : [],
      userPreferences: sanitizePlaybackPreferences(store.userPreferences),
      timestampTemplates: templates,
      auth: buildAuthStatus(authUser),
    });
  });

  // Get & update per-user playback preferences
  app.get('/api/preferences', (_req, res) => {
    res.json({
      userPreferences: sanitizePlaybackPreferences(store.userPreferences),
    });
  });

  app.patch('/api/preferences', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const mode = body.horizontalFullscreenMode;
    if (!isValidHorizontalBehavior(mode)) {
      res.status(400).json({
        error:
          'Pilihan perilaku layar penuh horizontal tidak valid. Gunakan "auto-rotate", "auto-rotate-ccw", atau "keep-portrait".',
      });
      return;
    }
    store.userPreferences = {
      ...sanitizePlaybackPreferences(store.userPreferences),
      horizontalFullscreenMode: mode,
    };
    saveStore(store);
    res.json({ userPreferences: store.userPreferences });
  });

  // Upload a new archival video with rich metadata (Contributor or Admin)
  app.post('/api/videos', requireRole('contributor', 'admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const title = sanitizeText(body.title, 160);
    const description = sanitizeText(body.description, 2000);
    const region = sanitizeText(body.region, 80);
    const province = sanitizeText(body.province, 80) || region;
    const channelId = sanitizeText(body.channelId, 64);
    const eventYear = Number(body.eventYear);
    const durationSec = Math.max(10, Math.min(36000, Number(body.durationSec) || 480));

    if (!title || !region || !Number.isInteger(eventYear) || eventYear < 1900 || eventYear > 2030) {
      res.status(400).json({
        error: 'Judul, lokasi wilayah, dan tahun kejadian (1900–2030) wajib diisi dengan benar.',
      });
      return;
    }

    const validChannel = store.channels.find((c) => c.id === channelId) ?? store.channels[0];
    const rawThumb = sanitizeText(body.thumbnailUrl, 300);
    const thumbnailUrl = isSafeMediaSrc(rawThumb) ? rawThumb : '';

    let customThumbnailUrl: string | undefined;
    if (typeof body.customThumbnailUrl === 'string' && body.customThumbnailUrl.trim()) {
      if (!isSafeImageDataUrl(body.customThumbnailUrl)) {
        res.status(400).json({
          error: 'Format thumbnail kustom tidak valid. Gunakan gambar JPEG, PNG, atau WebP.',
        });
        return;
      }
      customThumbnailUrl = body.customThumbnailUrl.trim();
    }

    let videoFrameThumbnailUrl: string | undefined;
    if (typeof body.videoFrameThumbnailUrl === 'string' && body.videoFrameThumbnailUrl.trim()) {
      if (!isSafeImageDataUrl(body.videoFrameThumbnailUrl)) {
        res.status(400).json({
          error: 'Format gambar frame video tidak valid.',
        });
        return;
      }
      videoFrameThumbnailUrl = body.videoFrameThumbnailUrl.trim();
    }

    const videoFrameTimeSec =
      body.videoFrameTimeSec !== undefined &&
      body.videoFrameTimeSec !== null &&
      Number.isFinite(Number(body.videoFrameTimeSec))
        ? clampFrameTimeSec(Number(body.videoFrameTimeSec), durationSec)
        : undefined;

    const sceneDetails = sanitizeStringList(body.sceneDetails, 10, 60);
    const environment = sanitizeStringList(body.environment, 10, 60);
    const clothingColors = sanitizeStringList(body.clothingColors, 10, 60);
    const aiCategories = sanitizeStringList(body.aiCategories, 8, 48);
    const communityCategories = sanitizeStringList(body.communityCategories, 8, 48);

    const rawFaces = Array.isArray(body.faces) ? body.faces.filter(isPlainObject).slice(0, 8) : [];
    const faces = rawFaces.map((f, idx) => {
      const personName = sanitizeText(f.personName, 80) || null;
      const role = sanitizeText(f.role, 80) || undefined;
      const traits = sanitizeStringList(f.traitSignature, 8, 40);
      const finalTraits = traits.length > 0 ? traits : [region.toLowerCase(), 'dokumentasi-baru'];
      const box = {
        x: Math.min(75, Math.max(10, 20 + idx * 22)),
        y: 28,
        width: 14,
        height: 22,
      };
      const baseFace = {
        id: `face-${Date.now()}-${idx}`,
        personId: null as string | null,
        personName,
        role,
        traitSignature: finalTraits,
        embedding: deriveEmbeddingFromTraits(finalTraits, region, box),
        box,
        firstSeenSec: Math.max(0, Math.min(durationSec, Math.floor(Number(f.firstSeenSec) || idx * 15))),
        confidence: personName ? 0.86 : 0.52,
        verifiedByCommunity: Boolean(personName),
        labelCount: personName ? 1 : 0,
      };
      if (personName) {
        const learned = learnFromFaceLabel(
          store.people,
          baseFace,
          personName,
          role || 'Tokoh dalam Video',
          region
        );
        store.people = learned.updatedPeople.map(ensurePersonPrototype);
        baseFace.personId = learned.targetPerson.id;
        baseFace.confidence = learned.targetPerson.accuracyScore;
      }
      return baseFace;
    });

    const rawTimestamps = Array.isArray(body.timestamps)
      ? body.timestamps.filter(isPlainObject).slice(0, 24)
      : [];
    const timestamps: TimestampChapter[] = rawTimestamps
      .map((t, idx) => {
        const tsTitle = sanitizeText(t.title, 120);
        const timeSec = Math.max(0, Math.min(durationSec, Math.floor(Number(t.timeSec) || 0)));
        if (!tsTitle) return null;
        return {
          id: `ts-${Date.now()}-${idx}`,
          timeSec,
          title: tsTitle,
          stageType: sanitizeText(t.stageType, 40) || 'bagian',
          description: sanitizeText(t.description, 240) || undefined,
          source: t.source === 'ai-learned' ? 'ai-learned' : 'manual',
          contributor: 'Pengunggah',
        };
      })
      .filter(Boolean) as TimestampChapter[];

    timestamps.sort((a, b) => a.timeSec - b.timeSec);

    const rawOrientation = body.orientation;
    const orientation: VideoOrientation =
      rawOrientation === 'portrait' || rawOrientation === 'square' || rawOrientation === 'landscape'
        ? rawOrientation
        : 'landscape';
    const rawAspectRatio = Number(body.aspectRatio);
    const aspectRatio =
      Number.isFinite(rawAspectRatio) && rawAspectRatio >= 0.3 && rawAspectRatio <= 3.5
        ? Number(rawAspectRatio.toFixed(4))
        : orientation === 'portrait'
        ? Number((9 / 16).toFixed(4))
        : orientation === 'square'
        ? 1
        : Number((16 / 9).toFixed(4));

    const rawEventDate = sanitizeText(body.eventDate, 16);
    const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEventDate) ? rawEventDate : undefined;

    const rawFileName = sanitizeText(body.fileName, 140);
    const rawExt = sanitizeText(body.fileExtension, 12).replace(/^\./, '').toLowerCase();
    const inferredExt =
      rawExt ||
      (rawFileName.includes('.') ? rawFileName.split('.').pop()?.toLowerCase() ?? 'mp4' : 'mp4');
    const cleanExt = /^[a-z0-9]{2,6}$/.test(inferredExt) ? inferredExt : 'mp4';
    const techWidth = Math.max(
      240,
      Math.min(
        7680,
        Math.round(Number(body.width) || (orientation === 'portrait' ? 1080 : 1920))
      )
    );
    const techHeight = Math.max(
      240,
      Math.min(
        7680,
        Math.round(Number(body.height) || (orientation === 'portrait' ? 1920 : 1080))
      )
    );
    const techBitrate = Math.max(
      400,
      Math.min(80000, Math.round(Number(body.bitrateKbps) || (techHeight >= 1080 ? 10500 : 3800)))
    );
    const techFileSizeMb = Math.max(
      5,
      Math.min(
        50000,
        Math.round(Number(body.fileSizeMb) || (durationSec * techBitrate) / 8192)
      )
    );
    const techCropPercent = Math.max(0, Math.min(50, Math.round(Number(body.cropPercent) || 0)));
    const techHasWatermark = Boolean(body.hasWatermark);
    const techWatermarkLabel = techHasWatermark
      ? sanitizeText(body.watermarkLabel, 100) || 'Watermark terdeteksi pada unggahan'
      : undefined;
    const rawFingerprint = sanitizeText(body.visualFingerprint, 32).toLowerCase();
    const visualFingerprint = /^[0-9a-f]{16}$/.test(rawFingerprint) ? rawFingerprint : '';

    const slugBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 36);

    const nextSeq = String(store.videos.length + 1).padStart(3, '0');
    const newVideo: VideoItem = {
      id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      externalId: `bp-ext-${eventYear}-${nextSeq}`,
      accessionCode: `BP.${eventYear}.${nextSeq}`,
      title,
      description:
        description || `Dokumentasi arsip dari ${region} (${eventYear}) di kanal ${validChannel.name}.`,
      channelId: validChannel.id,
      thumbnailUrl,
      customThumbnailUrl,
      videoFrameTimeSec,
      videoFrameThumbnailUrl,
      orientation,
      aspectRatio,
      technical: {
        fileName: rawFileName || `${slugBase || 'arsip'}_${eventYear}.${cleanExt}`,
        fileExtension: cleanExt,
        width: techWidth,
        height: techHeight,
        bitrateKbps: techBitrate,
        codec: sanitizeText(body.codec, 40) || (cleanExt === 'webm' ? 'VP9' : 'H.264'),
        fileSizeMb: techFileSizeMb,
        cropPercent: techCropPercent,
        hasWatermark: techHasWatermark,
        watermarkLabel: techWatermarkLabel,
        visualFingerprint,
      },
      durationSec,
      avgWatchSec: Math.round(durationSec * 0.65),
      views: 1,
      recentMomentum: 88,
      likes: 0,
      dislikes: 0,
      uploadedAt: new Date().toISOString(),
      metadata: {
        region,
        province,
        eventYear,
        eventDate,
        sceneDetails,
        environment,
        clothingColors,
        aiCategories: aiCategories.length > 0 ? aiCategories : ['Dokumentasi Budaya'],
        communityCategories,
      },
      faces,
      timestamps,
      comments: [],
      reports: [],
    };

    store.videos.unshift(newVideo);
    const reInferred = inferUnlabeledFacesAcrossArchive(store.videos, store.people);
    store.videos = reInferred.updatedVideos;
    store.faceModel = computeModelMetrics(store.videos, store.people, store.faceModel);
    saveStore(store);

    const storedVideo = store.videos.find((v) => v.id === newVideo.id) ?? newVideo;

    res.status(201).json({
      video: storedVideo,
      people: store.people,
      faceModel: store.faceModel,
      timestampTemplates: buildTimestampTemplates(store.videos),
    });
  });

  // Like / Dislike video
  app.post('/api/videos/:id/react', (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const desired = isPlainObject(req.body) ? req.body.reaction : undefined;
    if (desired !== 'like' && desired !== 'dislike' && desired !== null) {
      res.status(400).json({ error: 'Jenis reaksi tidak valid.' });
      return;
    }

    const prev = store.interactions.reactions[video.id] ?? null;
    if (prev === 'like') video.likes = Math.max(0, video.likes - 1);
    if (prev === 'dislike') video.dislikes = Math.max(0, video.dislikes - 1);

    if (desired === null || desired === prev) {
      delete store.interactions.reactions[video.id];
    } else {
      store.interactions.reactions[video.id] = desired;
      if (desired === 'like') {
        video.likes += 1;
        video.recentMomentum = Math.min(100, video.recentMomentum + 2);
      } else {
        video.dislikes += 1;
      }
    }

    saveStore(store);
    res.json({ video, interactions: store.interactions });
  });

  // Record watch progress & reinforce popular replay heatmap segment
  app.post('/api/videos/:id/watch', (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const rawSec = Number(body.watchedSec);
    const watchedSec = Math.max(
      0,
      Math.min(video.durationSec, Math.floor(Number.isFinite(rawSec) ? rawSec : 0))
    );
    const prevWatched = store.interactions.watchHistorySec[video.id] ?? 0;
    if (prevWatched === 0) {
      video.views += 1;
    }
    store.interactions.watchHistorySec[video.id] = Math.max(prevWatched, watchedSec);
    if (watchedSec > 0) {
      video.replayHeatmap = recordSegmentHeat(video.replayHeatmap, video.durationSec, watchedSec);
    }
    saveStore(store);
    res.json({ video, interactions: store.interactions });
  });

  // Update video-page frame thumbnail (must be a timestamp from the video) and optional custom catalog thumbnail
  app.patch(
    '/api/videos/:id/thumbnail-frame',
    requireRole('contributor', 'admin'),
    (req, res) => {
      const video = store.videos.find((v) => v.id === req.params.id);
      if (!video) {
        res.status(404).json({ error: 'Video tidak ditemukan.' });
        return;
      }
      const body = isPlainObject(req.body) ? req.body : {};

      if (body.videoFrameTimeSec !== undefined) {
        const parsedTime = Number(body.videoFrameTimeSec);
        if (!Number.isFinite(parsedTime) || parsedTime < 0) {
          res.status(400).json({ error: 'Titik waktu frame video tidak valid.' });
          return;
        }
        video.videoFrameTimeSec = clampFrameTimeSec(parsedTime, video.durationSec);
      }

      if (body.videoFrameThumbnailUrl !== undefined) {
        if (body.videoFrameThumbnailUrl === null || body.videoFrameThumbnailUrl === '') {
          video.videoFrameThumbnailUrl = undefined;
        } else if (isSafeImageDataUrl(body.videoFrameThumbnailUrl)) {
          video.videoFrameThumbnailUrl = String(body.videoFrameThumbnailUrl).trim();
        } else {
          res.status(400).json({
            error: 'Format frame thumbnail video tidak valid. Gunakan gambar JPEG, PNG, atau WebP.',
          });
          return;
        }
      }

      if (body.customThumbnailUrl !== undefined) {
        if (body.customThumbnailUrl === null || body.customThumbnailUrl === '') {
          video.customThumbnailUrl = undefined;
        } else if (isSafeImageDataUrl(body.customThumbnailUrl)) {
          video.customThumbnailUrl = String(body.customThumbnailUrl).trim();
        } else {
          res.status(400).json({
            error: 'Format thumbnail kustom tidak valid. Gunakan gambar JPEG, PNG, atau WebP.',
          });
          return;
        }
      }

      saveStore(store);
      res.json({ video });
    }
  );

  // Report a broken or unplayable video (available to all viewers)
  app.post('/api/videos/:id/reports', (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    if (!isValidIssueReason(body.reason)) {
      res.status(400).json({ error: 'Pilih alasan laporan kerusakan video yang valid.' });
      return;
    }

    const authUser = getReqAuth(req);
    const reporterName =
      sanitizeText(body.reporterName, 80) || authUser.name || 'Penonton';
    const details = sanitizeText(body.details, 500);
    const rawTs = body.timestampSec;
    const timestampSec =
      rawTs !== undefined && rawTs !== null && Number.isFinite(Number(rawTs))
        ? clampFrameTimeSec(Number(rawTs), video.durationSec)
        : undefined;

    const report: VideoIssueReport = {
      id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      reason: body.reason,
      details,
      reporterName,
      timestampSec,
      createdAt: new Date().toISOString(),
      status: 'tercatat',
    };

    if (!Array.isArray(video.reports)) {
      video.reports = [];
    }
    video.reports.unshift(report);
    if (video.reports.length > 50) {
      video.reports = video.reports.slice(0, 50);
    }

    saveStore(store);
    res.status(201).json({ report, video });
  });

  // Safe archival package download for a video record
  app.get('/api/videos/:id/download', (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }

    const channel = store.channels.find((c) => c.id === video.channelId);
    const baseName =
      video.technical?.fileName?.replace(/\.[^.]+$/, '') ||
      video.accessionCode ||
      video.title;
    const downloadFileName = sanitizeDownloadFilename(`${baseName}_arsip`, 'json');

    const archivalPackage = {
      schema: 'balai-pelestarian-download/v1',
      downloadedAt: new Date().toISOString(),
      accessionCode: video.accessionCode,
      externalId: video.externalId,
      title: video.title,
      description: video.description,
      channel: channel
        ? { id: channel.id, name: channel.name, handle: channel.handle, region: channel.region }
        : { id: video.channelId },
      durationSec: video.durationSec,
      orientation: video.orientation ?? 'landscape',
      technical: video.technical ?? null,
      videoFrameTimeSec: video.videoFrameTimeSec ?? null,
      metadata: video.metadata,
      timestamps: video.timestamps,
      people: video.faces
        .filter((f) => f.personName)
        .map((f) => ({
          personName: f.personName,
          role: f.role,
          firstSeenSec: f.firstSeenSec,
          verifiedByCommunity: f.verifiedByCommunity,
        })),
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
    res.status(200).send(JSON.stringify(archivalPackage, null, 2));
  });

  // Add comment to video
  app.post('/api/videos/:id/comments', (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const author = sanitizeText(body.author, 80) || 'Kontributor Arsip';
    const text = sanitizeText(body.text, 1000);
    const rawRef = body.timestampRefSec;
    const parsedRef =
      rawRef !== undefined && rawRef !== null && Number.isFinite(Number(rawRef))
        ? Math.max(0, Math.min(video.durationSec, Math.floor(Number(rawRef))))
        : undefined;

    if (!text) {
      res.status(400).json({ error: 'Komentar tidak boleh kosong.' });
      return;
    }

    const comment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      author,
      text,
      createdAt: new Date().toISOString(),
      timestampRefSec: parsedRef,
    };

    video.comments.unshift(comment);
    saveStore(store);
    res.status(201).json({ comment, video });
  });

  // Add manual or AI-generated timestamps to a video (Contributor or Admin)
  app.post('/api/videos/:id/timestamps', requireRole('contributor', 'admin'), (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }

    const body = isPlainObject(req.body) ? req.body : {};
    const items = Array.isArray(body.chapters) ? body.chapters : [body];
    const added: TimestampChapter[] = [];

    for (const raw of items.filter(isPlainObject).slice(0, 12)) {
      const title = sanitizeText(raw.title, 120);
      const timeSec = Math.floor(Number(raw.timeSec));
      if (!title || !Number.isFinite(timeSec) || timeSec < 0 || timeSec > video.durationSec) {
        continue;
      }
      const chapter: TimestampChapter = {
        id: `ts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timeSec,
        title,
        stageType: sanitizeText(raw.stageType, 40) || 'tahapan',
        description: sanitizeText(raw.description, 240) || undefined,
        source: raw.source === 'ai-learned' ? 'ai-learned' : 'manual',
        contributor: sanitizeText(raw.contributor, 60) || 'Kontributor Komunitas',
      };
      video.timestamps.push(chapter);
      added.push(chapter);
    }

    if (added.length === 0) {
      res.status(400).json({ error: 'Judul tahapan dan waktu (dalam rentang durasi video) wajib diisi.' });
      return;
    }

    video.timestamps.sort((a, b) => a.timeSec - b.timeSec);
    saveStore(store);
    res.status(201).json({
      video,
      timestampTemplates: buildTimestampTemplates(store.videos),
    });
  });

  // Community face labeling -> trains prototype-vector model and re-infers unlabeled faces across archive (Contributor or Admin)
  app.post('/api/videos/:id/faces/:faceId/label', requireRole('contributor', 'admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const personName = sanitizeText(body.personName, 80);
    const role = sanitizeText(body.role, 80);
    const additionalTraits = sanitizeStringList(body.additionalTraits, 8, 40);

    if (!personName) {
      res.status(400).json({ error: 'Nama tokoh wajib diisi.' });
      return;
    }

    try {
      const trained = trainFaceRecognitionFromLabel({
        videos: store.videos,
        people: store.people,
        faceModel: store.faceModel,
        videoId: req.params.id,
        faceId: req.params.faceId,
        personName,
        role,
        additionalTraits,
      });

      store.videos = trained.videos;
      store.people = trained.people;
      store.faceModel = trained.faceModel;
      saveStore(store);

      res.json({
        video: trained.updatedVideo,
        videos: store.videos,
        people: store.people,
        faceModel: store.faceModel,
        event: trained.event,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memproses label wajah.';
      res.status(404).json({ error: message });
    }
  });

  // Negative feedback on a model suggestion (Contributor or Admin)
  app.post('/api/videos/:id/faces/:faceId/reject', requireRole('contributor', 'admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const rejectedPersonId = sanitizeText(body.rejectedPersonId, 80);
    if (!rejectedPersonId) {
      res.status(400).json({ error: 'ID tokoh yang ditolak wajib disertakan.' });
      return;
    }

    try {
      const result = rejectFaceSuggestion({
        videos: store.videos,
        people: store.people,
        faceModel: store.faceModel,
        videoId: req.params.id,
        faceId: req.params.faceId,
        rejectedPersonId,
      });

      store.videos = result.videos;
      store.people = result.people;
      store.faceModel = result.faceModel;
      saveStore(store);

      res.json({
        video: result.updatedVideo,
        videos: store.videos,
        people: store.people,
        faceModel: store.faceModel,
        event: result.event,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menolak usulan wajah.';
      res.status(404).json({ error: message });
    }
  });

  // Add a newly marked face directly on a video frame and train the model on it (Contributor or Admin)
  app.post('/api/videos/:id/faces', requireRole('contributor', 'admin'), (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const personName = sanitizeText(body.personName, 80);
    const role = sanitizeText(body.role, 80);
    const additionalTraits = sanitizeStringList(body.additionalTraits, 8, 40);

    if (!personName) {
      res.status(400).json({ error: 'Nama tokoh wajib diisi.' });
      return;
    }

    const width = Math.min(35, Math.max(8, Number(body.width) || 12));
    const height = Math.min(45, Math.max(12, Number(body.height) || 20));
    const x = Math.min(100 - width - 1, Math.max(1, Number(body.x) || 40));
    const y = Math.min(100 - height - 1, Math.max(1, Number(body.y) || 28));
    const firstSeenSec = Math.max(
      0,
      Math.min(video.durationSec, Math.floor(Number(body.firstSeenSec) || 0))
    );

    const baseTraits = Array.from(
      new Set([
        video.metadata.region.toLowerCase(),
        ...video.metadata.clothingColors.slice(0, 2).map((c) => c.toLowerCase()),
        ...additionalTraits.map((t) => t.toLowerCase()),
      ])
    ).slice(0, 10);

    const newFaceId = `face-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    video.faces.push({
      id: newFaceId,
      personId: null,
      personName: null,
      role: role || undefined,
      traitSignature: baseTraits,
      embedding: deriveEmbeddingFromTraits(baseTraits, video.metadata.region, { x, y }),
      box: { x, y, width, height },
      firstSeenSec,
      confidence: 0.5,
      verifiedByCommunity: false,
      labelCount: 0,
    });

    const trained = trainFaceRecognitionFromLabel({
      videos: store.videos,
      people: store.people,
      faceModel: store.faceModel,
      videoId: video.id,
      faceId: newFaceId,
      personName,
      role,
      additionalTraits,
    });

    store.videos = trained.videos;
    store.people = trained.people;
    store.faceModel = trained.faceModel;
    saveStore(store);

    res.status(201).json({
      video: trained.updatedVideo,
      videos: store.videos,
      people: store.people,
      faceModel: store.faceModel,
      event: trained.event,
    });
  });

  // Face Recognition Model Status & Batch Retrain Endpoints
  app.get('/api/face-model/status', (_req, res) => {
    const metrics = computeModelMetrics(store.videos, store.people, store.faceModel);
    res.json({
      faceModel: metrics,
      people: store.people,
    });
  });

  app.post('/api/face-model/retrain', requireRole('admin'), (_req, res) => {
    const result = retrainArchiveFaceModel(store.videos, store.people, store.faceModel);
    store.videos = result.videos;
    store.people = result.people;
    store.faceModel = result.faceModel;
    saveStore(store);

    res.json({
      videos: store.videos,
      people: store.people,
      faceModel: store.faceModel,
      event: result.event,
    });
  });

  // Face Recognition Hold-Out Evaluation (Admin only: Precision, Recall, F1, FAR, FRR, Threshold Sweep)
  app.get('/api/face-model/evaluate', requireRole('admin'), (req, res) => {
    const rawThreshold = Number(req.query.threshold);
    const threshold = Number.isFinite(rawThreshold) ? rawThreshold : 0.6;
    const report = evaluateFaceRecognitionModel(store.videos, store.people, store.faceModel, {
      threshold,
    });
    res.json({ report });
  });

  // Real Server-Side Vision Face Detection from Video Frame / Archival Image via Gemini Vision (Contributor or Admin)
  app.post('/api/videos/:id/faces/detect-vision', requireRole('contributor', 'admin'), async (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }

    const body = isPlainObject(req.body) ? req.body : {};
    const firstSeenSec = Math.max(
      0,
      Math.min(video.durationSec, Math.floor(Number(body.firstSeenSec) || 0))
    );

    const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const MAX_RAW_BYTES = 4 * 1024 * 1024; // 4 MB

    let imageBase64 = '';
    let mimeType = 'image/jpeg';
    let sourceLabel: 'uploaded-frame' | 'archive-still' = 'archive-still';

    if (typeof body.imageBase64 === 'string' && body.imageBase64.trim().length > 0) {
      sourceLabel = 'uploaded-frame';
      let rawData = body.imageBase64.trim();
      const dataUrlMatch = rawData.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1].toLowerCase();
        rawData = dataUrlMatch[2];
      } else if (typeof body.mimeType === 'string' && ALLOWED_MIMES.has(body.mimeType.toLowerCase())) {
        mimeType = body.mimeType.toLowerCase();
      } else {
        res.status(400).json({ error: 'Format gambar harus JPEG, PNG, atau WebP.' });
        return;
      }

      if (!ALLOWED_MIMES.has(mimeType)) {
        res.status(400).json({ error: 'Format gambar harus JPEG, PNG, atau WebP.' });
        return;
      }

      const decoded = Buffer.from(rawData, 'base64');
      if (decoded.length < 64 || decoded.length > MAX_RAW_BYTES) {
        res.status(400).json({ error: 'Ukuran gambar tidak valid (maksimal 4 MB).' });
        return;
      }
      imageBase64 = decoded.toString('base64');
    } else if (video.thumbnailUrl.startsWith('/src/assets/images/')) {
      const assetsDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
      const relativeFile = video.thumbnailUrl.replace(/^\/src\/assets\/images\//, '');
      const resolvedFile = path.resolve(assetsDir, relativeFile);

      if (!resolvedFile.startsWith(assetsDir + path.sep) || !fs.existsSync(resolvedFile)) {
        res.status(400).json({ error: 'Berkas gambar bingkai arsip tidak ditemukan di server.' });
        return;
      }

      const ext = path.extname(resolvedFile).toLowerCase();
      mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const fileBuffer = fs.readFileSync(resolvedFile);
      if (fileBuffer.length > MAX_RAW_BYTES) {
        res.status(400).json({ error: 'Ukuran gambar arsip melebihi batas analisis 4 MB.' });
        return;
      }
      imageBase64 = fileBuffer.toString('base64');
    } else {
      res.status(400).json({
        error: 'Tidak ada gambar bingkai yang tersedia. Unggah foto/frame video (JPEG/PNG/WebP) terlebih dahulu.',
      });
      return;
    }

    const knownPeopleContext = store.people
      .slice(0, 20)
      .map((p) => `${p.name} (${p.role}, ${p.region}; ciri: ${p.knownTraits.slice(0, 4).join(', ')})`)
      .join('; ');

    try {
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: imageBase64,
              },
            },
            {
              text: `Deteksi semua wajah manusia yang terlihat jelas pada bingkai foto/video arsip budaya Indonesia berikut.
Judul rekaman: ${video.title}
Wilayah: ${video.metadata.region} (${video.metadata.eventYear})
Tokoh yang sudah dikenal di arsip (hanya sebagai referensi konteks ciri visual): ${knownPeopleContext || 'Belum ada'}

Untuk setiap wajah yang terlihat jelas (maksimal 8 wajah utama di depan/fokus), kembalikan koordinat kotak pembatas wajah (head/face bounding box) dalam skala 0 sampai 1000 (xMin, yMin, xMax, yMax), daftar 2-4 ciri visual ringkas berbahasa Indonesia (mis. "blangkon-yogya", "berkacamata", "beskap-hitam", "rambut-putih", "selendang-merah"), perkiraan peran singkat dalam adegan, serta skor kejelasan wajah (0.0 sampai 1.0).`,
            },
          ],
        },
        config: {
          systemInstruction:
            'Anda adalah sistem deteksi wajah visi komputer untuk kurasi arsip film dokumenter Balai Pelestarian. Kembalikan hanya wajah yang benar-benar terlihat pada gambar dengan koordinat ketat pada area wajah/kepala dalam skala 0-1000.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              faces: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    xMin: { type: Type.INTEGER, description: 'Batas kiri wajah (0-1000)' },
                    yMin: { type: Type.INTEGER, description: 'Batas atas wajah (0-1000)' },
                    xMax: { type: Type.INTEGER, description: 'Batas kanan wajah (0-1000)' },
                    yMax: { type: Type.INTEGER, description: 'Batas bawah wajah (0-1000)' },
                    traits: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: '2-4 ciri visual ringkas wajah/busana.',
                    },
                    estimatedRole: {
                      type: Type.STRING,
                      description: 'Peran singkat tokoh dalam adegan.',
                    },
                    visibilityScore: {
                      type: Type.NUMBER,
                      description: 'Kejelasan wajah 0.0-1.0.',
                    },
                  },
                  required: ['xMin', 'yMin', 'xMax', 'yMax', 'traits', 'visibilityScore'],
                },
              },
            },
            required: ['faces'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawFaces = Array.isArray(parsed.faces) ? parsed.faces.filter(isPlainObject).slice(0, 10) : [];

      let addedCount = 0;
      let skippedDuplicateCount = 0;
      const addedFaces = [];

      for (let i = 0; i < rawFaces.length; i++) {
        const raw = rawFaces[i];
        const box = normalizeVisionBox({
          xMin: Number(raw.xMin),
          yMin: Number(raw.yMin),
          xMax: Number(raw.xMax),
          yMax: Number(raw.yMax),
        });
        if (!box) continue;

        const isDuplicate = video.faces.some((existing) => computeBoxIoU(existing.box, box) >= 0.45);
        if (isDuplicate) {
          skippedDuplicateCount += 1;
          continue;
        }

        const traits = sanitizeStringList(raw.traits, 6, 40).map((t) =>
          t.toLowerCase().replace(/\s+/g, '-')
        );
        const traitSignature = Array.from(
          new Set([
            ...traits,
            video.metadata.region.toLowerCase().replace(/\s+/g, '-'),
          ])
        ).slice(0, 8);
        const estimatedRole = sanitizeText(raw.estimatedRole, 60) || undefined;
        const visibility = Math.max(0.35, Math.min(0.99, Number(raw.visibilityScore) || 0.72));
        const embedding = deriveEmbeddingFromTraits(traitSignature, video.metadata.region, box);

        const candidateFace = {
          id: `face-vis-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          personId: null,
          personName: null,
          role: estimatedRole,
          traitSignature,
          embedding,
          suggestedPersonId: null as string | null,
          suggestedPersonName: null as string | null,
          rejectedPersonIds: [] as string[],
          box,
          firstSeenSec,
          confidence: Number(visibility.toFixed(2)),
          verifiedByCommunity: false,
          labelCount: 0,
        };

        const predictions = predictFaceIdentities(candidateFace, store.people, video.metadata.region);
        const top = predictions[0];
        if (top && top.confidence >= 0.5) {
          candidateFace.suggestedPersonId = top.person.id;
          candidateFace.suggestedPersonName = top.person.name;
          candidateFace.confidence = top.confidence;
        }

        video.faces.push(candidateFace);
        addedFaces.push(candidateFace);
        addedCount += 1;
      }

      store.faceModel = computeModelMetrics(store.videos, store.people, store.faceModel);
      saveStore(store);

      res.json({
        video,
        videos: store.videos,
        people: store.people,
        faceModel: store.faceModel,
        source: sourceLabel,
        detectedCount: rawFaces.length,
        addedCount,
        skippedDuplicateCount,
        detections: addedFaces,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Layanan analisis visi tidak tersedia.';
      res.status(502).json({ error: `Deteksi wajah visi AI gagal: ${message}` });
    }
  });

  // Community tagging (Contributor or Admin)
  app.patch('/api/videos/:id/tags', requireRole('contributor', 'admin'), (req, res) => {
    const video = store.videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const mergeUnique = (existing: string[], incoming: unknown) => {
      const additions = sanitizeStringList(incoming, 12, 60);
      return Array.from(new Set([...existing, ...additions]));
    };

    if (body.sceneDetails) {
      video.metadata.sceneDetails = mergeUnique(video.metadata.sceneDetails, body.sceneDetails);
    }
    if (body.environment) {
      video.metadata.environment = mergeUnique(video.metadata.environment, body.environment);
    }
    if (body.clothingColors) {
      video.metadata.clothingColors = mergeUnique(video.metadata.clothingColors, body.clothingColors);
    }
    if (body.communityCategories) {
      video.metadata.communityCategories = mergeUnique(
        video.metadata.communityCategories,
        body.communityCategories
      );
    }
    if (body.aiCategories) {
      video.metadata.aiCategories = mergeUnique(video.metadata.aiCategories, body.aiCategories);
    }

    saveStore(store);
    res.json({ video });
  });

  // Follow / unfollow channel
  app.post('/api/channels/:id/follow', (req, res) => {
    const channel = store.channels.find((c) => c.id === req.params.id);
    if (!channel) {
      res.status(404).json({ error: 'Kanal tidak ditemukan.' });
      return;
    }

    const idx = store.interactions.followedChannelIds.indexOf(channel.id);
    if (idx >= 0) {
      store.interactions.followedChannelIds.splice(idx, 1);
      channel.followersCount = Math.max(0, channel.followersCount - 1);
    } else {
      store.interactions.followedChannelIds.push(channel.id);
      channel.followersCount += 1;
    }

    saveStore(store);
    res.json({ channel, interactions: store.interactions });
  });

  // ==================== PEOPLE DIRECTORY & FOLLOW PERSON ====================

  // Follow / unfollow a person directly (independent of upload channels)
  app.post('/api/people/:id/follow', (req, res) => {
    const person = store.people.find((p) => p.id === req.params.id);
    if (!person) {
      res.status(404).json({ error: 'Tokoh tidak ditemukan.' });
      return;
    }

    if (!Array.isArray(store.interactions.followedPersonIds)) {
      store.interactions.followedPersonIds = [];
    }

    const idx = store.interactions.followedPersonIds.indexOf(person.id);
    const currentFollowers = typeof person.followersCount === 'number' ? person.followersCount : 0;
    if (idx >= 0) {
      store.interactions.followedPersonIds.splice(idx, 1);
      person.followersCount = Math.max(0, currentFollowers - 1);
    } else {
      store.interactions.followedPersonIds.push(person.id);
      person.followersCount = currentFollowers + 1;
    }

    saveStore(store);
    res.json({
      person,
      people: store.people,
      interactions: store.interactions,
    });
  });

  // Update person short profile (bio, activeEra, role) and multiple aliases (Contributor or Admin)
  app.patch('/api/people/:id', requireRole('contributor', 'admin'), (req, res) => {
    const person = store.people.find((p) => p.id === req.params.id);
    if (!person) {
      res.status(404).json({ error: 'Tokoh tidak ditemukan.' });
      return;
    }

    const body = isPlainObject(req.body) ? req.body : {};
    let changed = false;

    if (typeof body.bio === 'string') {
      person.bio = sanitizeText(body.bio, 600);
      changed = true;
    }
    if (typeof body.activeEra === 'string') {
      person.activeEra = sanitizeText(body.activeEra, 40) || undefined;
      changed = true;
    }
    if (typeof body.role === 'string') {
      const nextRole = sanitizeText(body.role, 80);
      if (nextRole) {
        person.role = nextRole;
        changed = true;
      }
    }

    const canonicalLower = person.name.trim().toLowerCase();

    if (Array.isArray(body.aliases)) {
      const cleaned = sanitizeStringList(body.aliases, 12, 80).filter(
        (alias) => alias.toLowerCase() !== canonicalLower
      );
      person.aliases = Array.from(new Set(cleaned));
      changed = true;
    }

    if (typeof body.addAlias === 'string') {
      const candidate = sanitizeText(body.addAlias, 80);
      if (!candidate) {
        res.status(400).json({ error: 'Nama alias tidak boleh kosong.' });
        return;
      }
      if (candidate.toLowerCase() === canonicalLower) {
        res.status(400).json({ error: 'Nama alias sama dengan nama utama tokoh.' });
        return;
      }
      const existing = Array.isArray(person.aliases) ? person.aliases : [];
      if (!existing.some((a) => a.toLowerCase() === candidate.toLowerCase())) {
        person.aliases = [...existing, candidate].slice(0, 12);
      }
      changed = true;
    }

    if (typeof body.removeAlias === 'string') {
      const target = sanitizeText(body.removeAlias, 80).toLowerCase();
      person.aliases = (person.aliases ?? []).filter((a) => a.toLowerCase() !== target);
      changed = true;
    }

    if (!changed) {
      res.status(400).json({ error: 'Tidak ada perubahan profil tokoh yang dikirim.' });
      return;
    }

    saveStore(store);
    res.json({ person, people: store.people });
  });

  // ==================== NEAR-DUPLICATE VIDEO DETECTION & CURATION (ADMIN ONLY) ====================

  app.get('/api/duplicates', requireRole('admin'), (_req, res) => {
    const report = detectDuplicateVideos(store.videos, {
      dismissedPairs: store.dismissedDuplicatePairs ?? [],
    });
    res.json({
      report,
      dismissedDuplicatePairs: store.dismissedDuplicatePairs ?? [],
    });
  });

  app.post('/api/duplicates/resolve', requireRole('admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const keepVideoId = sanitizeText(body.keepVideoId, 80);
    const archiveVideoId = sanitizeText(body.archiveVideoId, 80);
    const mergeMetadata = body.mergeMetadata !== false;

    if (!keepVideoId || !archiveVideoId || keepVideoId === archiveVideoId) {
      res.status(400).json({
        error: 'ID video master dan video duplikat harus valid dan berbeda.',
      });
      return;
    }

    const keepVideo = store.videos.find((v) => v.id === keepVideoId && !v.archivedDuplicateOf);
    const archiveVideo = store.videos.find((v) => v.id === archiveVideoId && !v.archivedDuplicateOf);

    if (!keepVideo || !archiveVideo) {
      res.status(404).json({ error: 'Salah satu video tidak ditemukan atau sudah diarsipkan.' });
      return;
    }

    if (mergeMetadata) {
      keepVideo.metadata.sceneDetails = Array.from(
        new Set([...keepVideo.metadata.sceneDetails, ...archiveVideo.metadata.sceneDetails])
      );
      keepVideo.metadata.environment = Array.from(
        new Set([...keepVideo.metadata.environment, ...archiveVideo.metadata.environment])
      );
      keepVideo.metadata.clothingColors = Array.from(
        new Set([...keepVideo.metadata.clothingColors, ...archiveVideo.metadata.clothingColors])
      );
      keepVideo.metadata.communityCategories = Array.from(
        new Set([
          ...keepVideo.metadata.communityCategories,
          ...archiveVideo.metadata.communityCategories,
        ])
      );
      keepVideo.views += archiveVideo.views;
      keepVideo.likes += archiveVideo.likes;

      for (const ts of archiveVideo.timestamps) {
        const hasNearby = keepVideo.timestamps.some(
          (existing) => Math.abs(existing.timeSec - ts.timeSec) <= 20
        );
        if (!hasNearby && ts.timeSec <= keepVideo.durationSec) {
          keepVideo.timestamps.push({ ...ts });
        }
      }
      keepVideo.timestamps.sort((a, b) => a.timeSec - b.timeSec);
    }

    // Re-point saved collections from archived duplicate to kept master
    for (const col of store.collections) {
      const dupIdx = col.videoIds.indexOf(archiveVideo.id);
      if (dupIdx >= 0) {
        col.videoIds.splice(dupIdx, 1);
        if (!col.videoIds.includes(keepVideo.id)) {
          col.videoIds.push(keepVideo.id);
        }
      }
    }
    syncSavedVideoIds(store);

    archiveVideo.archivedDuplicateOf = keepVideo.id;
    saveStore(store);

    const report = detectDuplicateVideos(store.videos, {
      dismissedPairs: store.dismissedDuplicatePairs ?? [],
    });

    res.json({
      keepVideo,
      archivedVideo: archiveVideo,
      videos: store.videos,
      collections: store.collections,
      interactions: store.interactions,
      report,
    });
  });

  app.post('/api/duplicates/dismiss', requireRole('admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    let pairKey = sanitizeText(body.pairKey, 180);
    if (!pairKey) {
      const a = sanitizeText(body.videoAId, 80);
      const b = sanitizeText(body.videoBId, 80);
      if (a && b && a !== b) {
        pairKey = makeDuplicatePairKey(a, b);
      }
    }
    if (!pairKey || !pairKey.includes('::')) {
      res.status(400).json({ error: 'Kunci pasangan video (pairKey) tidak valid.' });
      return;
    }

    if (!Array.isArray(store.dismissedDuplicatePairs)) {
      store.dismissedDuplicatePairs = [];
    }
    if (!store.dismissedDuplicatePairs.includes(pairKey)) {
      store.dismissedDuplicatePairs.push(pairKey);
    }
    saveStore(store);

    const report = detectDuplicateVideos(store.videos, {
      dismissedPairs: store.dismissedDuplicatePairs,
    });

    res.json({
      dismissedDuplicatePairs: store.dismissedDuplicatePairs,
      report,
    });
  });

  app.post('/api/duplicates/restore', requireRole('admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const videoId = sanitizeText(body.videoId, 80);
    const target = store.videos.find((v) => v.id === videoId);
    if (!target) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }
    target.archivedDuplicateOf = null;
    saveStore(store);
    const report = detectDuplicateVideos(store.videos, {
      dismissedPairs: store.dismissedDuplicatePairs ?? [],
    });
    res.json({
      video: target,
      videos: store.videos,
      report,
    });
  });

  // Create a new collection
  app.post('/api/collections', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const name = sanitizeText(body.name, 80);
    const description = sanitizeText(body.description, 240);
    if (!name) {
      res.status(400).json({ error: 'Nama koleksi wajib diisi.' });
      return;
    }
    const collection = {
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      description: description || 'Koleksi video pilihan pribadi.',
      videoIds: [] as string[],
      createdAt: new Date().toISOString(),
    };
    store.collections.push(collection);
    saveStore(store);
    res.status(201).json({ collection, collections: store.collections });
  });

  // Toggle video in a collection
  app.post('/api/collections/:id/toggle', (req, res) => {
    const collection = store.collections.find((c) => c.id === req.params.id);
    const body = isPlainObject(req.body) ? req.body : {};
    const videoId = sanitizeText(body.videoId, 80);
    if (!collection) {
      res.status(404).json({ error: 'Koleksi tidak ditemukan.' });
      return;
    }
    if (!store.videos.some((v) => v.id === videoId)) {
      res.status(404).json({ error: 'Video tidak ditemukan.' });
      return;
    }

    const idx = collection.videoIds.indexOf(videoId);
    if (idx >= 0) {
      collection.videoIds.splice(idx, 1);
    } else {
      collection.videoIds.push(videoId);
    }
    syncSavedVideoIds(store);
    saveStore(store);
    res.json({ collections: store.collections, interactions: store.interactions });
  });

  // ==================== GEMINI AI SERVER-SIDE ROUTES ====================

  app.post('/api/ai/analyze-metadata', requireRole('contributor', 'admin'), async (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const title = sanitizeText(body.title, 180);
    const description = sanitizeText(body.description, 2000);
    const region = sanitizeText(body.region, 80);
    const eventYear = Number(body.eventYear) || 2000;
    const existingCommunityTags = Array.from(
      new Set(
        store.videos.flatMap((v) => [
          ...v.metadata.aiCategories,
          ...v.metadata.communityCategories,
        ])
      )
    ).slice(0, 30);

    if (!title && !description) {
      res.status(400).json({ error: 'Judul atau deskripsi video diperlukan untuk analisis AI.' });
      return;
    }

    try {
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analisis arsip video budaya Indonesia berikut dan hasilkan tag kategori otomatis serta rincian metadata terstruktur dalam Bahasa Indonesia.
Judul: ${title}
Deskripsi: ${description}
Wilayah: ${region || 'Tidak disebutkan'}
Tahun: ${eventYear}
Taksonomi kategori yang sudah dipelajari komunitas arsip: ${existingCommunityTags.join(', ')}`,
        config: {
          systemInstruction:
            'Anda adalah kurator arsip film dokumenter Balai Pelestarian. Berikan tag ringkas, akurat, objektif, berbahasa Indonesia baku, tanpa kalimat pemasaran.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              aiCategories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-4 kategori utama yang konsisten dengan taksonomi arsip.',
              },
              sceneDetails: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-4 frasa singkat rincian adegan atau aktivitas.',
              },
              environment: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '1-3 frasa singkat latar lingkungan atau arsitektur.',
              },
              clothingColors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '1-3 frasa singkat busana atau warna pakaian yang relevan.',
              },
            },
            required: ['aiCategories', 'sceneDetails', 'environment', 'clothingColors'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        aiCategories: sanitizeStringList(parsed.aiCategories, 5, 48),
        sceneDetails: sanitizeStringList(parsed.sceneDetails, 6, 56),
        environment: sanitizeStringList(parsed.environment, 5, 56),
        clothingColors: sanitizeStringList(parsed.clothingColors, 5, 56),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.';
      res.status(502).json({ error: `Analisis metadata AI gagal: ${message}` });
    }
  });

  app.post('/api/ai/suggest-timestamps', requireRole('contributor', 'admin'), async (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const title = sanitizeText(body.title, 180);
    const description = sanitizeText(body.description, 2000);
    const durationSec = Math.max(30, Math.min(36000, Number(body.durationSec) || 900));
    const categories = sanitizeStringList(body.categories, 6, 48);

    const templates = buildTimestampTemplates(store.videos);
    const templateSummary = templates
      .slice(0, 6)
      .map(
        (t) =>
          `Kategori "${t.category}" (dipelajari dari ${t.learnedFromCount} arsip manual): ` +
          t.stages
            .map((s) => `${Math.round(s.relativePosition * 100)}% [${s.stageType}] ${s.title}`)
            .join(' -> ')
      )
      .join('\n');

    try {
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Susun 3 sampai 5 penanda waktu (timestamp tahapan/babak) untuk video arsip berikut dengan memanfaatkan pola timestamp manual yang telah dipelajari dari koleksi Balai Pelestarian.
Judul: ${title}
Deskripsi: ${description}
Kategori: ${categories.join(', ')}
Durasi total (detik): ${durationSec}

Pola tahapan yang dipelajari dari kontribusi manual pengguna:
${templateSummary || 'Belum ada pola khusus; gunakan struktur dokumenter pembukaan -> persiapan -> inti -> penutup.'}`,
        config: {
          systemInstruction:
            'Hasilkan daftar penanda waktu kronologis dalam detik (0 sampai durasi total) berbahasa Indonesia yang jelas dan lugas.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timeSec: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    stageType: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['timeSec', 'title', 'stageType'],
                },
              },
            },
            required: ['chapters'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
      const chapters: TimestampChapter[] = rawChapters
        .filter(isPlainObject)
        .map((c: Record<string, unknown>, idx: number) => ({
          id: `ts-ai-${Date.now()}-${idx}`,
          timeSec: Math.max(0, Math.min(durationSec - 1, Math.floor(Number(c.timeSec) || 0))),
          title: sanitizeText(c.title, 120) || `Tahapan ${idx + 1}`,
          stageType: sanitizeText(c.stageType, 40) || 'tahapan',
          description: sanitizeText(c.description, 220) || undefined,
          source: 'ai-learned' as const,
          contributor: 'AI (Pola Arsip)',
        }))
        .sort((a: TimestampChapter, b: TimestampChapter) => a.timeSec - b.timeSec);

      res.json({
        chapters:
          chapters.length > 0
            ? chapters
            : draftTimestampsFromTemplates(
                {
                  durationSec,
                  metadata: {
                    region: '',
                    province: '',
                    eventYear: 2000,
                    sceneDetails: [],
                    environment: [],
                    clothingColors: [],
                    aiCategories: categories,
                    communityCategories: [],
                  },
                },
                templates
              ),
        learnedTemplateCount: templates.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat saran penanda waktu.';
      res.status(502).json({ error: `Pembuatan timestamp otomatis gagal: ${message}` });
    }
  });

  const handleHybridSearch = async (req: Request, res: Response) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const query = sanitizeText(body.query, 400);
    if (!query) {
      res.status(400).json({ error: 'Kata kunci atau deskripsi adegan pencarian tidak boleh kosong.' });
      return;
    }

    const activeVideos = store.videos.filter((v) => !v.archivedDuplicateOf);
    const channelMap = new Map(store.channels.map((ch) => [ch.id, ch.name]));
    const docs = activeVideos.map((v) =>
      buildVideoSearchDocument(v, {
        channelName: channelMap.get(v.channelId),
        people: store.people,
      })
    );

    const activeVideoIds = new Set(activeVideos.map((v) => v.id));
    for (const cachedId of videoEmbeddingCache.keys()) {
      if (!activeVideoIds.has(cachedId)) {
        videoEmbeddingCache.delete(cachedId);
      }
    }

    const staleDocs = docs.filter((doc) => {
      const cached = videoEmbeddingCache.get(doc.videoId);
      return !cached || cached.hash !== doc.hash;
    });

    try {
      const ai = getAiClient();
      const textsToEmbed = [query, ...staleDocs.map((doc) => doc.text)];
      const contents = textsToEmbed.map((text) => ({
        role: 'user',
        parts: [{ text }],
      }));
      const embedResult = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents,
      });

      const embeddings = Array.isArray(embedResult.embeddings) ? embedResult.embeddings : [];
      const queryVector = embeddings[0]?.values;
      if (
        !Array.isArray(queryVector) ||
        queryVector.length === 0 ||
        embeddings.length < textsToEmbed.length
      ) {
        throw new Error('Respons vektor embedding tidak lengkap dari layanan AI.');
      }

      staleDocs.forEach((doc, idx) => {
        const vector = embeddings[idx + 1]?.values;
        if (Array.isArray(vector) && vector.length > 0) {
          videoEmbeddingCache.set(doc.videoId, { hash: doc.hash, values: vector });
        }
      });

      const semanticScoresByVideoId = new Map<string, number>();
      for (const video of activeVideos) {
        const cached = videoEmbeddingCache.get(video.id);
        if (cached && cached.values.length === queryVector.length) {
          semanticScoresByVideoId.set(
            video.id,
            Math.max(0, cosineSimilarity(queryVector, cached.values))
          );
        }
      }

      const hits = rankHybridSearchResults(activeVideos, query, {
        semanticScoresByVideoId,
        people: store.people,
        channels: store.channels,
      });

      res.json({
        query,
        mode: 'hybrid-embedding',
        embeddingModel: 'gemini-embedding-2',
        hits,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Layanan pencarian vektor semantik AI tidak tersedia.';
      const fallbackHits = rankHybridSearchResults(activeVideos, query, {
        people: store.people,
        channels: store.channels,
      });
      res.status(502).json({
        error: `Pencarian vektor semantik AI gagal: ${message}`,
        fallbackHits,
      });
    }
  };

  app.post('/api/ai/semantic-search', handleHybridSearch);
  app.post('/api/search/hybrid', handleHybridSearch);

  // ==================== CROSS-PLATFORM SYNC API (v1) ====================

  app.get('/api/v1/sync/catalog', (req, res) => {
    const regionFilter = sanitizeText(req.query.region, 80).toLowerCase();
    const yearFilter = Number(req.query.year) || null;
    const categoryFilter = sanitizeText(req.query.category, 60).toLowerCase();

    let items = store.videos;
    if (regionFilter) {
      items = items.filter(
        (v) =>
          v.metadata.region.toLowerCase().includes(regionFilter) ||
          v.metadata.province.toLowerCase().includes(regionFilter)
      );
    }
    if (yearFilter) {
      items = items.filter((v) => v.metadata.eventYear === yearFilter);
    }
    if (categoryFilter) {
      items = items.filter((v) =>
        [...v.metadata.aiCategories, ...v.metadata.communityCategories].some((c) =>
          c.toLowerCase().includes(categoryFilter)
        )
      );
    }

    res.json({
      schemaVersion: '1.0',
      source: 'Balai Pelestarian',
      exportedAt: new Date().toISOString(),
      totalRecords: items.length,
      channels: store.channels,
      peopleRegistry: store.people,
      videos: items,
    });
  });

  app.post('/api/v1/sync/push', requireRole('admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const platform = sanitizeText(body.platform, 80) || 'Platform Eksternal';
    const incomingVideos = Array.isArray(body.videos) ? body.videos.filter(isPlainObject) : [];

    if (incomingVideos.length === 0) {
      res.status(400).json({ error: 'Payload harus memuat array "videos" minimal 1 rekaman.' });
      return;
    }

    let created = 0;
    let updated = 0;

    for (const raw of incomingVideos.slice(0, 20)) {
      const rawMeta = isPlainObject(raw.metadata) ? raw.metadata : {};
      const title = sanitizeText(raw.title, 160);
      const region = sanitizeText(rawMeta.region ?? raw.region, 80);
      const eventYear = Number(rawMeta.eventYear ?? raw.eventYear);
      if (!title || !region || !Number.isInteger(eventYear) || eventYear < 1900 || eventYear > 2030) {
        continue;
      }

      const extId = sanitizeText(raw.externalId ?? raw.id, 80);
      const existing = extId
        ? store.videos.find((v) => v.externalId === extId || v.id === extId)
        : undefined;

      if (existing) {
        existing.title = title;
        existing.description = sanitizeText(raw.description, 2000) || existing.description;
        existing.metadata.sceneDetails = Array.from(
          new Set([
            ...existing.metadata.sceneDetails,
            ...sanitizeStringList(rawMeta.sceneDetails ?? raw.sceneDetails, 10, 60),
          ])
        );
        existing.metadata.aiCategories = Array.from(
          new Set([
            ...existing.metadata.aiCategories,
            ...sanitizeStringList(rawMeta.aiCategories ?? raw.categories, 8, 48),
          ])
        );
        updated += 1;
      } else {
        const nextSeq = String(store.videos.length + 1).padStart(3, '0');
        const aiCats = sanitizeStringList(rawMeta.aiCategories ?? raw.categories, 8, 48);
        const newItem: VideoItem = {
          id: `vid-sync-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          externalId: extId || `ext-${eventYear}-${nextSeq}`,
          accessionCode: `BP.${eventYear}.${nextSeq}`,
          title,
          description:
            sanitizeText(raw.description, 2000) || `Disinkronkan dari ${platform}.`,
          channelId: store.channels[0].id,
          thumbnailUrl: isSafeMediaSrc(typeof raw.thumbnailUrl === 'string' ? raw.thumbnailUrl : '')
            ? String(raw.thumbnailUrl)
            : '',
          durationSec: Math.max(30, Math.min(36000, Number(raw.durationSec) || 600)),
          avgWatchSec: Math.round((Number(raw.durationSec) || 600) * 0.6),
          views: Math.max(1, Number(raw.views) || 120),
          recentMomentum: 70,
          likes: Math.max(0, Number(raw.likes) || 12),
          dislikes: 0,
          uploadedAt: new Date().toISOString(),
          metadata: {
            region,
            province: sanitizeText(rawMeta.province ?? raw.province, 80) || region,
            eventYear,
            sceneDetails: sanitizeStringList(rawMeta.sceneDetails ?? raw.sceneDetails, 10, 60),
            environment: sanitizeStringList(rawMeta.environment ?? raw.environment, 10, 60),
            clothingColors: sanitizeStringList(rawMeta.clothingColors ?? raw.clothingColors, 10, 60),
            aiCategories: aiCats.length > 0 ? aiCats : ['Sinkronisasi Arsip'],
            communityCategories: [],
          },
          faces: [],
          timestamps: [],
          comments: [],
        };
        store.videos.unshift(newItem);
        created += 1;
      }
    }

    const totalAffected = created + updated;
    if (totalAffected === 0) {
      res.status(400).json({ error: 'Tidak ada rekaman valid untuk disinkronkan.' });
      return;
    }

    const logEntry: SyncLogEntry = {
      id: `log-${Date.now()}`,
      timestamp: new Date().toISOString(),
      direction: 'impor',
      platform,
      recordsAffected: totalAffected,
      status: 'berhasil',
      summary: `${created} arsip baru ditambahkan, ${updated} arsip diperbarui dari ${platform}.`,
    };
    store.syncLogs.unshift(logEntry);
    store.syncLogs = store.syncLogs.slice(0, 30);
    saveStore(store);

    res.status(200).json({
      created,
      updated,
      log: logEntry,
      videos: store.videos,
      syncLogs: store.syncLogs,
    });
  });

  app.post('/api/v1/sync/webhooks', requireRole('admin'), (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const name = sanitizeText(body.name, 80);
    const url = sanitizeText(body.url, 300);
    const events = sanitizeStringList(body.events, 6, 40);

    if (!name) {
      res.status(400).json({ error: 'Nama platform tujuan wajib diisi.' });
      return;
    }
    const urlCheck = isSafeExternalUrl(url);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.reason });
      return;
    }

    const target = {
      id: `wh-${Date.now()}`,
      name,
      url,
      events: events.length > 0 ? events : ['video.created', 'metadata.updated'],
      createdAt: new Date().toISOString(),
      lastStatus: 'siap' as const,
    };

    store.webhooks.unshift(target);
    const logEntry: SyncLogEntry = {
      id: `log-${Date.now()}-wh`,
      timestamp: new Date().toISOString(),
      direction: 'webhook',
      platform: name,
      recordsAffected: 0,
      status: 'berhasil',
      summary: `Titik akhir sinkronisasi didaftarkan untuk ${target.events.join(', ')}.`,
    };
    store.syncLogs.unshift(logEntry);
    saveStore(store);

    res.status(201).json({ webhook: target, webhooks: store.webhooks, syncLogs: store.syncLogs });
  });

  app.delete('/api/v1/sync/webhooks/:id', requireRole('admin'), (req, res) => {
    const before = store.webhooks.length;
    store.webhooks = store.webhooks.filter((w) => w.id !== req.params.id);
    if (store.webhooks.length === before) {
      res.status(404).json({ error: 'Webhook tidak ditemukan.' });
      return;
    }
    saveStore(store);
    res.json({ webhooks: store.webhooks });
  });

  app.get('/api/v1/sync/logs', requireRole('admin'), (_req, res) => {
    res.json({ logs: store.syncLogs, webhooks: store.webhooks });
  });

  // Fallback API 404 & global error guard (never leak stack traces)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Titik akhir API tidak ditemukan.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'Terjadi kesalahan internal pada server.' });
  });

  return {
    app,
    getStore: () => store,
    storePath: resolvedStorePath,
  };
}
