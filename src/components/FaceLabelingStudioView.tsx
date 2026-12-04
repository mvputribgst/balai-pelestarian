import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ExternalLink,
  Eye,
  RefreshCw,
  ScanFace,
  Upload,
  X,
} from 'lucide-react';
import type {
  FaceDetection,
  FaceEvaluationReport,
  FaceModelState,
  FaceTrainingAction,
  FaceTrainingEvent,
  PersonProfile,
  UserRole,
  VideoItem,
} from '../types/archive';
import { predictFaceIdentities } from '../lib/faceTraining';
import { hasPermission } from '../lib/roles';
import { archiveApi } from '../lib/api';
import { formatDuration } from '../lib/validation';

interface FaceLabelingStudioViewProps {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel?: FaceModelState;
  userRole?: UserRole;
  onSelectVideo: (videoId: string) => void;
  onSelectPerson?: (personId: string) => void;
  onFaceModelSynced: (payload: {
    videos: VideoItem[];
    people: PersonProfile[];
    faceModel: FaceModelState;
  }) => void;
}

interface FaceQueueItem {
  key: string;
  video: VideoItem;
  face: FaceDetection;
}

const ACTION_LABELS: Record<FaceTrainingAction, string> = {
  confirm: 'Konfirmasi',
  correct: 'Koreksi',
  new_label: 'Label Baru',
  reject_suggestion: 'Tolak Usulan',
  batch_retrain: 'Latih Ulang',
};

const THRESHOLD_OPTIONS = [0.45, 0.55, 0.6, 0.7, 0.8, 0.85];

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatEventFeedback(event: FaceTrainingEvent): string {
  const before = (event.estimatedAccuracyBefore * 100).toFixed(1);
  const after = (event.estimatedAccuracyAfter * 100).toFixed(1);
  const affected =
    event.affectedUnlabeledCount > 0
      ? ` · ${event.affectedUnlabeledCount} deteksi lain diperbarui otomatis.`
      : '.';

  switch (event.action) {
    case 'confirm':
      return `Identitas "${event.personName}" dikonfirmasi. Putaran #${event.modelVersion} · akurasi estimasi ${before}% → ${after}%${affected}`;
    case 'correct':
      return `Koreksi diterapkan (${event.previousPrediction ?? 'usulan awal'} → ${event.personName}). Bobot prototipe disesuaikan pada putaran #${event.modelVersion} (${after}%)${affected}`;
    case 'reject_suggestion':
      return `Usulan "${event.personName}" ditolak. Kandidat dikecualikan dan peringkat prediksi dihitung ulang.`;
    case 'batch_retrain':
      return `Pelatihan ulang penuh selesai (putaran #${event.modelVersion}). Akurasi estimasi ${after}% dengan ${event.affectedUnlabeledCount} deteksi dievaluasi ulang.`;
    default:
      return `Label "${event.personName}" ditambahkan ke model (putaran #${event.modelVersion}, akurasi ${after}%)${affected}`;
  }
}

