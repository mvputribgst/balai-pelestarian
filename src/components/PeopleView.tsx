import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Edit3,
  Plus,
  Search,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  Channel,
  PersonProfile,
  PersonVideoSortMode,
  UserInteractionState,
  UserRole,
  VideoItem,
} from '../types/archive';
import {
  filterPeopleDirectory,
  formatArchivalEventDate,
  getPersonAppearanceSummary,
  getVideosForPerson,
  sortPersonVideos,
} from '../lib/peopleDirectory';
import { hasPermission } from '../lib/roles';
import { archiveApi } from '../lib/api';
import { formatDuration } from '../lib/validation';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface PeopleViewProps {
  people: PersonProfile[];
  videos: VideoItem[];
  channels: Channel[];
  interactions: UserInteractionState;
  userRole?: UserRole;
  selectedPersonId: string | null;
  onSelectPerson: (personId: string | null) => void;
  onSelectVideo: (videoId: string) => void;
  onOpenChannels: () => void;
  onOpenRoleAccess?: (focusRole?: UserRole) => void;
  onPeopleUpdated: (payload: {
    people: PersonProfile[];
    interactions?: UserInteractionState;
  }) => void;
}

const PERSON_SORT_TABS: Array<{ id: PersonVideoSortMode; label: string }> = [
  { id: 'terpopuler', label: 'Terpopuler' },
  { id: 'tanggal-upload', label: 'Tanggal Unggah' },
  { id: 'tanggal-kejadian', label: 'Tanggal Kejadian' },
  { id: 'tahun', label: 'Tahun' },
];

