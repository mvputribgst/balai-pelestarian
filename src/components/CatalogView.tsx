import React, { useMemo, useRef, useState } from 'react';
import { Clock, Moon, Search, SlidersHorizontal, Sun, X } from 'lucide-react';
import type {
  Channel,
  FeedSortMode,
  PersonProfile,
  SemanticSearchHit,
  UserInteractionState,
  VideoItem,
} from '../types/archive';
import { rankVideos } from '../lib/recommendation';
import { rankHybridSearchResults } from '../lib/hybridSearch';
import { archiveApi } from '../lib/api';
import { formatDuration } from '../lib/validation';
import {
  addQueryToHistory,
  clearSemanticSearchHistory,
  loadSemanticSearchHistory,
  normalizeSearchQuery,
  removeQueryFromHistory,
  saveSemanticSearchHistory,
} from '../lib/searchHistory';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface CatalogViewProps {
  videos: VideoItem[];
  channels: Channel[];
  people?: PersonProfile[];
  interactions: UserInteractionState;
  sortMode: FeedSortMode;
  onSortModeChange: (mode: FeedSortMode) => void;
  selectedChannelFilter: string | null;
  onClearChannelFilter: () => void;
  onSelectVideo: (videoId: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenPlaybackSettings?: () => void;
}

const SORT_TABS: Array<{ id: FeedSortMode; label: string }> = [
  { id: 'untuk-anda', label: 'Untuk Anda' },
  { id: 'populer', label: 'Populer' },
  { id: 'tren', label: 'Tren Terkini' },
  { id: 'terbaru', label: 'Terbaru' },
  { id: 'durasi-tonton', label: 'Durasi Tonton' },
  { id: 'terpanjang', label: 'Terpanjang' },
];

export const CatalogView: React.FC<CatalogViewProps> = ({
  videos,
  channels,
  people,
  interactions,
  sortMode,
  onSortModeChange,
  selectedChannelFilter,
  onClearChannelFilter,
  onSelectVideo,
  darkMode,
  onToggleDarkMode,
  onOpenPlaybackSettings,
}) => {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [searchHistory, setSearchHistory] = useState<string[]>(() => loadSemanticSearchHistory());
  const [searchHits, setSearchHits] = useState<SemanticSearchHit[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [regionFilter, setRegionFilter] = useState<string>('semua');
  const [categoryFilter, setCategoryFilter] = useState<string>('semua');
  const [orientationFilter, setOrientationFilter] = useState<'semua' | 'landscape' | 'portrait'>('semua');
  const searchRequestIdRef = useRef(0);

  const channelMap = useMemo(() => {
    const map = new Map<string, Channel>();
    for (const ch of channels) map.set(ch.id, ch);
    return map;
  }, [channels]);

  const regions = useMemo(() => {
    return Array.from(new Set(videos.map((v) => v.metadata.region))).sort();
  }, [videos]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      for (const c of [...v.metadata.aiCategories, ...v.metadata.communityCategories]) {
        set.add(c);
      }
    }
    return Array.from(set).sort();
  }, [videos]);

  const handleClearSearch = () => {
    searchRequestIdRef.current += 1;
    setQueryInput('');
    setActiveQuery('');
    setSearchHits(null);
    setSearchError(null);
    setSearchLoading(false);
  };

  const executeSearch = async (rawQuery: string) => {
    const cleaned = normalizeSearchQuery(rawQuery);
    if (!cleaned) {
      handleClearSearch();
      return;
    }

    const requestId = searchRequestIdRef.current + 1;
    searchRequestIdRef.current = requestId;

    setQueryInput(cleaned);
    setActiveQuery(cleaned);
    setSearchError(null);

    setSearchHistory((prev) => {
      const next = addQueryToHistory(prev, cleaned);
      saveSemanticSearchHistory(next);
      return next;
    });

    const instantHits = rankHybridSearchResults(videos, cleaned, {
      people,
      channels,
    });
    setSearchHits(instantHits);

    setSearchLoading(true);
    try {
      const result = await archiveApi.semanticSearchAi(cleaned);
      if (requestId !== searchRequestIdRef.current) return;
      setSearchHits(result.hits);
    } catch (err) {
      if (requestId !== searchRequestIdRef.current) return;
      const errorObj = err as Error & { fallbackHits?: SemanticSearchHit[] };
      setSearchError(
        errorObj.message || 'Layanan pencarian vektor semantik AI sedang tidak dapat diakses.'
      );
      setSearchHits(errorObj.fallbackHits ?? instantHits);
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setSearchLoading(false);
      }
    }
  };

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSearch(queryInput);
  };

  const handleSelectHistoryQuery = (query: string) => {
    void executeSearch(query);
  };

  const handleRemoveHistoryQuery = (query: string) => {
    setSearchHistory((prev) => {
      const next = removeQueryFromHistory(prev, query);
      saveSemanticSearchHistory(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    setSearchHistory([]);
    clearSemanticSearchHistory();
  };

  const displayedEntries = useMemo(() => {
    let baseVideos = videos;

    if (selectedChannelFilter) {
      baseVideos = baseVideos.filter((v) => v.channelId === selectedChannelFilter);
    }
    if (regionFilter !== 'semua') {
      baseVideos = baseVideos.filter((v) => v.metadata.region === regionFilter);
    }
    if (categoryFilter !== 'semua') {
      baseVideos = baseVideos.filter((v) =>
        [...v.metadata.aiCategories, ...v.metadata.communityCategories].includes(categoryFilter)
      );
    }
    if (orientationFilter !== 'semua') {
      baseVideos = baseVideos.filter(
        (v) => (v.orientation ?? 'landscape') === orientationFilter
      );
    }

    if (activeQuery && searchHits) {
      const videoMap = new Map(baseVideos.map((v) => [v.id, v]));
      return searchHits
        .map((hit) => {
          const video = videoMap.get(hit.videoId);
          if (!video) return null;
          return {
            video,
            score: hit.score,
            reason: hit.reason,
          };
        })
        .filter((item): item is { video: VideoItem; score: number; reason: string } =>
          Boolean(item)
        );
    }

    return rankVideos(baseVideos, sortMode, interactions);
  }, [
    videos,
    selectedChannelFilter,
    regionFilter,
    categoryFilter,
    orientationFilter,
    activeQuery,
    searchHits,
    sortMode,
    interactions,
  ]);

  const showLeadFeature =
    !activeQuery &&
    !selectedChannelFilter &&
    regionFilter === 'semua' &&
    categoryFilter === 'semua' &&
    orientationFilter === 'semua' &&
    displayedEntries.length > 0;

  const leadEntry = showLeadFeature ? displayedEntries[0] : null;
  const gridEntries = showLeadFeature ? displayedEntries.slice(1) : displayedEntries;
  const activeChannelObj = selectedChannelFilter ? channelMap.get(selectedChannelFilter) : null;

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-16 pt-6 sm:px-8">
      {/* Workspace Utility Strip: Unified Hybrid Search + Theme Switch */}
      <section
        aria-label="Pencarian dan preferensi tampilan"
        className="border-b border-neutral-200 pb-5 dark:border-[#262926]"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <form
            onSubmit={handleRunSearch}
            className="flex w-full max-w-2xl flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
              />
              <label htmlFor="archive-search-input" className="sr-only">
                Cari arsip video berdasarkan kata kunci atau deskripsi adegan
              </label>
              <input
                id="archive-search-input"
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Cari judul, tokoh, kode arsip, wilayah, atau deskripsi adegan..."
                className="w-full rounded-md border border-neutral-300 bg-white py-2.5 pl-9 pr-9 text-sm text-neutral-900 placeholder:text-neutral-400 transition-colors focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:placeholder:text-neutral-500 dark:focus:border-[#6BB392]"
              />
              {queryInput && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 shrink-0 sm:justify-start">
              <button
                type="submit"
                disabled={searchLoading}
                className="rounded-md bg-[#154734] px-4 py-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#103828] disabled:opacity-60 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
              >
                {searchLoading ? 'Mencari...' : 'Cari'}
              </button>

              <div className="flex lg:hidden items-center gap-1.5">
                {onOpenPlaybackSettings && (
                  <button
                    type="button"
                    onClick={onOpenPlaybackSettings}
                    aria-label="Pengaturan pemutaran"
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md border border-neutral-200 px-2 py-2 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  aria-pressed={darkMode}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-neutral-200 px-2.5 py-2 text-xs font-medium text-neutral-700 whitespace-nowrap shrink-0 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white"
                >
                  {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                  <span>{darkMode ? 'Terang' : 'Gelap'}</span>
                </button>
              </div>
            </div>
          </form>

          <div className="hidden lg:flex items-center justify-end gap-2.5">
            {onOpenPlaybackSettings && (
              <button
                type="button"
                onClick={onOpenPlaybackSettings}
                className="inline-flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-700 whitespace-nowrap shrink-0 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Pengaturan Pemutaran</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-pressed={darkMode}
              className="inline-flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-700 whitespace-nowrap shrink-0 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{darkMode ? 'Mode Terang' : 'Mode Gelap'}</span>
            </button>
          </div>
        </div>

        {/* Persistent Search History (Top 5 Recent Queries) */}
        {searchHistory.length > 0 && (
          <div
            role="region"
            aria-label="Riwayat pencarian"
            className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs"
          >
            <span className="inline-flex items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
              <Clock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Riwayat pencarian:</span>
            </span>
            <ul className="flex flex-wrap items-center gap-1.5">
              {searchHistory.map((item) => {
                const isCurrent = activeQuery.toLocaleLowerCase() === item.toLocaleLowerCase();
                return (
                  <li
                    key={item}
                    className={`inline-flex max-w-full items-center rounded border transition-colors ${
                      isCurrent
                        ? 'border-[#154734] bg-[#F3F8F5] text-[#154734] dark:border-[#6BB392] dark:bg-[#132018] dark:text-[#8CD5B3]'
                        : 'border-neutral-200 bg-[#FAFAF8] text-neutral-700 hover:border-neutral-400 dark:border-[#2A2E2A] dark:bg-[#141614] dark:text-neutral-300 dark:hover:border-[#424842]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectHistoryQuery(item)}
                      disabled={searchLoading}
                      title={item}
                      className="max-w-[220px] truncate px-2.5 py-1 text-left transition-colors hover:text-neutral-950 disabled:opacity-60 dark:hover:text-white"
                    >
                      {item}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveHistoryQuery(item)}
                      aria-label={`Hapus riwayat "${item}"`}
                      className="border-l border-neutral-200/80 px-1.5 py-1 text-neutral-400 transition-colors hover:text-neutral-800 dark:border-[#2A2E2A] dark:hover:text-neutral-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={handleClearHistory}
              aria-label="Hapus semua riwayat pencarian"
              className="ml-0.5 text-[11px] font-medium text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:text-neutral-400 dark:hover:text-neutral-100"
            >
              Hapus semua
            </button>
          </div>
        )}
      </section>

      {/* Feed Sort & Archival Filter Row */}
      <section
        aria-label="Urutan rekomendasi dan penyaring arsip"
        className="flex flex-col gap-3 py-5 lg:flex-row lg:items-center lg:justify-between"
      >
        <div
          role="tablist"
          aria-label="Pilihan urutan rekomendasi"
          className="flex items-center gap-1 overflow-x-auto pb-1 lg:pb-0"
        >
          {SORT_TABS.map((tab) => {
            const isActive = sortMode === tab.id && !activeQuery;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => {
                  if (activeQuery) handleClearSearch();
                  onSortModeChange(tab.id);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  isActive
                    ? 'bg-neutral-950 text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]'
                    : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-400 dark:hover:bg-[#1A1D1A] dark:hover:text-[#F2F2EF]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="filter-region" className="text-neutral-500 dark:text-neutral-400">
              Wilayah
            </label>
            <select
              id="filter-region"
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-800 dark:border-[#262926] dark:bg-[#141614] dark:text-neutral-200"
            >
              <option value="semua">Semua Wilayah</option>
              {regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="filter-category" className="text-neutral-500 dark:text-neutral-400">
              Kategori
            </label>
            <select
              id="filter-category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-800 dark:border-[#262926] dark:bg-[#141614] dark:text-neutral-200"
            >
              <option value="semua">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="filter-orientation" className="text-neutral-500 dark:text-neutral-400">
              Format
            </label>
            <select
              id="filter-orientation"
              value={orientationFilter}
              onChange={(e) =>
                setOrientationFilter(e.target.value as 'semua' | 'landscape' | 'portrait')
              }
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-800 dark:border-[#262926] dark:bg-[#141614] dark:text-neutral-200"
            >
              <option value="semua">Semua Format</option>
              <option value="landscape">Horizontal (16:9)</option>
              <option value="portrait">Vertikal (9:16)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Active channel filter banner */}
      {activeChannelObj && (
        <div className="mb-6 flex items-center justify-between border-y border-neutral-200 py-3 text-sm dark:border-[#262926]">
          <div>
            <span className="text-neutral-500 dark:text-neutral-400">Menampilkan arsip kanal: </span>
            <span className="font-medium text-neutral-950 dark:text-[#F2F2EF]">
              {activeChannelObj.name}
            </span>
            <span className="mx-2 text-neutral-300 dark:text-neutral-700">·</span>
            <span className="text-neutral-500 dark:text-neutral-400">
              {activeChannelObj.region}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearChannelFilter}
            className="text-xs font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
          >
            Tampilkan Semua Kanal
          </button>
        </div>
      )}

      {/* Active Search Result Summary */}
      {activeQuery && (
        <div className="mb-7 border-y border-neutral-200 py-4 dark:border-[#262926]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-neutral-800 dark:text-neutral-200">
              Hasil pencarian untuk{' '}
              <span className="font-medium text-neutral-950 dark:text-white">
                &ldquo;{activeQuery}&rdquo;
              </span>
              <span className="mx-2 text-neutral-300 dark:text-neutral-700">·</span>
              <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                {displayedEntries.length} arsip ditemukan
              </span>
            </p>
            <button
              type="button"
              onClick={handleClearSearch}
              className="text-xs font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
            >
              Kembali ke Katalog
            </button>
          </div>
          {searchError && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              {searchError} Menampilkan peringkat dari pencocokan kata kunci lokal.
            </p>
          )}
        </div>
      )}

      {/* Lead Featured Archival Work (Editorial 2-Column Split) */}
      {leadEntry && (
        <section aria-label="Sorotan arsip" className="mb-12 border-b border-neutral-200 pb-10 dark:border-[#262926]">
          <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
            <button
              type="button"
              onClick={() => onSelectVideo(leadEntry.video.id)}
              className="group block text-left lg:col-span-7"
              aria-label={`Putar video ${leadEntry.video.title}`}
            >
              <ArchiveThumbnail
                src={leadEntry.video.thumbnailUrl}
                customThumbnailUrl={leadEntry.video.customThumbnailUrl}
                videoUrl={leadEntry.video.videoUrl}
                timestamps={leadEntry.video.timestamps}
                replayHeatmap={leadEntry.video.replayHeatmap}
                faces={leadEntry.video.faces}
                alt={leadEntry.video.title}
                accessionCode={leadEntry.video.accessionCode}
                region={leadEntry.video.metadata.region}
                eventYear={leadEntry.video.metadata.eventYear}
                durationSec={leadEntry.video.durationSec}
                orientation={leadEntry.video.orientation}
                className="lg:h-full"
              />
            </button>

            <div className="flex flex-col justify-between lg:col-span-5">
              <div>
                <div className="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono">{leadEntry.video.accessionCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{leadEntry.video.metadata.region}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{leadEntry.video.metadata.eventYear}</span>
                  </div>
                  {leadEntry.reason && (
                    <span className="text-[#154734] dark:text-[#6BB392]">
                      <span aria-hidden="true" className="hidden sm:inline mr-2 text-neutral-400">
                        ·
                      </span>
                      {leadEntry.reason}
                    </span>
                  )}
                </div>

                <h1 className="mt-3 font-serif text-3xl font-medium leading-tight tracking-tight text-neutral-950 lg:text-[34px] dark:text-[#F2F2EF]">
                  <button
                    type="button"
                    onClick={() => onSelectVideo(leadEntry.video.id)}
                    className="text-left transition-colors hover:text-[#154734] dark:hover:text-[#6BB392]"
                  >
                    {leadEntry.video.title}
                  </button>
                </h1>

                <p className="mt-4 max-w-prose text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  {leadEntry.video.description}
                </p>

                <dl className="mt-6 space-y-2 border-t border-neutral-100 pt-4 text-xs dark:border-[#1E211E]">
                  <div className="flex gap-3">
                    <dt className="w-24 shrink-0 text-neutral-500 dark:text-neutral-400">Kanal</dt>
                    <dd className="text-neutral-900 dark:text-neutral-100">
                      {channelMap.get(leadEntry.video.channelId)?.name ?? 'Balai Pelestarian'}
                    </dd>
                  </div>
                  <div className="flex gap-3">
                    <dt className="w-24 shrink-0 text-neutral-500 dark:text-neutral-400">Kategori</dt>
                    <dd className="text-neutral-800 dark:text-neutral-200">
                      {[
                        ...leadEntry.video.metadata.aiCategories,
                        ...leadEntry.video.metadata.communityCategories,
                      ]
                        .slice(0, 4)
                        .join(' · ')}
                    </dd>
                  </div>
                  <div className="flex gap-3">
                    <dt className="w-24 shrink-0 text-neutral-500 dark:text-neutral-400">Statistik</dt>
                    <dd className="tabular-nums text-neutral-600 dark:text-neutral-400">
                      {leadEntry.video.views.toLocaleString('id-ID')} tayangan · Rata-rata tonton{' '}
                      {formatDuration(leadEntry.video.avgWatchSec)} · {leadEntry.video.timestamps.length}{' '}
                      penanda waktu
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-6 flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => onSelectVideo(leadEntry.video.id)}
                  className="rounded-md bg-[#154734] px-5 py-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                >
                  Putar Arsip
                </button>
                <span className="text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                  {leadEntry.video.faces.length} deteksi wajah
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Catalog Grid */}
      {displayedEntries.length === 0 ? (
        <div className="py-20 text-center">
          <p className="font-serif text-xl text-neutral-900 dark:text-[#F2F2EF]">
            Belum ada arsip yang sesuai dengan kriteria ini.
          </p>
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            Coba perluas deskripsi adegan, ganti wilayah, atau tampilkan semua kategori.
          </p>
          <button
            type="button"
            onClick={() => {
              handleClearSearch();
              setRegionFilter('semua');
              setCategoryFilter('semua');
              setOrientationFilter('semua');
              onClearChannelFilter();
            }}
            className="mt-5 rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1A1D1A]"
          >
            Atur Ulang Penyaring
          </button>
        </div>
      ) : (
        <section aria-label="Daftar arsip video">
          <div className="mb-6 flex items-baseline justify-between">
            <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
              {activeQuery
                ? 'Rekaman Relevan'
                : sortMode === 'untuk-anda'
                ? 'Kurasi Berdasarkan Minat Anda'
                : `Katalog — ${SORT_TABS.find((t) => t.id === sortMode)?.label ?? ''}`}
            </h2>
            <span className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
              {showLeadFeature
                ? `${gridEntries.length} rekaman lainnya · ${displayedEntries.length} total`
                : `${displayedEntries.length} rekaman`}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-x-7 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {gridEntries.map(({ video, reason }) => {
              const ch = channelMap.get(video.channelId);
              const unlabeledCount = video.faces.filter((f) => !f.personName).length;
              return (
                <article key={video.id} className="group flex flex-col">
                  <button
                    type="button"
                    onClick={() => onSelectVideo(video.id)}
                    aria-label={`Buka video ${video.title}`}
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

                  <div className="mt-3.5 flex flex-1 flex-col">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      <span>{video.metadata.region}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{video.metadata.eventYear}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {video.orientation === 'portrait'
                          ? 'Vertikal 9:16'
                          : video.metadata.aiCategories[0] ?? 'Arsip'}
                      </span>
                    </div>

                    <h3 className="mt-1.5 text-[15px] font-semibold leading-snug text-neutral-950 transition-colors group-hover:text-[#154734] dark:text-[#F2F2EF] dark:group-hover:text-[#6BB392]">
                      <button
                        type="button"
                        onClick={() => onSelectVideo(video.id)}
                        className="text-left"
                      >
                        {video.title}
                      </button>
                    </h3>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      <span>{ch?.name ?? 'Balai Pelestarian'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {video.views.toLocaleString('id-ID')} tayangan
                      </span>
                    </div>

                    {reason && (
                      <p className="mt-2 text-xs text-[#154734] dark:text-[#6BB392]">
                        {reason}
                      </p>
                    )}

                    {!reason && unlabeledCount > 0 && (
                      <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                        {unlabeledCount} wajah menunggu label komunitas
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
