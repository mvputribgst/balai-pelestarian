import React, { useCallback, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type {
  Channel,
  PersonProfile,
  TimestampChapter,
  TimestampTemplate,
  VideoItem,
  VideoOrientation,
  VideoSourceProvider,
} from '../types/archive';
import { archiveApi } from '../lib/api';
import { draftTimestampsFromTemplates } from '../lib/recommendation';
import { formatDuration, parseTimestampInput } from '../lib/validation';
import { parseProviderSourceInput } from '../lib/videoSources';
import { VideoFramePicker } from './VideoFramePicker';

interface UploadModalProps {
  channels: Channel[];
  timestampTemplates: TimestampTemplate[];
  onClose: () => void;
  onUploaded: (
    video: VideoItem,
    localObjectUrl: string | undefined,
    people: PersonProfile[],
    templates: TimestampTemplate[]
  ) => void;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  channels,
  timestampTemplates,
  onClose,
  onUploaded,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [channelId, setChannelId] = useState(channels[0]?.id ?? '');
  const [region, setRegion] = useState('');
  const [province, setProvince] = useState('');
  const [eventYear, setEventYear] = useState('2024');
  const [eventDate, setEventDate] = useState('');
  const [durationMin, setDurationMin] = useState('12');
  const [orientation, setOrientation] = useState<VideoOrientation>('landscape');
  const [detectedRatio, setDetectedRatio] = useState<number | undefined>(undefined);
  const [detectedWidth, setDetectedWidth] = useState<number | undefined>(undefined);
  const [detectedHeight, setDetectedHeight] = useState<number | undefined>(undefined);
  const [sceneDetails, setSceneDetails] = useState('');
  const [environment, setEnvironment] = useState('');
  const [clothingColors, setClothingColors] = useState('');
  const [aiCategories, setAiCategories] = useState('');
  const [facesInput, setFacesInput] = useState('');

  const [localVideoFile, setLocalVideoFile] = useState<File | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | undefined>(undefined);
  const [localFileName, setLocalFileName] = useState<string>('');
  const [videoFrameTimeSec, setVideoFrameTimeSec] = useState<number>(30);
  const [videoFrameThumbnailUrl, setVideoFrameThumbnailUrl] = useState<string | undefined>(
    undefined
  );
  const [customThumbnailUrl, setCustomThumbnailUrl] = useState<string | undefined>(undefined);
  const [doodstreamMirrorInput, setDoodstreamMirrorInput] = useState('');
  const [filemoonMirrorInput, setFilemoonMirrorInput] = useState('');
  const [vidaraMirrorInput, setVidaraMirrorInput] = useState('');
  const [streamtapeMirrorInput, setStreamtapeMirrorInput] = useState('');
  const [directMirrorInput, setDirectMirrorInput] = useState('');

  const handleFramePickerChange = useCallback(
    (next: {
      videoFrameTimeSec: number;
      videoFrameThumbnailUrl?: string;
      customThumbnailUrl?: string;
    }) => {
      setVideoFrameTimeSec(next.videoFrameTimeSec);
      setVideoFrameThumbnailUrl(next.videoFrameThumbnailUrl);
      setCustomThumbnailUrl(next.customThumbnailUrl);
    },
    []
  );

  const [timestamps, setTimestamps] = useState<
    Array<{ timeSec: number; title: string; stageType: string; source: 'manual' | 'ai-learned' }>
  >([]);
  const [tsTime, setTsTime] = useState('00:00');
  const [tsTitle, setTsTitle] = useState('');

  const [aiLoading, setAiLoading] = useState(false);
  const [aiTsLoading, setAiTsLoading] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const splitCsv = (val: string) =>
    val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    const url = URL.createObjectURL(file);
    setLocalVideoFile(file);
    setLocalVideoUrl(url);
    setLocalFileName(file.name);
    if (!title) {
      setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    }

    // Automatically inspect uploaded video dimensions & duration to detect vertical vs horizontal
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.src = url;
    probe.onloadedmetadata = () => {
      if (probe.videoWidth > 0 && probe.videoHeight > 0) {
        const ratio = probe.videoWidth / probe.videoHeight;
        setDetectedWidth(probe.videoWidth);
        setDetectedHeight(probe.videoHeight);
        setDetectedRatio(Number(ratio.toFixed(4)));
        if (ratio < 0.92) {
          setOrientation('portrait');
        } else if (ratio > 1.08) {
          setOrientation('landscape');
        } else {
          setOrientation('square');
        }
      }
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        setDurationMin(String(Math.max(1, Math.round(probe.duration / 60))));
      }
    };
  };

  const handleAddTimestampRow = () => {
    const sec = parseTimestampInput(tsTime);
    if (sec === null || !tsTitle.trim()) return;
    setTimestamps((prev) =>
      [...prev, { timeSec: sec, title: tsTitle.trim(), stageType: 'tahapan', source: 'manual' as const }].sort(
        (a, b) => a.timeSec - b.timeSec
      )
    );
    setTsTitle('');
  };

  const handleGenerateAiTags = async () => {
    if (!title.trim() && !description.trim()) {
      setAiNote('Isi judul atau deskripsi terlebih dahulu agar AI dapat menganalisis metadata.');
      return;
    }
    setAiLoading(true);
    setAiNote(null);
    try {
      const res = await archiveApi.analyzeMetadataAi({
        title,
        description,
        region,
        eventYear: Number(eventYear) || 2024,
      });
      if (res.aiCategories.length > 0) setAiCategories(res.aiCategories.join(', '));
      if (res.sceneDetails.length > 0 && !sceneDetails.trim()) {
        setSceneDetails(res.sceneDetails.join(', '));
      }
      if (res.environment.length > 0 && !environment.trim()) {
        setEnvironment(res.environment.join(', '));
      }
      if (res.clothingColors.length > 0 && !clothingColors.trim()) {
        setClothingColors(res.clothingColors.join(', '));
      }
      setAiNote('Tag kategori dan rincian metadata berhasil dihasilkan oleh AI.');
    } catch (err) {
      setAiNote(err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleGenerateAiTimestamps = async () => {
    const durationSec = Math.max(60, Math.round((Number(durationMin) || 10) * 60));
    setAiTsLoading(true);
    setAiNote(null);
    try {
      const res = await archiveApi.suggestTimestampsAi({
        title: title || 'Dokumentasi Arsip',
        description,
        durationSec,
        categories: splitCsv(aiCategories),
      });
      setTimestamps(
        res.chapters.map((c: TimestampChapter) => ({
          timeSec: c.timeSec,
          title: c.title,
          stageType: c.stageType,
          source: 'ai-learned',
        }))
      );
      setAiNote(`Draf penanda waktu dibuat dari ${res.learnedTemplateCount} pola koleksi arsip.`);
    } catch {
      const draft = draftTimestampsFromTemplates(
        {
          durationSec,
          metadata: {
            region,
            province,
            eventYear: Number(eventYear) || 2024,
            sceneDetails: splitCsv(sceneDetails),
            environment: splitCsv(environment),
            clothingColors: splitCsv(clothingColors),
            aiCategories: splitCsv(aiCategories),
            communityCategories: [],
          },
        },
        timestampTemplates
      );
      setTimestamps(
        draft.map((c) => ({
          timeSec: c.timeSec,
          title: c.title,
          stageType: c.stageType,
          source: 'ai-learned',
        }))
      );
      setAiNote('Draf penanda waktu disusun dari pola arsip manual lokal.');
    } finally {
      setAiTsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedYear = Number(eventYear);
    if (!title.trim()) {
      setError('Judul video wajib diisi.');
      return;
    }
    if (!region.trim()) {
      setError('Lokasi wilayah kejadian wajib diisi.');
      return;
    }
    if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 2030) {
      setError('Tahun kejadian harus berupa angka valid antara 1900 hingga 2030.');
      return;
    }

    setSubmitting(true);
    try {
      const durationSec = Math.max(30, Math.round((Number(durationMin) || 10) * 60));
      const faces = splitCsv(facesInput).map((name, idx) => ({
        personName: name,
        role: 'Tokoh dalam Video',
        firstSeenSec: idx * 20,
      }));

      const inferredExt =
        localFileName && localFileName.includes('.')
          ? localFileName.split('.').pop()?.toLowerCase()
          : undefined;

      let persistedVideoUrl: string | undefined;
      if (localVideoFile && localVideoFile.size <= 50 * 1024 * 1024) {
        try {
          const mediaRes = await archiveApi.uploadMediaFile(localVideoFile);
          persistedVideoUrl = mediaRes.videoUrl;
        } catch {
          // Keep session object URL fallback if server rejects non-MP4/WebM format
        }
      }

      const externalSources: Array<{
        provider: Exclude<VideoSourceProvider, 'local'>;
        url: string;
        label?: string;
        qualityLabel?: string;
      }> = [];

      const mirrorDrafts: Array<{
        provider: Exclude<VideoSourceProvider, 'local'>;
        raw: string;
        label: string;
        qualityLabel: string;
      }> = [
        {
          provider: 'doodstream',
          raw: doodstreamMirrorInput,
          label: 'DoodStream',
          qualityLabel: 'Embed',
        },
        {
          provider: 'filemoon',
          raw: filemoonMirrorInput,
          label: 'Filemoon',
          qualityLabel: 'Embed',
        },
        {
          provider: 'vidara',
          raw: vidaraMirrorInput,
          label: 'Vidara',
          qualityLabel: 'Embed',
        },
        {
          provider: 'streamtape',
          raw: streamtapeMirrorInput,
          label: 'Streamtape',
          qualityLabel: 'Embed',
        },
        {
          provider: 'direct',
          raw: directMirrorInput,
          label: 'Cermin Langsung (CDN)',
          qualityLabel: 'Direct',
        },
      ];

      for (const draft of mirrorDrafts) {
        if (!draft.raw.trim()) continue;
        const parsed = parseProviderSourceInput(draft.provider, draft.raw);
        if (!parsed.ok) {
          setError(`${draft.label}: ${parsed.error}`);
          setSubmitting(false);
          return;
        }
        externalSources.push({
          provider: draft.provider,
          url: parsed.url,
          label: draft.label,
          qualityLabel: draft.qualityLabel,
        });
      }

      const res = await archiveApi.uploadVideo({
        title: title.trim(),
        description: description.trim(),
        channelId,
        region: region.trim(),
        province: province.trim() || region.trim(),
        eventYear: parsedYear,
        eventDate: eventDate || undefined,
        durationSec,
        videoUrl: persistedVideoUrl,
        sources: externalSources.length > 0 ? externalSources : undefined,
        customThumbnailUrl,
        videoFrameTimeSec,
        videoFrameThumbnailUrl,
        orientation,
        aspectRatio:
          detectedRatio ?? (orientation === 'portrait' ? 9 / 16 : orientation === 'square' ? 1 : 16 / 9),
        fileName: localFileName || undefined,
        fileExtension: inferredExt,
        width: detectedWidth,
        height: detectedHeight,
        sceneDetails: splitCsv(sceneDetails),
        environment: splitCsv(environment),
        clothingColors: splitCsv(clothingColors),
        aiCategories: splitCsv(aiCategories),
        communityCategories: [],
        faces,
        timestamps,
      });

      onUploaded(
        res.video,
        persistedVideoUrl ? undefined : localVideoUrl,
        res.people,
        res.timestampTemplates
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah arsip video.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-neutral-200 bg-white p-6 shadow-2xl sm:p-8 dark:border-[#2C302C] dark:bg-[#111311]">
        <div className="flex items-start justify-between gap-4 border-b border-neutral-200 pb-4 dark:border-[#262926]">
          <div>
            <h2
              id="upload-modal-title"
              className="font-serif text-2xl font-medium text-neutral-950 dark:text-[#F2F2EF]"
            >
              Unggah Arsip Video Baru
            </h2>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Lengkapi metadata wilayah, tahun, tokoh, dan penanda waktu agar mudah ditemukan secara semantik.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog unggah"
            className="p-1.5 text-neutral-500 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5 text-xs">
          {/* Optional Local Video File Picker */}
          <div>
            <label
              htmlFor="upload-file"
              className="block font-medium text-neutral-800 dark:text-neutral-200"
            >
              Berkas Video (Opsional untuk pemutaran lokal)
            </label>
            <input
              id="upload-file"
              type="file"
              accept="video/*"
              onChange={handleFileChange}
              className="mt-1.5 block w-full text-xs text-neutral-600 file:mr-3 file:rounded file:border file:border-neutral-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-neutral-800 hover:file:bg-neutral-50 dark:text-neutral-400 dark:file:border-[#2E322E] dark:file:bg-[#171A17] dark:file:text-neutral-200"
            />
            {localFileName && (
              <p className="mt-1 text-[11px] text-[#154734] dark:text-[#6BB392]">
                Terpilih: {localFileName}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="upload-title" className="block font-medium text-neutral-800 dark:text-neutral-200">
                Judul Video *
              </label>
              <input
                id="upload-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="mis. Dokumentasi Pembuatan Keris Empu di Imogiri"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="upload-desc" className="block font-medium text-neutral-800 dark:text-neutral-200">
                Deskripsi Adegan &amp; Konteks
              </label>
              <textarea
                id="upload-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Uraikan peristiwa, suasana, dan hal penting yang terekam dalam video..."
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="upload-channel" className="block font-medium text-neutral-800 dark:text-neutral-200">
                Kanal Pengunggah
              </label>
              <select
                id="upload-channel"
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              >
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="upload-year" className="block font-medium text-neutral-800 dark:text-neutral-200">
                  Tahun Kejadian *
                </label>
                <input
                  id="upload-year"
                  type="number"
                  min={1900}
                  max={2030}
                  value={eventYear}
                  onChange={(e) => setEventYear(e.target.value)}
                  className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
              <div>
                <label htmlFor="upload-dur" className="block font-medium text-neutral-800 dark:text-neutral-200">
                  Durasi (menit)
                </label>
                <input
                  id="upload-dur"
                  type="number"
                  min={1}
                  max={480}
                  value={durationMin}
                  onChange={(e) => setDurationMin(e.target.value)}
                  className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="upload-orientation"
                  className="block font-medium text-neutral-800 dark:text-neutral-200"
                >
                  Orientasi Rekaman
                </label>
                <select
                  id="upload-orientation"
                  value={orientation}
                  onChange={(e) => {
                    setOrientation(e.target.value as VideoOrientation);
                    setDetectedRatio(undefined);
                  }}
                  className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                >
                  <option value="landscape">Horizontal (16:9 — Lanskap Standar)</option>
                  <option value="portrait">Vertikal (9:16 — Potret Penuh di Ponsel)</option>
                  <option value="square">Persegi (1:1)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="upload-event-date"
                  className="block font-medium text-neutral-800 dark:text-neutral-200"
                >
                  Tanggal Kejadian (Opsional)
                </label>
                <input
                  id="upload-event-date"
                  type="date"
                  value={eventDate}
                  onChange={(e) => {
                    setEventDate(e.target.value);
                    const y = e.target.value.slice(0, 4);
                    if (/^\d{4}$/.test(y)) setEventYear(y);
                  }}
                  className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
            </div>

            <div>
              <label htmlFor="upload-region" className="block font-medium text-neutral-800 dark:text-neutral-200">
                Lokasi Wilayah Kejadian *
              </label>
              <input
                id="upload-region"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="mis. Yogyakarta, Ubud, Padang Panjang"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="upload-province" className="block font-medium text-neutral-800 dark:text-neutral-200">
                Provinsi
              </label>
              <input
                id="upload-province"
                type="text"
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                placeholder="mis. DI Yogyakarta"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
          </div>

          {/* AI Assist Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-neutral-200 py-3 dark:border-[#262926]">
            <span className="font-medium text-neutral-800 dark:text-neutral-200">
              Metadata Terstruktur &amp; Bantuan AI
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleGenerateAiTags}
                disabled={aiLoading}
                className="font-medium text-[#154734] hover:underline disabled:opacity-50 dark:text-[#6BB392]"
              >
                {aiLoading ? 'Menganalisis...' : 'Hasilkan Tag Kategori AI'}
              </button>
              <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                /
              </span>
              <button
                type="button"
                onClick={handleGenerateAiTimestamps}
                disabled={aiTsLoading}
                className="font-medium text-[#154734] hover:underline disabled:opacity-50 dark:text-[#6BB392]"
              >
                {aiTsLoading ? 'Menyusun...' : 'Saran Timestamp Otomatis'}
              </button>
            </div>
          </div>

          {aiNote && <p className="text-xs text-[#154734] dark:text-[#8CD5B3]">{aiNote}</p>}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="upload-scenes" className="block text-neutral-600 dark:text-neutral-400">
                Rincian Adegan (pisah koma)
              </label>
              <input
                id="upload-scenes"
                type="text"
                value={sceneDetails}
                onChange={(e) => setSceneDetails(e.target.value)}
                placeholder="mis. menempa besi, wawancara empu"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
            <div>
              <label htmlFor="upload-env" className="block text-neutral-600 dark:text-neutral-400">
                Lingkungan (pisah koma)
              </label>
              <input
                id="upload-env"
                type="text"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                placeholder="mis. bengkel tradisional, halaman rumah"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
            <div>
              <label htmlFor="upload-clothes" className="block text-neutral-600 dark:text-neutral-400">
                Warna Pakaian (pisah koma)
              </label>
              <input
                id="upload-clothes"
                type="text"
                value={clothingColors}
                onChange={(e) => setClothingColors(e.target.value)}
                placeholder="mis. lurik gelap, kebaya putih"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
            <div>
              <label htmlFor="upload-cats" className="block text-neutral-600 dark:text-neutral-400">
                Kategori (AI / Manual, pisah koma)
              </label>
              <input
                id="upload-cats"
                type="text"
                value={aiCategories}
                onChange={(e) => setAiCategories(e.target.value)}
                placeholder="mis. Kriya Logam, Etnografi"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="upload-faces" className="block text-neutral-600 dark:text-neutral-400">
                Tokoh / Wajah dalam Video (pisah koma)
              </label>
              <input
                id="upload-faces"
                type="text"
                value={facesInput}
                onChange={(e) => setFacesInput(e.target.value)}
                placeholder="mis. Empu Sungkowo, Pak Darmo"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
            </div>
          </div>

          {/* Manual Timestamps Builder */}
          <div>
            <p className="font-medium text-neutral-800 dark:text-neutral-200">
              Penanda Waktu Manual ({timestamps.length})
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={tsTime}
                onChange={(e) => setTsTime(e.target.value)}
                aria-label="Waktu penanda"
                placeholder="02:30"
                className="w-24 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
              <input
                type="text"
                value={tsTitle}
                onChange={(e) => setTsTitle(e.target.value)}
                aria-label="Judul bagian penanda waktu"
                placeholder="Judul bagian/tahapan video"
                className="flex-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
              />
              <button
                type="button"
                onClick={handleAddTimestampRow}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1A1D1A]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah</span>
              </button>
            </div>
            {timestamps.length > 0 && (
              <ul className="mt-2 divide-y divide-neutral-100 border-t border-neutral-100 dark:divide-[#1D201D] dark:border-[#1D201D]">
                {timestamps.map((t, i) => (
                  <li key={`${t.timeSec}-${i}`} className="flex items-center justify-between py-1.5">
                    <span>
                      <span className="mr-2 font-mono text-[#154734] dark:text-[#6BB392]">
                        {formatDuration(t.timeSec)}
                      </span>
                      <span className="text-neutral-800 dark:text-neutral-200">{t.title}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setTimestamps((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-[11px] text-neutral-400 hover:text-red-700"
                    >
                      Hapus
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Thumbnail Halaman Video (Frame Asli) & Thumbnail Kustom Katalog */}
          <VideoFramePicker
            durationSec={Math.max(30, Math.round((Number(durationMin) || 10) * 60))}
            videoUrl={localVideoUrl}
            initialFrameTimeSec={videoFrameTimeSec}
            initialFrameThumbnailUrl={videoFrameThumbnailUrl}
            initialCustomThumbnailUrl={customThumbnailUrl}
            orientation={orientation}
            onChange={handleFramePickerChange}
          />

          {/* Optional Hybrid Playback Mirrors */}
          <div className="border border-neutral-200 bg-[#FAFAF8] p-4 dark:border-[#262926] dark:bg-[#141614]">
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              Cermin Pemutaran Eksternal (Opsional — Mode Hybrid)
            </p>
            <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              Tambahkan tautan atau kode berkas cadangan agar penonton dapat memilih sumber putar
              selain Server Utama.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="upload-mirror-doodstream"
                  className="block text-[11px] text-neutral-700 dark:text-neutral-300"
                >
                  DoodStream (URL / file_code)
                </label>
                <input
                  id="upload-mirror-doodstream"
                  type="text"
                  value={doodstreamMirrorInput}
                  onChange={(e) => setDoodstreamMirrorInput(e.target.value)}
                  placeholder="https://doodstream.com/e/kode atau kode"
                  className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
              <div>
                <label
                  htmlFor="upload-mirror-filemoon"
                  className="block text-[11px] text-neutral-700 dark:text-neutral-300"
                >
                  Filemoon (URL / file_code)
                </label>
                <input
                  id="upload-mirror-filemoon"
                  type="text"
                  value={filemoonMirrorInput}
                  onChange={(e) => setFilemoonMirrorInput(e.target.value)}
                  placeholder="https://filemoon.sx/e/kode atau kode"
                  className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
              <div>
                <label
                  htmlFor="upload-mirror-vidara"
                  className="block text-[11px] text-neutral-700 dark:text-neutral-300"
                >
                  Vidara (URL / filecode)
                </label>
                <input
                  id="upload-mirror-vidara"
                  type="text"
                  value={vidaraMirrorInput}
                  onChange={(e) => setVidaraMirrorInput(e.target.value)}
                  placeholder="https://vidara.to/e/kode atau kode"
                  className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
              <div>
                <label
                  htmlFor="upload-mirror-streamtape"
                  className="block text-[11px] text-neutral-700 dark:text-neutral-300"
                >
                  Streamtape (URL / id)
                </label>
                <input
                  id="upload-mirror-streamtape"
                  type="text"
                  value={streamtapeMirrorInput}
                  onChange={(e) => setStreamtapeMirrorInput(e.target.value)}
                  placeholder="https://streamtape.com/e/kode atau kode"
                  className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="upload-mirror-direct"
                  className="block text-[11px] text-neutral-700 dark:text-neutral-300"
                >
                  Cermin Langsung MP4 / CDN (Cloudflare R2, GCS, S3)
                </label>
                <input
                  id="upload-mirror-direct"
                  type="text"
                  value={directMirrorInput}
                  onChange={(e) => setDirectMirrorInput(e.target.value)}
                  placeholder="https://cdn.example.org/arsip/rekaman.mp4"
                  className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#161816] dark:text-neutral-100"
                />
              </div>
            </div>
          </div>

          {error && <p className="text-xs font-medium text-red-700 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-end gap-3 border-t border-neutral-200 pt-4 dark:border-[#262926]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-4 py-2 text-xs font-medium text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-[#154734] px-5 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
            >
              {submitting ? 'Mengunggah...' : 'Terbitkan ke Arsip'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
