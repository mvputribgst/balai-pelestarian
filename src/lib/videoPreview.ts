import type { TimestampChapter, VideoIssueReason, VideoItem } from '../types/archive';
import { formatDuration, parseTimestampInput } from './validation';
import { mapArchiveSecToMediaSec } from './videoPlayback';

export const REPLAY_HEATMAP_BUCKETS = 16;
export const STORYBOARD_FRAME_COUNT = 8;

export interface PopularPreviewSegment {
  startSec: number;
  endSec: number;
  peakBucketIndex: number;
  heatRatio: number;
  chapterTitle: string | null;
  heatmap: number[];
}

export interface BalancedFramePoint {
  index: number;
  timeSec: number;
  ratio: number;
  label: string;
  chapterTitle: string | null;
}

export const VIDEO_ISSUE_REASONS: Array<{
  id: VideoIssueReason;
  label: string;
  description: string;
}> = [
  {
    id: 'tidak-dapat-diputar',
    label: 'Video tidak dapat diputar',
    description: 'Pemutar macet, gagal memuat, atau layar tetap hitam.',
  },
  {
    id: 'video-rusak',
    label: 'Gambar video rusak / korup',
    description: 'Frame patah, terpotong, atau mengalami gangguan visual berat.',
  },
  {
    id: 'audio-bermasalah',
    label: 'Audio hilang atau tidak sinkron',
    description: 'Suara tidak terdengar atau tidak selaras dengan gambar.',
  },
  {
    id: 'tautan-hilang',
    label: 'Berkas atau tautan arsip hilang',
    description: 'Media sumber tidak ditemukan atau gagal diunduh.',
  },
  {
    id: 'lainnya',
    label: 'Kendala teknis lainnya',
    description: 'Masalah pemutaran lain yang perlu ditinjau kurator.',
  },
];

export function isValidIssueReason(value: unknown): value is VideoIssueReason {
  return (
    typeof value === 'string' && VIDEO_ISSUE_REASONS.some((item) => item.id === value)
  );
}

/**
 * Validates that a thumbnail / frame image URL is safe:
 * - Allows safe raster data URLs (jpeg/png/webp only, strictly blocking SVG/HTML)
 * - Allows relative paths starting with `/` (not `//`)
 * - Allows http/https URLs
 */
export function isSafeImageDataUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed.length <= 2_500_000;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed.length <= 500;
  }
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && trimmed.length <= 500;
  } catch {
    return false;
  }
}

export function clampFrameTimeSec(sec: number, durationSec: number): number {
  const safeDuration = Math.max(1, Math.floor(Number.isFinite(durationSec) ? durationSec : 1));
  if (!Number.isFinite(sec)) return 0;
  return Math.max(0, Math.min(safeDuration, Math.round(sec)));
}

/**
 * Parses manual frame time input in either `mm:ss` / `hh:mm:ss` or plain seconds (`145`).
 */
export function parseFrameTimeInput(raw: string, durationSec: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return clampFrameTimeSec(num, durationSec);
  }
  const parsed = parseTimestampInput(trimmed);
  if (parsed === null) return null;
  return clampFrameTimeSec(parsed, durationSec);
}

/**
 * Steps the chosen video frame timestamp smoothly on mouse wheel scroll.
 * Scrolling up (`deltaY < 0`) moves forward in time; scrolling down (`deltaY > 0`) moves backward.
 */
export function stepFrameTimeByWheel(
  currentSec: number,
  deltaY: number,
  durationSec: number,
  fineStep: boolean = false
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return clampFrameTimeSec(currentSec, durationSec);
  }
  const safeDuration = Math.max(1, Math.floor(durationSec));
  const step = fineStep ? 1 : Math.max(1, Math.min(30, Math.round(safeDuration / 80)));
  const direction = deltaY < 0 ? 1 : -1;
  return clampFrameTimeSec(currentSec + direction * step, safeDuration);
}

/**
 * Deterministically builds a 16-bucket replay heatmap if a video doesn't already store one,
 * weighting around core (`inti`) chapters and key scenes.
 */
