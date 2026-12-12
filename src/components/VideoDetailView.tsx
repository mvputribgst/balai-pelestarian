import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Clock,
  Crosshair,
  Download,
  Film,
  Flag,
  Plus,
  ScanFace,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import type {
  Channel,
  Collection,
  FaceDetection,
  FaceModelState,
  FaceTrainingEvent,
  PersonProfile,
  ProviderIntegrationsStatus,
  TimestampChapter,
  TimestampTemplate,
  UserInteractionState,
  UserPlaybackPreferences,
  UserRole,
  VideoIssueReason,
  VideoItem,
} from '../types/archive';
import {
  draftTimestampsFromTemplates,
  rankRelatedVideos,
} from '../lib/recommendation';
import { predictFaceIdentities } from '../lib/faceTraining';
import { hasPermission } from '../lib/roles';
import { formatDuration, parseTimestampInput } from '../lib/validation';
import {
  getDefaultVideoFrameTimeSec,
  sanitizeDownloadFilename,
  VIDEO_ISSUE_REASONS,
} from '../lib/videoPreview';
import { archiveApi } from '../lib/api';
import { VideoPlayer, type CapturedVideoFrame, type FaceBoxDraft } from './VideoPlayer';
import { ArchiveThumbnail } from './ArchiveThumbnail';
import { VideoStoryboardStrip } from './VideoStoryboardStrip';
import { VideoFramePicker } from './VideoFramePicker';
import { VideoSourceManager } from './VideoSourceManager';

interface VideoDetailViewProps {
  video: VideoItem;
  allVideos: VideoItem[];
  channel: Channel | undefined;
  people: PersonProfile[];
  faceModel?: FaceModelState;
  collections: Collection[];
  interactions: UserInteractionState;
  timestampTemplates: TimestampTemplate[];
  onBack: () => void;
  onSelectVideo: (videoId: string) => void;
  onVideoUpdated: (updated: VideoItem, nextPeople?: PersonProfile[], nextTemplates?: TimestampTemplate[]) => void;
  onFaceModelSynced: (payload: {
    videos: VideoItem[];
    people: PersonProfile[];
    faceModel: FaceModelState;
  }) => void;
  onInteractionsUpdated: (next: UserInteractionState, nextChannel?: Channel, nextCollections?: Collection[]) => void;
  onSelectChannel: (channelId: string) => void;
  onSelectPerson?: (personId: string) => void;
  onOpenLabelingStudio: () => void;
  userRole?: UserRole;
  onOpenRoleAccess?: (focusRole?: UserRole) => void;
  userPreferences?: UserPlaybackPreferences;
  providerStatus?: ProviderIntegrationsStatus;
  onOpenPlaybackSettings?: () => void;
}

