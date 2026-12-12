import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Play,
  Server,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  ProviderIntegrationsStatus,
  VideoItem,
  VideoSourceProvider,
} from '../types/archive';
import { archiveApi } from '../lib/api';
import {
  buildVideoPlaybackSources,
  parseProviderSourceInput,
  VIDEO_PROVIDER_META,
} from '../lib/videoSources';

interface VideoSourceManagerProps {
  video: VideoItem;
  providerStatus?: ProviderIntegrationsStatus;
  activeSourceId: string | null;
  onSelectSource: (sourceId: string) => void;
  onVideoUpdated: (video: VideoItem) => void;
  onClose: () => void;
}

type ManualProvider = Exclude<VideoSourceProvider, 'local'>;

export const VideoSourceManager: React.FC<VideoSourceManagerProps> = ({
  video,
  providerStatus,
  activeSourceId,
  onSelectSource,
  onVideoUpdated,
  onClose,
}) => {
  const [provider, setProvider] = useState<ManualProvider>('doodstream');
  const [rawInput, setRawInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [qualityInput, setQualityInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pushingProvider, setPushingProvider] = useState<
    'doodstream' | 'filemoon' | 'vidara' | 'streamtape' | null
  >(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const allSources = useMemo(
    () => buildVideoPlaybackSources(video),
    [video.id, video.videoUrl, video.sources, video.uploadedAt, video.technical]
  );

  const parsedPreview = useMemo(() => {
    if (!rawInput.trim()) return null;
    return parseProviderSourceInput(provider, rawInput);
  }, [provider, rawInput]);

  const hasLocalServerFile = Boolean(
    video.videoUrl &&
      (video.videoUrl.startsWith('/api/media/') || video.videoUrl.startsWith('/media/'))
  );

  const handleAddMirror = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    const validation = parseProviderSourceInput(provider, rawInput);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setSubmitting(true);
    try {
      const res = await archiveApi.addVideoSource(video.id, {
        provider,
        input: rawInput.trim(),
        label: labelInput.trim() || undefined,
        qualityLabel: qualityInput.trim() || undefined,
      });
      if (!res?.video?.id) {
        throw new Error('Respons server tidak memuat data video terbaru.');
      }
      onVideoUpdated(res.video);
      setRawInput('');
      setLabelInput('');
      setQualityInput('');
      setFeedback(
        `Sumber "${res.source?.label || VIDEO_PROVIDER_META[provider].shortLabel}" tersimpan di arsip server (${res.source?.url || validation.url}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan sumber video.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteMirror = async (sourceId: string, label: string) => {
    setError(null);
    setFeedback(null);
    setDeletingId(sourceId);
    try {
      const res = await archiveApi.deleteVideoSource(video.id, sourceId);
      if (!res?.video?.id) {
        throw new Error('Respons server tidak memuat data video terbaru.');
      }
      onVideoUpdated(res.video);
      if (activeSourceId === sourceId) {
        const nextSources = buildVideoPlaybackSources(res.video);
        if (nextSources[0]) {
          onSelectSource(nextSources[0].id);
        }
      }
      setFeedback(`Cermin "${label}" dihapus dari daftar sumber video.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus cermin video.');
    } finally {
      setDeletingId(null);
    }
  };

  const handlePushToHost = async (
    target: 'doodstream' | 'filemoon' | 'vidara' | 'streamtape'
  ) => {
    setError(null);
    setFeedback(null);
    setPushingProvider(target);
    try {
      const res = await archiveApi.pushVideoSource(video.id, { provider: target });
      if (!res?.video?.id) {
        throw new Error('Respons server tidak memuat data video terbaru.');
      }
      onVideoUpdated(res.video);
      setFeedback(
        `Berkas berhasil dikirim ke ${VIDEO_PROVIDER_META[target].name} dan tautan tersimpan di arsip server (${res.source?.url || ''}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal mengirim berkas ke ${target}.`);
    } finally {
      setPushingProvider(null);
    }
  };

  const inputPlaceholder =
    provider === 'doodstream'
      ? 'https://doodstream.com/e/abc123xyz atau cukup kode berkas (file_code)'
      : provider === 'filemoon'
      ? 'https://filemoon.sx/e/tnklyibwwpsh atau cukup kode berkas (file_code)'
      : provider === 'vidara'
      ? 'https://vidara.to/e/AbC123xY atau cukup kode berkas (filecode)'
      : provider === 'streamtape'
      ? 'https://streamtape.com/e/l4K3pBlRKAC7g2M atau cukup kode berkas (id)'
      : 'https://cdn.example.org/arsip/video.mp4 (Cloudflare R2 / GCS / S3)';

  return (
    <section
      aria-label="Pengelola sumber pemutaran hybrid"
      data-testid="video-source-manager"
      className="mt-4 border border-neutral-200 bg-[#FAFAF8] p-4 sm:p-5 dark:border-[#262926] dark:bg-[#121412]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3 dark:border-[#242824]">
        <div>
          <h2 className="font-serif text-base font-medium text-neutral-950 dark:text-[#F2F2EF]">
            Mode Hybrid — Sumber Pemutaran &amp; Cermin Eksternal
          </h2>
          <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
            Kelola server utama arsip bersama cermin Cloudflare R2/CDN, DoodStream, Filemoon,
            Vidara, atau Streamtape agar penonton dapat memilih sumber putar terbaik.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup pengelola sumber"
          className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Section 1: Active Sources List */}
      <div className="mt-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Daftar Sumber Aktif ({allSources.length})
        </p>
        <ul className="mt-2 divide-y divide-neutral-200 border border-neutral-200 bg-white dark:divide-[#232723] dark:border-[#262926] dark:bg-[#151715]">
          {allSources.map((src) => {
            const isPrimary = src.id === `primary-${video.id}`;
            const isCurrent = activeSourceId ? activeSourceId === src.id : isPrimary;
            return (
              <li
                key={src.id}
                data-testid={`managed-source-row-${src.provider}`}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Server className="h-3.5 w-3.5 shrink-0 text-[#154734] dark:text-[#6BB392]" />
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {src.label}
                    </span>
                    <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                      {VIDEO_PROVIDER_META[src.provider].shortLabel}
                      {src.qualityLabel ? ` · ${src.qualityLabel}` : ''}
                      {src.fileCode ? ` · kode ${src.fileCode}` : ''}
                    </span>
                    {isPrimary ? (
                      <span className="text-[10px] font-medium text-[#154734] dark:text-[#8CD5B3]">
                        (Utama)
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-[#154734] dark:text-[#8CD5B3]">
                        · Tersimpan
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                    {src.url}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectSource(src.id)}
                    className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      isCurrent
                        ? 'border-[#154734] bg-[#154734] text-white dark:border-[#6BB392] dark:bg-[#154734]'
                        : 'border-neutral-300 text-neutral-700 hover:border-neutral-500 hover:text-neutral-950 dark:border-[#303530] dark:text-neutral-300 dark:hover:border-neutral-400 dark:hover:text-white'
                    }`}
                  >
                    {src.playbackType === 'iframe' ? (
                      <ExternalLink className="h-3 w-3" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    <span>{isCurrent ? 'Aktif' : 'Putar'}</span>
                  </button>

                  {!isPrimary && (
                    <button
                      type="button"
                      data-testid={`delete-source-btn-${src.id}`}
                      disabled={deletingId === src.id}
                      onClick={() => handleDeleteMirror(src.id, src.label)}
                      aria-label={`Hapus sumber ${src.label}`}
                      className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2 py-1 text-[11px] text-neutral-600 transition-colors hover:border-red-300 hover:text-red-700 disabled:opacity-50 dark:border-[#2B302B] dark:text-neutral-400 dark:hover:border-red-800 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Section 2: Manual Link Form (DoodStream / Filemoon / Direct CDN) */}
      <form
        onSubmit={handleAddMirror}
        className="mt-5 border-t border-neutral-200 pt-4 text-xs dark:border-[#242824]"
      >
        <p className="font-medium text-neutral-900 dark:text-neutral-100">
          Tautkan Cermin Manual
        </p>
        <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
          Tempel tautan embed/unduh atau cukup kode berkas (<span className="font-mono">file_code</span>) dari DoodStream, Filemoon, Vidara, Streamtape, atau URL MP4 langsung.
        </p>

        {/* Provider Segmented Selector */}
        <div
          role="group"
          aria-label="Pilih penyedia cermin"
          className="mt-3 flex flex-wrap gap-2"
        >
          {(['doodstream', 'filemoon', 'vidara', 'streamtape', 'direct'] as const).map((item) => {
            const selected = provider === item;
            return (
              <button
                key={item}
                type="button"
                data-testid={`select-provider-${item}`}
                aria-pressed={selected}
                onClick={() => {
                  setProvider(item);
                  setError(null);
                }}
                className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  selected
                    ? 'border-[#154734] bg-[#154734] text-white dark:border-[#6BB392] dark:bg-[#154734]'
                    : 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-300'
                }`}
              >
                {item === 'direct'
                  ? 'Cermin Langsung (R2 / CDN / MP4)'
                  : VIDEO_PROVIDER_META[item].shortLabel}
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-6">
          <div className="sm:col-span-6">
            <label
              htmlFor="hybrid-source-input"
              className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
            >
              Tautan atau Kode Berkas ({VIDEO_PROVIDER_META[provider].shortLabel}) *
            </label>
            <div className="relative mt-1">
              <Link2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              <input
                id="hybrid-source-input"
                data-testid="source-input"
                type="text"
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                placeholder={inputPlaceholder}
                className="w-full rounded border border-neutral-300 bg-white py-2 pl-8 pr-3 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
            {parsedPreview && (
              <p
                className={`mt-1 text-[11px] ${
                  parsedPreview.ok
                    ? 'text-[#154734] dark:text-[#8CD5B3]'
                    : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                {parsedPreview.ok ? (
                  <>
                    Tautan siap pakai:{' '}
                    <span className="font-mono underline-offset-2">{parsedPreview.url}</span>
                  </>
                ) : (
                  parsedPreview.error
                )}
              </p>
            )}
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="hybrid-source-label"
              className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
            >
              Label Tombol (Opsional)
            </label>
            <input
              id="hybrid-source-label"
              data-testid="source-label-input"
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder={`mis. ${VIDEO_PROVIDER_META[provider].shortLabel} Server 2`}
              className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="hybrid-source-quality"
              className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
            >
              Kualitas (Opsional)
            </label>
            <input
              id="hybrid-source-quality"
              data-testid="source-quality-input"
              type="text"
              value={qualityInput}
              onChange={(e) => setQualityInput(e.target.value)}
              placeholder="720p / HD / Embed"
              className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
            />
          </div>

          <div className="flex items-end sm:col-span-1">
            <button
              type="submit"
              data-testid="add-source-submit-btn"
              disabled={submitting || !rawInput.trim()}
              className="w-full rounded bg-neutral-950 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
            >
              {submitting ? 'Menyimpan...' : 'Tambah'}
            </button>
          </div>
        </div>
      </form>

      {/* Section 3: Server-Side Auto Push to External Video Host APIs */}
      <div className="mt-5 border-t border-neutral-200 pt-4 text-xs dark:border-[#242824]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              Kirim Otomatis dari Server via API Resmi
            </p>
            <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              Unggah salinan berkas <span className="font-mono">.mp4</span> dari Server Utama langsung
              ke DoodStream, Filemoon, Vidara, atau Streamtape menggunakan kredensial Secrets server.
              Tautan hasil unggahan otomatis disimpan permanen ke arsip video ini.
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(
            [
              {
                id: 'doodstream' as const,
                name: 'DoodStream API',
                configured: Boolean(providerStatus?.doodstreamConfigured),
                envName: 'DOODSTREAM_API_KEY',
              },
              {
                id: 'filemoon' as const,
                name: 'Filemoon API',
                configured: Boolean(providerStatus?.filemoonConfigured),
                envName: 'FILEMOON_API_KEY',
              },
              {
                id: 'vidara' as const,
                name: 'Vidara API',
                configured: Boolean(providerStatus?.vidaraConfigured),
                envName: 'VIDARA_API_KEY',
              },
              {
                id: 'streamtape' as const,
                name: 'Streamtape API',
                configured: Boolean(providerStatus?.streamtapeConfigured),
                envName: 'STREAMTAPE_API_LOGIN + STREAMTAPE_API_KEY',
              },
            ] as const
          ).map((host) => (
            <div
              key={host.id}
              className="flex items-center justify-between gap-3 border border-neutral-200 bg-white px-3 py-2.5 dark:border-[#262926] dark:bg-[#151715]"
            >
              <div className="min-w-0">
                <p className="font-medium text-neutral-900 dark:text-neutral-100">{host.name}</p>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                  {host.configured ? (
                    <>
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[#154734] dark:text-[#6BB392]" />
                      <span>Kunci server aktif</span>
                    </>
                  ) : (
                    <span className="truncate">Belum disetel ({host.envName})</span>
                  )}
                </p>
              </div>
              <button
                type="button"
                data-testid={`push-source-btn-${host.id}`}
                disabled={!hasLocalServerFile || pushingProvider !== null}
                onClick={() => handlePushToHost(host.id)}
                className="inline-flex items-center gap-1.5 rounded border border-neutral-300 px-2.5 py-1.5 text-[11px] font-medium text-neutral-800 transition-colors hover:border-[#154734] hover:text-[#154734] disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-[#303530] dark:text-neutral-200 dark:hover:border-[#6BB392] dark:hover:text-[#8CD5B3]"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                <span>
                  {pushingProvider === host.id
                    ? 'Mengirim...'
                    : `Kirim ke ${VIDEO_PROVIDER_META[host.id].shortLabel}`}
                </span>
              </button>
            </div>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-xs font-medium text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {feedback && (
        <p
          role="status"
          data-testid="source-manager-feedback"
          className="mt-3 text-xs font-medium text-[#154734] dark:text-[#8CD5B3]"
        >
          {feedback}
        </p>
      )}
    </section>
  );
};
