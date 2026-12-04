import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import type {
  Channel,
  Collection,
  DuplicateDifferenceType,
  DuplicatePairMatch,
  DuplicateScanReport,
  UserInteractionState,
  VideoItem,
} from '../types/archive';
import {
  detectDuplicateVideos,
  getResolutionLabel,
  resolveTechnicalSpec,
} from '../lib/duplicateDetection';
import { archiveApi } from '../lib/api';
import { formatDuration } from '../lib/validation';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface DuplicatesViewProps {
  videos: VideoItem[];
  channels: Channel[];
  dismissedDuplicatePairs: string[];
  onSelectVideo: (videoId: string) => void;
  onDuplicatesUpdated: (payload: {
    videos?: VideoItem[];
    collections?: Collection[];
    interactions?: UserInteractionState;
    dismissedDuplicatePairs?: string[];
  }) => void;
}

type DiffFilter = 'semua' | DuplicateDifferenceType;

const FILTER_OPTIONS: Array<{ id: DiffFilter; label: string }> = [
  { id: 'semua', label: 'Semua' },
  { id: 'watermark', label: 'Watermark' },
  { id: 'crop', label: 'Crop' },
  { id: 'resolution', label: 'Resolusi' },
  { id: 'duration', label: 'Durasi' },
  { id: 'extension', label: 'Ekstensi' },
];

