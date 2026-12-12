import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  ScanFace,
  Server,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  FaceDetection,
  TimestampChapter,
  UserPlaybackPreferences,
  VideoItem,
  VideoSourceMirror,
} from '../types/archive';
import { formatDuration } from '../lib/validation';
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  getVideoOrientation,
  resolveFullscreenLayout,
  type RotationDegrees,
} from '../lib/videoFullscreen';
import {
  getArchivalFrameObjectPosition,
  getDefaultVideoFrameTimeSec,
} from '../lib/videoPreview';
import {
  mapArchiveSecToMediaSec,
  mapMediaSecToArchiveSec,
} from '../lib/videoPlayback';
import {
  buildVideoPlaybackSources,
  isSafeVideoSourceMirror,
} from '../lib/videoSources';

export interface FaceBoxDraft {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CapturedVideoFrame {
  imageBase64: string;
  mimeType: string;
}

interface VideoPlayerProps {
  video: VideoItem;
  currentTimeSec: number;
  onTimeChange: (sec: number) => void;
  onWatchProgress?: (sec: number) => void;
  selectedFaceId: string | null;
  onSelectFace: (face: FaceDetection) => void;
  markingMode?: boolean;
  onToggleMarkingMode?: () => void;
  draftBox?: FaceBoxDraft | null;
  onFrameMark?: (box: FaceBoxDraft) => void;
  onDetectVision?: (captured?: CapturedVideoFrame) => void;
  visionDetecting?: boolean;
  userPreferences?: UserPlaybackPreferences;
  onOpenPlaybackSettings?: () => void;
  selectedSourceId?: string | null;
  onSelectSource?: (sourceId: string) => void;
  canManageSources?: boolean;
  showSourceManager?: boolean;
  onToggleSourceManager?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  video,
  currentTimeSec,
  onTimeChange,
  onWatchProgress,
  selectedFaceId,
  onSelectFace,
  markingMode = false,
  onToggleMarkingMode,
  draftBox = null,
  onFrameMark,
  onDetectVision,
  visionDetecting = false,
  userPreferences = DEFAULT_PLAYBACK_PREFERENCES,
  onOpenPlaybackSettings,
  selectedSourceId,
  onSelectSource,
  canManageSources = false,
  showSourceManager = false,
  onToggleSourceManager,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [showFaces, setShowFaces] = useState(true);
  const [imgError, setImgError] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [mediaDurationSec, setMediaDurationSec] = useState<number | null>(null);
  const [mediaCurrentSec, setMediaCurrentSec] = useState<number>(0);

  const playbackSources = useMemo(
    () => buildVideoPlaybackSources(video),
    [video.id, video.videoUrl, video.sources, video.uploadedAt, video.technical]
  );

  const [internalSourceId, setInternalSourceId] = useState<string | null>(
    () => playbackSources[0]?.id ?? null
  );

  // Smart Fullscreen & Orientation State
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [manualRotation, setManualRotation] = useState<RotationDegrees | null>(null);
  const [measuredDims, setMeasuredDims] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const fullscreenOverlayRef = useRef<HTMLDivElement | null>(null);
  const lastReportedRef = useRef<number>(0);
  const lastWatchPingAtRef = useRef<number>(0);
  const resumeMediaTimeRef = useRef<number | null>(null);

  const resolvedSourceId = selectedSourceId !== undefined ? selectedSourceId : internalSourceId;
  const activeSource: VideoSourceMirror | null = useMemo(() => {
    if (playbackSources.length === 0) return null;
    if (resolvedSourceId) {
      const matched = playbackSources.find((s) => s.id === resolvedSourceId);
      if (matched) return matched;
    }
    return playbackSources[0];
  }, [playbackSources, resolvedSourceId]);

  const primaryNativeSource = useMemo(
    () => playbackSources.find((s) => s.playbackType === 'native') ?? null,
    [playbackSources]
  );

  const isIframeSource = Boolean(activeSource && activeSource.playbackType === 'iframe');
  const activeNativeVideoUrl = !isIframeSource
    ? activeSource?.url || video.videoUrl
    : undefined;
  const hasPlayableVideo = Boolean(activeNativeVideoUrl && !mediaError && !isIframeSource);

  // Reset per-video state when switching videos
  useEffect(() => {
    setImgError(false);
    setMediaError(false);
    setMediaDurationSec(null);
    setMediaCurrentSec(0);
    setIsPlaying(false);
    setMeasuredDims(null);
    setManualRotation(null);
    setInternalSourceId(playbackSources[0]?.id ?? null);
    lastReportedRef.current = 0;
    lastWatchPingAtRef.current = 0;
    resumeMediaTimeRef.current = null;
  }, [video.id]);