export function deriveReplayHeatmap(
  video: Pick<VideoItem, 'durationSec' | 'timestamps' | 'replayHeatmap'> & {
    faces?: Array<{ firstSeenSec: number }>;
  }
): number[] {
  if (
    Array.isArray(video.replayHeatmap) &&
    video.replayHeatmap.length === REPLAY_HEATMAP_BUCKETS &&
    video.replayHeatmap.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) &&
    video.replayHeatmap.some((n) => n > 0)
  ) {
    return video.replayHeatmap;
  }

  const duration = Math.max(10, video.durationSec || 60);
  const buckets = Array.from({ length: REPLAY_HEATMAP_BUCKETS }, (_, idx) => {
    // Baseline bell curve centered gently around 35-65% of the recording
    const pos = (idx + 0.5) / REPLAY_HEATMAP_BUCKETS;
    return Math.round(20 + 35 * Math.exp(-Math.pow((pos - 0.52) / 0.28, 2)));
  });

  // Boost buckets where key timestamp chapters appear (especially 'inti' / core segments)
  const timestamps = video.timestamps ?? [];
  for (const ch of timestamps) {
    const ratio = Math.max(0, Math.min(0.999, ch.timeSec / duration));
    const bucketIdx = Math.floor(ratio * REPLAY_HEATMAP_BUCKETS);
    const boost = ch.stageType === 'inti' ? 52 : ch.stageType === 'persiapan' ? 24 : 18;
    buckets[bucketIdx] += boost;
    if (bucketIdx + 1 < REPLAY_HEATMAP_BUCKETS) {
      buckets[bucketIdx + 1] += Math.round(boost * 0.55);
    }
  }

  // Slight boost where notable people first appear
  for (const face of video.faces ?? []) {
    const ratio = Math.max(0, Math.min(0.999, face.firstSeenSec / duration));
    const bucketIdx = Math.floor(ratio * REPLAY_HEATMAP_BUCKETS);
    buckets[bucketIdx] += 10;
  }

  return buckets;
}

/**
 * Increments replay/watch heat at `timeSec` so the popular preview segment learns from real viewers.
 */
export function recordSegmentHeat(
  existingHeatmap: number[] | undefined,
  durationSec: number,
  timeSec: number,
  weight: number = 4
): number[] {
  const base =
    Array.isArray(existingHeatmap) && existingHeatmap.length === REPLAY_HEATMAP_BUCKETS
      ? [...existingHeatmap]
      : deriveReplayHeatmap({ durationSec, timestamps: [] });
  const safeDuration = Math.max(1, durationSec);
  const ratio = Math.max(0, Math.min(0.999, timeSec / safeDuration));
  const bucketIdx = Math.floor(ratio * REPLAY_HEATMAP_BUCKETS);
  base[bucketIdx] = Math.min(10000, Math.round((base[bucketIdx] ?? 0) + weight));
  return base;
}

export function findChapterAtTime(
  timestamps: TimestampChapter[] | undefined,
  timeSec: number
): TimestampChapter | null {
  if (!timestamps || timestamps.length === 0) return null;
  let found: TimestampChapter | null = null;
  for (const ch of timestamps) {
    if (ch.timeSec <= timeSec) {
      found = ch;
    }
  }
  return found;
}

/**
 * Computes the most popular / most rewatched segment for thumbnail hover previews.
 */
export function getMostPopularPreviewSegment(
  video: Pick<VideoItem, 'durationSec' | 'timestamps' | 'replayHeatmap'> & {
    faces?: Array<{ firstSeenSec: number }>;
  }
): PopularPreviewSegment {
  const duration = Math.max(10, video.durationSec || 60);
  const heatmap = deriveReplayHeatmap(video);

  let peakBucketIndex = 0;
  let maxHeat = -1;
  for (let i = 0; i < heatmap.length; i++) {
    if (heatmap[i] > maxHeat) {
      maxHeat = heatmap[i];
      peakBucketIndex = i;
    }
  }

  const bucketDuration = duration / REPLAY_HEATMAP_BUCKETS;
  const previewLength = Math.min(Math.max(8, Math.round(bucketDuration)), Math.min(18, duration));
  const rawStart = Math.round(peakBucketIndex * bucketDuration);
  const startSec = Math.max(0, Math.min(Math.max(0, duration - previewLength), rawStart));
  const endSec = Math.min(duration, startSec + previewLength);

  const avgHeat = heatmap.reduce((acc, v) => acc + v, 0) / heatmap.length || 1;
  const heatRatio = Number(Math.min(1, maxHeat / Math.max(1, maxHeat + avgHeat * 0.2)).toFixed(2));
  const chapter = findChapterAtTime(video.timestamps, startSec + 2);

  return {
    startSec,
    endSec,
    peakBucketIndex,
    heatRatio,
    chapterTitle: chapter?.title ?? null,
    heatmap,
  };
}

/**
 * Generates `count` (default 8) evenly balanced frame timestamps spanning start to end of the video.
 */
