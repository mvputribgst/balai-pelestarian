import type {
  HorizontalFullscreenBehavior,
  UserPlaybackPreferences,
  VideoItem,
  VideoOrientation,
} from '../types/archive';

export const USER_PREFS_STORAGE_KEY = 'balai-pelestarian-playback-prefs';

export const DEFAULT_PLAYBACK_PREFERENCES: UserPlaybackPreferences = {
  horizontalFullscreenMode: 'auto-rotate',
};

export interface HorizontalFullscreenOptionMeta {
  id: HorizontalFullscreenBehavior;
  label: string;
  shortLabel: string;
  description: string;
}

export const HORIZONTAL_FULLSCREEN_OPTIONS: HorizontalFullscreenOptionMeta[] = [
  {
    id: 'auto-rotate',
    label: 'Putar otomatis ke lanskap (90°)',
    shortLabel: 'Putar 90°',
    description:
      'Saat layar penuh di ponsel, video horizontal otomatis berputar ke kanan agar memenuhi seluruh bidang layar.',
  },
  {
    id: 'auto-rotate-ccw',
    label: 'Putar otomatis ke lanskap kiri (-90°)',
    shortLabel: 'Putar -90°',
    description:
      'Memutar video horizontal berlawanan arah jarum jam saat layar penuh di ponsel (nyaman untuk genggaman sisi kiri).',
  },
  {
    id: 'keep-portrait',
    label: 'Tetap tegak tanpa rotasi',
    shortLabel: 'Tetap tegak',
    description:
      'Menampilkan video horizontal secara utuh tanpa diputar pada posisi potret layar penuh (ideal saat menonton sambil berbaring).',
  },
];

export type FullscreenLayoutMode =
  | 'vertical-fill'
  | 'rotated-landscape'
  | 'natural-landscape'
  | 'portrait-letterbox';

export type RotationDegrees = 0 | 90 | -90;

export interface FullscreenLayoutResolution {
  mode: FullscreenLayoutMode;
  rotationDeg: RotationDegrees;
  isRotated: boolean;
  orientationLock: 'portrait' | 'landscape' | null;
  statusLabel: string;
}

export function isValidHorizontalBehavior(
  value: unknown
): value is HorizontalFullscreenBehavior {
  return value === 'auto-rotate' || value === 'auto-rotate-ccw' || value === 'keep-portrait';
}

export function sanitizePlaybackPreferences(
  input: unknown
): UserPlaybackPreferences {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const mode = (input as Record<string, unknown>).horizontalFullscreenMode;
    if (isValidHorizontalBehavior(mode)) {
      return { horizontalFullscreenMode: mode };
    }
  }
  return { ...DEFAULT_PLAYBACK_PREFERENCES };
}

/**
 * Determine video orientation from real media dimensions (HTML5 video or thumbnail image)
 * falling back to declared metadata or landscape.
 */
export function detectVideoOrientation(
  dims?: { width: number; height: number } | null,
  declared?: VideoOrientation,
  aspectRatio?: number
): VideoOrientation {
  if (dims && dims.width > 0 && dims.height > 0) {
    const ratio = dims.width / dims.height;
    if (ratio < 0.92) return 'portrait';
    if (ratio > 1.08) return 'landscape';
    return 'square';
  }
  if (declared) return declared;
  if (aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0) {
    if (aspectRatio < 0.92) return 'portrait';
    if (aspectRatio > 1.08) return 'landscape';
    return 'square';
  }
  return 'landscape';
}

export function getVideoOrientation(
  video: Pick<VideoItem, 'orientation' | 'aspectRatio'>,
  measuredDims?: { width: number; height: number } | null
): VideoOrientation {
  // Explicit metadata takes precedence when no real video element dims exist;
  // when real measuredDims exist, prefer real pixel geometry.
  if (measuredDims && measuredDims.width > 0 && measuredDims.height > 0) {
    return detectVideoOrientation(measuredDims, video.orientation, video.aspectRatio);
  }
  return detectVideoOrientation(null, video.orientation, video.aspectRatio);
}

