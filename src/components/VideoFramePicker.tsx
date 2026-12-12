import React, { useEffect, useRef, useState } from 'react';
import { Film, ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import { formatDuration } from '../lib/validation';
import {
  clampFrameTimeSec,
  extractVideoFrameDataUrl,
  getArchivalFrameObjectPosition,
  parseFrameTimeInput,
  stepFrameTimeByWheel,
} from '../lib/videoPreview';

interface VideoFramePickerProps {
  durationSec: number;
  videoUrl?: string;
  sourceStillUrl?: string;
  initialFrameTimeSec: number;
  initialFrameThumbnailUrl?: string;
  initialCustomThumbnailUrl?: string;
  currentPlaybackSec?: number;
  orientation?: 'landscape' | 'portrait' | 'square';
  /** If provided, renders as a standalone saveable editor (VideoDetailView); otherwise controlled/inline for UploadModal */
  onSave?: (payload: {
    videoFrameTimeSec: number;
    videoFrameThumbnailUrl: string | null;
    customThumbnailUrl: string | null;
  }) => Promise<void>;
  onChange?: (state: {
    videoFrameTimeSec: number;
    videoFrameThumbnailUrl?: string;
    customThumbnailUrl?: string;
  }) => void;
  saving?: boolean;
}

async function resizeImageFileToDataUrl(file: File, maxWidth = 960): Promise<string> {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Gunakan berkas gambar berformat JPEG, PNG, atau WebP.');
  }
  if (file.size > 6 * 1024 * 1024) {
    throw new Error('Ukuran gambar maksimal 6 MB.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Berkas gambar tidak dapat diproses.'));
      img.onload = () => {
        try {
          const scale = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.84));
        } catch {
          resolve(rawUrl);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export const VideoFramePicker: React.FC<VideoFramePickerProps> = ({
  durationSec,
  videoUrl,
  sourceStillUrl,
  initialFrameTimeSec,
  initialFrameThumbnailUrl,
  initialCustomThumbnailUrl,
  currentPlaybackSec,
  orientation = 'landscape',
  onSave,
  onChange,
  saving = false,
}) => {
  const safeDuration = Math.max(1, Math.floor(durationSec));
  const [frameTimeSec, setFrameTimeSec] = useState<number>(
    clampFrameTimeSec(initialFrameTimeSec, safeDuration)
  );
  const [manualInput, setManualInput] = useState<string>(
    formatDuration(clampFrameTimeSec(initialFrameTimeSec, safeDuration))
  );
  const [manualError, setManualError] = useState<string | null>(null);
  const [extractedFrameUrl, setExtractedFrameUrl] = useState<string | undefined>(
    initialFrameThumbnailUrl
  );
  const [extracting, setExtracting] = useState(false);

  const [customThumbUrl, setCustomThumbUrl] = useState<string | undefined>(
    initialCustomThumbnailUrl
  );
  const [customThumbError, setCustomThumbError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const customFileInputRef = useRef<HTMLInputElement | null>(null);
  const framePreviewRef = useRef<HTMLDivElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const frameTimeRef = useRef<number>(frameTimeSec);
  frameTimeRef.current = frameTimeSec;

  // Sync if duration changes drastically (e.g. UploadModal duration updated)
  useEffect(() => {
    setFrameTimeSec((prev) => {
      const clamped = clampFrameTimeSec(prev, safeDuration);
      setManualInput(formatDuration(clamped));
      return clamped;
    });
  }, [safeDuration]);

  // Notify parent in inline/controlled mode (UploadModal)
  useEffect(() => {
    onChange?.({
      videoFrameTimeSec: frameTimeSec,
      videoFrameThumbnailUrl: extractedFrameUrl,
      customThumbnailUrl: customThumbUrl,
    });
  }, [frameTimeSec, extractedFrameUrl, customThumbUrl, onChange]);

  // Debounced extraction of real video frame when videoUrl is present
  useEffect(() => {
    if (!videoUrl) return;
    let cancelled = false;
    setExtracting(true);
    const timer = window.setTimeout(async () => {
      const url = await extractVideoFrameDataUrl(videoUrl, frameTimeSec, 640, safeDuration);
      if (!cancelled) {
        if (url) setExtractedFrameUrl(url);
        setExtracting(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [videoUrl, frameTimeSec, safeDuration]);

  const applyFrameTime = (nextSec: number) => {
    const clamped = clampFrameTimeSec(nextSec, safeDuration);
    frameTimeRef.current = clamped;
    setFrameTimeSec(clamped);
    setManualInput(formatDuration(clamped));
    setManualError(null);
    setSaveFeedback(null);
  };

  // Attach native non-passive wheel listeners so scrolling scrubs the video frame smoothly without scrolling the page
  useEffect(() => {
    const targets = [framePreviewRef.current, sliderRef.current, manualInputRef.current].filter(
      Boolean
    ) as HTMLElement[];
    if (targets.length === 0) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const next = stepFrameTimeByWheel(
        frameTimeRef.current,
        e.deltaY,
        safeDuration,
        e.shiftKey
      );
      applyFrameTime(next);
    };

    for (const el of targets) {
      el.addEventListener('wheel', handleNativeWheel, { passive: false });
    }
    return () => {
      for (const el of targets) {
        el.removeEventListener('wheel', handleNativeWheel);
      }
    };
  }, [safeDuration]);

  const handleManualInputCommit = () => {
    const parsed = parseFrameTimeInput(manualInput, safeDuration);
    if (parsed === null) {
      setManualError('Gunakan format mm:ss (mis. 02:15) atau jumlah detik (mis. 135).');
      return;
    }
    applyFrameTime(parsed);
  };

  const handleCustomThumbFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCustomThumbError(null);
    setSaveFeedback(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      setCustomThumbUrl(dataUrl);
    } catch (err) {
      setCustomThumbError(
        err instanceof Error ? err.message : 'Gagal memuat thumbnail kustom.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveClick = async () => {
    if (!onSave) return;
    setSaveFeedback(null);
    try {
      await onSave({
        videoFrameTimeSec: frameTimeSec,
        videoFrameThumbnailUrl: extractedFrameUrl ?? null,
        customThumbnailUrl: customThumbUrl ?? null,
      });
      setSaveFeedback(
        `Tersimpan: thumbnail halaman video pada ${formatDuration(frameTimeSec)}${
          customThumbUrl ? ' & thumbnail kustom katalog aktif.' : '.'
        }`
      );
    } catch (err) {
      setSaveFeedback(
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan thumbnail.'
      );
    }
  };

  const ratio = Math.max(0, Math.min(1, frameTimeSec / safeDuration));
  const previewSrc = extractedFrameUrl || sourceStillUrl;
  const isPortrait = orientation === 'portrait';

  return (
    <div
      data-testid="video-frame-picker"
      className="space-y-4 border border-neutral-200 bg-[#FAFAF8] p-4 dark:border-[#262926] dark:bg-[#121412]"
    >
      {/* Part 1: Video-Page Frame Thumbnail (Always from actual video frame) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Film className="h-3.5 w-3.5 text-[#154734] dark:text-[#6BB392]" />
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-[#F2F2EF]">
              Thumbnail Halaman Video (Frame Asli Video)
            </h3>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[#154734] dark:text-[#6BB392]">
            Titik terpilih: {formatDuration(frameTimeSec)} / {formatDuration(safeDuration)}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
          Pada halaman video, thumbnail selalu mengambil frame langsung dari video. Geser slider,
          ketik waktu manual, atau gunakan scroll mouse pada pratinjau / kontrol waktu.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[200px_1fr]">
          {/* Scrollable Frame Preview Box */}
          <div
            ref={framePreviewRef}
            data-testid="frame-picker-preview"
            title="Putar roda scroll mouse untuk menggeser titik frame video (tahan Shift untuk 1 detik)"
            className="relative aspect-video w-full cursor-ns-resize overflow-hidden border border-neutral-300 bg-neutral-950 dark:border-[#2E322E]"
          >
            {previewSrc ? (
              <img
                src={previewSrc}
                alt={`Pratinjau frame video pada ${formatDuration(frameTimeSec)}`}
                referrerPolicy="no-referrer"
                style={
                  extractedFrameUrl
                    ? undefined
                    : { objectPosition: getArchivalFrameObjectPosition(ratio) }
                }
                className={`h-full w-full transition-all duration-150 ${
                  isPortrait ? 'object-contain' : 'object-cover'
                }`}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center px-3 text-center text-[11px] text-neutral-400">
                <span className="font-mono">{formatDuration(frameTimeSec)}</span>
                <span className="mt-1 text-[10px]">Frame video asli</span>
              </div>
            )}
            <span className="pointer-events-none absolute right-1.5 bottom-1.5 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums">
              {extracting ? 'Memuat...' : formatDuration(frameTimeSec)}
            </span>
          </div>

          {/* Slider + Manual Input + Wheel Scrub Controls */}
          <div className="flex flex-col justify-between gap-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <label htmlFor="frame-time-slider">Slider Titik Frame (bisa digeser dengan scroll)</label>
                <span className="font-mono tabular-nums">{Math.round(ratio * 100)}%</span>
              </div>
              <input
                ref={sliderRef}
                id="frame-time-slider"
                data-testid="frame-time-slider"
                type="range"
                min={0}
                max={safeDuration}
                step={1}
                value={frameTimeSec}
                onChange={(e) => applyFrameTime(Number(e.target.value))}
                className="w-full accent-[#154734] dark:accent-[#6BB392]"
              />
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label
                  htmlFor="frame-time-manual"
                  className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Input Manual (mm:ss atau detik, dukung scroll)
                </label>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    ref={manualInputRef}
                    id="frame-time-manual"
                    data-testid="frame-time-manual"
                    type="text"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      setManualError(null);
                    }}
                    onBlur={handleManualInputCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleManualInputCommit();
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        applyFrameTime(frameTimeSec + (e.shiftKey ? 1 : 5));
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        applyFrameTime(frameTimeSec - (e.shiftKey ? 1 : 5));
                      }
                    }}
                    placeholder="02:15"
                    className="w-28 rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                  />
                  <button
                    type="button"
                    onClick={handleManualInputCommit}
                    className="rounded border border-neutral-300 px-2.5 py-1.5 text-[11px] font-medium text-neutral-800 hover:bg-neutral-100 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1E221E]"
                  >
                    Terapkan
                  </button>
                </div>
              </div>

              {currentPlaybackSec !== undefined && (
                <button
                  type="button"
                  onClick={() => applyFrameTime(currentPlaybackSec)}
                  className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100 dark:border-[#2E322E] dark:text-neutral-300 dark:hover:bg-[#1E221E]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Gunakan Posisi Putar ({formatDuration(currentPlaybackSec)})</span>
                </button>
              )}
            </div>

            {manualError && (
              <p className="text-[11px] text-red-700 dark:text-red-400">{manualError}</p>
            )}
          </div>
        </div>
      </div>

      {/* Part 2: Optional Custom Thumbnail for Catalog / Cards Outside Video Page */}
      <div className="border-t border-neutral-200 pt-3.5 dark:border-[#262926]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ImagePlus className="h-3.5 w-3.5 text-neutral-600 dark:text-neutral-400" />
            <h4 className="text-xs font-semibold text-neutral-900 dark:text-[#F2F2EF]">
              Thumbnail Kustom untuk Katalog &amp; Daftar Lain (Opsional)
            </h4>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={customFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleCustomThumbFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => customFileInputRef.current?.click()}
              className="rounded border border-neutral-300 px-2.5 py-1 text-[11px] font-medium text-neutral-800 hover:bg-neutral-100 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1E221E]"
            >
              {customThumbUrl ? 'Ganti Gambar Kustom' : 'Unggah Thumbnail Kustom'}
            </button>
            {customThumbUrl && (
              <button
                type="button"
                onClick={() => {
                  setCustomThumbUrl(undefined);
                  setSaveFeedback(null);
                }}
                aria-label="Hapus thumbnail kustom"
                className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[11px] text-neutral-600 hover:text-red-700 dark:border-[#2E322E] dark:text-neutral-400 dark:hover:text-red-400"
              >
                <Trash2 className="h-3 w-3" />
                <span>Hapus</span>
              </button>
            )}
          </div>
        </div>
        <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
          Thumbnail kustom tampil di halaman jelajah, koleksi, dan daftar tokoh — halaman video
          tetap memakai frame asli video di atas.
        </p>

        {customThumbUrl && (
          <div className="mt-2.5 flex items-center gap-3">
            <img
              src={customThumbUrl}
              alt="Pratinjau thumbnail kustom katalog"
              className="h-14 w-24 border border-neutral-300 object-cover dark:border-[#2E322E]"
            />
            <span className="text-[11px] text-[#154734] dark:text-[#6BB392]">
              Thumbnail kustom aktif untuk kartu katalog &amp; daftar lain.
            </span>
          </div>
        )}
        {customThumbError && (
          <p className="mt-1.5 text-[11px] text-red-700 dark:text-red-400">{customThumbError}</p>
        )}
      </div>

      {/* Save Action when used as standalone editor in VideoDetailView */}
      {onSave && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-3 dark:border-[#262926]">
          <div className="min-w-0 flex-1">
            {saveFeedback && (
              <p className="text-[11px] text-[#154734] dark:text-[#8CD5B3]">{saveFeedback}</p>
            )}
          </div>
          <button
            type="button"
            data-testid="save-frame-thumbnail-btn"
            onClick={handleSaveClick}
            disabled={saving}
            className="rounded-md bg-[#154734] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
          >
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan Thumbnail'}
          </button>
        </div>
      )}
    </div>
  );
};
