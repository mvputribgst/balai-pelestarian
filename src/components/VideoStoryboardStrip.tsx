import React, { useEffect, useMemo, useState } from 'react';
import {
  computeBalancedFramePoints,
  extractVideoFrameDataUrl,
  getArchivalFrameObjectPosition,
  STORYBOARD_FRAME_COUNT,
} from '../lib/videoPreview';
import type { VideoItem } from '../types/archive';

interface VideoStoryboardStripProps {
  video: VideoItem;
  currentTimeSec: number;
  onSeek: (timeSec: number) => void;
}

export const VideoStoryboardStrip: React.FC<VideoStoryboardStripProps> = ({
  video,
  currentTimeSec,
  onSeek,
}) => {
  const frames = useMemo(
    () =>
      computeBalancedFramePoints(
        video.durationSec,
        video.timestamps,
        STORYBOARD_FRAME_COUNT
      ),
    [video.durationSec, video.timestamps]
  );

  const [extractedFrames, setExtractedFrames] = useState<Record<number, string>>({});
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setExtractedFrames({});

    if (!video.videoUrl) return;

    const targetPoints = computeBalancedFramePoints(
      video.durationSec,
      undefined,
      STORYBOARD_FRAME_COUNT
    );

    let cancelled = false;
    const extractAll = async () => {
      for (const frame of targetPoints) {
        if (cancelled) break;
        const dataUrl = await extractVideoFrameDataUrl(
          video.videoUrl!,
          frame.timeSec,
          320,
          video.durationSec
        );
        if (cancelled) break;
        if (dataUrl) {
          setExtractedFrames((prev) => ({ ...prev, [frame.index]: dataUrl }));
        }
      }
    };

    void extractAll();
    return () => {
      cancelled = true;
    };
  }, [video.id, video.videoUrl, video.durationSec]);

  // Identify frame nearest to current playback position
  const activeFrameIndex = useMemo(() => {
    let bestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const f of frames) {
      const diff = Math.abs(f.timeSec - currentTimeSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = f.index;
      }
    }
    return bestIdx;
  }, [frames, currentTimeSec]);

  // Always use the video's own source still/frames here, never custom catalog thumbnails
  const sourceStill = video.thumbnailUrl;
  const isPortrait = video.orientation === 'portrait';

  return (
    <section
      aria-label="Cuplikan otomatis 8 titik video"
      data-testid="video-storyboard-strip"
      className="mt-4 border border-neutral-200 bg-[#FAFAF8] p-3.5 dark:border-[#262926] dark:bg-[#121412]"
    >
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-xs font-medium tracking-wide text-neutral-900 dark:text-[#F2F2EF]">
            8 Cuplikan Otomatis Video
          </h2>
          <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
            Awal hingga akhir secara seimbang
          </span>
        </div>
        <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
          Pilih cuplikan untuk melompat ke titik waktu
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {frames.map((frame) => {
          const isActive = frame.index === activeFrameIndex;
          const frameSrc = extractedFrames[frame.index] || (!imgFailed ? sourceStill : '');

          return (
            <button
              key={frame.index}
              type="button"
              data-testid={`storyboard-frame-${frame.index}`}
              onClick={() => onSeek(frame.timeSec)}
              aria-label={`Cuplikan ${frame.index + 1} pada ${frame.label}${
                frame.chapterTitle ? ` — ${frame.chapterTitle}` : ''
              }`}
              title={
                frame.chapterTitle
                  ? `${frame.label} · ${frame.chapterTitle}`
                  : `Lompat ke ${frame.label}`
              }
              className={`group flex flex-col overflow-hidden border text-left transition-colors ${
                isActive
                  ? 'border-[#154734] bg-white dark:border-[#6BB392] dark:bg-[#191C19]'
                  : 'border-neutral-200 bg-white hover:border-neutral-400 dark:border-[#262926] dark:bg-[#151715] dark:hover:border-neutral-600'
              }`}
            >
              <div
                className={`relative aspect-video w-full overflow-hidden ${
                  isPortrait ? 'bg-[#111211]' : 'bg-neutral-900'
                }`}
              >
                {frameSrc ? (
                  <img
                    src={frameSrc}
                    alt={`Cuplikan frame ${frame.index + 1} (${frame.label})`}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onError={() => {
                      if (!extractedFrames[frame.index]) {
                        setImgFailed(true);
                      }
                    }}
                    style={
                      extractedFrames[frame.index]
                        ? undefined
                        : { objectPosition: getArchivalFrameObjectPosition(frame.ratio) }
                    }
                    className={`h-full w-full transition-transform duration-300 group-hover:scale-[1.05] ${
                      isPortrait ? 'object-contain' : 'object-cover'
                    }`}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-[#181A18] font-mono text-[10px] text-neutral-400">
                    #{frame.index + 1}
                  </div>
                )}

                <span className="pointer-events-none absolute right-1 bottom-1 bg-black/78 px-1 py-0.5 font-mono text-[10px] text-white tabular-nums">
                  {frame.label}
                </span>
                <span className="pointer-events-none absolute top-1 left-1 bg-black/65 px-1 py-0.5 font-mono text-[9px] text-neutral-200 tabular-nums">
                  {frame.index + 1}/8
                </span>
              </div>

              <div className="px-1.5 py-1">
                <p className="truncate text-[10px] leading-tight text-neutral-600 dark:text-neutral-300">
                  {frame.chapterTitle || `Titik ${Math.round(frame.ratio * 100)}%`}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