function formatStorageMb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2).replace('.', ',')} GB`;
  }
  return `${Math.round(mb).toLocaleString('id-ID')} MB`;
}

export const DuplicatesView: React.FC<DuplicatesViewProps> = ({
  videos,
  channels,
  dismissedDuplicatePairs,
  onSelectVideo,
  onDuplicatesUpdated,
}) => {
  const [serverReport, setServerReport] = useState<DuplicateScanReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [diffFilter, setDiffFilter] = useState<DiffFilter>('semua');
  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);
  const [mergeMetadata, setMergeMetadata] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const localReport = useMemo(
    () => detectDuplicateVideos(videos, { dismissedPairs: dismissedDuplicatePairs }),
    [videos, dismissedDuplicatePairs]
  );

  const report = serverReport ?? localReport;

  useEffect(() => {
    setServerReport(null);
  }, [videos, dismissedDuplicatePairs]);

  const videoMap = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);
  const channelMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const filteredPairs = useMemo(() => {
    if (diffFilter === 'semua') return report.duplicatePairs;
    return report.duplicatePairs.filter((pair) =>
      pair.differences.some((d) => d.type === diffFilter)
    );
  }, [report.duplicatePairs, diffFilter]);

  const activePair: DuplicatePairMatch | null = useMemo(() => {
    if (filteredPairs.length === 0) return null;
    if (selectedPairKey) {
      const found = filteredPairs.find((p) => p.pairKey === selectedPairKey);
      if (found) return found;
    }
    return filteredPairs[0];
  }, [filteredPairs, selectedPairKey]);

  const archivedVideos = useMemo(
    () => videos.filter((v) => Boolean(v.archivedDuplicateOf)),
    [videos]
  );

  const handleRescan = async () => {
    setScanning(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await archiveApi.getDuplicates();
      setServerReport(res.report);
      onDuplicatesUpdated({ dismissedDuplicatePairs: res.dismissedDuplicatePairs });
      setFeedback(
        `Pemindaian selesai: ${res.report.duplicatePairs.length} pasangan duplikat terdeteksi dari ${res.report.activeVideosCount} arsip aktif.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memindai ulang katalog duplikat.');
    } finally {
      setScanning(false);
    }
  };

  const handleResolvePair = async (keepVideoId: string, archiveVideoId: string) => {
    setBusyAction(`resolve-${keepVideoId}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await archiveApi.resolveDuplicate({
        keepVideoId,
        archiveVideoId,
        mergeMetadata,
      });
      setServerReport(res.report);
      onDuplicatesUpdated({
        videos: res.videos,
        collections: res.collections,
        interactions: res.interactions,
      });
      setFeedback(
        `Master "${res.keepVideo.accessionCode}" dipertahankan${
          mergeMetadata ? ' dengan metadata & penanda waktu tergabung' : ''
        }. Salinan "${res.archivedVideo.accessionCode}" telah diarsipkan.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyelesaikan pasangan duplikat.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDismissPair = async (pairKey: string) => {
    setBusyAction(`dismiss-${pairKey}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await archiveApi.dismissDuplicate({ pairKey });
      setServerReport(res.report);
      onDuplicatesUpdated({ dismissedDuplicatePairs: res.dismissedDuplicatePairs });
      setFeedback('Pasangan ditandai sebagai bukan duplikat dan tidak akan muncul kembali.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengabaikan pasangan duplikat.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreArchived = async (videoId: string) => {
    setBusyAction(`restore-${videoId}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await archiveApi.restoreDuplicate(videoId);
      setServerReport(res.report);
      onDuplicatesUpdated({ videos: res.videos });
      setFeedback(`Arsip "${res.video.accessionCode}" dipulihkan kembali ke katalog aktif.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulihkan arsip duplikat.');
    } finally {
      setBusyAction(null);
    }
  };

  const videoA = activePair ? videoMap.get(activePair.videoAId) ?? null : null;
  const videoB = activePair ? videoMap.get(activePair.videoBId) ?? null : null;

  const renderComparisonCard = (
    video: VideoItem,
    partner: VideoItem,
    quality: DuplicatePairMatch['qualityA'],
    isRecommended: boolean
  ) => {
    const spec = resolveTechnicalSpec(video);
    const channel = channelMap.get(video.channelId);

    return (
      <div
        className={`flex flex-col border p-4 sm:p-5 transition-colors ${
          isRecommended
            ? 'border-[#154734] bg-[#F7FAF8] dark:border-[#6BB392] dark:bg-[#131915]'
            : 'border-neutral-200 bg-white dark:border-[#262926] dark:bg-[#141614]'
        }`}
      >
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-neutral-600 dark:text-neutral-400">
              {video.accessionCode}
            </span>
            {isRecommended && (
              <>
                <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-[#154734] dark:text-[#6BB392]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Rekomendasi Master Terbaik
                </span>
              </>
            )}
          </div>
          <span className="font-mono text-xs font-medium tabular-nums text-neutral-900 dark:text-[#F2F2EF]">
            Skor {quality.score}/100
          </span>
        </div>

        <button
          type="button"
          onClick={() => onSelectVideo(video.id)}
          aria-label={`Putar pratinjau ${video.title}`}
          className="block w-full text-left"
        >
          <ArchiveThumbnail
            src={video.thumbnailUrl}
            customThumbnailUrl={video.customThumbnailUrl}
            videoUrl={video.videoUrl}
            timestamps={video.timestamps}
            replayHeatmap={video.replayHeatmap}
            faces={video.faces}
            alt={video.title}
            accessionCode={video.accessionCode}
            region={video.metadata.region}
            eventYear={video.metadata.eventYear}
            durationSec={video.durationSec}
            orientation={video.orientation}
          />
        </button>

        <h3 className="mt-3.5 font-serif text-base font-medium leading-snug text-neutral-950 dark:text-[#F2F2EF]">
          {video.title}
        </h3>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
          {channel?.name ?? 'Balai Pelestarian'} · {video.metadata.region} ·{' '}
          <span className="tabular-nums">{video.metadata.eventYear}</span>
        </p>

        <dl className="mt-4 space-y-2 border-t border-neutral-200 pt-3.5 text-xs dark:border-[#262926]">
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Berkas &amp; Ekstensi</dt>
            <dd className="text-right font-mono text-neutral-900 dark:text-neutral-100 break-all">
              {spec.fileName} (.{spec.fileExtension.toUpperCase()})
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Resolusi</dt>
            <dd className="text-right font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
              {getResolutionLabel(spec.width, spec.height)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Durasi</dt>
            <dd className="text-right font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
              {formatDuration(video.durationSec)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Bingkai (Crop)</dt>
            <dd
              className={`text-right font-mono tabular-nums ${
                spec.cropPercent > 0
                  ? 'text-amber-800 dark:text-amber-300'
                  : 'text-[#154734] dark:text-[#6BB392]'
              }`}
            >
              {spec.cropPercent > 0 ? `Terpotong ${spec.cropPercent}%` : 'Utuh (0%)'}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Watermark</dt>
            <dd
              className={`text-right ${
                spec.hasWatermark
                  ? 'text-amber-800 dark:text-amber-300'
                  : 'text-[#154734] dark:text-[#6BB392]'
              }`}
            >
              {spec.hasWatermark ? spec.watermarkLabel || 'Terdeteksi' : 'Bersih'}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Bitrate &amp; Ukuran</dt>
            <dd className="text-right font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
              {(spec.bitrateKbps / 1000).toFixed(1)} Mbps · {formatStorageMb(spec.fileSizeMb)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-neutral-500 dark:text-neutral-400">Kelengkapan Arsip</dt>
            <dd className="text-right tabular-nums text-neutral-800 dark:text-neutral-200">
              {video.timestamps.length} penanda · {video.faces.length} wajah ·{' '}
              {video.views.toLocaleString('id-ID')} tayangan
            </dd>
          </div>
        </dl>

        {/* Transparent strengths / drawbacks */}
        <div className="mt-4 flex-1 space-y-1.5 border-t border-neutral-200 pt-3 text-xs dark:border-[#262926]">
          {quality.strengths.slice(0, 3).map((item) => (
            <p key={item} className="text-[#154734] dark:text-[#8CD5B3]">
              + {item}
            </p>
          ))}
          {quality.drawbacks.slice(0, 3).map((item) => (
            <p key={item} className="text-neutral-600 dark:text-neutral-400">
              − {item}
            </p>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-3.5 dark:border-[#262926]">
          <button
            type="button"
            onClick={() => onSelectVideo(video.id)}
            className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Buka Video</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleResolvePair(video.id, partner.id)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
              isRecommended
                ? 'bg-[#154734] text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white'
                : 'border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 dark:border-[#2E322E] dark:bg-[#181B18] dark:text-neutral-200 dark:hover:bg-[#222622]'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>
              {busyAction === `resolve-${video.id}`
                ? 'Memproses...'
                : isRecommended
                ? 'Pertahankan Master Ini'
                : 'Pilih Ini sebagai Master'}
            </span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-neutral-200 pb-6 dark:border-[#262926] sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-wider text-[#154734] dark:text-[#6BB392]">
            Kurasi Kualitas Arsip
          </p>
          <h1 className="mt-1.5 font-serif text-3xl font-medium tracking-tight text-neutral-950 dark:text-[#F2F2EF]">
            Deteksi &amp; Perbandingan Video Duplikat
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
            Mendeteksi salinan persis maupun tidak persis akibat perbedaan ekstensi berkas,
            pemangkasan durasi, penurunan resolusi, pemotongan bingkai (crop), dan keberadaan
            watermark, lengkap dengan rekomendasi master terbaik.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRescan}
          disabled={scanning}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-900 whitespace-nowrap shrink-0 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF] dark:hover:bg-[#1F231F]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
          <span>{scanning ? 'Memindai Arsip...' : 'Pindai Ulang Arsip'}</span>
        </button>
      </header>

      {/* KPI Strip */}
      <section
        aria-label="Ringkasan pemindaian duplikat"
        className="grid grid-cols-2 gap-4 border-b border-neutral-200 py-5 dark:border-[#262926] lg:grid-cols-4"
      >
        <div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Pasangan Terindikasi</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
            {report.duplicatePairs.length}
          </p>
        </div>
        <div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Arsip Aktif Dipindai</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
            {report.activeVideosCount}
          </p>
        </div>
        <div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Potensi Penghematan</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#154734] dark:text-[#6BB392]">
            {formatStorageMb(report.potentialSavingsMb)}
          </p>
        </div>
        <div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Salinan Diarsipkan</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
            {report.archivedDuplicatesCount}
          </p>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className="mt-5 border border-[#154734]/30 bg-[#F4F9F6] px-4 py-3 text-xs text-[#154734] dark:border-[#6BB392]/30 dark:bg-[#131C16] dark:text-[#8CD5B3]"
        >
          {feedback}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mt-5 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* Difference Filter Bar */}
      <div
        role="tablist"
        aria-label="Saring berdasarkan jenis perbedaan duplikat"
        className="mt-6 flex items-center gap-1 overflow-x-auto border-b border-neutral-200 pb-4 dark:border-[#262926]"
      >
        {FILTER_OPTIONS.map((opt) => {
          const count =
            opt.id === 'semua'
              ? report.duplicatePairs.length
              : report.byDifferenceType[opt.id] ?? 0;
          const isActive = diffFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setDiffFilter(opt.id)}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-neutral-950 text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]'
                  : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-400 dark:hover:bg-[#1A1D1A] dark:hover:text-[#F2F2EF]'
              }`}
            >
              {opt.label}{' '}
              <span className="ml-1 font-mono tabular-nums opacity-75">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Dashboard */}
      {filteredPairs.length === 0 ? (
        <section className="py-16 text-center">
          <Copy className="mx-auto h-7 w-7 text-neutral-400" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
            {report.duplicatePairs.length === 0
              ? 'Tidak ada video duplikat terdeteksi'
              : 'Tidak ada pasangan untuk jenis perbedaan ini'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
            {report.duplicatePairs.length === 0
              ? 'Seluruh arsip aktif pada katalog Balai Pelestarian saat ini unik dan bersih dari salinan ganda.'
              : 'Coba pilih penyaring "Semua" untuk melihat pasangan duplikat lain yang ditemukan.'}
          </p>
          {diffFilter !== 'semua' && (
            <button
              type="button"
              onClick={() => setDiffFilter('semua')}
              className="mt-4 rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1A1D1A]"
            >
              Tampilkan Semua Pasangan
            </button>
          )}
        </section>
      ) : (
        <div className="mt-7 grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left Rail: Detected Pairs Queue */}
          <aside aria-label="Daftar pasangan duplikat" className="lg:col-span-4">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Daftar Duplikat ({filteredPairs.length})
              </h2>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                Urut kemiripan
              </span>
            </div>

            <div className="divide-y divide-neutral-200 border border-neutral-200 dark:divide-[#262926] dark:border-[#262926]">
              {filteredPairs.map((pair) => {
                const a = videoMap.get(pair.videoAId);
                const b = videoMap.get(pair.videoBId);
                if (!a || !b) return null;
                const isSelected = activePair?.pairKey === pair.pairKey;
                const pct = Math.round(pair.similarityScore * 100);
                return (
                  <button
                    key={pair.pairKey}
                    type="button"
                    onClick={() => setSelectedPairKey(pair.pairKey)}
                    aria-pressed={isSelected}
                    className={`block w-full p-4 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#F3F7F4] dark:bg-[#161D18]'
                        : 'bg-white hover:bg-neutral-50 dark:bg-[#111311] dark:hover:bg-[#171A17]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium tabular-nums text-[#154734] dark:text-[#6BB392]">
                        Kemiripan {pct}%
                      </span>
                      <span className="font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                        Hemat {formatStorageMb(pair.potentialSavingsMb)}
                      </span>
                    </div>

                    <p className="mt-1.5 text-sm font-semibold leading-snug text-neutral-950 dark:text-[#F2F2EF]">
                      {a.title}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      vs {b.title}
                    </p>

                    <p className="mt-2 text-[11px] text-neutral-600 dark:text-neutral-400">
                      {pair.differences.map((d) => d.label).join(' · ') || 'Salinan identik'}
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Workspace: Side-by-Side Comparison & Smart Recommendation */}
          {activePair && videoA && videoB && (
            <section
              aria-label="Panel perbandingan dan rekomendasi master"
              className="lg:col-span-8"
            >
              {/* Smart Recommendation Summary */}
              <div className="border border-neutral-200 bg-[#F7F7F5] p-5 dark:border-[#262926] dark:bg-[#141614]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-2 font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                    <Sparkles className="h-4 w-4 text-[#154734] dark:text-[#6BB392]" />
                    <span>Rekomendasi Cerdas Master Arsip</span>
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                    Visual {Math.round(activePair.visualSimilarity * 100)}% · Metadata{' '}
                    {Math.round(activePair.metadataSimilarity * 100)}% · Rasio Durasi{' '}
                    {Math.round(activePair.durationRatio * 100)}%
                  </span>
                </div>

                <p className="mt-2.5 text-sm leading-relaxed text-neutral-800 dark:text-neutral-200">
                  {activePair.recommendationSummary}
                </p>

                {activePair.differences.length > 0 && (
                  <div className="mt-4 border-t border-neutral-200 pt-3.5 dark:border-[#262926]">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Perbedaan Tidak Persis yang Terdeteksi
                    </p>
                    <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
                      {activePair.differences.map((diff) => (
                        <li
                          key={`${diff.type}-${diff.detail}`}
                          className="text-neutral-700 dark:text-neutral-300"
                        >
                          <span className="font-medium text-neutral-950 dark:text-[#F2F2EF]">
                            {diff.label}:
                          </span>{' '}
                          {diff.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="mt-4 flex flex-col gap-3 border-t border-neutral-200 pt-4 dark:border-[#262926] sm:flex-row sm:items-center sm:justify-between">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                    <input
                      type="checkbox"
                      checked={mergeMetadata}
                      onChange={(e) => setMergeMetadata(e.target.checked)}
                      className="h-4 w-4 accent-[#154734]"
                    />
                    <span>Gabungkan tag, penanda waktu, dan tayangan ke master</span>
                  </label>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleDismissPair(activePair.pairKey)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-950 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-white"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Tandai Bukan Duplikat</span>
                  </button>
                </div>
              </div>

              {/* Side-by-Side Video Cards */}
              <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
                {renderComparisonCard(
                  videoA,
                  videoB,
                  activePair.qualityA,
                  activePair.recommendedVideoId === videoA.id
                )}
                {renderComparisonCard(
                  videoB,
                  videoA,
                  activePair.qualityB,
                  activePair.recommendedVideoId === videoB.id
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Archived Duplicates History (Reversible) */}
      {archivedVideos.length > 0 && (
        <section
          aria-label="Riwayat salinan duplikat yang diarsipkan"
          className="mt-14 border-t border-neutral-200 pt-8 dark:border-[#262926]"
        >
          <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
            Salinan Duplikat Diarsipkan ({archivedVideos.length})
          </h2>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Salinan berikut telah disembunyikan dari katalog utama dan ditautkan ke master arsipnya.
          </p>
          <ul className="mt-4 divide-y divide-neutral-200 border-t border-neutral-200 dark:divide-[#262926] dark:border-[#262926]">
            {archivedVideos.map((vid) => {
              const master = vid.archivedDuplicateOf
                ? videoMap.get(vid.archivedDuplicateOf)
                : null;
              return (
                <li
                  key={vid.id}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-medium text-neutral-900 dark:text-[#F2F2EF]">
                      {vid.title}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-mono">{vid.accessionCode}</span> · Master:{' '}
                      {master ? `${master.accessionCode} (${master.title})` : vid.archivedDuplicateOf}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleRestoreArchived(vid.id)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 self-start rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1A1D1A] sm:self-auto"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Pulihkan ke Katalog</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