export function computeBalancedFramePoints(
  durationSec: number,
  timestamps?: TimestampChapter[],
  count: number = STORYBOARD_FRAME_COUNT
): BalancedFramePoint[] {
  const safeCount = Math.max(1, Math.min(24, Math.floor(count)));
  const safeDuration = Math.max(1, Math.floor(Number.isFinite(durationSec) ? durationSec : 60));

  if (safeCount === 1) {
    const timeSec = Math.round(safeDuration * 0.5);
    return [
      {
        index: 0,
        timeSec,
        ratio: 0.5,
        label: formatDuration(timeSec),
        chapterTitle: findChapterAtTime(timestamps, timeSec)?.title ?? null,
      },
    ];
  }

  // Balanced distribution spanning from near start (3%) to near end (96%) so edge fade-ins/outs don't dominate
  const startRatio = 0.03;
  const endRatio = 0.96;
  const stepRatio = (endRatio - startRatio) / (safeCount - 1);

  return Array.from({ length: safeCount }, (_, index) => {
    const ratio = Number((startRatio + index * stepRatio).toFixed(4));
    const timeSec = Math.max(0, Math.min(safeDuration - 1, Math.round(safeDuration * ratio)));
    return {
      index,
      timeSec,
      ratio,
      label: formatDuration(timeSec),
      chapterTitle: findChapterAtTime(timestamps, timeSec)?.title ?? null,
    };
  });
}

/**
 * Returns the default video-page frame time (chosen by uploader, or defaults to the popular highlight).
 */
export function getDefaultVideoFrameTimeSec(
  video: Pick<VideoItem, 'durationSec' | 'timestamps' | 'replayHeatmap' | 'videoFrameTimeSec'>
): number {
  if (
    typeof video.videoFrameTimeSec === 'number' &&
    Number.isFinite(video.videoFrameTimeSec) &&
    video.videoFrameTimeSec >= 0
  ) {
    return clampFrameTimeSec(video.videoFrameTimeSec, video.durationSec);
  }
  const popular = getMostPopularPreviewSegment(video);
  return popular.startSec;
}

/**
 * Computes subtle deterministic crop/focal shift CSS object-position for archival tape frames
 * when an archive item only has a still image without a live video stream.
 */
export function getArchivalFrameObjectPosition(ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const xPct = Math.round(28 + clamped * 44); // pans smoothly 28% -> 72%
  const yPct = Math.round(42 + Math.sin(clamped * Math.PI) * 14); // 42% -> 56% -> 42%
  return `${xPct}% ${yPct}%`;
}

/**
 * Sanitizes filenames for Content-Disposition download headers.
 */
export function sanitizeDownloadFilename(baseName: string, extension: string): string {
  const cleanExt = extension
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '')
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 8) || 'json';
  const withoutTrailingExt = baseName
    .trim()
    .toLowerCase()
    .replace(new RegExp(`\\.${cleanExt}$`), '');
  const cleanBase =
    withoutTrailingExt
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '')
      .slice(0, 64) || 'arsip_balai_pelestarian';
  return `${cleanBase}.${cleanExt}`;
}

/**
 * Extracts a real JPEG frame from an HTML5 video URL at `timeSec` via an offscreen <video> + <canvas>.
 * Returns null cleanly if extraction is unavailable (e.g. JSDOM, missing videoUrl, or CORS-tainted stream).
 */
export async function extractVideoFrameDataUrl(
  videoUrl: string,
  timeSec: number,
  maxWidth: number = 480,
  archiveDurationSec?: number
): Promise<string | null> {
  if (typeof document === 'undefined' || !videoUrl) return null;

  return new Promise((resolve) => {
    const videoEl = document.createElement('video');
    videoEl.crossOrigin = 'anonymous';
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.preload = 'auto';

    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), 5000);

    videoEl.onerror = () => finish(null);
    videoEl.onloadedmetadata = () => {
      const target =
        typeof archiveDurationSec === 'number' && archiveDurationSec > 0
          ? mapArchiveSecToMediaSec(timeSec, archiveDurationSec, videoEl.duration)
          : Math.max(0, Math.min(Math.max(0, (videoEl.duration || timeSec) - 0.1), timeSec));
      try {
        videoEl.currentTime = target;
      } catch {
        finish(null);
      }
    };

    videoEl.onseeked = () => {
      try {
        if (!videoEl.videoWidth || !videoEl.videoHeight) {
          finish(null);
          return;
        }
        const scale = Math.min(1, maxWidth / videoEl.videoWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.8));
      } catch {
        finish(null);
      }
    };

    videoEl.src = videoUrl;
  });
}