export const FaceLabelingStudioView: React.FC<FaceLabelingStudioViewProps> = ({
  videos,
  people,
  faceModel,
  userRole = 'contributor',
  onSelectVideo,
  onSelectPerson,
  onFaceModelSynced,
}) => {
  const canAdminModel = hasPermission(userRole, 'retrain_and_evaluate_model');
  const [filterMode, setFilterMode] = useState<'pending' | 'all' | 'evaluate'>('pending');
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [personNameInput, setPersonNameInput] = useState('');
  const [roleInput, setRoleInput] = useState('');
  const [traitsInput, setTraitsInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retraining, setRetraining] = useState(false);
  const [visionDetecting, setVisionDetecting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [imgErrorKey, setImgErrorKey] = useState<string | null>(null);

  // Precision / Recall Evaluation State
  const [evalThreshold, setEvalThreshold] = useState<number>(0.6);
  const [evalReport, setEvalReport] = useState<FaceEvaluationReport | null>(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allEntries = useMemo<FaceQueueItem[]>(() => {
    const items: FaceQueueItem[] = [];
    for (const video of videos) {
      for (const face of video.faces) {
        items.push({ key: `${video.id}::${face.id}`, video, face });
      }
    }
    return items.sort((a, b) => {
      const aPending = !a.face.verifiedByCommunity || !a.face.personName ? 0 : 1;
      const bPending = !b.face.verifiedByCommunity || !b.face.personName ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return b.face.confidence - a.face.confidence;
    });
  }, [videos]);

  const pendingEntries = useMemo(
    () => allEntries.filter((e) => !e.face.verifiedByCommunity || !e.face.personName),
    [allEntries]
  );

  const visibleEntries = filterMode === 'pending' ? pendingEntries : allEntries;

  const activeEntry = useMemo(() => {
    if (visibleEntries.length === 0) return null;
    if (activeKey) {
      const match = visibleEntries.find((e) => e.key === activeKey);
      if (match) return match;
    }
    return visibleEntries[0];
  }, [visibleEntries, activeKey]);

  useEffect(() => {
    if (!activeEntry) {
      setPersonNameInput('');
      setRoleInput('');
      setTraitsInput('');
      return;
    }
    setActiveKey(activeEntry.key);
    setPersonNameInput(activeEntry.face.personName ?? '');
    setRoleInput(activeEntry.face.role ?? '');
    setTraitsInput('');
  }, [activeEntry?.key]);

  const runEvaluation = useCallback(async (thresholdVal: number) => {
    setEvalLoading(true);
    setEvalError(null);
    try {
      const res = await archiveApi.evaluateFaceModel(thresholdVal);
      setEvalReport(res.report);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Gagal menjalankan evaluasi akurasi.');
    } finally {
      setEvalLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canAdminModel && filterMode === 'evaluate') {
      setFilterMode('pending');
      return;
    }
    if (filterMode === 'evaluate' && canAdminModel) {
      runEvaluation(evalThreshold);
    }
  }, [canAdminModel, filterMode, evalThreshold, faceModel?.version, runEvaluation]);

  const predictions = useMemo(() => {
    if (!activeEntry) return [];
    return predictFaceIdentities(
      activeEntry.face,
      people,
      activeEntry.video.metadata.region
    ).slice(0, 3);
  }, [activeEntry, people]);

  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => b.sampleCount - a.sampleCount || b.accuracyScore - a.accuracyScore),
    [people]
  );

  const parseTraits = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleNameChange = (value: string) => {
    setPersonNameInput(value);
    if (!roleInput.trim()) {
      const matched = people.find(
        (p) => p.name.toLowerCase() === value.trim().toLowerCase()
      );
      if (matched?.role) setRoleInput(matched.role);
    }
  };

  const handleLabelFace = async (
    e: React.FormEvent,
    overrideName?: string,
    overrideRole?: string
  ) => {
    e.preventDefault();
    if (!activeEntry || submitting) return;
    const name = (overrideName ?? personNameInput).trim();
    const role = (overrideRole ?? roleInput).trim();
    if (!name) return;

    setSubmitting(true);
    try {
      const res = await archiveApi.labelFace(activeEntry.video.id, activeEntry.face.id, {
        personName: name,
        role,
        additionalTraits: parseTraits(traitsInput),
      });
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      setTraitsInput('');
      setFeedback(formatEventFeedback(res.event));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal menyimpan label wajah.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async (rejectedPersonId: string) => {
    if (!activeEntry || submitting) return;
    setSubmitting(true);
    try {
      const res = await archiveApi.rejectFaceSuggestion(
        activeEntry.video.id,
        activeEntry.face.id,
        rejectedPersonId
      );
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      setFeedback(formatEventFeedback(res.event));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal menolak usulan identitas.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetrainModel = async () => {
    if (retraining) return;
    setRetraining(true);
    try {
      const res = await archiveApi.retrainFaceModel();
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      setFeedback(formatEventFeedback(res.event));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal melatih ulang model.');
    } finally {
      setRetraining(false);
    }
  };

  const handleDetectVision = async (
    videoId: string,
    payload?: { imageBase64?: string; mimeType?: string; firstSeenSec?: number }
  ) => {
    if (visionDetecting) return;
    setVisionDetecting(true);
    setFeedback(null);
    try {
      const res = await archiveApi.detectFacesVision(videoId, payload);
      onFaceModelSynced({
        videos: res.videos,
        people: res.people,
        faceModel: res.faceModel,
      });
      if (res.detections.length > 0) {
        setActiveKey(`${videoId}::${res.detections[0].id}`);
        if (filterMode === 'evaluate') setFilterMode('pending');
      }
      setFeedback(
        res.addedCount > 0
          ? `Analisis visi AI menemukan ${res.detectedCount} wajah (${res.addedCount} kotak baru ditambahkan, ${res.skippedDuplicateCount} sudah tercatat).`
          : `Analisis visi AI menemukan ${res.detectedCount} wajah — seluruhnya sudah terwakili oleh kotak penanda saat ini.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Deteksi wajah visi AI gagal.');
    } finally {
      setVisionDetecting(false);
    }
  };

  const handleUploadFrameForVision = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const targetVideoId = activeEntry?.video.id ?? videos[0]?.id;
    if (!targetVideoId) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFeedback('Unggah berkas gambar berformat JPEG, PNG, atau WebP.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setFeedback('Ukuran gambar maksimal 4 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        handleDetectVision(targetVideoId, {
          imageBase64: reader.result,
          mimeType: file.type,
          firstSeenSec: activeEntry?.face.firstSeenSec ?? 0,
        });
      }
    };
    reader.onerror = () => {
      setFeedback('Gagal membaca berkas gambar yang dipilih.');
    };
    reader.readAsDataURL(file);
  };

  const handleNextInQueue = () => {
    if (visibleEntries.length <= 1 || !activeEntry) return;
    const idx = visibleEntries.findIndex((e) => e.key === activeEntry.key);
    const next = visibleEntries[(idx + 1) % visibleEntries.length];
    if (next) {
      setActiveKey(next.key);
      setFeedback(null);
    }
  };

  const modelVersion = faceModel?.version ?? 1;
  const estimatedAccuracyPct = ((faceModel?.estimatedAccuracy ?? 0.82) * 100).toFixed(1);
  const totalLabeledSamples = faceModel?.totalLabeledSamples ?? people.reduce((s, p) => s + p.sampleCount, 0);

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      {/* Hidden file input for real image/frame upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleUploadFrameForVision}
        className="hidden"
        aria-label="Unggah foto atau frame video untuk deteksi wajah AI"
      />

      {/* Editorial Studio Header */}
      <div className="flex flex-col gap-5 border-b border-neutral-200 pb-6 md:flex-row md:items-end md:justify-between dark:border-[#262926]">
        <div className="max-w-2xl">
          <h1 className="font-serif text-3xl font-medium tracking-tight text-neutral-950 dark:text-[#F2F2EF]">
            Pelabelan Wajah &amp; Pelatihan Model
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
            Deteksi wajah langsung dari bingkai rekaman menggunakan analisis visi server, konfirmasi atau koreksi identitas tokoh, lalu uji akurasi model lewat metrik Precision &amp; Recall.
          </p>
          <p className="mt-3 font-mono text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
            Putaran Latih #{modelVersion} · Akurasi Estimasi {estimatedAccuracyPct}% · {totalLabeledSamples} sampel terlatih · {pendingEntries.length} wajah menunggu verifikasi
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={visionDetecting || videos.length === 0}
            className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-3.5 py-2 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-900 hover:bg-neutral-50 disabled:opacity-50 whitespace-nowrap dark:border-[#343934] dark:bg-[#141614] dark:text-[#F2F2EF] dark:hover:border-[#6BB392]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Unggah Frame</span>
          </button>

          {canAdminModel && (
            <button
              type="button"
              onClick={handleRetrainModel}
              disabled={retraining}
              className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-900 hover:bg-neutral-50 disabled:opacity-50 whitespace-nowrap dark:border-[#343934] dark:bg-[#141614] dark:text-[#F2F2EF] dark:hover:border-[#6BB392]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retraining ? 'animate-spin' : ''}`} />
              <span>{retraining ? 'Melatih Ulang...' : 'Latih Ulang Model'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 pb-3 dark:border-[#262926]">
        <div className="flex flex-wrap items-center gap-6 text-xs font-medium">
          <button
            type="button"
            onClick={() => setFilterMode('pending')}
            aria-pressed={filterMode === 'pending'}
            className={`relative pb-1 transition-colors ${
              filterMode === 'pending'
                ? 'text-neutral-950 dark:text-[#F2F2EF]'
                : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
            }`}
          >
            Menunggu Verifikasi ({pendingEntries.length})
            {filterMode === 'pending' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#154734] dark:bg-[#6BB392]"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            aria-pressed={filterMode === 'all'}
            className={`relative pb-1 transition-colors ${
              filterMode === 'all'
                ? 'text-neutral-950 dark:text-[#F2F2EF]'
                : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
            }`}
          >
            Semua Deteksi ({allEntries.length})
            {filterMode === 'all' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#154734] dark:bg-[#6BB392]"
              />
            )}
          </button>
          {canAdminModel && (
            <button
              type="button"
              onClick={() => setFilterMode('evaluate')}
              aria-pressed={filterMode === 'evaluate'}
              className={`relative pb-1 transition-colors ${
                filterMode === 'evaluate'
                  ? 'text-neutral-950 dark:text-[#F2F2EF]'
                  : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
              }`}
            >
              Evaluasi Akurasi
              {filterMode === 'evaluate' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#154734] dark:bg-[#6BB392]"
                />
              )}
            </button>
          )}
        </div>

        {feedback && (
          <p className="text-xs text-[#154734] dark:text-[#8CD5B3]">{feedback}</p>
        )}
      </div>

      {/* EVALUATION MODE: Precision / Recall / F1 / FAR / FRR & Threshold Sweep */}
      {filterMode === 'evaluate' ? (
        <div className="mt-7 space-y-9">
          {/* Controls & Methodology */}
          <div className="flex flex-col gap-4 border-b border-neutral-200 pb-6 md:flex-row md:items-end md:justify-between dark:border-[#262926]">
            <div className="max-w-2xl">
              <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Uji Evaluasi Hold-Out (Precision, Recall, FAR &amp; FRR)
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                Setiap sampel wajah terverifikasi diuji dua kali: (1) uji <em>leave-one-out</em> dengan mengeluarkan sampel dari prototipe tokohnya untuk mengukur kepekaan (Recall), dan (2) uji penolakan terbuka (<em>impostor</em>) dengan menyembunyikan tokoh asli dari registri untuk mengukur ketepatan (Precision) serta tingkat salah kenal (FAR).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
              <label htmlFor="eval-threshold" className="text-neutral-600 dark:text-neutral-400">
                Ambang Keyakinan (τ)
              </label>
              <select
                id="eval-threshold"
                value={evalThreshold}
                onChange={(e) => setEvalThreshold(Number(e.target.value))}
                className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-950 dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF]"
              >
                {THRESHOLD_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {Math.round(t * 100)}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runEvaluation(evalThreshold)}
                disabled={evalLoading}
                className="rounded-md bg-[#154734] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
              >
                {evalLoading ? 'Mengevaluasi...' : 'Jalankan Evaluasi'}
              </button>
            </div>
          </div>

          {evalError && (
            <p className="text-xs text-red-700 dark:text-red-400">{evalError}</p>
          )}

          {evalReport && (
            <>
              {/* Hairline KPI Strip */}
              <section aria-label="Ringkasan metrik evaluasi akurasi">
                <div className="grid grid-cols-2 gap-6 border-b border-neutral-200 pb-6 sm:grid-cols-3 lg:grid-cols-6 dark:border-[#262926]">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Precision
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
                      {formatPct(evalReport.precision)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Recall
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
                      {formatPct(evalReport.recall)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      F1-Score
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#154734] dark:text-[#8CD5B3]">
                      {formatPct(evalReport.f1Score)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      FAR (Salah Kenal)
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
                      {formatPct(evalReport.far)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      FRR (Gagal Kenal)
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
                      {formatPct(evalReport.frr)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Ambang Optimal
                    </p>
                    <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-neutral-950 dark:text-[#F2F2EF]">
                      {Math.round(evalReport.recommendedThreshold * 100)}%
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600 dark:text-neutral-400">
                  <span className="font-mono tabular-nums">
                    TP {evalReport.tp} · FP {evalReport.fp} · FN {evalReport.fn} · TN {evalReport.tn} · Akurasi Keputusan {formatPct(evalReport.accuracy)} ({evalReport.totalGenuineTrials} uji asli · {evalReport.totalImpostorTrials} uji impostor)
                  </span>
                  {Math.abs(evalReport.recommendedThreshold - evalThreshold) >= 0.01 && (
                    <button
                      type="button"
                      onClick={() => setEvalThreshold(evalReport.recommendedThreshold)}
                      className="font-medium text-[#154734] underline-offset-4 hover:underline dark:text-[#6BB392]"
                    >
                      Terapkan Ambang Optimal ({Math.round(evalReport.recommendedThreshold * 100)}%)
                    </button>
                  )}
                </div>
              </section>

              {/* Threshold Sweep & Per-Person Breakdown */}
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
                <section aria-label="Kurva ambang keyakinan">
                  <h3 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                    Kurva Ambang (Threshold Sweep)
                  </h3>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-500 dark:border-[#262926] dark:text-neutral-400">
                          <th className="py-2 pr-3 font-medium">Ambang</th>
                          <th className="py-2 px-2 font-medium">Precision</th>
                          <th className="py-2 px-2 font-medium">Recall</th>
                          <th className="py-2 px-2 font-medium">F1</th>
                          <th className="py-2 px-2 font-medium">FAR</th>
                          <th className="py-2 pl-2 font-medium">FRR</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 font-mono tabular-nums dark:divide-[#1D201D]">
                        {evalReport.thresholdSweep.map((pt) => {
                          const isOptimal = Math.abs(pt.threshold - evalReport.recommendedThreshold) < 0.005;
                          return (
                            <tr
                              key={pt.threshold}
                              className={
                                isOptimal
                                  ? 'text-[#154734] font-medium dark:text-[#8CD5B3]'
                                  : 'text-neutral-700 dark:text-neutral-300'
                              }
                            >
                              <td className="py-2.5 pr-3">
                                {Math.round(pt.threshold * 100)}%{isOptimal ? ' · optimal' : ''}
                              </td>
                              <td className="py-2.5 px-2">{formatPct(pt.precision)}</td>
                              <td className="py-2.5 px-2">{formatPct(pt.recall)}</td>
                              <td className="py-2.5 px-2">{formatPct(pt.f1Score)}</td>
                              <td className="py-2.5 px-2">{formatPct(pt.far)}</td>
                              <td className="py-2.5 pl-2">{formatPct(pt.frr)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section aria-label="Evaluasi akurasi per tokoh">
                  <h3 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                    Evaluasi per Tokoh
                  </h3>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-500 dark:border-[#262926] dark:text-neutral-400">
                          <th className="py-2 pr-3 font-medium">Tokoh</th>
                          <th className="py-2 px-2 font-medium">TP/FP/FN</th>
                          <th className="py-2 px-2 font-medium">Precision</th>
                          <th className="py-2 px-2 font-medium">Recall</th>
                          <th className="py-2 pl-2 font-medium">F1</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-[#1D201D]">
                        {evalReport.perPerson.map((p) => (
                          <tr key={p.personId} className="text-neutral-800 dark:text-neutral-200">
                            <td className="py-2.5 pr-3 font-medium">{p.personName}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                              {p.tp}/{p.fp}/{p.fn}
                            </td>
                            <td className="py-2.5 px-2 font-mono tabular-nums">
                              {formatPct(p.precision)}
                            </td>
                            <td className="py-2.5 px-2 font-mono tabular-nums">
                              {formatPct(p.recall)}
                            </td>
                            <td className="py-2.5 pl-2 font-mono tabular-nums text-[#154734] dark:text-[#8CD5B3]">
                              {formatPct(p.f1Score)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Individual Case Audit Table */}
              <section
                aria-label="Rincian kasus uji hold-out"
                className="border-t border-neutral-200 pt-6 dark:border-[#262926]"
              >
                <h3 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                  Audit Kasus Uji ({evalReport.cases.length} skenario)
                </h3>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-500 dark:border-[#262926] dark:text-neutral-400">
                        <th className="py-2 pr-3 font-medium">Rekaman</th>
                        <th className="py-2 px-2 font-medium">Uji</th>
                        <th className="py-2 px-2 font-medium">Identitas Sebenarnya</th>
                        <th className="py-2 px-2 font-medium">Prediksi Model</th>
                        <th className="py-2 px-2 font-medium">Skor</th>
                        <th className="py-2 pl-2 font-medium">Hasil</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-[#1D201D]">
                      {evalReport.cases.map((c) => (
                        <tr key={c.id} className="text-neutral-700 dark:text-neutral-300">
                          <td className="max-w-[260px] truncate py-2.5 pr-3 font-medium text-neutral-900 dark:text-neutral-100">
                            {c.videoTitle}
                          </td>
                          <td className="py-2.5 px-2 text-neutral-500 dark:text-neutral-400">
                            {c.trialType === 'genuine' ? 'Asli' : 'Impostor'}
                          </td>
                          <td className="py-2.5 px-2">
                            {c.expectedName ?? 'Tidak terdaftar (asing)'}
                          </td>
                          <td className="py-2.5 px-2">
                            {c.predictedName ?? 'Ditolak (< ambang)'}
                          </td>
                          <td className="py-2.5 px-2 font-mono tabular-nums">
                            {Math.round(c.confidence * 100)}%
                          </td>
                          <td
                            className={`py-2.5 pl-2 font-mono font-medium ${
                              c.outcome === 'TP' || c.outcome === 'TN'
                                ? 'text-[#154734] dark:text-[#8CD5B3]'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {c.outcome}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      ) : (
        /* MAIN STUDIO GRID: Active Face Inspection Frame, Form, Queue & Registry */
        <div className="mt-7 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_370px]">
          {/* LEFT COLUMN: Active Face Inspection Frame, Form & Queue */}
          <div className="min-w-0 space-y-8">
            {!activeEntry ? (
              <div className="border border-neutral-200 bg-[#F7F7F5] px-6 py-12 text-center dark:border-[#262926] dark:bg-[#141614]">
                <ScanFace className="mx-auto h-6 w-6 text-[#154734] dark:text-[#6BB392]" />
                <p className="mt-3 font-serif text-lg text-neutral-950 dark:text-[#F2F2EF]">
                  Seluruh deteksi wajah telah terverifikasi
                </p>
                <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                  Beralih ke tab Semua Deteksi untuk meninjau label, buka Evaluasi Akurasi untuk mengukur Precision/Recall, atau unggah frame untuk deteksi visi baru.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="rounded-md bg-neutral-950 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                  >
                    Tampilkan Semua Deteksi
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('evaluate')}
                    className="rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-900 hover:border-neutral-900 dark:border-[#343934] dark:text-[#F2F2EF]"
                  >
                    Uji Precision &amp; Recall
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Video Frame with Highlighted Active Face Bounding Box */}
                <div>
                  <div className="border border-neutral-200 bg-neutral-950 dark:border-[#262926]">
                    <div
                      className={`relative overflow-hidden bg-neutral-950 ${
                        activeEntry.video.orientation === 'portrait'
                          ? 'mx-auto aspect-[9/16] w-full max-w-[340px]'
                          : 'aspect-video w-full'
                      }`}
                    >
                      {activeEntry.video.thumbnailUrl && imgErrorKey !== activeEntry.video.id ? (
                        <img
                          src={activeEntry.video.thumbnailUrl}
                          alt={activeEntry.video.title}
                          referrerPolicy="no-referrer"
                          onError={() => setImgErrorKey(activeEntry.video.id)}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center bg-[#141614] px-8 text-center text-[#E5E6E2]">
                          <span className="font-mono text-xs text-neutral-400">
                            {activeEntry.video.accessionCode}
                          </span>
                          <p className="mt-2 font-serif text-lg">{activeEntry.video.title}</p>
                        </div>
                      )}

                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/75 via-black/30 to-transparent"
                      />

                      {activeEntry.video.faces.map((face) => {
                        const isCurrent = face.id === activeEntry.face.id;
                        const labelText = face.personName
                          ? face.personName
                          : face.suggestedPersonName
                          ? `Usulan: ${face.suggestedPersonName} · ${Math.round(face.confidence * 100)}%`
                          : 'Perlu label';

                        return (
                          <button
                            key={face.id}
                            type="button"
                            onClick={() => {
                              setActiveKey(`${activeEntry.video.id}::${face.id}`);
                              setFeedback(null);
                            }}
                            aria-label={`Pilih deteksi wajah ${labelText}`}
                            style={{
                              left: `${face.box.x}%`,
                              top: `${face.box.y}%`,
                              width: `${face.box.width}%`,
                              height: `${face.box.height}%`,
                            }}
                            className={`group absolute transition-all ${
                              isCurrent
                                ? 'z-20 border-2 border-[#8CD5B3] bg-[#154734]/25'
                                : 'z-10 border border-white/50 bg-black/10 opacity-75 hover:z-20 hover:border-white hover:opacity-100'
                            }`}
                          >
                            <span
                              className={`absolute -bottom-6 left-0 whitespace-nowrap px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-opacity ${
                                isCurrent
                                  ? 'bg-[#154734] text-white opacity-100'
                                  : 'pointer-events-none bg-neutral-950/90 text-white/95 opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              {labelText}
                            </span>
                          </button>
                        );
                      })}

                      <div className="pointer-events-none absolute bottom-3 left-4 right-4 flex items-end justify-between gap-4 text-xs text-white/95">
                        <span className="font-mono tabular-nums">
                          {activeEntry.video.accessionCode} · Menit {formatDuration(activeEntry.face.firstSeenSec)}
                        </span>
                        <span className="text-white/80">
                          {activeEntry.video.metadata.region}, {activeEntry.video.metadata.eventYear}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
                        {activeEntry.video.title}
                      </h2>
                      <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        {activeEntry.face.traitSignature.length > 0
                          ? `Ciri terdeteksi: ${activeEntry.face.traitSignature.join(' · ')}`
                          : 'Belum ada ciri visual tercatat untuk deteksi ini.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
                      <button
                        type="button"
                        disabled={visionDetecting}
                        onClick={() =>
                          handleDetectVision(activeEntry.video.id, {
                            firstSeenSec: activeEntry.face.firstSeenSec,
                          })
                        }
                        className="inline-flex items-center gap-1.5 font-medium text-neutral-800 underline-offset-4 hover:underline disabled:opacity-50 whitespace-nowrap dark:text-neutral-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{visionDetecting ? 'Menganalisis Visi...' : 'Deteksi Visi AI'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectVideo(activeEntry.video.id)}
                        className="inline-flex items-center gap-1.5 font-medium text-[#154734] underline-offset-4 hover:underline whitespace-nowrap dark:text-[#6BB392]"
                      >
                        <span>Buka Video</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Predictions + Labeling Form Grid */}
                <div className="grid grid-cols-1 gap-6 border-t border-neutral-200 pt-6 md:grid-cols-2 dark:border-[#262926]">
                  {/* Model Candidates */}
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Prediksi Model Saat Ini
                    </h3>

                    {predictions.length === 0 ? (
                      <p className="mt-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                        Belum ada kandidat yang memenuhi ambang kecocokan. Masukkan nama tokoh di formulir sebelah kanan untuk membuat prototipe wajah baru.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2.5">
                        {predictions.map(({ person, confidence, vectorSimilarity, matchedTraits }) => (
                          <div
                            key={person.id}
                            className="border border-neutral-200 bg-[#F7F7F5] p-3 dark:border-[#262926] dark:bg-[#141614]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-neutral-950 dark:text-[#F2F2EF]">
                                  {person.name}
                                </p>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                  {person.role || person.region} · {person.sampleCount} sampel
                                </p>
                              </div>
                              <span className="font-mono text-xs font-medium tabular-nums text-[#154734] dark:text-[#8CD5B3] shrink-0">
                                {Math.round(confidence * 100)}%
                              </span>
                            </div>

                            <p className="mt-2 font-mono text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                              Kemiripan vektor {Math.round(vectorSimilarity * 100)}%
                              {matchedTraits.length > 0
                                ? ` · ciri cocok: ${matchedTraits.slice(0, 3).join(', ')}`
                                : ''}
                            </p>

                            <div className="mt-3 flex items-center gap-3">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={(e) => handleLabelFace(e, person.name, person.role)}
                                className="inline-flex items-center gap-1.5 rounded bg-[#154734] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Konfirmasi Identitas</span>
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleReject(person.id)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-950 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-100"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>Tolak Usulan</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Manual Label / Correction Form */}
                  <form onSubmit={handleLabelFace} className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      {activeEntry.face.personName
                        ? 'Koreksi atau Perkuat Label'
                        : 'Tetapkan Identitas Secara Manual'}
                    </h3>

                    <datalist id="studio-known-people">
                      {people.map((p) => (
                        <option key={p.id} value={p.name} />
                      ))}
                    </datalist>

                    <div>
                      <label
                        htmlFor="studio-face-name"
                        className="block text-xs text-neutral-600 dark:text-neutral-400"
                      >
                        Nama Lengkap Tokoh
                      </label>
                      <input
                        id="studio-face-name"
                        type="text"
                        list="studio-known-people"
                        value={personNameInput}
                        onChange={(e) => handleNameChange(e.target.value)}
                        placeholder="Pilih tokoh terindeks atau ketik nama baru"
                        className="mt-1 w-full rounded border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-950 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:focus:border-[#6BB392]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="studio-face-role"
                        className="block text-xs text-neutral-600 dark:text-neutral-400"
                      >
                        Peran / Kedudukan
                      </label>
                      <input
                        id="studio-face-role"
                        type="text"
                        value={roleInput}
                        onChange={(e) => setRoleInput(e.target.value)}
                        placeholder="mis. Maestro Tenun Ikat, Dalang Utama"
                        className="mt-1 w-full rounded border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-950 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:focus:border-[#6BB392]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="studio-face-traits"
                        className="block text-xs text-neutral-600 dark:text-neutral-400"
                      >
                        Ciri Visual Tambahan (opsional, pisah koma)
                      </label>
                      <input
                        id="studio-face-traits"
                        type="text"
                        value={traitsInput}
                        onChange={(e) => setTraitsInput(e.target.value)}
                        placeholder="mis. berkacamata, blangkon solo, rambut putih"
                        className="mt-1 w-full rounded border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-950 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#141614] dark:text-[#F2F2EF] dark:focus:border-[#6BB392]"
                      />
                    </div>

                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="submit"
                        disabled={submitting || !personNameInput.trim()}
                        className="rounded-md bg-neutral-950 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                      >
                        {submitting ? 'Melatih Model...' : 'Simpan & Latih Model'}
                      </button>

                      {visibleEntries.length > 1 && (
                        <button
                          type="button"
                          onClick={handleNextInQueue}
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100"
                        >
                          <span>Lewati</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Archive Face Queue */}
            <section
              aria-label="Antrean deteksi wajah lintas video"
              className="border-t border-neutral-200 pt-6 dark:border-[#262926]"
            >
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Antrean Deteksi ({visibleEntries.length})
              </h2>
              <div className="mt-3 divide-y divide-neutral-100 dark:divide-[#1D201D]">
                {visibleEntries.map((entry) => {
                  const isSelected = activeEntry?.key === entry.key;
                  const statusLabel = entry.face.personName
                    ? `${entry.face.personName} · Terverifikasi`
                    : entry.face.suggestedPersonName
                    ? `Usulan: ${entry.face.suggestedPersonName} · ${Math.round(entry.face.confidence * 100)}%`
                    : 'Perlu label baru';
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => {
                        setActiveKey(entry.key);
                        setFeedback(null);
                      }}
                      className={`flex w-full items-center justify-between gap-4 py-3 text-left text-xs transition-colors ${
                        isSelected
                          ? 'text-[#154734] dark:text-[#8CD5B3]'
                          : 'text-neutral-800 hover:text-neutral-950 dark:text-neutral-200 dark:hover:text-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{statusLabel}</p>
                        <p className="mt-0.5 truncate text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                          {entry.video.title} · {formatDuration(entry.face.firstSeenSec)} · {entry.video.metadata.region}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] shrink-0 text-neutral-500 dark:text-neutral-400">
                        {isSelected ? 'Sedang ditinjau' : 'Pilih'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN: Trained People Registry & Model Training History */}
          <aside className="space-y-9">
            {/* Trained People Index */}
            <section
              aria-label="Indeks tokoh terlatih dalam model"
              className="border-t border-neutral-200 pt-5 lg:border-t-0 lg:pt-0 dark:border-[#262926]"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                  Indeks Tokoh Terlatih
                </h2>
                <span className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                  {people.length} tokoh
                </span>
              </div>

              <div className="mt-3 divide-y divide-neutral-100 dark:divide-[#1D201D]">
                {sortedPeople.map((person) => {
                  const pct = Math.round(person.accuracyScore * 100);
                  return (
                    <div key={person.id} className="py-3">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        {onSelectPerson ? (
                          <button
                            type="button"
                            onClick={() => onSelectPerson(person.id)}
                            className="truncate text-left font-medium text-neutral-950 hover:text-[#154734] hover:underline dark:text-[#F2F2EF] dark:hover:text-[#6BB392]"
                          >
                            {person.name}
                          </button>
                        ) : (
                          <span className="truncate font-medium text-neutral-950 dark:text-[#F2F2EF]">
                            {person.name}
                          </span>
                        )}
                        <span className="font-mono text-[11px] tabular-nums text-[#154734] dark:text-[#8CD5B3] shrink-0">
                          {pct}%
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-neutral-500 tabular-nums dark:text-neutral-400">
                        {person.role || 'Tokoh Arsip'} · {person.sampleCount} sampel
                        {person.correctedCount ? ` · ${person.correctedCount} koreksi` : ''}
                      </p>
                      <div className="mt-2 h-[2px] w-full bg-neutral-200 dark:bg-[#262926]">
                        <div
                          className="h-full bg-[#154734] dark:bg-[#6BB392]"
                          style={{ width: `${Math.min(100, Math.max(8, pct))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Model Training Log */}
            <section
              aria-label="Riwayat pelatihan model pengenalan wajah"
              className="border-t border-neutral-200 pt-6 dark:border-[#262926]"
            >
              <h2 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
                Riwayat Pelatihan Model
              </h2>

              {!faceModel || faceModel.history.length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Belum ada putaran pelatihan baru pada sesi ini. Konfirmasi, koreksi, atau tambahkan label wajah untuk melihat pembaruan akurasi model secara langsung.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-neutral-100 dark:divide-[#1D201D]">
                  {faceModel.history.slice(0, 12).map((evt) => (
                    <div key={evt.id} className="py-3 text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-medium text-neutral-950 dark:text-[#F2F2EF]">
                          {ACTION_LABELS[evt.action]} · {evt.personName}
                        </span>
                        <span className="font-mono text-[11px] text-neutral-500 tabular-nums shrink-0 dark:text-neutral-400">
                          #{evt.modelVersion}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {evt.videoTitle}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-[#154734] tabular-nums dark:text-[#8CD5B3]">
                        Akurasi {(evt.estimatedAccuracyBefore * 100).toFixed(1)}% →{' '}
                        {(evt.estimatedAccuracyAfter * 100).toFixed(1)}%
                        {evt.affectedUnlabeledCount > 0
                          ? ` · ${evt.affectedUnlabeledCount} inferensi diperbarui`
                          : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
};