export const PeopleView: React.FC<PeopleViewProps> = ({
  people,
  videos,
  channels,
  interactions,
  userRole = 'viewer',
  selectedPersonId,
  onSelectPerson,
  onSelectVideo,
  onOpenChannels,
  onOpenRoleAccess,
  onPeopleUpdated,
}) => {
  const canEditPerson = hasPermission(userRole, 'edit_person_profile');
  const [searchQuery, setSearchQuery] = useState('');
  const [directoryFilter, setDirectoryFilter] = useState<'semua' | 'diikuti'>('semua');
  const [videoSortMode, setVideoSortMode] = useState<PersonVideoSortMode>('terpopuler');

  const [newAliasInput, setNewAliasInput] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState('');
  const [eraDraft, setEraDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const followedPersonIds = interactions.followedPersonIds ?? [];
  const channelMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const selectedPerson = useMemo(
    () => people.find((p) => p.id === selectedPersonId) ?? null,
    [people, selectedPersonId]
  );

  useEffect(() => {
    setEditingBio(false);
    setStatusMessage(null);
    setErrorMessage(null);
    setNewAliasInput('');
    if (selectedPerson) {
      setBioDraft(selectedPerson.bio ?? '');
      setEraDraft(selectedPerson.activeEra ?? '');
    }
  }, [selectedPerson?.id]);

  const filteredPeople = useMemo(() => {
    const list = filterPeopleDirectory(people, searchQuery, {
      onlyFollowedIds: directoryFilter === 'diikuti' ? followedPersonIds : undefined,
    });
    return [...list].sort((a, b) => {
      const aFollowed = followedPersonIds.includes(a.id) ? 1 : 0;
      const bFollowed = followedPersonIds.includes(b.id) ? 1 : 0;
      if (bFollowed !== aFollowed) return bFollowed - aFollowed;
      return (b.followersCount ?? 0) - (a.followersCount ?? 0);
    });
  }, [people, searchQuery, directoryFilter, followedPersonIds]);

  const personVideos = useMemo(() => {
    if (!selectedPerson) return [];
    const matched = getVideosForPerson(selectedPerson, videos);
    return sortPersonVideos(matched, videoSortMode);
  }, [selectedPerson, videos, videoSortMode]);

  const handleToggleFollowPerson = async (personId: string) => {
    setBusyId(`follow-${personId}`);
    setErrorMessage(null);
    try {
      const res = await archiveApi.toggleFollowPerson(personId);
      onPeopleUpdated({
        people: res.people,
        interactions: res.interactions,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui status mengikuti tokoh.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPerson) return;
    const cleaned = newAliasInput.trim();
    if (!cleaned) {
      setErrorMessage('Masukkan nama alias sebelum menambahkan.');
      return;
    }

    setBusyId('add-alias');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await archiveApi.updatePersonProfile(selectedPerson.id, {
        addAlias: cleaned,
      });
      onPeopleUpdated({ people: res.people });
      setNewAliasInput('');
      setStatusMessage(`Nama alias "${cleaned}" ditambahkan ke profil ${selectedPerson.name}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menambahkan nama alias.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveAlias = async (alias: string) => {
    if (!selectedPerson) return;
    setBusyId(`rm-alias-${alias}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await archiveApi.updatePersonProfile(selectedPerson.id, {
        removeAlias: alias,
      });
      onPeopleUpdated({ people: res.people });
      setStatusMessage(`Alias "${alias}" dihapus dari daftar nama tokoh.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menghapus nama alias.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveBio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPerson) return;
    setBusyId('save-bio');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await archiveApi.updatePersonProfile(selectedPerson.id, {
        bio: bioDraft.trim(),
        activeEra: eraDraft.trim(),
      });
      onPeopleUpdated({ people: res.people });
      setEditingBio(false);
      setStatusMessage('Profil singkat tokoh berhasil diperbarui.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menyimpan profil singkat.');
    } finally {
      setBusyId(null);
    }
  };

  // ==================== PERSON PROFILE DETAIL VIEW ====================
  if (selectedPerson) {
    const isFollowing = followedPersonIds.includes(selectedPerson.id);
    const summary = getPersonAppearanceSummary(selectedPerson, videos);
    const aliases = selectedPerson.aliases ?? [];

    return (
      <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-6 sm:px-8">
        <button
          type="button"
          onClick={() => onSelectPerson(null)}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-neutral-600 transition-colors hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Kembali ke Direktori Tokoh</span>
        </button>

        {/* Person Hero Header */}
        <header className="mt-4 flex flex-col gap-5 border-b border-neutral-200 pb-7 dark:border-[#262926] lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
              <span>{selectedPerson.role}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedPerson.region}</span>
              {selectedPerson.activeEra && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">Masa aktif {selectedPerson.activeEra}</span>
                </>
              )}
            </div>

            <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-neutral-950 sm:text-4xl dark:text-[#F2F2EF]">
              {selectedPerson.name}
            </h1>

            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
              <span>{summary.videoCount} video arsip</span>
              <span aria-hidden="true">·</span>
              <span>Rentang {summary.yearSpanLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{summary.totalViews.toLocaleString('id-ID')} total tayangan</span>
              <span aria-hidden="true">·</span>
              <span>
                {(selectedPerson.followersCount ?? 0).toLocaleString('id-ID')} pengikut tokoh
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={busyId === `follow-${selectedPerson.id}`}
              onClick={() => handleToggleFollowPerson(selectedPerson.id)}
              aria-pressed={isFollowing}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-md px-5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                isFollowing
                  ? 'border border-[#154734] bg-[#F2F8F4] text-[#154734] hover:bg-[#E7F2EB] dark:border-[#6BB392] dark:bg-[#142019] dark:text-[#8CD5B3]'
                  : 'bg-[#154734] text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white'
              }`}
            >
              {isFollowing ? (
                <UserCheck className="h-4 w-4" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              <span>{isFollowing ? 'Mengikuti Tokoh' : 'Ikuti Tokoh'}</span>
            </button>
          </div>
        </header>

        {statusMessage && (
          <div
            role="status"
            className="mt-5 border border-[#154734]/30 bg-[#F4F9F6] px-4 py-3 text-xs text-[#154734] dark:border-[#6BB392]/30 dark:bg-[#131C16] dark:text-[#8CD5B3]"
          >
            {statusMessage}
          </div>
        )}
        {errorMessage && (
          <div
            role="alert"
            className="mt-5 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
          >
            {errorMessage}
          </div>
        )}

        {/* Short Bio & Multiple Aliases */}
        <section
          aria-label="Profil singkat dan nama alias tokoh"
          className="grid grid-cols-1 gap-8 border-b border-neutral-200 py-7 dark:border-[#262926] lg:grid-cols-12"
        >
          {/* Short Bio */}
          <div className="lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Profil Singkat
              </h2>
              {canEditPerson && !editingBio && (
                <button
                  type="button"
                  onClick={() => {
                    setBioDraft(selectedPerson.bio ?? '');
                    setEraDraft(selectedPerson.activeEra ?? '');
                    setEditingBio(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Sunting Profil</span>
                </button>
              )}
            </div>

            {canEditPerson && editingBio ? (
              <form onSubmit={handleSaveBio} className="mt-3 space-y-3">
                <div>
                  <label
                    htmlFor="person-bio-input"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                  >
                    Ringkasan Biografi
                  </label>
                  <textarea
                    id="person-bio-input"
                    rows={3}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    placeholder="Tulis profil singkat kiprah tokoh dalam arsip..."
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="person-era-input"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                  >
                    Masa Aktif (opsional)
                  </label>
                  <input
                    id="person-era-input"
                    type="text"
                    value={eraDraft}
                    onChange={(e) => setEraDraft(e.target.value)}
                    placeholder="mis. 1970–1998"
                    className="mt-1 w-48 rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-mono text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF]"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={busyId === 'save-bio'}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[#154734] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Simpan Profil</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingBio(false)}
                    className="min-h-[38px] px-2 text-xs text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                  >
                    Batal
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-2.5 max-w-prose text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                {selectedPerson.bio ||
                  `${selectedPerson.name} tercatat sebagai ${selectedPerson.role} dari wilayah ${selectedPerson.region} dalam indeks pengenalan wajah Balai Pelestarian.`}
              </p>
            )}

            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              Mengikuti tokoh ini akan memprioritaskan seluruh rekaman yang menampilkan wajahnya di
              umpan Untuk Anda, terlepas dari kanal pengunggah mana pun.
            </p>
          </div>

          {/* Multiple Aliases */}
          <div className="lg:col-span-5 lg:border-l lg:border-neutral-200 lg:pl-8 dark:lg:border-[#262926]">
            <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
              Nama Alias &amp; Sebutan Lain
            </h2>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Satu tokoh dapat dikenal dengan beberapa gelar, panggilan daerah, atau variasi ejaan.
            </p>

            {aliases.length > 0 ? (
              <ul className="mt-3 divide-y divide-neutral-100 border-y border-neutral-200 dark:divide-[#1D201D] dark:border-[#262926]">
                {aliases.map((alias) => (
                  <li
                    key={alias}
                    className="flex items-center justify-between gap-2 py-2 text-sm text-neutral-800 dark:text-neutral-200"
                  >
                    <span>{alias}</span>
                    {canEditPerson && (
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => handleRemoveAlias(alias)}
                        aria-label={`Hapus alias ${alias}`}
                        className="inline-flex h-7 w-7 items-center justify-center text-neutral-400 hover:text-red-700 dark:hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                Belum ada nama alias tercatat.
              </p>
            )}

            {canEditPerson ? (
              <form onSubmit={handleAddAlias} className="mt-3 flex gap-2">
                <label htmlFor="person-alias-input" className="sr-only">
                  Tambah nama alias tokoh
                </label>
                <input
                  id="person-alias-input"
                  type="text"
                  value={newAliasInput}
                  onChange={(e) => setNewAliasInput(e.target.value)}
                  placeholder="Tambah nama alias atau gelar..."
                  className="flex-1 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF]"
                />
                <button
                  type="submit"
                  disabled={busyId === 'add-alias' || !newAliasInput.trim()}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs font-medium text-neutral-900 whitespace-nowrap hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:bg-[#181B18] dark:text-[#F2F2EF] dark:hover:bg-[#222622]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah Alias</span>
                </button>
              </form>
            ) : (
              onOpenRoleAccess && (
                <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                  Mengetahui alias lain atau biografi tokoh ini?{' '}
                  <button
                    type="button"
                    onClick={() => onOpenRoleAccess('contributor')}
                    className="font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
                  >
                    Masuk sebagai Kontributor
                  </button>
                  .
                </p>
              )
            )}
          </div>
        </section>

        {/* Videos Featuring This Person */}
        <section aria-label="Daftar video kemunculan tokoh" className="mt-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Kemunculan dalam Arsip Video ({personVideos.length})
              </h2>
              <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                Diurutkan berdasarkan pilihan katalog di samping.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Urutkan video kemunculan tokoh"
              className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0"
            >
              {PERSON_SORT_TABS.map((tab) => {
                const isActive = videoSortMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setVideoSortMode(tab.id)}
                    className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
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
          </div>

          {personVideos.length === 0 ? (
            <div className="py-14 text-center">
              <p className="font-serif text-lg text-neutral-800 dark:text-neutral-200">
                Belum ada video aktif yang menautkan wajah {selectedPerson.name}.
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Beri label wajah pada halaman Pelabelan agar kemunculan video tercatat otomatis.
              </p>
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
              {personVideos.map((video) => {
                const channel = channelMap.get(video.channelId);
                const matchedFace = video.faces.find(
                  (f) =>
                    f.personId === selectedPerson.id ||
                    f.personName?.toLowerCase() === selectedPerson.name.toLowerCase()
                );
                const uploadDateStr = new Date(video.uploadedAt).toLocaleDateString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                });
                const eventDateStr = formatArchivalEventDate(
                  video.metadata.eventDate,
                  video.metadata.eventYear
                );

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

                    <div className="mt-3 flex flex-1 flex-col">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        <span className="font-mono tabular-nums text-[#154734] dark:text-[#6BB392]">
                          {video.metadata.eventYear}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Kejadian {eventDateStr}</span>
                        {matchedFace && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Muncul {formatDuration(matchedFace.firstSeenSec)}
                            </span>
                          </>
                        )}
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

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                        <span>{video.views.toLocaleString('id-ID')} tayangan</span>
                        <span aria-hidden="true">·</span>
                        <span>Diunggah {uploadDateStr}</span>
                      </div>

                      <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                        {matchedFace?.role ? `${matchedFace.role} · ` : ''}
                        {channel?.name ?? 'Balai Pelestarian'}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ==================== PEOPLE DIRECTORY INDEX VIEW ====================
  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      <header className="flex flex-col gap-4 border-b border-neutral-200 pb-6 dark:border-[#262926] sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-wider text-[#154734] dark:text-[#6BB392]">
            Indeks Wajah &amp; Pelaku Budaya
          </p>
          <h1 className="mt-1.5 font-serif text-3xl font-medium tracking-tight text-neutral-950 dark:text-[#F2F2EF]">
            Tokoh dalam Arsip Video
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
            Telusuri tokoh yang wajahnya terekam pada koleksi arsip berdasarkan nama utama maupun
            nama aliasnya. Ikuti tokoh secara langsung tanpa harus mengikuti kanal pengunggah.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenChannels}
          className="inline-flex min-h-[40px] items-center text-xs font-medium text-[#154734] hover:underline whitespace-nowrap shrink-0 dark:text-[#6BB392]"
        >
          Lihat Direktori Kanal Pengunggah →
        </button>
      </header>

      {/* Search & Filter Row */}
      <div className="flex flex-col gap-3 border-b border-neutral-200 py-5 dark:border-[#262926] sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-md">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
          />
          <label htmlFor="people-search-input" className="sr-only">
            Cari tokoh berdasarkan nama, alias, peran, atau wilayah
          </label>
          <input
            id="people-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama tokoh, alias (mis. Mbah Sastro), atau wilayah..."
            className="w-full rounded-md border border-neutral-300 bg-white py-2.5 pl-9 pr-9 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:placeholder:text-neutral-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Bersihkan pencarian tokoh"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Saring daftar tokoh"
          className="flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={directoryFilter === 'semua'}
            onClick={() => setDirectoryFilter('semua')}
            className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              directoryFilter === 'semua'
                ? 'bg-neutral-950 text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-[#1A1D1A]'
            }`}
          >
            Semua Tokoh <span className="ml-1 font-mono opacity-75">{people.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={directoryFilter === 'diikuti'}
            onClick={() => setDirectoryFilter('diikuti')}
            className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              directoryFilter === 'diikuti'
                ? 'bg-neutral-950 text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-[#1A1D1A]'
            }`}
          >
            Tokoh Diikuti{' '}
            <span className="ml-1 font-mono opacity-75">{followedPersonIds.length}</span>
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mt-5 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {filteredPeople.length === 0 ? (
        <div className="py-16 text-center">
          <p className="font-serif text-xl text-neutral-900 dark:text-[#F2F2EF]">
            Tokoh yang dicari tidak ditemukan.
          </p>
          <p className="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
            Coba kata kunci nama lain, alias daerah, atau tampilkan semua tokoh terindeks.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-[#262926]">
          {filteredPeople.map((person) => {
            const isFollowing = followedPersonIds.includes(person.id);
            const summary = getPersonAppearanceSummary(person, videos);
            const aliases = person.aliases ?? [];

            return (
              <article
                key={person.id}
                className="flex flex-col gap-4 py-6 lg:flex-row lg:items-start lg:justify-between"
              >
                <div className="max-w-3xl">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <h2 className="font-serif text-2xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
                      <button
                        type="button"
                        onClick={() => onSelectPerson(person.id)}
                        className="text-left transition-colors hover:text-[#154734] dark:hover:text-[#6BB392]"
                      >
                        {person.name}
                      </button>
                    </h2>
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      {person.role} · {person.region}
                    </span>
                  </div>

                  {aliases.length > 0 && (
                    <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-medium text-neutral-700 dark:text-neutral-300">
                        Alias:
                      </span>{' '}
                      {aliases.join(' · ')}
                    </p>
                  )}

                  {person.bio && (
                    <p className="mt-2.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {person.bio}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                    <span>{summary.videoCount} video kemunculan</span>
                    <span aria-hidden="true">·</span>
                    <span>Rentang {summary.yearSpanLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{(person.followersCount ?? 0).toLocaleString('id-ID')} pengikut tokoh</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0 lg:pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectPerson(person.id)}
                    className="min-h-[42px] rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-900 whitespace-nowrap transition-colors hover:bg-neutral-50 dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF] dark:hover:bg-[#1F231F]"
                  >
                    Buka Halaman Tokoh
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `follow-${person.id}`}
                    onClick={() => handleToggleFollowPerson(person.id)}
                    aria-pressed={isFollowing}
                    className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                      isFollowing
                        ? 'border border-[#154734] bg-[#F2F8F4] text-[#154734] hover:bg-[#E7F2EB] dark:border-[#6BB392] dark:bg-[#142019] dark:text-[#8CD5B3]'
                        : 'bg-[#154734] text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white'
                    }`}
                  >
                    {isFollowing ? (
                      <UserCheck className="h-3.5 w-3.5" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    <span>{isFollowing ? 'Mengikuti Tokoh' : 'Ikuti Tokoh'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
