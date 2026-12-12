import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ArchiveState,
  AuthStatusResponse,
  Channel,
  Collection,
  FaceModelState,
  FeedSortMode,
  PersonProfile,
  ProviderIntegrationsStatus,
  SyncLogEntry,
  SyncWebhookTarget,
  TimestampTemplate,
  UserInteractionState,
  UserPlaybackPreferences,
  UserRole,
  VideoItem,
} from './types/archive';
import { onAuthStateChanged } from 'firebase/auth';
import { archiveApi, getAuthToken } from './lib/api';
import { auth } from './lib/firebase';
import {
  canAccessTab,
  getRequiredRoleForTab,
  hasPermission,
  resolveFallbackTab,
} from './lib/roles';
import {
  loadStoredPlaybackPreferences,
  sanitizePlaybackPreferences,
  saveStoredPlaybackPreferences,
} from './lib/videoFullscreen';
import { TopBar, type ActiveTab } from './components/TopBar';
import { CatalogView } from './components/CatalogView';
import { VideoDetailView } from './components/VideoDetailView';
import { FaceLabelingStudioView } from './components/FaceLabelingStudioView';
import { CollectionsView } from './components/CollectionsView';
import { ChannelsView } from './components/ChannelsView';
import { SyncApiView } from './components/SyncApiView';
import { PeopleView } from './components/PeopleView';
import { DuplicatesView } from './components/DuplicatesView';
import { UploadModal } from './components/UploadModal';
import { PlaybackSettingsModal } from './components/PlaybackSettingsModal';
import { RoleAccessModal } from './components/RoleAccessModal';

const THEME_STORAGE_KEY = 'balai-pelestarian-theme';

const DEFAULT_AUTH_STATUS: AuthStatusResponse = {
  user: {
    id: 'guest-viewer',
    username: 'penonton',
    name: 'Penonton',
    role: 'viewer',
  },
  adminSetupRequired: false,
  adminEnvConfigured: false,
  contributorCount: 0,
};