  // Clear stale media error when switching between native mirror URLs
  useEffect(() => {
    setMediaError(false);
  }, [activeNativeVideoUrl]);

  const handleSelectPlaybackSource = (source: VideoSourceMirror) => {
    if (activeSource?.id === source.id) return;
    if (!isIframeSource && source.playbackType === 'native') {
      resumeMediaTimeRef.current = videoElRef.current?.currentTime ?? mediaCurrentSec;
      setMediaError(false);
    } else if (source.playbackType === 'iframe') {
      setIsPlaying(false);
      setIsFullscreen(false);
    } else {
      setMediaError(false);
    }

    if (onSelectSource) {
      onSelectSource(source.id);
    } else {
      setInternalSourceId(source.id);
    }
  };

  // Track viewport size for smart mobile orientation calculations
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  const videoOrientation = useMemo(
    () => getVideoOrientation(video, measuredDims),
    [video.orientation, video.aspectRatio, measuredDims]
  );
  const isVerticalVideo = videoOrientation === 'portrait';

  const fullscreenLayout = useMemo(
    () =>
      resolveFullscreenLayout({
        videoOrientation,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        horizontalPreference: userPreferences.horizontalFullscreenMode,
        manualRotationOverride: manualRotation,
      }),
    [
      videoOrientation,
      viewport.width,
      viewport.height,
      userPreferences.horizontalFullscreenMode,
      manualRotation,
    ]
  );

  const isMobilePortraitViewport = viewport.width <= 900 && viewport.height > viewport.width;

  // Lock body scroll & listen for Escape / native screen orientation lock while in fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        resumeMediaTimeRef.current = videoElRef.current?.currentTime ?? mediaCurrentSec;
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    // Best-effort native orientation lock when supported by mobile browsers
    const orientationApi = (
      screen as Screen & {
        orientation?: {
          lock?: (mode: string) => Promise<void>;
          unlock?: () => void;
        };
      }
    )?.orientation;

    if (fullscreenLayout.orientationLock && typeof orientationApi?.lock === 'function') {
      orientationApi.lock(fullscreenLayout.orientationLock).catch(() => {
        // Fallback CSS rotation handles portrait-locked / desktop mobile viewports cleanly
      });
    }

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (typeof orientationApi?.unlock === 'function') {
        try {
          orientationApi.unlock();
        } catch {
          // Ignore unlock errors on unsupported browsers
        }
      }
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [isFullscreen, fullscreenLayout.orientationLock]);

