import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatDuration } from '../lib/validation';
import {
  getArchivalFrameObjectPosition,
  getMostPopularPreviewSegment,
} from '../lib/videoPreview';
import {
  isScaledArchivalReel,
  mapArchiveSecToMediaSec,
  mapMediaSecToArchiveSec,
} from '../lib/videoPlayback';
import type { TimestampChapter, VideoOrientation } from '../types/archive';

interface ArchiveThumbnailProps {
  src?: string;
  customThumbnailUrl?: string;
  videoUrl?: string;
  timestamps?: TimestampChapter[];
  replayHeatmap?: number[];
  faces?: Array<{ firstSeenSec: number }>;
  enableHoverPreview?: boolean;
  alt: string;
  accessionCode: string;
  region: string;
  eventYear: number;
  durationSec: number;
  orientation?: VideoOrientation;
  className?: string;
  showDuration?: boolean;
}

export const ArchiveThumbnail: React.FC<ArchiveThumbnailProps> = ({
  src,
  customThumbnailUrl,
  videoUrl,
  timestamps,
  replayHeatmap,
  faces,
  enableHoverPreview = true,
  alt,
  accessionCode,
  region,
  eventYear,
  durationSec,
  orientation = 'landscape',
  className = '',
  showDuration = true,
}) => {
  const displaySrc = customThumbnailUrl || src;
  const [imgError, setImgError] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [videoPreviewFailed, setVideoPreviewFailed] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [displaySrc]);

  useEffect(() => {
    setVideoPreviewFailed(false);
  }, [videoUrl]);

  const popularSegment = useMemo(
    () =>
      getMostPopularPreviewSegment({
        durationSec,
        timestamps: timestamps ?? [],
        replayHeatmap,
        faces,
      }),
    [durationSec, timestamps, replayHeatmap, faces]
  );

  const [previewSec, setPreviewSec] = useState<number>(popularSegment.startSec);

  useEffect(() => {
    setPreviewSec(popularSegment.startSec);
  }, [popularSegment.startSec]);

  // Run preview timer when hovering (drives smooth archival preview or tracks playback progress)
  useEffect(() => {
    if (!enableHoverPreview || !isPreviewing) {
      setPreviewSec(popularSegment.startSec);
      return;
    }

    if (videoUrl && !videoPreviewFailed) {
      return;
    }

    const span = Math.max(4, popularSegment.endSec - popularSegment.startSec);
    const interval = window.setInterval(() => {
      setPreviewSec((prev) => {
        const next = prev + 0.5;
        if (next >= popularSegment.startSec + span) {
          return popularSegment.startSec;
        }
        return next;
      });
    }, 250);

    return () => window.clearInterval(interval);
  }, [
    enableHoverPreview,
    isPreviewing,
    popularSegment.startSec,
    popularSegment.endSec,
    videoUrl,
    videoPreviewFailed,
  ]);

  // Sync HTML5 muted <video> preview element when hovering over a real video stream
  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid || !videoUrl || videoPreviewFailed) return;

    if (!isPreviewing) {
      try {
        vid.pause();
      } catch {
        // Ignore pause errors in JSDOM
      }
      return;
    }

    const seekAndPlay = () => {
      const mediaDuration =
        Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : durationSec;
      const targetMediaStart = mapArchiveSecToMediaSec(
        popularSegment.startSec,
        durationSec,
        mediaDuration
      );
      try {
        vid.currentTime = Math.min(Math.max(0, mediaDuration - 0.5), targetMediaStart);
      } catch {
        // Ignore seek error before ready
      }
      try {
        const playResult = vid.play();
        if (playResult && typeof playResult.catch === 'function') {
          playResult.catch(() => {
            // Autoplay may be suppressed in headless/restricted environments
          });
        }
      } catch {
        // Ignore play errors in JSDOM
      }
    };

    if (vid.readyState >= 1) {
      seekAndPlay();
    } else {
      vid.addEventListener('loadedmetadata', seekAndPlay, { once: true });
    }

    return () => {
      vid.removeEventListener('loadedmetadata', seekAndPlay);
      try {
        vid.pause();
      } catch {
        // Ignore pause errors in JSDOM
      }
    };
  }, [isPreviewing, videoUrl, videoPreviewFailed, popularSegment.startSec, durationSec]);

  const hasValidImage = Boolean(displaySrc && !imgError);
  const isPortrait = orientation === 'portrait';
  const showActivePreview = enableHoverPreview && isPreviewing;

  const segmentLength = Math.max(1, popularSegment.endSec - popularSegment.startSec);
  const segmentProgressPct = Math.max(
    0,
    Math.min(100, ((previewSec - popularSegment.startSec) / segmentLength) * 100)
  );
  const currentRatio = Math.max(0, Math.min(1, previewSec / Math.max(1, durationSec)));
  const previewObjectPosition = showActivePreview
    ? getArchivalFrameObjectPosition(currentRatio)
    : undefined;

  const maxHeat = Math.max(1, ...popularSegment.heatmap);

  return (
    <div
      data-orientation={orientation}
      data-preview-active={showActivePreview ? 'true' : 'false'}
      data-preview-start={popularSegment.startSec}
      onMouseEnter={() => {
        if (enableHoverPreview) setIsPreviewing(true);
      }}
      onMouseLeave={() => setIsPreviewing(false)}
      className={`relative aspect-video w-full overflow-hidden ${
        isPortrait && hasValidImage
          ? 'bg-[#121312]'
          : 'bg-[#F2F2EF] dark:bg-[#171917]'
      } ${className}`}
    >
      {showActivePreview && videoUrl && !videoPreviewFailed ? (
        <video
          ref={previewVideoRef}
          src={videoUrl}
          poster={displaySrc || undefined}
          muted
          playsInline
          autoPlay
          preload="metadata"
          onError={() => setVideoPreviewFailed(true)}
          onTimeUpdate={(e) => {
            const vid = e.currentTarget;
            const mediaDuration =
              Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : null;
            const t = vid.currentTime;
            if (mediaDuration && isScaledArchivalReel(durationSec, mediaDuration)) {
              const mediaStart = mapArchiveSecToMediaSec(
                popularSegment.startSec,
                durationSec,
                mediaDuration
              );
              const mediaEnd = Math.min(mediaDuration - 0.1, mediaStart + 6.5);
              const span = Math.max(0.5, mediaEnd - mediaStart);
              const ratioInLoop = Math.max(0, Math.min(1, (t - mediaStart) / span));
              const archiveSpan = Math.max(1, popularSegment.endSec - popularSegment.startSec);
              setPreviewSec(popularSegment.startSec + ratioInLoop * archiveSpan);
              if (t >= mediaEnd) {
                vid.currentTime = mediaStart;
              }
            } else {
              const mappedArchiveSec = mapMediaSecToArchiveSec(t, mediaDuration, durationSec);
              setPreviewSec(mappedArchiveSec);
              if (t >= popularSegment.endSec) {
                vid.currentTime = popularSegment.startSec;
              }
            }
          }}
          className={`h-full w-full ${isPortrait ? 'object-contain bg-black' : 'object-cover'}`}
        />
      ) : hasValidImage ? (
        <img
          src={displaySrc}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgError(true)}
          style={previewObjectPosition ? { objectPosition: previewObjectPosition } : undefined}
          className={`h-full w-full transition-all duration-500 ease-out ${
            showActivePreview
              ? isPortrait
                ? 'scale-[1.03] object-contain'
                : 'scale-[1.07] object-cover'
              : isPortrait
              ? 'object-contain group-hover:scale-[1.02]'
              : 'object-cover group-hover:scale-[1.02]'
          }`}
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between border border-neutral-200 bg-[#F5F4F0] p-5 text-neutral-800 dark:border-[#262926] dark:bg-[#141614] dark:text-[#E5E6E2]">
          <div className="flex items-center justify-between text-[11px] font-mono tracking-wide text-neutral-500 dark:text-neutral-400">
            <span>{accessionCode}</span>
            <span className="tabular-nums">{eventYear}</span>
          </div>
          <div className="my-auto">
            <svg
              aria-hidden="true"
              viewBox="0 0 120 24"
              className="mb-3 h-4 w-24 text-neutral-300 dark:text-neutral-700"
              fill="none"
            >
              <line x1="0" y1="12" x2="120" y2="12" stroke="currentColor" strokeWidth="1" />
              <rect x="0" y="6" width="12" height="12" stroke="currentColor" strokeWidth="1" />
              <rect x="20" y="6" width="12" height="12" stroke="currentColor" strokeWidth="1" />
              <circle cx="52" cy="12" r="4" stroke="currentColor" strokeWidth="1" />
            </svg>
            <p className="font-serif text-base leading-snug line-clamp-2 text-neutral-900 dark:text-[#F2F2EF]">
              {alt}
            </p>
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            Salinan Pita Arsip · {region}
          </div>
        </div>
      )}

      {/* Active Popular-Segment Hover Preview Indicator */}
      {showActivePreview && (
        <>
          <div className="pointer-events-none absolute top-2 left-2 right-2 flex items-center justify-between gap-2">
            <span className="inline-flex max-w-[85%] items-center gap-1.5 bg-neutral-950/82 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-[1px]">
              <span className="h-1.5 w-1.5 shrink-0 bg-[#6BB392]" aria-hidden="true" />
              <span className="truncate">
                Pratinjau Populer ·{' '}
                <span className="font-mono tabular-nums">
                  {formatDuration(Math.floor(previewSec))}
                </span>
                {popularSegment.chapterTitle ? ` · ${popularSegment.chapterTitle}` : ''}
              </span>
            </span>
          </div>

          {/* Subtle Replay-Popularity Mini Heatmap + Preview Progress */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 pt-4 pb-1.5">
            <div className="mb-1 flex h-2.5 items-end gap-[2px]" aria-hidden="true">
              {popularSegment.heatmap.map((val, idx) => {
                const heightPct = Math.max(18, Math.round((val / maxHeat) * 100));
                const isPeak = idx === popularSegment.peakBucketIndex;
                return (
                  <span
                    key={idx}
                    style={{ height: `${heightPct}%` }}
                    className={`flex-1 ${
                      isPeak ? 'bg-[#6BB392]' : 'bg-white/35'
                    }`}
                  />
                );
              })}
            </div>
            <div className="h-0.5 w-full overflow-hidden bg-white/25">
              <div
                style={{ width: `${segmentProgressPct}%` }}
                className="h-full bg-[#6BB392] transition-[width] duration-200 ease-linear"
              />
            </div>
          </div>
        </>
      )}

      {showDuration && (
        <span
          className={`pointer-events-none absolute right-2.5 bg-neutral-950/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums transition-all ${
            showActivePreview ? 'bottom-5' : 'bottom-2.5'
          }`}
        >
          {showActivePreview
            ? `${formatDuration(Math.floor(previewSec))} / ${formatDuration(durationSec)}`
            : isPortrait
            ? `9:16 · ${formatDuration(durationSec)}`
            : formatDuration(durationSec)}
        </span>
      )}
    </div>
  );
};