export const VideoDetailView: React.FC<VideoDetailViewProps> = ({
  video,
  allVideos,
  channel,
  people,
  faceModel,
  collections,
  interactions,
  timestampTemplates,
  onBack,
  onSelectVideo,
  onVideoUpdated,
  onFaceModelSynced,
  onInteractionsUpdated,
  onSelectChannel,
  onSelectPerson,
  onOpenLabelingStudio,
  userRole = 'viewer',
  onOpenRoleAccess,
  userPreferences,
  providerStatus,
  onOpenPlaybackSettings,
}) => {
  const canEditMetadata = hasPermission(userRole, 'edit_metadata_tags');
  const canEditTimestamps = hasPermission(userRole, 'edit_timestamps');
  const canLabelFaces = hasPermission(userRole, 'label_and_detect_faces');
  const canManageSources = hasPermission(userRole, 'upload_video');
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [showSourceManager, setShowSourceManager] = useState(false);
  const [selectedFaceId, setSelectedFaceId] = useState<string | null>(
    video.faces.find((f) => !f.personName)?.id ?? video.faces[0]?.id ?? null
  );
  const [showSaveMenu, setShowSaveMenu] = useState(false);

  // Collaborative Tagging State
  const [showTagEditor, setShowTagEditor] = useState(false);
  const [tagField, setTagField] = useState<'sceneDetails' | 'environment' | 'clothingColors' | 'communityCategories'>('communityCategories');
  const [tagValue, setTagValue] = useState('');
  const [aiTagLoading, setAiTagLoading] = useState(false);
  const [aiTagMessage, setAiTagMessage] = useState<string | null>(null);

  // Manual & Auto Timestamp State
  const [showAddTimestamp, setShowAddTimestamp] = useState(false);
  const [tsTimeInput, setTsTimeInput] = useState('00:00');
  const [tsTitleInput, setTsTitleInput] = useState('');
  const [tsStageType, setTsStageType] = useState('inti');
  const [tsError, setTsError] = useState<string | null>(null);
  const [aiTsLoading, setAiTsLoading] = useState(false);
  const [aiTsDraft, setAiTsDraft] = useState<TimestampChapter[] | null>(null);
  const [aiTsMessage, setAiTsMessage] = useState<string | null>(null);

  // Face Labeling & Model Training State
  const [faceNameInput, setFaceNameInput] = useState('');
  const [faceRoleInput, setFaceRoleInput] = useState('');
  const [faceTraitsInput, setFaceTraitsInput] = useState('');
  const [showNewFaceForm, setShowNewFaceForm] = useState(false);
  const [markingMode, setMarkingMode] = useState(false);
  const [draftBox, setDraftBox] = useState<FaceBoxDraft | null>(null);
  const [faceSubmitting, setFaceSubmitting] = useState(false);
  const [visionDetecting, setVisionDetecting] = useState(false);
  const [faceFeedback, setFaceFeedback] = useState<string | null>(null);

  // Comments State
  const [commentAuthor, setCommentAuthor] = useState('');
  const [commentText, setCommentText] = useState('');
  const [attachTimestamp, setAttachTimestamp] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  // Thumbnail Frame Picker State (Contributor / Admin)
  const [showFramePicker, setShowFramePicker] = useState(false);
  const [frameSaving, setFrameSaving] = useState(false);

  // Download & Broken-Video Report State
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [showReportPanel, setShowReportPanel] = useState(false);
  const [reportReason, setReportReason] = useState<VideoIssueReason>('tidak-dapat-diputar');
  const [reportDetails, setReportDetails] = useState('');
  const [reportReporterName, setReportReporterName] = useState('');
  const [reportIncludeTimestamp, setReportIncludeTimestamp] = useState(true);
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const reaction = interactions.reactions[video.id] ?? null;
  const isFollowing = channel ? interactions.followedChannelIds.includes(channel.id) : false;
  const isSaved = interactions.savedVideoIds.includes(video.id);

  const selectedFace = useMemo(
    () => video.faces.find((f) => f.id === selectedFaceId) ?? null,
    [video.faces, selectedFaceId]
  );

  const faceSuggestions = useMemo(() => {
    if (!selectedFace) return [];
    return predictFaceIdentities(selectedFace, people, video.metadata.region).slice(0, 3);
  }, [selectedFace, people, video.metadata.region]);

  const relatedVideos = useMemo(
    () => rankRelatedVideos(video, allVideos, interactions).slice(0, 4),
    [video, allVideos, interactions]
  );

  const handleReact = async (type: 'like' | 'dislike') => {
    try {
      const nextDesired = reaction === type ? null : type;
      const res = await archiveApi.reactVideo(video.id, nextDesired);
      onVideoUpdated(res.video);
      onInteractionsUpdated(res.interactions);
    } catch (err) {
      console.error(err);
    }
  };

  const handleFollow = async () => {
    if (!channel) return;
    try {
      const res = await archiveApi.toggleFollowChannel(channel.id);
      onInteractionsUpdated(res.interactions, res.channel);
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleCollection = async (collectionId: string) => {
    try {
      const res = await archiveApi.toggleVideoInCollection(collectionId, video.id);
      onInteractionsUpdated(res.interactions, undefined, res.collections);
    } catch (err) {
      console.error(err);
    }
  };

  const handleWatchProgress = async (sec: number) => {
    try {
      const res = await archiveApi.recordWatch(video.id, sec);
      onVideoUpdated(res.video);
      onInteractionsUpdated(res.interactions);
    } catch {
      // Ignore transient watch pings
    }
  };

  const handleAddManualTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const values = tagValue
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (values.length === 0) return;

    try {
      const res = await archiveApi.updateTags(video.id, { [tagField]: values });
      onVideoUpdated(res.video);
      setTagValue('');
      setAiTagMessage('Tag baru berhasil disimpan ke metadata arsip.');
    } catch (err) {
      setAiTagMessage(err instanceof Error ? err.message : 'Gagal menyimpan tag.');
    }
  };

  const handleRunAiAutoTag = async () => {
    setAiTagLoading(true);
    setAiTagMessage(null);
    try {
      const generated = await archiveApi.analyzeMetadataAi({
        title: video.title,
        description: video.description,
        region: video.metadata.region,
        eventYear: video.metadata.eventYear,
      });
      const updated = await archiveApi.updateTags(video.id, {
        aiCategories: generated.aiCategories,
        sceneDetails: generated.sceneDetails,
        environment: generated.environment,
        clothingColors: generated.clothingColors,
      });
      onVideoUpdated(updated.video);
      setAiTagMessage(
        `AI menambahkan ${generated.aiCategories.length} kategori dan rincian adegan terstruktur.`
      );
    } catch (err) {
      setAiTagMessage(err instanceof Error ? err.message : 'Analisis AI gagal.');
    } finally {
      setAiTagLoading(false);
    }
  };

  const handleSubmitManualTimestamp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTsError(null);
    const parsedSec = parseTimestampInput(tsTimeInput);
    if (parsedSec === null || parsedSec > video.durationSec) {
      setTsError(`Format waktu harus mm:ss dalam durasi maksimal ${formatDuration(video.durationSec)}.`);
      return;
    }
    if (!tsTitleInput.trim()) {
      setTsError('Judul bagian atau tahapan wajib diisi.');
      return;
    }
    try {
      const res = await archiveApi.addTimestamps(video.id, [
        {
          timeSec: parsedSec,
          title: tsTitleInput.trim(),
          stageType: tsStageType,
          source: 'manual',
          contributor: 'Kontributor Komunitas',
        },
      ]);
      onVideoUpdated(res.video, undefined, res.timestampTemplates);
      setTsTitleInput('');
      setShowAddTimestamp(false);
      setAiTsMessage('Penanda waktu manual disimpan dan ditambahkan ke pola pembelajaran sistem.');
    } catch (err) {
      setTsError(err instanceof Error ? err.message : 'Gagal menambah penanda waktu.');
    }
  };

  const handleGenerateAutoTimestamps = async () => {
    setAiTsLoading(true);
    setAiTsMessage(null);
    try {
      const res = await archiveApi.suggestTimestampsAi({
        title: video.title,
        description: video.description,
        durationSec: video.durationSec,
        categories: [
          ...video.metadata.aiCategories,
          ...video.metadata.communityCategories,
        ],
      });
      setAiTsDraft(res.chapters);
      setAiTsMessage(
        `Usulan dibuat dari ${res.learnedTemplateCount} pola tahapan arsip manual + analisis AI.`
      );
    } catch (err) {
      const localDraft = draftTimestampsFromTemplates(video, timestampTemplates);
      setAiTsDraft(localDraft);
      setAiTsMessage(
        `${err instanceof Error ? err.message : 'Layanan AI tidak tersedia.'} Menampilkan draf dari pola manual lokal.`
      );
    } finally {
      setAiTsLoading(false);
    }
  };

  const handleApplyDraftTimestamps = async () => {
    if (!aiTsDraft || aiTsDraft.length === 0) return;
    try {
      const res = await archiveApi.addTimestamps(
        video.id,
        aiTsDraft.map((ch) => ({
          timeSec: ch.timeSec,
          title: ch.title,
          stageType: ch.stageType,
          description: ch.description,
          source: 'ai-learned',
          contributor: 'AI (Pola Arsip)',
        }))
      );
      onVideoUpdated(res.video, undefined, res.timestampTemplates);
      setAiTsDraft(null);
      setAiTsMessage('Penanda waktu otomatis berhasil diterapkan pada video ini.');
    } catch (err) {
      setAiTsMessage(err instanceof Error ? err.message : 'Gagal menerapkan penanda waktu.');
    }
  };

  const parseTraitsInput = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const formatTrainingFeedback = (event: FaceTrainingEvent): string => {
    const accBefore = (event.estimatedAccuracyBefore * 100).toFixed(1);
    const accAfter = (event.estimatedAccuracyAfter * 100).toFixed(1);
    const affectedSuffix =
      event.affectedUnlabeledCount > 0
        ? ` · ${event.affectedUnlabeledCount} deteksi lain diperbarui otomatis.`
        : '.';

    if (event.action === 'confirm') {
      return `Identitas "${event.personName}" dikonfirmasi. Model putaran #${event.modelVersion} · akurasi estimasi ${accBefore}% → ${accAfter}%${affectedSuffix}`;
    }
    if (event.action === 'correct') {
      return `Koreksi diterapkan (${event.previousPrediction ?? 'usulan awal'} → ${event.personName}). Bobot fitur diperbarui (putaran #${event.modelVersion}, akurasi ${accAfter}%)${affectedSuffix}`;
    }
    if (event.action === 'reject_suggestion') {
      return `Usulan "${event.personName}" ditolak untuk wajah ini. Model mengecualikan kandidat tersebut dan menghitung ulang saran.`;
    }
    return `Label "${event.personName}" tersimpan ke indeks model (putaran #${event.modelVersion}, akurasi estimasi ${accAfter}%)${affectedSuffix}`;
  };

  const handleSelectFace = (face: FaceDetection) => {
    setSelectedFaceId(face.id);
    setShowNewFaceForm(false);
    setMarkingMode(false);
    setDraftBox(null);
    setFaceNameInput(face.personName ?? '');
    setFaceRoleInput(face.role ?? '');
    setFaceTraitsInput('');
    setFaceFeedback(null);
    setCurrentTimeSec(face.firstSeenSec);
  };

  const handleFrameMark = (box: FaceBoxDraft) => {
    setDraftBox(box);
    setShowNewFaceForm(true);
    setSelectedFaceId(null);
    setFaceNameInput('');
    setFaceRoleInput('');
    setFaceTraitsInput('');
    setFaceFeedback(
      `Kotak penanda ditempatkan pada koordinat X ${Math.round(box.x)}% · Y ${Math.round(box.y)}%. Lengkapi identitas di panel kanan untuk melatih model.`
    );
  };

  const handleFaceNameChange = (value: string) => {
    setFaceNameInput(value);
    if (!faceRoleInput.trim()) {
      const matched = people.find(
        (p) => p.name.toLowerCase() === value.trim().toLowerCase()
      );
      if (matched?.role) {
        setFaceRoleInput(matched.role);
      }
    }
  };

  const handleSubmitFaceLabel = async (
    e: React.FormEvent,
    overrideName?: string,
    overrideRole?: string
  ) => {
    e.preventDefault();
    if (!selectedFace || faceSubmitting) return;
    const name = (overrideName ?? faceNameInput).trim();
    const role = (overrideRole ?? faceRoleInput).trim();
    if (!name) return;

    setFaceSubmitting(true);
    try {
      const res = await archiveApi.labelFace(video.id, selectedFace.id, {
        personName: name,
        role,
        additionalTraits: parseTraitsInput(faceTraitsInput),
      });
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      setFaceNameInput(name);
      setFaceRoleInput(role);
      setFaceTraitsInput('');
      setFaceFeedback(formatTrainingFeedback(res.event));
    } catch (err) {
      setFaceFeedback(err instanceof Error ? err.message : 'Gagal menyimpan label wajah.');
    } finally {
      setFaceSubmitting(false);
    }
  };

  const handleRejectSuggestion = async (rejectedPersonId: string) => {
    if (!selectedFace || faceSubmitting) return;
    setFaceSubmitting(true);
    try {
      const res = await archiveApi.rejectFaceSuggestion(
        video.id,
        selectedFace.id,
        rejectedPersonId
      );
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      setFaceFeedback(formatTrainingFeedback(res.event));
    } catch (err) {
      setFaceFeedback(err instanceof Error ? err.message : 'Gagal menolak usulan identitas.');
    } finally {
      setFaceSubmitting(false);
    }
  };

  const handleAddNewFace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!faceNameInput.trim() || faceSubmitting) return;
    setFaceSubmitting(true);
    try {
      const res = await archiveApi.addFaceMarker(video.id, {
        personName: faceNameInput.trim(),
        role: faceRoleInput.trim(),
        firstSeenSec: currentTimeSec,
        x: draftBox?.x,
        y: draftBox?.y,
        width: draftBox?.width,
        height: draftBox?.height,
        additionalTraits: parseTraitsInput(faceTraitsInput),
      });
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      const newest = res.video.faces[res.video.faces.length - 1];
      if (newest) setSelectedFaceId(newest.id);
      setShowNewFaceForm(false);
      setMarkingMode(false);
      setDraftBox(null);
      setFaceTraitsInput('');
      setFaceFeedback(formatTrainingFeedback(res.event));
    } catch (err) {
      setFaceFeedback(err instanceof Error ? err.message : 'Gagal menambahkan penanda wajah.');
    } finally {
      setFaceSubmitting(false);
    }
  };

  const handleDetectFacesVision = async (captured?: CapturedVideoFrame) => {
    if (visionDetecting) return;
    setVisionDetecting(true);
    setFaceFeedback(null);
    try {
      const res = await archiveApi.detectFacesVision(video.id, {
        imageBase64: captured?.imageBase64,
        mimeType: captured?.mimeType,
        firstSeenSec: currentTimeSec,
      });
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      if (res.detections.length > 0) {
        setSelectedFaceId(res.detections[0].id);
        setShowNewFaceForm(false);
      }
      setFaceFeedback(
        res.addedCount > 0
          ? `Analisis visi AI mendeteksi ${res.detectedCount} wajah (${res.addedCount} kotak baru ditambahkan, ${res.skippedDuplicateCount} sudah tercatat).`
          : `Analisis visi AI mendeteksi ${res.detectedCount} wajah pada bingkai — seluruhnya sudah terwakili oleh kotak penanda yang ada.`
      );
    } catch (err) {
      setFaceFeedback(err instanceof Error ? err.message : 'Deteksi wajah visi AI gagal.');
    } finally {
      setVisionDetecting(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommentError(null);
    if (!commentText.trim()) {
      setCommentError('Tulis catatan atau komentar terlebih dahulu.');
      return;
    }
    setCommentSubmitting(true);
    try {
      const res = await archiveApi.addComment(video.id, {
        author: commentAuthor.trim() || 'Pengunjung Arsip',
        text: commentText.trim(),
        timestampRefSec: attachTimestamp ? currentTimeSec : undefined,
      });
      onVideoUpdated(res.video);
      setCommentText('');
      setAttachTimestamp(false);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : 'Gagal mengirim komentar.');
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleSaveThumbnailFrame = async (payload: {
    videoFrameTimeSec: number;
    videoFrameThumbnailUrl: string | null;
    customThumbnailUrl: string | null;
  }) => {
    setFrameSaving(true);
    try {
      const res = await archiveApi.updateVideoThumbnailFrame(video.id, payload);
      onVideoUpdated(res.video);
    } finally {
      setFrameSaving(false);
    }
  };

  const handleDownloadVideo = () => {
    const link = document.createElement('a');
    if (video.videoUrl) {
      const ext = video.technical?.fileExtension || 'mp4';
      const base =
        video.technical?.fileName?.replace(/\.[^.]+$/, '') ||
        video.accessionCode ||
        video.title;
      link.href = video.videoUrl;
      link.download = sanitizeDownloadFilename(base, ext);
    } else {
      const base =
        video.technical?.fileName?.replace(/\.[^.]+$/, '') ||
        video.accessionCode ||
        video.title;
      link.href = archiveApi.getVideoDownloadUrl(video.id);
      link.download = sanitizeDownloadFilename(`${base}_arsip`, 'json');
    }
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadFeedback(
      video.videoUrl
        ? 'Unduhan berkas video dimulai.'
        : 'Unduhan paket arsip video & metadata dimulai.'
    );
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reportSubmitting) return;
    setReportError(null);
    setReportFeedback(null);
    setReportSubmitting(true);
    try {
      const res = await archiveApi.reportVideoIssue(video.id, {
        reason: reportReason,
        details: reportDetails.trim() || undefined,
        reporterName: reportReporterName.trim() || undefined,
        timestampSec: reportIncludeTimestamp ? currentTimeSec : undefined,
      });
      onVideoUpdated(res.video);
      setReportDetails('');
      setReportFeedback(
        'Laporan terkirim. Tim kurator akan memeriksa kondisi pemutaran video ini.'
      );
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Gagal mengirim laporan.');
    } finally {
      setReportSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-6 sm:px-8">
      {/* Minimalist Back Navigation */}
      <div className="mb-5 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-medium text-neutral-600 transition-colors hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-[#F2F2EF]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Kembali ke Jelajah</span>
        </button>
        <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
          {video.accessionCode}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_370px]">
        {/* MAIN COLUMN: Video, Actions, Rich Accession Metadata, Comments */}
        <div className="min-w-0">
          <VideoPlayer
            video={video}
            currentTimeSec={currentTimeSec}
            onTimeChange={setCurrentTimeSec}
            onWatchProgress={handleWatchProgress}
            selectedFaceId={selectedFaceId}
            onSelectFace={handleSelectFace}
            markingMode={canLabelFaces ? markingMode : false}
            onToggleMarkingMode={
              canLabelFaces
                ? () => {
                    setMarkingMode((prev) => {
                      const next = !prev;
                      if (!next) setDraftBox(null);
                      return next;
                    });
                  }
                : undefined
            }
            draftBox={canLabelFaces ? draftBox : null}
            onFrameMark={canLabelFaces ? handleFrameMark : undefined}
            onDetectVision={canLabelFaces ? handleDetectFacesVision : undefined}
            visionDetecting={visionDetecting}
            userPreferences={userPreferences}
            onOpenPlaybackSettings={onOpenPlaybackSettings}
            selectedSourceId={selectedSourceId}
            onSelectSource={setSelectedSourceId}
            canManageSources={canManageSources}
            showSourceManager={showSourceManager}
            onToggleSourceManager={
              canManageSources ? () => setShowSourceManager((prev) => !prev) : undefined
            }
          />

          {/* Hybrid Playback Source Manager (Contributor / Admin) */}
          {showSourceManager && canManageSources && (
            <VideoSourceManager
              video={video}
              providerStatus={providerStatus}
              activeSourceId={selectedSourceId}
              onSelectSource={setSelectedSourceId}
              onVideoUpdated={(updated) => onVideoUpdated(updated)}
              onClose={() => setShowSourceManager(false)}
            />
          )}

          {/* Automatic 8-Frame Balanced Storyboard Strip directly below video */}
          <VideoStoryboardStrip
            video={video}
            currentTimeSec={currentTimeSec}
            onSeek={setCurrentTimeSec}
          />

          {/* Title & Primary Provenance */}
          <div className="mt-6">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
              <span>{video.metadata.region}, {video.metadata.province}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Tahun {video.metadata.eventYear}</span>
              <span aria-hidden="true">·</span>
              <span>
                {video.orientation === 'portrait' ? 'Vertikal 9:16' : 'Horizontal 16:9'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{video.views.toLocaleString('id-ID')} tayangan</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Rata-rata tonton {formatDuration(video.avgWatchSec)}
              </span>
            </div>

            <h1 className="mt-2 font-serif text-2xl font-medium leading-tight text-neutral-950 sm:text-3xl dark:text-[#F2F2EF]">
              {video.title}
            </h1>
          </div>

          {/* Channel & Interaction Strip */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-y border-neutral-200 py-4 dark:border-[#262926]">
            {channel && (
              <div className="flex items-center gap-4">
                <div>
                  <button
                    type="button"
                    onClick={() => onSelectChannel(channel.id)}
                    className="text-sm font-semibold text-neutral-950 hover:text-[#154734] dark:text-[#F2F2EF] dark:hover:text-[#6BB392]"
                  >
                    {channel.name}
                  </button>
                  <p className="text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                    {channel.handle} · {channel.followersCount.toLocaleString('id-ID')} pengikut
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleFollow}
                  aria-pressed={isFollowing}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isFollowing
                      ? 'border border-neutral-300 bg-transparent text-neutral-800 hover:bg-neutral-50 dark:border-[#343934] dark:text-neutral-200 dark:hover:bg-[#191C19]'
                      : 'bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white'
                  }`}
                >
                  {isFollowing ? 'Mengikuti' : 'Ikuti Kanal'}
                </button>
              </div>
            )}

            {/* Like, Dislike, Save, Download, Report & Frame Thumbnail Settings */}
            <div className="relative flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleReact('like')}
                aria-pressed={reaction === 'like'}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                  reaction === 'like'
                    ? 'border-[#154734] bg-[#154734]/10 text-[#154734] dark:border-[#6BB392] dark:bg-[#6BB392]/15 dark:text-[#8CD5B3]'
                    : 'border-neutral-200 text-neutral-700 hover:border-neutral-300 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A]'
                }`}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
                <span>Suka</span>
                <span>{video.likes.toLocaleString('id-ID')}</span>
              </button>

              <button
                type="button"
                onClick={() => handleReact('dislike')}
                aria-pressed={reaction === 'dislike'}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                  reaction === 'dislike'
                    ? 'border-neutral-900 bg-neutral-900 text-white dark:border-neutral-200 dark:bg-neutral-200 dark:text-neutral-950'
                    : 'border-neutral-200 text-neutral-700 hover:border-neutral-300 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A]'
                }`}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
                <span>Kurang Sesuai</span>
                <span>{video.dislikes}</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowSaveMenu((s) => !s)}
                  aria-expanded={showSaveMenu}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isSaved
                      ? 'border-[#154734] text-[#154734] dark:border-[#6BB392] dark:text-[#8CD5B3]'
                      : 'border-neutral-200 text-neutral-700 hover:border-neutral-300 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A]'
                  }`}
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  <span>{isSaved ? 'Tersimpan' : 'Simpan'}</span>
                </button>

                {showSaveMenu && (
                  <div className="absolute right-0 z-20 mt-2 w-60 rounded-md border border-neutral-200 bg-white p-3 shadow-lg dark:border-[#2C302C] dark:bg-[#141614]">
                    <p className="mb-2 text-xs font-medium text-neutral-900 dark:text-[#F2F2EF]">
                      Simpan ke Koleksi
                    </p>
                    <div className="space-y-1">
                      {collections.map((col) => {
                        const included = col.videoIds.includes(video.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            onClick={() => handleToggleCollection(col.id)}
                            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-[#1E221E]"
                          >
                            <span className="truncate">{col.name}</span>
                            {included && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#154734] dark:text-[#6BB392]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="download-video-btn"
                onClick={handleDownloadVideo}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 whitespace-nowrap shrink-0 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh</span>
              </button>

              <button
                type="button"
                data-testid="report-video-btn"
                onClick={() => {
                  setShowReportPanel((prev) => !prev);
                  setReportFeedback(null);
                  setReportError(null);
                }}
                aria-expanded={showReportPanel}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  showReportPanel
                    ? 'border-amber-700 bg-amber-50 text-amber-900 dark:border-amber-500/60 dark:bg-amber-950/30 dark:text-amber-200'
                    : 'border-neutral-200 text-neutral-700 hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white'
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                <span>Lapor</span>
                {video.reports && video.reports.length > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-amber-700 dark:text-amber-300">
                    ({video.reports.length})
                  </span>
                )}
              </button>

              {canEditMetadata && (
                <button
                  type="button"
                  data-testid="toggle-frame-picker-btn"
                  onClick={() => setShowFramePicker((prev) => !prev)}
                  aria-expanded={showFramePicker}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    showFramePicker
                      ? 'border-[#154734] bg-[#154734]/10 text-[#154734] dark:border-[#6BB392] dark:bg-[#6BB392]/15 dark:text-[#8CD5B3]'
                      : 'border-neutral-200 text-neutral-700 hover:border-neutral-300 hover:text-neutral-950 dark:border-[#262926] dark:text-neutral-300 dark:hover:border-[#3A3F3A] dark:hover:text-white'
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>Atur Frame Thumbnail</span>
                </button>
              )}
            </div>
          </div>

          {downloadFeedback && (
            <p
              role="status"
              className="mt-3 text-xs text-[#154734] dark:text-[#8CD5B3]"
            >
              {downloadFeedback}
            </p>
          )}

          {/* Video-Page Frame Thumbnail & Custom Catalog Thumbnail Editor (Contributor / Admin) */}
          {showFramePicker && canEditMetadata && (
            <div className="mt-4">
              <VideoFramePicker
                key={video.id}
                durationSec={video.durationSec}
                videoUrl={video.videoUrl}
                sourceStillUrl={video.thumbnailUrl}
                initialFrameTimeSec={getDefaultVideoFrameTimeSec(video)}
                initialFrameThumbnailUrl={video.videoFrameThumbnailUrl}
                initialCustomThumbnailUrl={video.customThumbnailUrl}
                currentPlaybackSec={currentTimeSec}
                orientation={video.orientation}
                onSave={handleSaveThumbnailFrame}
                saving={frameSaving}
              />
            </div>
          )}

          {/* Broken / Unplayable Video Report Panel */}
          {showReportPanel && (
            <section
              aria-label="Laporkan kendala pemutaran video"
              data-testid="video-report-panel"
              className="mt-4 border border-neutral-200 bg-[#FAFAF8] p-4 dark:border-[#262926] dark:bg-[#121412]"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xs font-semibold text-neutral-950 dark:text-[#F2F2EF]">
                    Laporkan Video Rusak atau Tidak Dapat Diputar
                  </h2>
                  <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                    Bantu kami menjaga keandalan arsip dengan melaporkan kendala teknis pada berkas ini.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReportPanel(false)}
                  aria-label="Tutup panel laporan"
                  className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitReport} className="mt-3 space-y-3 text-xs">
                <fieldset className="space-y-1.5">
                  <legend className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                    Jenis Kendala
                  </legend>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {VIDEO_ISSUE_REASONS.map((item) => (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-start gap-2 border px-2.5 py-2 transition-colors ${
                          reportReason === item.id
                            ? 'border-[#154734] bg-white dark:border-[#6BB392] dark:bg-[#181B18]'
                            : 'border-neutral-200 bg-white/70 hover:border-neutral-300 dark:border-[#262926] dark:bg-[#151715]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="video-issue-reason"
                          value={item.id}
                          checked={reportReason === item.id}
                          onChange={() => setReportReason(item.id)}
                          className="mt-0.5 accent-[#154734] dark:accent-[#6BB392]"
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-neutral-900 dark:text-neutral-100">
                            {item.label}
                          </span>
                          <span className="block text-[10px] text-neutral-500 dark:text-neutral-400">
                            {item.description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="report-reporter-name"
                      className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
                    >
                      Nama Pelapor (opsional)
                    </label>
                    <input
                      id="report-reporter-name"
                      type="text"
                      value={reportReporterName}
                      onChange={(e) => setReportReporterName(e.target.value)}
                      placeholder="Penonton"
                      className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-neutral-700 dark:text-neutral-300">
                      <input
                        type="checkbox"
                        checked={reportIncludeTimestamp}
                        onChange={(e) => setReportIncludeTimestamp(e.target.checked)}
                        className="accent-[#154734] dark:accent-[#6BB392]"
                      />
                      <span>
                        Sertakan titik waktu saat ini ({formatDuration(currentTimeSec)})
                      </span>
                    </label>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="report-details"
                    className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300"
                  >
                    Rincian Kendala (opsional)
                  </label>
                  <textarea
                    id="report-details"
                    rows={2}
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    placeholder="Jelaskan bagian video yang rusak, macet, atau gagal diputar..."
                    className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                  />
                </div>

                {reportError && (
                  <p className="text-[11px] font-medium text-red-700 dark:text-red-400">
                    {reportError}
                  </p>
                )}
                {reportFeedback && (
                  <p
                    role="status"
                    data-testid="video-report-confirmation"
                    className="text-[11px] font-medium text-[#154734] dark:text-[#8CD5B3]"
                  >
                    {reportFeedback}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReportPanel(false)}
                    className="rounded px-3 py-1.5 text-xs text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    data-testid="submit-video-report-btn"
                    disabled={reportSubmitting}
                    className="rounded-md bg-neutral-950 px-4 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                  >
                    {reportSubmitting ? 'Mengirim...' : 'Kirim Laporan'}
                  </button>
                </div>
              </form>

              {video.reports && video.reports.length > 0 && (
                <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-[#262926]">
                  <p className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                    Laporan Tercatat ({video.reports.length})
                  </p>
                  <ul className="mt-1.5 space-y-1.5">
                    {video.reports.slice(0, 3).map((rep) => {
                      const label =
                        VIDEO_ISSUE_REASONS.find((r) => r.id === rep.reason)?.label ??
                        rep.reason;
                      return (
                        <li
                          key={rep.id}
                          className="text-[11px] text-neutral-600 dark:text-neutral-400"
                        >
                          <span className="font-medium text-neutral-800 dark:text-neutral-200">
                            {label}
                          </span>
                          {rep.timestampSec !== undefined && (
                            <span className="ml-1.5 font-mono text-[10px] text-[#154734] dark:text-[#6BB392]">
                              @{formatDuration(rep.timestampSec)}
                            </span>
                          )}
                          {rep.details ? ` — ${rep.details}` : ''}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* Description */}
          <p className="mt-5 max-w-prose text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
            {video.description}
          </p>

          {/* Rich Accession Metadata Table (Zero-Pill Definition List) */}
          <section aria-label="Metadata arsip video" className="mt-8 border-t border-neutral-200 pt-6 dark:border-[#262926]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Keterangan Arsip &amp; Taksonomi
              </h2>
              {canEditMetadata && (
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowTagEditor((s) => !s)}
                    className="font-medium text-neutral-700 underline-offset-4 hover:underline dark:text-neutral-300"
                  >
                    {showTagEditor ? 'Tutup Editor Tag' : 'Bantu Lengkapi Tag'}
                  </button>
                  <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={handleRunAiAutoTag}
                    disabled={aiTagLoading}
                    className="font-medium text-[#154734] underline-offset-4 hover:underline disabled:opacity-50 dark:text-[#6BB392]"
                  >
                    {aiTagLoading ? 'Menganalisis AI...' : 'Perbarui Tag Kategori AI'}
                  </button>
                </div>
              )}
            </div>

            {aiTagMessage && (
              <p className="mt-3 text-xs text-[#154734] dark:text-[#8CD5B3]">{aiTagMessage}</p>
            )}

            <dl className="mt-4 divide-y divide-neutral-100 text-sm dark:divide-[#1D201D]">
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Lokasi Wilayah</dt>
                <dd className="text-neutral-900 dark:text-neutral-100">
                  {video.metadata.region}, {video.metadata.province}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Tahun Kejadian</dt>
                <dd className="font-mono text-xs tabular-nums text-neutral-900 dark:text-neutral-100">
                  {video.metadata.eventYear}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Rincian Adegan</dt>
                <dd className="text-neutral-800 dark:text-neutral-200">
                  {video.metadata.sceneDetails.length > 0
                    ? video.metadata.sceneDetails.join(' · ')
                    : 'Belum tercatat'}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Lingkungan</dt>
                <dd className="text-neutral-800 dark:text-neutral-200">
                  {video.metadata.environment.length > 0
                    ? video.metadata.environment.join(' · ')
                    : 'Belum tercatat'}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Warna Pakaian</dt>
                <dd className="text-neutral-800 dark:text-neutral-200">
                  {video.metadata.clothingColors.length > 0
                    ? video.metadata.clothingColors.join(' · ')
                    : 'Belum tercatat'}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Kategori Otomatis AI</dt>
                <dd className="text-neutral-900 dark:text-neutral-100">
                  {video.metadata.aiCategories.join(' · ')}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[170px_1fr]">
                <dt className="text-xs text-neutral-500 dark:text-neutral-400">Kategori Komunitas</dt>
                <dd className="text-neutral-800 dark:text-neutral-200">
                  {video.metadata.communityCategories.length > 0
                    ? video.metadata.communityCategories.join(' · ')
                    : 'Belum ada kontribusi kategori tambahan'}
                </dd>
              </div>
            </dl>

            {/* Collaborative Manual Tagging Form (Contributor & Admin only) */}
            {canEditMetadata && showTagEditor && (
              <form
                onSubmit={handleAddManualTag}
                className="mt-4 flex flex-col gap-3 border-t border-neutral-200 pt-4 sm:flex-row sm:items-end dark:border-[#262926]"
              >
                <div className="sm:w-48">
                  <label
                    htmlFor="collab-tag-field"
                    className="block text-xs text-neutral-500 dark:text-neutral-400"
                  >
                    Jenis Metadata
                  </label>
                  <select
                    id="collab-tag-field"
                    value={tagField}
                    onChange={(e) => setTagField(e.target.value as typeof tagField)}
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  >
                    <option value="communityCategories">Tag Kategori</option>
                    <option value="sceneDetails">Rincian Adegan</option>
                    <option value="environment">Lingkungan</option>
                    <option value="clothingColors">Warna Pakaian</option>
                  </select>
                </div>

                <div className="flex-1">
                  <label
                    htmlFor="collab-tag-value"
                    className="block text-xs text-neutral-500 dark:text-neutral-400"
                  >
                    Tambahkan tag (pisahkan dengan koma)
                  </label>
                  <input
                    id="collab-tag-value"
                    type="text"
                    value={tagValue}
                    onChange={(e) => setTagValue(e.target.value)}
                    placeholder="mis. kebaya putih, upacara syukuran"
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>

                <button
                  type="submit"
                  className="rounded-md bg-neutral-950 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-neutral-800 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                >
                  Simpan Tag
                </button>
              </form>
            )}
          </section>

          {/* Comments Section */}
          <section aria-label="Diskusi dan komentar" className="mt-10 border-t border-neutral-200 pt-6 dark:border-[#262926]">
            <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
              Catatan &amp; Komentar ({video.comments.length})
            </h2>

            <form onSubmit={handleSubmitComment} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="comment-author" className="sr-only">
                    Nama pengirim komentar
                  </label>
                  <input
                    id="comment-author"
                    type="text"
                    value={commentAuthor}
                    onChange={(e) => setCommentAuthor(e.target.value)}
                    placeholder="Nama Anda (opsional)"
                    className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                  <input
                    type="checkbox"
                    checked={attachTimestamp}
                    onChange={(e) => setAttachTimestamp(e.target.checked)}
                    className="rounded border-neutral-300 accent-[#154734]"
                  />
                  <span>
                    Tautkan ke waktu saat ini ({formatDuration(currentTimeSec)})
                  </span>
                </label>
              </div>

              <div>
                <label htmlFor="comment-body" className="sr-only">
                  Tulis komentar atau catatan arsip
                </label>
                <textarea
                  id="comment-body"
                  rows={3}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Bagikan informasi tambahan, koreksi tahun, atau catatan mengenai adegan ini..."
                  className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:focus:border-[#6BB392]"
                />
              </div>

              {commentError && (
                <p className="text-xs text-red-700 dark:text-red-400">{commentError}</p>
              )}

              <button
                type="submit"
                disabled={commentSubmitting}
                className="rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
              >
                {commentSubmitting ? 'Mengirim...' : 'Kirim Komentar'}
              </button>
            </form>

            <div className="mt-6 divide-y divide-neutral-100 dark:divide-[#1D201D]">
              {video.comments.length === 0 ? (
                <p className="py-4 text-xs text-neutral-500 dark:text-neutral-400">
                  Belum ada catatan komunitas untuk arsip ini.
                </p>
              ) : (
                video.comments.map((cmt) => (
                  <article key={cmt.id} className="py-4">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {cmt.author}
                      </span>
                      {cmt.role && (
                        <>
                          <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                            ·
                          </span>
                          <span className="text-neutral-500 dark:text-neutral-400">{cmt.role}</span>
                        </>
                      )}
                      {cmt.timestampRefSec !== undefined && (
                        <>
                          <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => setCurrentTimeSec(cmt.timestampRefSec!)}
                            className="font-mono text-[#154734] hover:underline dark:text-[#6BB392]"
                          >
                            {formatDuration(cmt.timestampRefSec)}
                          </button>
                        </>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                      {cmt.text}
                    </p>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>

        {/* RIGHT EDITORIAL RAIL: Timestamps, Face Recognition, Related Videos */}
        <aside className="space-y-9">
          {/* 1. Penanda Waktu (Manual + AI Self-Learning) */}
          <section aria-label="Penanda waktu tahapan video" className="border-t border-neutral-200 pt-5 lg:border-t-0 lg:pt-0 dark:border-[#262926]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Penanda Waktu
              </h2>
              {canEditTimestamps && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setTsTimeInput(formatDuration(currentTimeSec));
                      setShowAddTimestamp((s) => !s);
                      setTsError(null);
                    }}
                    className="inline-flex items-center gap-1 font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Manual</span>
                  </button>
                  <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={handleGenerateAutoTimestamps}
                    disabled={aiTsLoading}
                    className="font-medium text-[#154734] hover:underline disabled:opacity-50 dark:text-[#6BB392]"
                  >
                    {aiTsLoading ? 'Memproses...' : 'Buat Otomatis AI'}
                  </button>
                </div>
              )}
            </div>

            {aiTsMessage && (
              <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">{aiTsMessage}</p>
            )}

            {/* Inline Manual Timestamp Form */}
            {canEditTimestamps && showAddTimestamp && (
              <form
                onSubmit={handleSubmitManualTimestamp}
                className="mt-3 space-y-2.5 border-y border-neutral-200 py-3 dark:border-[#262926]"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="ts-time" className="block text-[11px] text-neutral-500">
                      Waktu (mm:ss)
                    </label>
                    <input
                      id="ts-time"
                      type="text"
                      value={tsTimeInput}
                      onChange={(e) => setTsTimeInput(e.target.value)}
                      placeholder="04:20"
                      className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="ts-stage" className="block text-[11px] text-neutral-500">
                      Tahapan
                    </label>
                    <select
                      id="ts-stage"
                      value={tsStageType}
                      onChange={(e) => setTsStageType(e.target.value)}
                      className="mt-1 w-full rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                    >
                      <option value="pembukaan">Pembukaan</option>
                      <option value="persiapan">Persiapan</option>
                      <option value="inti">Bagian Inti</option>
                      <option value="wawancara">Wawancara</option>
                      <option value="penutup">Penutup</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="ts-title" className="block text-[11px] text-neutral-500">
                    Nama Bagian / Adegan
                  </label>
                  <input
                    id="ts-title"
                    type="text"
                    value={tsTitleInput}
                    onChange={(e) => setTsTitleInput(e.target.value)}
                    placeholder="mis. Pergantian irama dan tabuhan kendhang"
                    className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>
                {tsError && <p className="text-xs text-red-700 dark:text-red-400">{tsError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddTimestamp(false)}
                    className="px-2.5 py-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-neutral-950 px-3 py-1 text-xs font-medium text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                  >
                    Tambah Penanda
                  </button>
                </div>
              </form>
            )}

            {/* AI Suggested Timestamps Preview */}
            {aiTsDraft && (
              <div className="mt-3 border border-neutral-200 bg-[#F7F7F5] p-3 text-xs dark:border-[#2C302C] dark:bg-[#141614]">
                <p className="font-medium text-neutral-900 dark:text-[#F2F2EF]">
                  Usulan Penanda Waktu Otomatis
                </p>
                <ul className="mt-2 space-y-1.5">
                  {aiTsDraft.map((ch) => (
                    <li key={ch.id} className="flex gap-2 text-neutral-700 dark:text-neutral-300">
                      <span className="font-mono tabular-nums text-[#154734] dark:text-[#6BB392]">
                        {formatDuration(ch.timeSec)}
                      </span>
                      <span>{ch.title}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleApplyDraftTimestamps}
                    className="rounded bg-[#154734] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                  >
                    Terapkan ke Video
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiTsDraft(null)}
                    className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200"
                  >
                    Abaikan
                  </button>
                </div>
              </div>
            )}

            {/* Timestamp List */}
            <div className="mt-3 divide-y divide-neutral-100 dark:divide-[#1D201D]">
              {video.timestamps.length === 0 ? (
                <p className="py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  Belum ada penanda waktu. Tambahkan manual atau gunakan Buat Otomatis AI.
                </p>
              ) : (
                video.timestamps.map((ch) => {
                  const isCurrent =
                    currentTimeSec >= ch.timeSec &&
                    video.timestamps.every(
                      (other) => other.timeSec <= ch.timeSec || currentTimeSec < other.timeSec
                    );
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setCurrentTimeSec(ch.timeSec)}
                      className={`flex w-full items-start gap-3 py-2.5 text-left transition-colors ${
                        isCurrent
                          ? 'text-[#154734] dark:text-[#8CD5B3]'
                          : 'text-neutral-800 hover:text-neutral-950 dark:text-neutral-200 dark:hover:text-white'
                      }`}
                    >
                      <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs tabular-nums shrink-0 text-neutral-500 dark:text-neutral-400">
                        <Clock className="h-3 w-3" />
                        {formatDuration(ch.timeSec)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium leading-snug">{ch.title}</span>
                        <span className="mt-0.5 block text-[11px] text-neutral-500 dark:text-neutral-400">
                          {ch.source === 'manual' ? 'Manual' : 'Otomatis AI'} · {ch.stageType}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* 2. Tokoh & Pengenalan Wajah (Read-only for Viewers, Full Labeling for Contributors/Admin) */}
          <section
            aria-label="Pengenalan wajah dan tokoh dalam video"
            className="border-t border-neutral-200 pt-6 dark:border-[#262926]"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                {canLabelFaces ? 'Tokoh & Pengenalan Wajah' : 'Tokoh dalam Video'}
              </h2>
              {canLabelFaces && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !showNewFaceForm;
                    setShowNewFaceForm(next);
                    setMarkingMode(next);
                    if (!next) setDraftBox(null);
                    setFaceNameInput('');
                    setFaceRoleInput('');
                    setFaceTraitsInput('');
                    setFaceFeedback(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
                >
                  {showNewFaceForm ? <X className="h-3.5 w-3.5" /> : <ScanFace className="h-3.5 w-3.5" />}
                  <span>{showNewFaceForm ? 'Tutup' : 'Tandai Baru'}</span>
                </button>
              )}
            </div>

            {canLabelFaces && (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                <span className="tabular-nums">
                  {faceModel
                    ? `Model putaran #${faceModel.version} · Akurasi ${(faceModel.estimatedAccuracy * 100).toFixed(1)}% · ${people.length} tokoh`
                    : `${people.length} tokoh terindeks`}
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={visionDetecting}
                    onClick={() => handleDetectFacesVision()}
                    className="font-medium text-neutral-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-neutral-300"
                  >
                    {visionDetecting ? 'Mendeteksi...' : 'Deteksi Visi AI'}
                  </button>
                  <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={onOpenLabelingStudio}
                    className="font-medium text-[#154734] underline-offset-4 hover:underline dark:text-[#6BB392]"
                  >
                    Studio Pelabelan
                  </button>
                </div>
              </div>
            )}

            {/* Face List */}
            <div className="mt-3 divide-y divide-neutral-100 dark:divide-[#1D201D]">
              {video.faces.length === 0 ? (
                <p className="py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {canLabelFaces
                    ? 'Belum ada deteksi wajah tercatat. Klik Tandai di Bingkai pada pemutar untuk menandai tokoh.'
                    : 'Belum ada tokoh yang ditautkan pada rekaman ini.'}
                </p>
              ) : (
                video.faces.map((face) => {
                  const person = face.personId
                    ? people.find((p) => p.id === face.personId)
                    : null;
                  const isSelected = !showNewFaceForm && selectedFaceId === face.id;
                  return (
                    <div
                      key={face.id}
                      className="flex items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectFace(face)}
                        className={`min-w-0 flex-1 text-left transition-colors ${
                          isSelected
                            ? 'text-[#154734] dark:text-[#8CD5B3]'
                            : 'text-neutral-800 hover:text-neutral-950 dark:text-neutral-200'
                        }`}
                      >
                        <p className="truncate font-medium">
                          {face.personName
                            ? face.personName
                            : face.suggestedPersonName
                            ? `Usulan: ${face.suggestedPersonName}`
                            : 'Wajah belum teridentifikasi'}
                        </p>
                        <p className="text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                          Mulai {formatDuration(face.firstSeenSec)}
                          {face.role ? ` · ${face.role}` : ''}
                          {canLabelFaces
                            ? face.personName
                              ? ` · ${face.verifiedByCommunity ? 'Terverifikasi' : 'Teridentifikasi'} · ${Math.round(face.confidence * 100)}% · ${person?.sampleCount ?? face.labelCount} sampel`
                              : face.suggestedPersonName
                              ? ` · ${Math.round(face.confidence * 100)}% kecocokan model`
                              : ' · Perlu label komunitas'
                            : ''}
                        </p>
                      </button>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {person && onSelectPerson && (
                          <button
                            type="button"
                            onClick={() => onSelectPerson(person.id)}
                            className="text-[11px] font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
                          >
                            Halaman Tokoh
                          </button>
                        )}
                        {canLabelFaces && (
                          <button
                            type="button"
                            onClick={() => handleSelectFace(face)}
                            className="text-[11px] text-neutral-600 underline underline-offset-4 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                          >
                            {face.personName ? 'Koreksi' : face.suggestedPersonName ? 'Verifikasi' : 'Beri Label'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {!canLabelFaces && onOpenRoleAccess && (
              <p className="mt-3 border-t border-neutral-100 pt-3 text-xs leading-relaxed text-neutral-500 dark:border-[#1D201D] dark:text-neutral-400">
                Ingin membantu melengkapi tag, penanda waktu, atau label wajah tokoh?{' '}
                <button
                  type="button"
                  onClick={() => onOpenRoleAccess('contributor')}
                  className="font-medium text-[#154734] hover:underline dark:text-[#6BB392]"
                >
                  Masuk sebagai Kontributor
                </button>
                .
              </p>
            )}

            {/* Active Face Labeling & Model Training Form (Contributor & Admin only) */}
            {canLabelFaces && (selectedFace || showNewFaceForm) && (
              <form
                onSubmit={showNewFaceForm ? handleAddNewFace : handleSubmitFaceLabel}
                className="mt-3 space-y-2.5 border-t border-neutral-200 pt-3 dark:border-[#262926]"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-neutral-900 dark:text-[#F2F2EF]">
                    {showNewFaceForm
                      ? `Tandai tokoh baru pada ${formatDuration(currentTimeSec)}`
                      : selectedFace?.personName
                      ? `Perbarui atau koreksi: ${selectedFace.personName}`
                      : 'Latih model dengan melabeli wajah ini'}
                  </p>
                  {showNewFaceForm && (
                    <button
                      type="button"
                      onClick={() => setMarkingMode((m) => !m)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#154734] hover:underline dark:text-[#6BB392]"
                    >
                      <Crosshair className="h-3 w-3" />
                      <span>{markingMode ? 'Mode klik aktif' : 'Klik di bingkai'}</span>
                    </button>
                  )}
                </div>

                {showNewFaceForm && draftBox && (
                  <p className="font-mono text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                    Koordinat bingkai: X {Math.round(draftBox.x)}% · Y {Math.round(draftBox.y)}%
                  </p>
                )}

                {!showNewFaceForm && selectedFace && selectedFace.traitSignature.length > 0 && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Ciri visual terdeteksi: {selectedFace.traitSignature.join(' · ')}
                  </p>
                )}

                {!showNewFaceForm && faceSuggestions.length > 0 && !selectedFace?.verifiedByCommunity && (
                  <div className="space-y-1.5 text-xs">
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Prediksi model pengenalan wajah:
                    </p>
                    {faceSuggestions.map(({ person, confidence, matchedTraits }) => (
                      <div
                        key={person.id}
                        className="border border-neutral-200 bg-[#F7F7F5] px-2.5 py-2 dark:border-[#262926] dark:bg-[#141614]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                            {person.name}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-[#154734] dark:text-[#8CD5B3] shrink-0">
                            {Math.round(confidence * 100)}%
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                          {person.role || person.region}
                          {matchedTraits.length > 0 ? ` · cocok: ${matchedTraits.slice(0, 2).join(', ')}` : ''}
                        </p>
                        <div className="mt-2 flex items-center gap-3">
                          <button
                            type="button"
                            disabled={faceSubmitting}
                            onClick={(e) => handleSubmitFaceLabel(e, person.name, person.role)}
                            className="inline-flex items-center gap-1 rounded bg-[#154734] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                          >
                            <Check className="h-3 w-3" />
                            <span>Konfirmasi</span>
                          </button>
                          <button
                            type="button"
                            disabled={faceSubmitting}
                            onClick={() => handleRejectSuggestion(person.id)}
                            className="text-[11px] font-medium text-neutral-600 hover:text-neutral-950 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-100"
                          >
                            Bukan Ini
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <datalist id="balai-known-people">
                  {people.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>

                <div>
                  <label htmlFor="face-name" className="sr-only">
                    Nama tokoh dalam video
                  </label>
                  <input
                    id="face-name"
                    type="text"
                    list="balai-known-people"
                    value={faceNameInput}
                    onChange={(e) => handleFaceNameChange(e.target.value)}
                    placeholder="Nama lengkap tokoh (pilih atau ketik baru)"
                    className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="face-role" className="sr-only">
                    Peran atau kedudukan tokoh
                  </label>
                  <input
                    id="face-role"
                    type="text"
                    value={faceRoleInput}
                    onChange={(e) => setFaceRoleInput(e.target.value)}
                    placeholder="Peran (mis. Penabuh Demung, Maestro Tenun)"
                    className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="face-traits" className="sr-only">
                    Ciri visual tambahan untuk pelatihan model
                  </label>
                  <input
                    id="face-traits"
                    type="text"
                    value={faceTraitsInput}
                    onChange={(e) => setFaceTraitsInput(e.target.value)}
                    placeholder="Ciri visual opsional (pisah koma, mis. berkacamata, blangkon)"
                    className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={faceSubmitting || !faceNameInput.trim()}
                  className="w-full rounded-md bg-neutral-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                >
                  {faceSubmitting ? 'Melatih Model...' : 'Simpan & Latih Model'}
                </button>
              </form>
            )}

            {faceFeedback && (
              <p className="mt-2.5 text-xs leading-relaxed text-[#154734] dark:text-[#8CD5B3]">
                {faceFeedback}
              </p>
            )}
          </section>

          {/* 3. Rekomendasi Terkait */}
          <section
            aria-label="Rekomendasi arsip terkait"
            className="border-t border-neutral-200 pt-6 dark:border-[#262926]"
          >
            <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
              Rekomendasi Terkait
            </h2>
            <div className="mt-4 space-y-4">
              {relatedVideos.map(({ video: rel, reason }) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => onSelectVideo(rel.id)}
                  className="group grid w-full grid-cols-[132px_1fr] gap-3 text-left"
                >
                  <ArchiveThumbnail
                    src={rel.thumbnailUrl}
                    customThumbnailUrl={rel.customThumbnailUrl}
                    videoUrl={rel.videoUrl}
                    timestamps={rel.timestamps}
                    replayHeatmap={rel.replayHeatmap}
                    faces={rel.faces}
                    alt={rel.title}
                    accessionCode={rel.accessionCode}
                    region={rel.metadata.region}
                    eventYear={rel.metadata.eventYear}
                    durationSec={rel.durationSec}
                    orientation={rel.orientation}
                  />
                  <div className="min-w-0">
                    <p className="line-clamp-2 text-xs font-semibold leading-snug text-neutral-900 group-hover:text-[#154734] dark:text-neutral-100 dark:group-hover:text-[#6BB392]">
                      {rel.title}
                    </p>
                    <p className="mt-1 text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                      {rel.metadata.region} · {rel.metadata.eventYear}
                    </p>
                    {reason && (
                      <p className="mt-1 text-[11px] text-[#154734] dark:text-[#6BB392]">
                        {reason}
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