  // Simulated archival tape timer when playing without an actual HTML5 video stream
  useEffect(() => {
    if (!isPlaying || hasPlayableVideo || isIframeSource) return;
    const intervalMs = Math.max(200, Math.round(1000 / playbackRate));
    const timer = window.setInterval(() => {
      onTimeChange(
        currentTimeSec + 1 >= video.durationSec ? 0 : currentTimeSec + 1
      );
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, hasPlayableVideo, isIframeSource, video.durationSec, currentTimeSec, playbackRate, onTimeChange]);

  // Sync real HTML5 video element when available (supports proportional mapping for archival reels)
  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !hasPlayableVideo) return;
    el.muted = isMuted;
    el.playbackRate = playbackRate;

    const effectiveDuration =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : mediaDurationSec;
    if (effectiveDuration && effectiveDuration > 0 && resumeMediaTimeRef.current === null) {
      const targetMediaSec = mapArchiveSecToMediaSec(
        currentTimeSec,
        video.durationSec,
        effectiveDuration
      );
      if (Math.abs(el.currentTime - targetMediaSec) > 0.65) {
        try {
          el.currentTime = targetMediaSec;
          setMediaCurrentSec(targetMediaSec);
        } catch {
          // Ignore seek before metadata ready
        }
      }
    }

    if (isPlaying) {
      if (el.paused) {
        try {
          const playResult = el.play();
          if (playResult && typeof playResult.catch === 'function') {
            playResult.catch(() => setIsPlaying(false));
          }
        } catch {
          // Ignore JSDOM play() errors
        }
      }
    } else if (!el.paused) {
      try {
        el.pause();
      } catch {
        // Ignore JSDOM pause() errors
      }
    }
  }, [
    isPlaying,
    isMuted,
    playbackRate,
    currentTimeSec,
    hasPlayableVideo,
    isFullscreen,
    video.durationSec,
    mediaDurationSec,
  ]);

  // Periodically report watch progress for recommendation engine (throttled in real time)
  useEffect(() => {
    if (!onWatchProgress) return;
    const now = Date.now();
    if (
      currentTimeSec >= lastReportedRef.current + 15 &&
      now - lastWatchPingAtRef.current >= 5000
    ) {
      lastReportedRef.current = currentTimeSec;
      lastWatchPingAtRef.current = now;
      onWatchProgress(currentTimeSec);
    }
  }, [currentTimeSec, onWatchProgress]);

  const activeChapter: TimestampChapter | null = useMemo(() => {
    if (video.timestamps.length === 0) return null;
    let found: TimestampChapter | null = null;
    for (const ch of video.timestamps) {
      if (ch.timeSec <= currentTimeSec) {
        found = ch;
      }
    }
    return found;
  }, [video.timestamps, currentTimeSec]);

  const progressPct =
    hasPlayableVideo && mediaDurationSec && mediaDurationSec > 0
      ? Math.min(100, Math.max(0, (mediaCurrentSec / mediaDurationSec) * 100))
      : video.durationSec > 0
      ? Math.min(100, Math.max(0, (currentTimeSec / video.durationSec) * 100))
      : 0;

  const displayedCurrentSec =
    hasPlayableVideo && mediaDurationSec && mediaDurationSec > 0
      ? Math.floor(mediaCurrentSec)
      : currentTimeSec;
  const displayedTotalSec =
    hasPlayableVideo && mediaDurationSec && mediaDurationSec > 0
      ? Math.round(mediaDurationSec)
      : video.durationSec;

  const handleTogglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    if (next && onWatchProgress && lastReportedRef.current === 0) {
      lastReportedRef.current = Math.max(1, currentTimeSec);
      onWatchProgress(Math.max(10, currentTimeSec));
    }
  };

  const handleCycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 0.75];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
  };

  const handleSeekBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    let ratio = 0;
    if (isFullscreen && fullscreenLayout.rotationDeg === 90) {
      // Bar is rotated 90° clockwise: visual left->right maps to clientY top->bottom
      ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0;
    } else if (isFullscreen && fullscreenLayout.rotationDeg === -90) {
      // Bar is rotated -90° counter-clockwise: visual left->right maps to clientY bottom->top
      ratio = rect.height > 0 ? (rect.bottom - e.clientY) / rect.height : 0;
    } else {
      ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
    }
    const clampedRatio = Math.min(1, Math.max(0, ratio));
    const nextSec = Math.round(clampedRatio * video.durationSec);
    if (hasPlayableVideo && videoElRef.current && mediaDurationSec && mediaDurationSec > 0) {
      const targetMedia = mapArchiveSecToMediaSec(nextSec, video.durationSec, mediaDurationSec);
      try {
        videoElRef.current.currentTime = targetMedia;
        setMediaCurrentSec(targetMedia);
      } catch {
        // Ignore seek error
      }
    }
    onTimeChange(nextSec);
    if (onWatchProgress && nextSec > lastReportedRef.current) {
      lastReportedRef.current = nextSec;
      onWatchProgress(nextSec);
    }
  };

  const handleFrameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!markingMode) {
      handleTogglePlay();
      return;
    }
    if (!onFrameMark) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const clickX = ((e.clientX - rect.left) / rect.width) * 100;
    const clickY = ((e.clientY - rect.top) / rect.height) * 100;
    const width = isVerticalVideo ? 20 : 12;
    const height = isVerticalVideo ? 12 : 20;
    const x = Number(Math.max(1, Math.min(99 - width, clickX - width / 2)).toFixed(1));
    const y = Number(Math.max(1, Math.min(99 - height, clickY - height / 2)).toFixed(1));
    onFrameMark({ x, y, width, height });
  };

  const handleTriggerVisionDetect = () => {
    if (!onDetectVision || visionDetecting) return;
    const videoEl = videoElRef.current;
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      try {
        const maxW = 1024;
        const scale = Math.min(1, maxW / videoEl.videoWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          onDetectVision({ imageBase64: dataUrl, mimeType: 'image/jpeg' });
          return;
        }
      } catch {
        // Fall back to server-side archive image if canvas is tainted
      }
    }
    onDetectVision(undefined);
  };

  const handleEnterFullscreen = () => {
    resumeMediaTimeRef.current = videoElRef.current?.currentTime ?? mediaCurrentSec;
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    setManualRotation(null);
    setHudVisible(true);
    setIsFullscreen(true);
  };

  const handleExitFullscreen = () => {
    resumeMediaTimeRef.current = videoElRef.current?.currentTime ?? mediaCurrentSec;
    setIsFullscreen(false);
    setManualRotation(null);
  };

  const handleCycleManualRotation = () => {
    const current = fullscreenLayout.rotationDeg;
    if (current === 0) {
      setManualRotation(userPreferences.horizontalFullscreenMode === 'auto-rotate-ccw' ? -90 : 90);
    } else if (current === 90) {
      setManualRotation(0);
    } else {
      setManualRotation(0);
    }
  };

  const renderMediaContent = (inFullscreen: boolean) => {
    const mountVideoHere = hasPlayableVideo && inFullscreen === isFullscreen;

    return (
    <>
      {mountVideoHere && activeNativeVideoUrl ? (
        <video
          ref={videoElRef}
          src={activeNativeVideoUrl}
          poster={video.videoFrameThumbnailUrl || video.thumbnailUrl || undefined}
          playsInline
          preload="metadata"
          onError={() => setMediaError(true)}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (el.videoWidth > 0 && el.videoHeight > 0) {
              setMeasuredDims({ width: el.videoWidth, height: el.videoHeight });
            }
            const loadedDur =
              Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
            if (loadedDur) {
              setMediaDurationSec(loadedDur);
            }

            let targetSeek: number | null = null;
            if (resumeMediaTimeRef.current !== null) {
              targetSeek = Math.min(
                Math.max(0, (loadedDur ?? video.durationSec) - 0.1),
                resumeMediaTimeRef.current
              );
              resumeMediaTimeRef.current = null;
            } else if (currentTimeSec > 0 && loadedDur) {
              targetSeek = mapArchiveSecToMediaSec(currentTimeSec, video.durationSec, loadedDur);
            } else if (
              !isPlaying &&
              currentTimeSec === 0 &&
              video.videoFrameTimeSec &&
              !video.videoFrameThumbnailUrl &&
              loadedDur
            ) {
              targetSeek = mapArchiveSecToMediaSec(
                video.videoFrameTimeSec,
                video.durationSec,
                loadedDur
              );
            }

            if (targetSeek !== null) {
              try {
                el.currentTime = targetSeek;
                setMediaCurrentSec(targetSeek);
              } catch {
                // Ignore seek failure before ready
              }
            }

            el.muted = isMuted;
            el.playbackRate = playbackRate;
            if (isPlaying) {
              try {
                const p = el.play();
                if (p && typeof p.catch === 'function') {
                  p.catch(() => setIsPlaying(false));
                }
              } catch {
                // Ignore JSDOM play() errors
              }
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const dur =
              Number.isFinite(el.duration) && el.duration > 0 ? el.duration : mediaDurationSec;
            setMediaCurrentSec(el.currentTime);
            const mappedArchiveSec = mapMediaSecToArchiveSec(
              el.currentTime,
              dur,
              video.durationSec
            );
            if (mappedArchiveSec !== currentTimeSec) {
              onTimeChange(mappedArchiveSec);
            }
          }}
          onEnded={() => setIsPlaying(false)}
          className={`h-full w-full bg-black ${
            inFullscreen && isVerticalVideo && isMobilePortraitViewport
              ? 'object-cover'
              : 'object-contain'
          }`}
        />
      ) : (video.videoFrameThumbnailUrl || video.thumbnailUrl) && !imgError ? (
        <img
          src={video.videoFrameThumbnailUrl || video.thumbnailUrl}
          alt={video.title}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setMeasuredDims({ width: img.naturalWidth, height: img.naturalHeight });
            }
          }}
          onError={() => setImgError(true)}
          style={
            video.videoFrameThumbnailUrl
              ? undefined
              : {
                  objectPosition: getArchivalFrameObjectPosition(
                    (isPlaying || currentTimeSec > 0
                      ? currentTimeSec
                      : getDefaultVideoFrameTimeSec(video)) / Math.max(1, video.durationSec)
                  ),
                }
          }
          className={`h-full w-full transition-all duration-700 ${
            inFullscreen
              ? isVerticalVideo
                ? 'object-cover'
                : 'object-contain bg-black'
              : 'object-cover'
          } ${isPlaying ? 'scale-[1.03]' : 'scale-100'}`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#141614] px-8 text-center text-[#E5E6E2]">
          <span className="font-mono text-xs tracking-wider text-neutral-400">
            {video.accessionCode} · {video.metadata.region} ({video.metadata.eventYear})
          </span>
          <p className="mt-2 max-w-md font-serif text-xl">{video.title}</p>
          <p className="mt-2 text-xs text-neutral-400">
            Pemutar arsip analog digitalisasi — klik putar untuk menyimak tahapan penanda waktu.
          </p>
        </div>
      )}

      {/* Measured bottom scrim for legibility */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/80 via-black/35 to-transparent"
      />

      {/* Centered click-to-play affordance when paused */}
      {!isPlaying && !markingMode && !inFullscreen && hasPlayableVideo && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/30 bg-black/60 text-white backdrop-blur-[2px] transition-transform duration-150">
            <Play className="ml-0.5 h-6 w-6 fill-white" />
          </div>
        </div>
      )}

      {/* Active frame-marking guidance banner */}
      {markingMode && !inFullscreen && (
        <div className="pointer-events-none absolute left-3 top-3 z-10 max-w-md border border-white/25 bg-neutral-950/90 px-3 py-1.5 text-xs text-white">
          Mode penandaan wajah aktif — klik pada wajah tokoh di bingkai video untuk menempatkan kotak penanda.
        </div>
      )}

      {/* Interactive Face Recognition Overlay */}
      {showFaces &&
        video.faces.map((face) => {
          const isSelected = selectedFaceId === face.id;
          const isLabeled = Boolean(face.personName);
          const hasSuggestion = !isLabeled && Boolean(face.suggestedPersonName);
          const boxLabel = isLabeled
            ? face.verifiedByCommunity
              ? face.personName!
              : `${face.personName} · ${Math.round(face.confidence * 100)}%`
            : hasSuggestion
            ? `Usulan: ${face.suggestedPersonName} · ${Math.round(face.confidence * 100)}%`
            : 'Perlu label';

          return (
            <button
              key={face.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectFace(face);
              }}
              aria-label={
                isLabeled
                  ? `Pilih wajah ${face.personName}`
                  : hasSuggestion
                  ? `Verifikasi usulan wajah ${face.suggestedPersonName}`
                  : 'Beri label wajah belum teridentifikasi'
              }
              style={{
                left: `${face.box.x}%`,
                top: `${face.box.y}%`,
                width: `${face.box.width}%`,
                height: `${face.box.height}%`,
              }}
              className={`group absolute border transition-all duration-150 ${
                markingMode && !inFullscreen ? 'pointer-events-none opacity-45' : ''
              } ${
                isSelected
                  ? 'z-20 border-[#8CD5B3] bg-[#154734]/20'
                  : isLabeled
                  ? 'z-10 border-white/80 hover:z-20 hover:border-white bg-black/5'
                  : hasSuggestion
                  ? 'z-10 border-[#8CD5B3]/90 border-dashed hover:z-20 hover:border-[#8CD5B3] bg-black/10'
                  : 'z-10 border-amber-300/90 border-dashed hover:z-20 hover:border-amber-200 bg-black/10'
              }`}
            >
              <span
                className={`absolute -bottom-6 left-0 whitespace-nowrap px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums transition-opacity ${
                  markingMode && !inFullscreen
                    ? 'opacity-0'
                    : isSelected
                    ? 'bg-[#154734] opacity-100'
                    : 'bg-neutral-950/90 opacity-0 group-hover:opacity-100'
                }`}
              >
                {boxLabel}
              </span>
            </button>
          );
        })}

      {/* Draft bounding box placed directly on frame */}
      {draftBox && !inFullscreen && (
        <div
          aria-label="Kotak penanda wajah baru"
          style={{
            left: `${draftBox.x}%`,
            top: `${draftBox.y}%`,
            width: `${draftBox.width}%`,
            height: `${draftBox.height}%`,
          }}
          className="pointer-events-none absolute border-2 border-dashed border-[#8CD5B3] bg-[#154734]/25"
        >
          <span className="absolute -bottom-6 left-0 whitespace-nowrap bg-[#154734] px-1.5 py-0.5 text-[11px] font-medium text-white">
            Posisi wajah baru
          </span>
        </div>
      )}

      {/* Active chapter subtitle caption */}
      {activeChapter && !inFullscreen && (
        <div className="pointer-events-none absolute bottom-3 left-4 right-4 flex items-end justify-between gap-4">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-white/95 drop-shadow">
              <span className="font-mono text-white/75 mr-2 tabular-nums">
                {formatDuration(activeChapter.timeSec)}
              </span>
              {activeChapter.title}
            </p>
          </div>
        </div>
      )}
    </>
    );
  };

  // Fullscreen rotated stage inline style (strictly compositor transform for mobile smart rotation)
  const rotatedStageStyle: React.CSSProperties = fullscreenLayout.isRotated
    ? {
        position: 'absolute',
        left: '50%',
        top: '50%',
        width: `${viewport.height}px`,
        height: `${viewport.width}px`,
        transform: `translate(-50%, -50%) rotate(${fullscreenLayout.rotationDeg}deg)`,
        transformOrigin: 'center center',
      }
    : {
        position: 'relative',
        width: '100%',
        height: '100%',
      };

  return (
    <>
      <div
        data-video-orientation={videoOrientation}
        className="w-full overflow-hidden border border-neutral-200 bg-neutral-950 dark:border-[#262926]"
      >
        {/* Viewport frame: adapts cleanly for 9:16 vertical videos vs 16:9 horizontal videos */}
        {isIframeSource && activeSource && isSafeVideoSourceMirror(activeSource) ? (
          isVerticalVideo ? (
            <div className="flex w-full justify-center bg-[#0B0C0B] py-0 sm:py-3">
              <div
                data-testid="vertical-video-stage"
                className="relative aspect-[9/16] w-full max-w-[400px] max-h-[76vh] overflow-hidden bg-black"
              >
                <iframe
                  key={activeSource.id}
                  src={activeSource.url}
                  title={`${video.title} — ${activeSource.label}`}
                  referrerPolicy="no-referrer"
                  allow="autoplay; fullscreen; picture-in-picture"
                  allowFullScreen
                  sandbox="allow-scripts allow-same-origin allow-presentation allow-forms"
                  data-testid="external-source-iframe"
                  data-source-provider={activeSource.provider}
                  className="h-full w-full border-0 bg-black"
                />
              </div>
            </div>
          ) : (
            <div
              data-testid="horizontal-video-stage"
              className="relative aspect-video w-full overflow-hidden bg-neutral-950"
            >
              <iframe
                key={activeSource.id}
                src={activeSource.url}
                title={`${video.title} — ${activeSource.label}`}
                referrerPolicy="no-referrer"
                allow="autoplay; fullscreen; picture-in-picture"
                allowFullScreen
                sandbox="allow-scripts allow-same-origin allow-presentation allow-forms"
                data-testid="external-source-iframe"
                data-source-provider={activeSource.provider}
                className="h-full w-full border-0 bg-black"
              />
            </div>
          )
        ) : isVerticalVideo ? (
          <div className="flex w-full justify-center bg-[#0B0C0B] py-0 sm:py-3">
            <div
              onClick={handleFrameClick}
              data-testid="vertical-video-stage"
              className={`relative aspect-[9/16] w-full max-w-[400px] max-h-[76vh] overflow-hidden bg-black select-none ${
                markingMode ? 'cursor-crosshair' : 'cursor-pointer'
              }`}
            >
              {renderMediaContent(false)}
            </div>
          </div>
        ) : (
          <div
            onClick={handleFrameClick}
            data-testid="horizontal-video-stage"
            className={`relative aspect-video w-full overflow-hidden bg-neutral-950 select-none ${
              markingMode ? 'cursor-crosshair' : 'cursor-pointer'
            }`}
          >
            {renderMediaContent(false)}
          </div>
        )}

        {/* Controls Bar (Native HTML5 controls vs External Embed Notice) */}
        {isIframeSource && activeSource ? (
          <div
            data-testid="external-source-notice"
            className="flex flex-wrap items-center justify-between gap-2.5 border-t border-neutral-800 bg-[#111211] px-4 py-2.5 text-xs text-neutral-300"
          >
            <p className="min-w-0 leading-relaxed">
              Pemutar eksternal <span className="font-medium text-white">{activeSource.label}</span>{' '}
              aktif. Overlay wajah, lompat bab, dan layar penuh cerdas tersedia pada{' '}
              <span className="text-[#8CD5B3]">Server Utama</span>.
            </p>
            {primaryNativeSource && (
              <button
                type="button"
                data-testid="back-to-primary-source-btn"
                onClick={() => handleSelectPlaybackSource(primaryNativeSource)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-[#6BB392]/60 bg-[#154734]/40 px-2.5 py-1 text-xs font-medium text-[#E8EFEA] transition-colors hover:border-[#8CD5B3] hover:bg-[#154734]/70 whitespace-nowrap shrink-0"
              >
                <span>Kembali ke {primaryNativeSource.label}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="border-t border-neutral-800 bg-[#111211] px-4 py-3 text-neutral-200">
          {/* Timeline scrubber with chapter ticks */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Garis waktu pemutaran video"
            aria-valuemin={0}
            aria-valuemax={video.durationSec}
            aria-valuenow={currentTimeSec}
            onClick={handleSeekBarClick}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                onTimeChange(Math.min(video.durationSec, currentTimeSec + 15));
              } else if (e.key === 'ArrowLeft') {
                onTimeChange(Math.max(0, currentTimeSec - 15));
              }
            }}
            className="group relative mb-3 flex h-5 cursor-pointer items-center"
          >
            <div className="relative h-1 w-full bg-neutral-700 transition-all group-hover:h-1.5">
              <div
                className="h-full bg-[#6BB392]"
                style={{ width: `${progressPct}%` }}
              />
              {video.timestamps.map((ch) => {
                const leftPct =
                  video.durationSec > 0
                    ? Math.min(99, Math.max(0, (ch.timeSec / video.durationSec) * 100))
                    : 0;
                return (
                  <span
                    key={ch.id}
                    title={`${formatDuration(ch.timeSec)} — ${ch.title}`}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-1/2 h-2.5 w-[2px] -translate-y-1/2 bg-white/85"
                  />
                );
              })}
            </div>
          </div>

          {/* Transport buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-neutral-700 px-2.5 py-1.5 font-medium text-white transition-colors hover:border-neutral-500 hover:bg-neutral-800 whitespace-nowrap shrink-0"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? 'Aktifkan suara' : 'Bisukan suara'}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center text-neutral-300 transition-colors hover:text-white"
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              <span className="font-mono text-xs text-neutral-300 tabular-nums whitespace-nowrap">
                {formatDuration(displayedCurrentSec)} / {formatDuration(displayedTotalSec)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onDetectVision && (
                <button
                  type="button"
                  onClick={handleTriggerVisionDetect}
                  disabled={visionDetecting}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 transition-colors hover:border-[#8CD5B3] hover:text-[#8CD5B3] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{visionDetecting ? 'Mendeteksi...' : 'Deteksi Visi AI'}</span>
                </button>
              )}

              {onToggleMarkingMode && (
                <button
                  type="button"
                  onClick={onToggleMarkingMode}
                  aria-pressed={markingMode}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded border px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                    markingMode
                      ? 'border-[#8CD5B3] bg-[#154734]/40 text-[#8CD5B3]'
                      : 'border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white'
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>{markingMode ? 'Selesai Tandai' : 'Tandai di Bingkai'}</span>
                </button>
              )}

              {(video.faces.length > 0 || markingMode) && (
                <button
                  type="button"
                  onClick={() => setShowFaces((s) => !s)}
                  aria-pressed={showFaces}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 px-2 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                    showFaces
                      ? 'text-[#8CD5B3]'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  <ScanFace className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {showFaces ? 'Sembunyikan Wajah' : 'Tampilkan Wajah'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCycleSpeed}
                aria-label="Ubah kecepatan putar"
                className="min-h-[36px] px-1.5 font-mono text-xs text-neutral-300 transition-colors hover:text-white tabular-nums whitespace-nowrap shrink-0"
              >
                {playbackRate}x
              </button>

              {onOpenPlaybackSettings && (
                <button
                  type="button"
                  onClick={onOpenPlaybackSettings}
                  aria-label="Pengaturan pemutaran"
                  title="Pengaturan layar penuh"
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded border border-neutral-700 text-neutral-300 transition-colors hover:border-neutral-500 hover:text-white shrink-0"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={handleEnterFullscreen}
                aria-label="Masuk layar penuh"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:border-[#8CD5B3] hover:text-[#8CD5B3] whitespace-nowrap shrink-0"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Layar Penuh</span>
              </button>
            </div>
          </div>
          </div>
        )}

        {/* Hybrid Multi-Source Switcher Bar */}
        {(playbackSources.length > 0 || canManageSources) && (
          <div
            data-testid="video-source-switcher"
            className="flex flex-wrap items-center justify-between gap-2.5 border-t border-neutral-800/90 bg-[#0D0E0D] px-4 py-2.5 text-xs text-neutral-300"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-400 whitespace-nowrap shrink-0">
                <Server className="h-3.5 w-3.5 text-neutral-500" />
                <span>Sumber Putar:</span>
              </span>
              {playbackSources.map((src, idx) => {
                const isSelected = activeSource?.id === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    data-testid={`source-btn-${src.provider}-${idx}`}
                    data-source-id={src.id}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectPlaybackSource(src)}
                    className={`inline-flex min-h-[30px] items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'border-[#6BB392] bg-[#154734]/45 text-white'
                        : 'border-neutral-800 bg-neutral-900/60 text-neutral-300 hover:border-neutral-600 hover:text-white'
                    }`}
                  >
                    <span>{src.label}</span>
                    {src.qualityLabel && (
                      <span className="font-mono text-[10px] text-neutral-400">
                        · {src.qualityLabel}
                      </span>
                    )}
                    {src.playbackType === 'iframe' && (
                      <ExternalLink className="h-3 w-3 text-neutral-400" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            {canManageSources && onToggleSourceManager && (
              <button
                type="button"
                data-testid="toggle-source-manager-btn"
                aria-expanded={showSourceManager}
                onClick={onToggleSourceManager}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showSourceManager
                    ? 'border-[#8CD5B3] bg-[#154734]/35 text-[#8CD5B3]'
                    : 'border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white'
                }`}
              >
                <span>{showSourceManager ? 'Tutup Pengelola Sumber' : '+ Kelola Sumber'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Smart Immersive Fullscreen Overlay */}
      {isFullscreen && (
        <div
          ref={fullscreenOverlayRef}
          role="dialog"
          aria-modal="true"
          aria-label={`Pemutar layar penuh: ${video.title}`}
          data-testid="smart-fullscreen-overlay"
          data-fullscreen-mode={fullscreenLayout.mode}
          data-rotation={String(fullscreenLayout.rotationDeg)}
          data-video-orientation={videoOrientation}
          className="fixed inset-0 z-50 overflow-hidden bg-black text-white"
        >
          <div
            data-testid="smart-fullscreen-stage"
            style={rotatedStageStyle}
            className="flex flex-col items-center justify-center bg-black transition-transform duration-200 ease-out"
          >
            {/* Fullscreen Media Surface */}
            <div
              onClick={() => setHudVisible((v) => !v)}
              className={`relative flex items-center justify-center overflow-hidden bg-black ${
                fullscreenLayout.mode === 'vertical-fill'
                  ? isMobilePortraitViewport
                    ? 'h-full w-full'
                    : 'h-full aspect-[9/16] max-w-full'
                  : fullscreenLayout.mode === 'portrait-letterbox'
                  ? 'w-full aspect-video max-h-full'
                  : 'h-full w-full'
              }`}
            >
              {renderMediaContent(true)}
            </div>

            {/* Fullscreen Top HUD Bar */}
            {hudVisible && (
              <div className="pointer-events-auto absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 pb-6 pt-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">{video.title}</p>
                  <p className="truncate font-mono text-[11px] text-neutral-300">
                    {fullscreenLayout.statusLabel}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!isVerticalVideo && isMobilePortraitViewport && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCycleManualRotation();
                      }}
                      aria-label={
                        fullscreenLayout.isRotated
                          ? 'Kembalikan ke posisi tegak'
                          : 'Putar ke mode lanskap'
                      }
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-white/25 bg-black/55 px-3 py-2 text-xs font-medium text-white backdrop-blur-xs transition-colors hover:border-[#8CD5B3] whitespace-nowrap"
                    >
                      <RotateCw className="h-4 w-4" />
                      <span>{fullscreenLayout.isRotated ? 'Tegak' : 'Putar'}</span>
                    </button>
                  )}

                  {onOpenPlaybackSettings && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenPlaybackSettings();
                      }}
                      aria-label="Pengaturan layar penuh"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-white/25 bg-black/55 text-white backdrop-blur-xs transition-colors hover:border-[#8CD5B3]"
                    >
                      <SlidersHorizontal className="h-4 w-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleExitFullscreen();
                    }}
                    aria-label="Keluar layar penuh"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-white/25 bg-black/55 px-3 py-2 text-xs font-medium text-white backdrop-blur-xs transition-colors hover:border-white whitespace-nowrap"
                  >
                    <Minimize2 className="h-4 w-4" />
                    <span>Keluar</span>
                  </button>
                </div>
              </div>
            )}

            {/* Fullscreen Bottom Controls Bar */}
            {hudVisible && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-4 pt-8"
              >
                {activeChapter && (
                  <p className="mb-2 truncate text-xs text-white/90">
                    <span className="mr-2 font-mono text-white/70 tabular-nums">
                      {formatDuration(activeChapter.timeSec)}
                    </span>
                    {activeChapter.title}
                  </p>
                )}

                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Garis waktu layar penuh"
                  aria-valuemin={0}
                  aria-valuemax={video.durationSec}
                  aria-valuenow={currentTimeSec}
                  onClick={handleSeekBarClick}
                  className="mb-3 flex h-6 cursor-pointer items-center"
                >
                  <div className="relative h-1.5 w-full bg-white/30">
                    <div
                      className="h-full bg-[#8CD5B3]"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? 'Jeda video layar penuh' : 'Putar video layar penuh'}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-white/25 bg-black/50 px-3.5 py-2 font-medium text-white whitespace-nowrap"
                    >
                      {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsMuted((m) => !m)}
                      aria-label={isMuted ? 'Aktifkan suara' : 'Bisukan suara'}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center text-white/90"
                    >
                      {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    </button>

                    <span className="font-mono text-xs text-white/90 tabular-nums whitespace-nowrap">
                      {formatDuration(displayedCurrentSec)} / {formatDuration(displayedTotalSec)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {video.faces.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowFaces((s) => !s)}
                        aria-pressed={showFaces}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 px-2.5 text-xs whitespace-nowrap ${
                          showFaces ? 'text-[#8CD5B3]' : 'text-white/70'
                        }`}
                      >
                        <ScanFace className="h-4 w-4" />
                        <span className="hidden sm:inline">Wajah</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleCycleSpeed}
                      aria-label="Kecepatan putar layar penuh"
                      className="min-h-[44px] px-2 font-mono text-xs text-white/90 tabular-nums"
                    >
                      {playbackRate}x
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