/**
 * Pure smart fullscreen layout resolver:
 * - Portrait (vertical) video: ALWAYS stays upright vertical (0deg) and fills the screen
 *   vertically on mobile portrait viewports (never rotated).
 * - Landscape (horizontal) video on mobile portrait viewport:
 *   Follows per-user preference ('auto-rotate' -> 90deg, 'auto-rotate-ccw' -> -90deg,
 *   'keep-portrait' -> 0deg letterbox), unless overridden manually during playback.
 * - Landscape video on desktop or an already-landscape mobile screen:
 *   Renders naturally at 0deg so it never double-rotates.
 */
export function resolveFullscreenLayout(params: {
  videoOrientation: VideoOrientation;
  viewportWidth: number;
  viewportHeight: number;
  horizontalPreference: HorizontalFullscreenBehavior;
  manualRotationOverride?: RotationDegrees | null;
}): FullscreenLayoutResolution {
  const {
    videoOrientation,
    viewportWidth,
    viewportHeight,
    horizontalPreference,
    manualRotationOverride = null,
  } = params;

  const isMobilePortraitViewport = viewportWidth <= 900 && viewportHeight > viewportWidth;

  // 1. Vertical video -> always vertical fullscreen, never rotated
  if (videoOrientation === 'portrait') {
    return {
      mode: 'vertical-fill',
      rotationDeg: 0,
      isRotated: false,
      orientationLock: isMobilePortraitViewport ? 'portrait' : null,
      statusLabel: 'Layar Penuh Vertikal (9:16)',
    };
  }

  // 2. Square video -> stays upright
  if (videoOrientation === 'square') {
    return {
      mode: 'portrait-letterbox',
      rotationDeg: 0,
      isRotated: false,
      orientationLock: null,
      statusLabel: 'Layar Penuh Persegi (1:1)',
    };
  }

  // 3. Horizontal video on a mobile portrait screen
  if (isMobilePortraitViewport) {
    if (manualRotationOverride !== null) {
      if (manualRotationOverride === 0) {
        return {
          mode: 'portrait-letterbox',
          rotationDeg: 0,
          isRotated: false,
          orientationLock: null,
          statusLabel: 'Layar Penuh Tegak (Manual)',
        };
      }
      return {
        mode: 'rotated-landscape',
        rotationDeg: manualRotationOverride,
        isRotated: true,
        orientationLock: 'landscape',
        statusLabel:
          manualRotationOverride === -90
            ? 'Layar Penuh Lanskap (-90°)'
            : 'Layar Penuh Lanskap (90°)',
      };
    }

    if (horizontalPreference === 'keep-portrait') {
      return {
        mode: 'portrait-letterbox',
        rotationDeg: 0,
        isRotated: false,
        orientationLock: null,
        statusLabel: 'Layar Penuh Tegak (Preferensi Anda)',
      };
    }

    const deg: RotationDegrees = horizontalPreference === 'auto-rotate-ccw' ? -90 : 90;
    return {
      mode: 'rotated-landscape',
      rotationDeg: deg,
      isRotated: true,
      orientationLock: 'landscape',
      statusLabel:
        deg === -90
          ? 'Layar Penuh Lanskap Otomatis (-90°)'
          : 'Layar Penuh Lanskap Otomatis (90°)',
    };
  }

  // 4. Horizontal video on desktop or already-landscape mobile viewport
  return {
    mode: 'natural-landscape',
    rotationDeg: 0,
    isRotated: false,
    orientationLock: null,
    statusLabel: 'Layar Penuh Lanskap (16:9)',
  };
}

export function loadStoredPlaybackPreferences(): UserPlaybackPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_PLAYBACK_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(USER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYBACK_PREFERENCES };
    return sanitizePlaybackPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PLAYBACK_PREFERENCES };
  }
}

export function saveStoredPlaybackPreferences(prefs: UserPlaybackPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(USER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