export default function App() {
  const [archive, setArchive] = useState<ArchiveState | null>(null);
  const [timestampTemplates, setTimestampTemplates] = useState<TimestampTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('jelajah');
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [selectedChannelFilter, setSelectedChannelFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<FeedSortMode>('untuk-anda');
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>(DEFAULT_AUTH_STATUS);
  const [providerStatus, setProviderStatus] = useState<ProviderIntegrationsStatus>({
    doodstreamConfigured: false,
    filemoonConfigured: false,
    vidaraConfigured: false,
    streamtapeConfigured: false,
  });
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showPlaybackSettings, setShowPlaybackSettings] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [roleModalFocus, setRoleModalFocus] = useState<UserRole | undefined>(undefined);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [userPreferences, setUserPreferences] = useState<UserPlaybackPreferences>(() =>
    loadStoredPlaybackPreferences()
  );

  // Client-only map of local uploaded video blob URLs for immediate playback in current session
  const [localVideoUrls, setLocalVideoUrls] = useState<Record<string, string>>({});

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return false;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    }
  }, [darkMode]);

  const refreshBootstrap = () =>
    archiveApi.bootstrap().then((data) => {
      if (!data || !Array.isArray(data.videos)) {
        throw new Error('Data arsip dari server tidak lengkap.');
      }
      setArchive(data);
      setTimestampTemplates(data.timestampTemplates ?? []);
      if (data.auth) {
        setAuthStatus(data.auth);
      }
      if (data.providerStatus) {
        setProviderStatus(data.providerStatus);
      }
      if (data.userPreferences) {
        const syncedPrefs = sanitizePlaybackPreferences(data.userPreferences);
        setUserPreferences(syncedPrefs);
        saveStoredPlaybackPreferences(syncedPrefs);
      }
      return data;
    });

  const restoredRoleRef = useRef<UserRole | null>(null);
  const pendingFbTokenRef = useRef<(() => Promise<string>) | null>(null);

  useEffect(() => {
    let active = true;
    archiveApi
      .bootstrap()
      .then((data) => {
        if (!active) return;
        if (!data || !Array.isArray(data.videos)) {
          throw new Error('Data arsip dari server tidak lengkap.');
        }
        setArchive(data);
        setTimestampTemplates(data.timestampTemplates ?? []);
        const restoredRole: UserRole = data.auth?.user?.role ?? 'viewer';
        restoredRoleRef.current = restoredRole;
        if (data.auth) {
          setAuthStatus(data.auth);
        }
        if (data.providerStatus) {
          setProviderStatus(data.providerStatus);
        }
        if (data.userPreferences) {
          const syncedPrefs = sanitizePlaybackPreferences(data.userPreferences);
          setUserPreferences(syncedPrefs);
          saveStoredPlaybackPreferences(syncedPrefs);
        }
        setLoading(false);

        if (restoredRole === 'viewer' && !getAuthToken() && pendingFbTokenRef.current) {
          const fetchToken = pendingFbTokenRef.current;
          pendingFbTokenRef.current = null;
          fetchToken()
            .then((idToken) => archiveApi.syncFirebaseAuth(idToken))
            .then((res) => {
              if (!active) return;
              restoredRoleRef.current = res.auth.user.role;
              setAuthStatus(res.auth);
              return refreshBootstrap();
            })
            .catch(() => {
              // Ignore transient Firebase session sync failures on initial load
            });
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Gagal memuat arsip Balai Pelestarian.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser || getAuthToken()) return;
      if (restoredRoleRef.current === null) {
        pendingFbTokenRef.current = () => fbUser.getIdToken();
        return;
      }
      if (restoredRoleRef.current !== 'viewer') {
        return;
      }
      fbUser
        .getIdToken()
        .then((idToken) => archiveApi.syncFirebaseAuth(idToken))
        .then((res) => {
          restoredRoleRef.current = res.auth.user.role;
          setAuthStatus(res.auth);
          return refreshBootstrap();
        })
        .catch(() => {
          // Ignore transient Firebase session sync failures on initial load
        });
    });
    return () => unsubscribe();
  }, []);

  const currentRole: UserRole = authStatus.user.role;
  const canUpload = hasPermission(currentRole, 'upload_video');
  const isAdmin = currentRole === 'admin';

  const openRoleAccess = (focusRole?: UserRole) => {
    setRoleModalFocus(focusRole);
    setShowRoleModal(true);
  };

  const handleAuthChanged = (nextAuth: AuthStatusResponse) => {
    restoredRoleRef.current = nextAuth.user.role;
    setAuthStatus(nextAuth);
    setActiveTab((prev) => resolveFallbackTab(nextAuth.user.role, prev));
    if (!hasPermission(nextAuth.user.role, 'upload_video')) {
      setShowUploadModal(false);
    }
    refreshBootstrap().catch(() => {
      // Keep optimistic auth state if background refresh fails
    });
  };

  const enrichedVideos = useMemo(() => {
    if (!archive) return [];
    return archive.videos.map((v) =>
      localVideoUrls[v.id] ? { ...v, videoUrl: localVideoUrls[v.id] } : v
    );
  }, [archive, localVideoUrls]);

  const activeCatalogVideos = useMemo(
    () => enrichedVideos.filter((v) => !v.archivedDuplicateOf),
    [enrichedVideos]
  );

  const selectedVideo = useMemo(
    () => enrichedVideos.find((v) => v.id === selectedVideoId) ?? null,
    [enrichedVideos, selectedVideoId]
  );

  const handleSelectTab = (tab: ActiveTab) => {
    if (!canAccessTab(currentRole, tab)) {
      openRoleAccess(getRequiredRoleForTab(tab));
      return;
    }
    setActiveTab(tab);
    setSelectedVideoId(null);
    if (tab !== 'tokoh') {
      setSelectedPersonId(null);
    }
    if (tab !== 'jelajah') {
      setSelectedChannelFilter(null);
    }
  };

  const handleSelectVideo = (videoId: string) => {
    setSelectedVideoId(videoId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectPerson = (personId: string | null) => {
    setSelectedPersonId(personId);
    setSelectedVideoId(null);
    setActiveTab('tokoh');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectChannel = (channelId: string) => {
    setSelectedChannelFilter(channelId);
    setSelectedVideoId(null);
    setActiveTab('jelajah');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleVideoUpdated = (
    updated: VideoItem | undefined,
    nextPeople?: PersonProfile[],
    nextTemplates?: TimestampTemplate[]
  ) => {
    if (!updated || typeof updated.id !== 'string' || !updated.id) return;
    setArchive((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        videos: prev.videos.map((v) => (v && v.id === updated.id ? updated : v)),
        people: nextPeople ?? prev.people,
      };
    });
    if (nextTemplates) setTimestampTemplates(nextTemplates);
  };

  const handleFaceModelSynced = (payload: {
    videos: VideoItem[];
    people: PersonProfile[];
    faceModel: FaceModelState;
  }) => {
    if (!payload || !Array.isArray(payload.videos)) return;
    setArchive((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        videos: payload.videos.filter((v): v is VideoItem => Boolean(v && v.id)),
        people: Array.isArray(payload.people) ? payload.people : prev.people,
        faceModel: payload.faceModel ?? prev.faceModel,
      };
    });
  };

  const handleInteractionsUpdated = (
    next: UserInteractionState | undefined,
    nextChannel?: Channel,
    nextCollections?: Collection[]
  ) => {
    if (!next) return;
    setArchive((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        interactions: next,
        channels:
          nextChannel && nextChannel.id
            ? prev.channels.map((c) => (c && c.id === nextChannel.id ? nextChannel : c))
            : prev.channels,
        collections: nextCollections ?? prev.collections,
      };
    });
  };

  const handleUploaded = (
    video: VideoItem,
    localUrl: string | undefined,
    people: PersonProfile[],
    templates: TimestampTemplate[]
  ) => {
    if (!video || !video.id) return;
    if (localUrl) {
      setLocalVideoUrls((prev) => ({ ...prev, [video.id]: localUrl }));
    }
    setArchive((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        videos: [video, ...prev.videos],
        people: Array.isArray(people) ? people : prev.people,
      };
    });
    if (Array.isArray(templates)) setTimestampTemplates(templates);
    setShowUploadModal(false);
    setActiveTab('jelajah');
    setSelectedVideoId(video.id);
  };

  const handleSyncDataUpdated = (payload: {
    videos?: VideoItem[];
    webhooks?: SyncWebhookTarget[];
    syncLogs?: SyncLogEntry[];
  }) => {
    setArchive((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        videos: payload.videos ?? prev.videos,
        webhooks: payload.webhooks ?? prev.webhooks,
        syncLogs: payload.syncLogs ?? prev.syncLogs,
      };
    });
  };

  const handleSavePreferences = async (next: UserPlaybackPreferences) => {
    setPrefsSaving(true);
    setPrefsError(null);
    const sanitized = sanitizePlaybackPreferences(next);
    setUserPreferences(sanitized);
    saveStoredPlaybackPreferences(sanitized);
    try {
      const res = await archiveApi.updatePreferences(sanitized);
      const serverPrefs = sanitizePlaybackPreferences(res.userPreferences);
      setUserPreferences(serverPrefs);
      saveStoredPlaybackPreferences(serverPrefs);
      setArchive((prev) => (prev ? { ...prev, userPreferences: serverPrefs } : prev));
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : 'Gagal menyinkronkan preferensi ke server.'
      );
    } finally {
      setPrefsSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-neutral-950 transition-colors duration-150 dark:bg-[#0D0E0D] dark:text-[#F2F2EF]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        currentUser={authStatus.user}
        onOpenUpload={() => {
          if (canUpload) {
            setShowUploadModal(true);
          } else {
            openRoleAccess('contributor');
          }
        }}
        onOpenRoleAccess={() => openRoleAccess()}
      />

      <main className="flex-1">
        {loading && (
          <div className="mx-auto max-w-[1360px] px-5 py-24 text-center sm:px-8">
            <p className="font-serif text-lg text-neutral-700 dark:text-neutral-300">
              Memuat katalog Balai Pelestarian...
            </p>
          </div>
        )}

        {!loading && loadError && (
          <div className="mx-auto max-w-xl px-5 py-24 text-center">
            <p className="font-serif text-xl text-neutral-950 dark:text-[#F2F2EF]">
              Tidak dapat memuat arsip saat ini
            </p>
            <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{loadError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-md bg-neutral-950 px-4 py-2 text-xs font-medium text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
            >
              Muat Ulang
            </button>
          </div>
        )}

        {!loading && archive && selectedVideo && (
          <VideoDetailView
            key={selectedVideo.id}
            video={selectedVideo}
            allVideos={activeCatalogVideos}
            channel={archive.channels.find((c) => c.id === selectedVideo.channelId)}
            people={archive.people}
            faceModel={archive.faceModel}
            collections={archive.collections}
            interactions={archive.interactions}
            timestampTemplates={timestampTemplates}
            userRole={currentRole}
            onOpenRoleAccess={openRoleAccess}
            onBack={() => setSelectedVideoId(null)}
            onSelectVideo={handleSelectVideo}
            onVideoUpdated={handleVideoUpdated}
            onFaceModelSynced={handleFaceModelSynced}
            onInteractionsUpdated={handleInteractionsUpdated}
            onSelectChannel={handleSelectChannel}
            onSelectPerson={(personId) => handleSelectPerson(personId)}
            onOpenLabelingStudio={() => handleSelectTab('pelabelan')}
            userPreferences={userPreferences}
            providerStatus={providerStatus}
            onOpenPlaybackSettings={() => setShowPlaybackSettings(true)}
          />
        )}

        {!loading && archive && !selectedVideo && activeTab === 'jelajah' && (
          <CatalogView
            videos={activeCatalogVideos}
            channels={archive.channels}
            people={archive.people}
            interactions={archive.interactions}
            sortMode={sortMode}
            onSortModeChange={setSortMode}
            selectedChannelFilter={selectedChannelFilter}
            onClearChannelFilter={() => setSelectedChannelFilter(null)}
            onSelectVideo={handleSelectVideo}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((d) => !d)}
            onOpenPlaybackSettings={() => setShowPlaybackSettings(true)}
          />
        )}

        {!loading && archive && !selectedVideo && activeTab === 'tokoh' && (
          <PeopleView
            people={archive.people}
            videos={enrichedVideos}
            channels={archive.channels}
            interactions={archive.interactions}
            userRole={currentRole}
            onOpenRoleAccess={openRoleAccess}
            selectedPersonId={selectedPersonId}
            onSelectPerson={setSelectedPersonId}
            onSelectVideo={handleSelectVideo}
            onOpenChannels={() => handleSelectTab('kanal')}
            onPeopleUpdated={(payload) => {
              setArchive((prev) =>
                prev
                  ? {
                      ...prev,
                      people: payload.people,
                      interactions: payload.interactions ?? prev.interactions,
                    }
                  : prev
              );
            }}
          />
        )}

        {!loading && archive && !selectedVideo && activeTab === 'duplikat' && isAdmin && (
          <DuplicatesView
            videos={enrichedVideos}
            channels={archive.channels}
            dismissedDuplicatePairs={archive.dismissedDuplicatePairs ?? []}
            onSelectVideo={handleSelectVideo}
            onDuplicatesUpdated={(payload) => {
              setArchive((prev) =>
                prev
                  ? {
                      ...prev,
                      videos: payload.videos ?? prev.videos,
                      collections: payload.collections ?? prev.collections,
                      interactions: payload.interactions ?? prev.interactions,
                      dismissedDuplicatePairs:
                        payload.dismissedDuplicatePairs ?? prev.dismissedDuplicatePairs,
                    }
                  : prev
              );
            }}
          />
        )}

        {!loading &&
          archive &&
          !selectedVideo &&
          activeTab === 'pelabelan' &&
          canAccessTab(currentRole, 'pelabelan') && (
            <FaceLabelingStudioView
              videos={activeCatalogVideos}
              people={archive.people}
              faceModel={archive.faceModel}
              userRole={currentRole}
              onSelectVideo={handleSelectVideo}
              onSelectPerson={(personId) => handleSelectPerson(personId)}
              onFaceModelSynced={handleFaceModelSynced}
            />
          )}

        {!loading && archive && !selectedVideo && activeTab === 'koleksi' && (
          <CollectionsView
            collections={archive.collections}
            videos={activeCatalogVideos}
            onSelectVideo={handleSelectVideo}
            onCollectionsUpdated={(collections, interactions) => {
              setArchive((prev) =>
                prev
                  ? {
                      ...prev,
                      collections,
                      interactions: interactions ?? prev.interactions,
                    }
                  : prev
              );
            }}
          />
        )}

        {!loading && archive && !selectedVideo && activeTab === 'kanal' && (
          <ChannelsView
            channels={archive.channels}
            videos={activeCatalogVideos}
            interactions={archive.interactions}
            onSelectChannel={handleSelectChannel}
            onChannelUpdated={(channel, interactions) =>
              handleInteractionsUpdated(interactions, channel)
            }
          />
        )}

        {!loading && archive && !selectedVideo && activeTab === 'sinkronisasi' && isAdmin && (
          <SyncApiView
            webhooks={archive.webhooks}
            syncLogs={archive.syncLogs}
            totalVideos={activeCatalogVideos.length}
            totalPeople={archive.people.length}
            onSyncDataUpdated={handleSyncDataUpdated}
          />
        )}
      </main>

      <footer className="border-t border-neutral-200 py-6 text-xs text-neutral-500 dark:border-[#262926] dark:text-neutral-400">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-5 sm:px-8">
          <span className="font-serif text-sm text-neutral-800 dark:text-neutral-200">
            Balai Pelestarian
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => handleSelectTab('kanal')}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Direktori Kanal
            </button>
            <button
              type="button"
              onClick={() => setShowPlaybackSettings(true)}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Pengaturan Pemutaran
            </button>
            <button
              type="button"
              onClick={() => openRoleAccess()}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Peran &amp; Akses
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => handleSelectTab('sinkronisasi')}
                className="hover:text-neutral-900 dark:hover:text-neutral-100"
              >
                API Sinkronisasi v1
              </button>
            )}
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              {darkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
            </button>
          </div>
        </div>
      </footer>

      {showUploadModal && canUpload && archive && (
        <UploadModal
          channels={archive.channels}
          timestampTemplates={timestampTemplates}
          onClose={() => setShowUploadModal(false)}
          onUploaded={handleUploaded}
        />
      )}

      {showPlaybackSettings && (
        <PlaybackSettingsModal
          preferences={userPreferences}
          saving={prefsSaving}
          error={prefsError}
          onSave={handleSavePreferences}
          onClose={() => setShowPlaybackSettings(false)}
        />
      )}

      {showRoleModal && (
        <RoleAccessModal
          authStatus={authStatus}
          initialFocusRole={roleModalFocus}
          onAuthChanged={handleAuthChanged}
          onNavigateTab={(tab) => handleSelectTab(tab)}
          onOpenUpload={canUpload ? () => setShowUploadModal(true) : undefined}
          onClose={() => setShowRoleModal(false)}
        />
      )}
    </div>
  );
}
