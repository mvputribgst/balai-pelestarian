/**
 * Pure video playback helpers for mapping between full archival timeline durations
 * and real playable MP4 reel streams, plus strict local media filename validation.
 */

export const SAFE_MEDIA_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(mp4|webm|mov|m4v)$/i;

export function isSafeMediaFilename(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.includes('..') || value.includes('/') || value.includes('\\')) return false;
  return SAFE_MEDIA_FILENAME_RE.test(value);
}

export function extractLocalMediaFilename(videoUrl: string | undefined | null): string | null {
  if (typeof videoUrl !== 'string') return null;
  const trimmed = videoUrl.trim().split('?')[0].split('#')[0];
  const prefixes = ['/api/media/', '/media/'];
  for (const prefix of prefixes) {
    if (trimmed.startsWith(prefix)) {
      const candidate = trimmed.slice(prefix.length);
      return isSafeMediaFilename(candidate) ? candidate : null;
    }
  }
  return null;
}

export function getMediaMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.m4v')) return 'video/x-m4v';
  return 'video/mp4';
}

export function isScaledArchivalReel(
  archiveDurationSec: number,
  mediaDurationSec: number | null | undefined
): boolean {
  if (
    typeof mediaDurationSec !== 'number' ||
    !Number.isFinite(mediaDurationSec) ||
    mediaDurationSec <= 0
  ) {
    return false;
  }
  if (!Number.isFinite(archiveDurationSec) || archiveDurationSec <= 0) {
    return false;
  }
  return Math.abs(archiveDurationSec - mediaDurationSec) > 3;
}

/**
 * Maps an archival timeline timestamp (0..archiveDurationSec) onto the real playable
 * HTML5 <video> timeline (0..mediaDurationSec). Uses 1:1 exact mapping when media
 * duration matches archive duration (e.g. direct user uploads), and proportional
 * mapping for archival highlight reels so all chapters, frames, and scrubbing align.
 */
export function mapArchiveSecToMediaSec(
  archiveSec: number,
  archiveDurationSec: number,
  mediaDurationSec: number | null | undefined
): number {
  const safeArchiveSec = Number.isFinite(archiveSec) ? Math.max(0, archiveSec) : 0;
  if (
    typeof mediaDurationSec !== 'number' ||
    !Number.isFinite(mediaDurationSec) ||
    mediaDurationSec <= 0
  ) {
    return safeArchiveSec;
  }

  const maxMedia = Math.max(0, mediaDurationSec - 0.05);
  if (!isScaledArchivalReel(archiveDurationSec, mediaDurationSec)) {
    return Number(Math.min(maxMedia, safeArchiveSec).toFixed(3));
  }

  const ratio = Math.max(0, Math.min(1, safeArchiveSec / Math.max(1, archiveDurationSec)));
  return Number((ratio * maxMedia).toFixed(3));
}

/**
 * Inverse mapping from real HTML5 <video> currentTime back onto the archival timeline
 * (0..archiveDurationSec) so active chapters, face timings, and storyboard highlights stay synced.
 */
export function mapMediaSecToArchiveSec(
  mediaSec: number,
  mediaDurationSec: number | null | undefined,
  archiveDurationSec: number
): number {
  const safeArchiveDuration = Math.max(1, Math.floor(archiveDurationSec || 1));
  const safeMediaSec = Number.isFinite(mediaSec) ? Math.max(0, mediaSec) : 0;
  if (
    typeof mediaDurationSec !== 'number' ||
    !Number.isFinite(mediaDurationSec) ||
    mediaDurationSec <= 0
  ) {
    return Math.min(safeArchiveDuration, Math.floor(safeMediaSec));
  }

  if (!isScaledArchivalReel(safeArchiveDuration, mediaDurationSec)) {
    return Math.min(safeArchiveDuration, Math.floor(safeMediaSec));
  }

  const ratio = Math.max(0, Math.min(1, safeMediaSec / mediaDurationSec));
  return Math.min(safeArchiveDuration, Math.round(ratio * safeArchiveDuration));
}

/**
 * Parses an HTTP `Range: bytes=start-end` header safely against `fileSize`.
 */
export function parseByteRangeHeader(
  rangeHeader: string | undefined,
  fileSize: number
): { start: number; end: number } | 'invalid' | null {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  if (!Number.isFinite(fileSize) || fileSize <= 0) return 'invalid';

  const spec = rangeHeader.slice('bytes='.length).split(',')[0]?.trim() ?? '';
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return 'invalid';

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';

  let start: number;
  let end: number;

  if (!rawStart && rawEnd) {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'invalid';
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid';
    if (start < 0 || start >= fileSize) return 'invalid';
    end = Math.min(fileSize - 1, end);
    if (end < start) return 'invalid';
  }

  return { start, end };
}
