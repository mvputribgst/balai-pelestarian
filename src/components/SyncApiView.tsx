import React, { useState } from 'react';
import { Copy, Check, Download, RefreshCw, Trash2 } from 'lucide-react';
import type { SyncLogEntry, SyncWebhookTarget, VideoItem } from '../types/archive';
import { archiveApi } from '../lib/api';

interface SyncApiViewProps {
  webhooks: SyncWebhookTarget[];
  syncLogs: SyncLogEntry[];
  totalVideos: number;
  totalPeople: number;
  onSyncDataUpdated: (payload: {
    videos?: VideoItem[];
    webhooks?: SyncWebhookTarget[];
    syncLogs?: SyncLogEntry[];
  }) => void;
}

const SAMPLE_PUSH_PAYLOAD = JSON.stringify(
  {
    platform: 'Portal Dokumentasi Daerah',
    videos: [
      {
        externalId: 'portal-daerah-1991-09',
        title: 'Pembuatan Gerabah Kasongan dengan Teknik Putar Miring',
        description:
          'Rekaman dokumenter singkat perajin gerabah di Bantul membentuk kendi tanah liat secara tradisional.',
        durationSec: 780,
        metadata: {
          region: 'Bantul',
          province: 'DI Yogyakarta',
          eventYear: 1991,
          sceneDetails: ['membentuk tanah liat', 'pembakaran tungku terbuka'],
          environment: ['bengkel gerabah', 'halaman tanah'],
          clothingColors: ['kebaya cokelat muda', 'kain batik gelap'],
          aiCategories: ['Kriya Keramik', 'Arsip 1990-an'],
        },
      },
    ],
  },
  null,
  2
);

export const SyncApiView: React.FC<SyncApiViewProps> = ({
  webhooks,
  syncLogs,
  totalVideos,
  totalPeople,
  onSyncDataUpdated,
}) => {
  const [exportJson, setExportJson] = useState<string | null>(null);
  const [exportLoading, setExportLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [pushInput, setPushInput] = useState(SAMPLE_PUSH_PAYLOAD);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whError, setWhError] = useState<string | null>(null);
  const [whSaving, setWhSaving] = useState(false);

  const baseOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://balai-pelestarian.local';

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleRunExport = async () => {
    setExportLoading(true);
    try {
      const data = await archiveApi.exportSyncCatalog();
      setExportJson(JSON.stringify(data, null, 2));
    } catch (err) {
      setExportJson(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Gagal mengekspor' }, null, 2)
      );
    } finally {
      setExportLoading(false);
    }
  };

  const handleDownloadExport = () => {
    if (!exportJson) return;
    const blob = new Blob([exportJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `balai-pelestarian-catalog-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunPushSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setPushFeedback(null);
    let parsed: { platform?: string; videos?: unknown[] };
    try {
      parsed = JSON.parse(pushInput);
    } catch {
      setPushFeedback({ type: 'err', text: 'Format JSON payload tidak valid.' });
      return;
    }

    if (!Array.isArray(parsed.videos) || parsed.videos.length === 0) {
      setPushFeedback({ type: 'err', text: 'Field "videos" harus berupa daftar minimal 1 rekaman.' });
      return;
    }

    setPushLoading(true);
    try {
      const res = await archiveApi.pushSyncRecords({
        platform: parsed.platform || 'Platform Eksternal',
        videos: parsed.videos,
      });
      onSyncDataUpdated({ videos: res.videos, syncLogs: res.syncLogs });
      setPushFeedback({
        type: 'ok',
        text: `Sinkronisasi berhasil: ${res.created} arsip baru ditambahkan, ${res.updated} diperbarui.`,
      });
    } catch (err) {
      setPushFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menjalankan sinkronisasi.',
      });
    } finally {
      setPushLoading(false);
    }
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setWhError(null);
    setWhSaving(true);
    try {
      const res = await archiveApi.addWebhook({
        name: whName,
        url: whUrl,
        events: ['video.created', 'metadata.updated', 'face.verified'],
      });
      onSyncDataUpdated({ webhooks: res.webhooks, syncLogs: res.syncLogs });
      setWhName('');
      setWhUrl('');
    } catch (err) {
      setWhError(err instanceof Error ? err.message : 'Gagal mendaftarkan webhook.');
    } finally {
      setWhSaving(false);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      const res = await archiveApi.deleteWebhook(id);
      onSyncDataUpdated({ webhooks: res.webhooks });
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      {/* Header */}
      <div className="border-b border-neutral-200 pb-6 dark:border-[#262926]">
        <h1 className="font-serif text-3xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
          Integrasi API &amp; Sinkronisasi Antar Platform
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Hubungkan repositori museum, aplikasi seluler, atau katalog daerah dengan Balai Pelestarian melalui antarmuka REST JSON standar.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
          <span>{totalVideos} rekaman siap sinkron</span>
          <span aria-hidden="true">·</span>
          <span>{totalPeople} profil wajah terindeks</span>
          <span aria-hidden="true">·</span>
          <span>{webhooks.length} titik akhir webhook aktif</span>
        </div>
      </div>

      {/* Endpoint Reference */}
      <section aria-label="Daftar endpoint API" className="mt-8 border-b border-neutral-200 pb-8 dark:border-[#262926]">
        <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
          Titik Akhir REST API
        </h2>
        <div className="mt-4 divide-y divide-neutral-100 text-xs dark:divide-[#1D201D]">
          {[
            {
              key: 'ep-get',
              method: 'GET',
              path: '/api/v1/sync/catalog',
              desc: 'Mengambil seluruh katalog video, metadata wilayah, tokoh, dan penanda waktu. Mendukung query ?region=, ?year=, ?category=.',
            },
            {
              key: 'ep-post',
              method: 'POST',
              path: '/api/v1/sync/push',
              desc: 'Mengirim atau menggabungkan rekaman dari platform eksternal (deduplikasi otomatis memakai externalId).',
            },
            {
              key: 'ep-wh',
              method: 'POST',
              path: '/api/v1/sync/webhooks',
              desc: 'Mendaftarkan URL tujuan notifikasi saat arsip baru diunggah atau label wajah diverifikasi.',
            },
          ].map((ep) => (
            <div
              key={ep.key}
              className="flex flex-col justify-between gap-2 py-3.5 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2.5 font-mono">
                  <span className="font-semibold text-[#154734] dark:text-[#6BB392]">
                    {ep.method}
                  </span>
                  <span className="text-neutral-900 dark:text-neutral-100">{ep.path}</span>
                </div>
                <p className="mt-1 text-neutral-600 dark:text-neutral-400">{ep.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(ep.key, `${baseOrigin}${ep.path}`)}
                className="inline-flex items-center gap-1.5 self-start rounded border border-neutral-200 px-2.5 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 sm:self-center dark:border-[#262926] dark:text-neutral-300 dark:hover:bg-[#191C19]"
              >
                {copiedKey === ep.key ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedKey === ep.key ? 'Disalin' : 'Salin URL'}</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Live Two-Column Sync Console: Export + Push Import */}
      <div className="mt-8 grid grid-cols-1 gap-10 lg:grid-cols-2">
        {/* Pull / Export Catalog */}
        <section aria-label="Ekspor katalog JSON">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
              Tarik Katalog (GET)
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRunExport}
                disabled={exportLoading}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-900 hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:text-neutral-100 dark:hover:bg-[#191C19]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{exportLoading ? 'Memuat...' : 'Ambil JSON Langsung'}</span>
              </button>
              {exportJson && (
                <button
                  type="button"
                  onClick={handleDownloadExport}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#154734] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh</span>
                </button>
              )}
            </div>
          </div>

          <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
            Uji respons aktual dari <code className="font-mono">/api/v1/sync/catalog</code> untuk integrasi lintas platform.
          </p>

          <pre className="mt-3 max-h-80 overflow-auto border border-neutral-200 bg-[#F7F7F5] p-4 font-mono text-[11px] leading-relaxed text-neutral-800 dark:border-[#262926] dark:bg-[#131513] dark:text-neutral-300">
            {exportJson ??
              `// Klik "Ambil JSON Langsung" untuk memeriksa respons katalog aktif.\ncurl -s "${baseOrigin}/api/v1/sync/catalog"`}
          </pre>
        </section>

        {/* Push / Import External Records */}
        <section aria-label="Impor dan kirim data sinkronisasi">
          <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
            Kirim Data Sinkronisasi (POST)
          </h2>
          <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
            Simulasikan kiriman data dari platform lain ke <code className="font-mono">/api/v1/sync/push</code>. Rekaman akan langsung tersimpan di katalog.
          </p>

          <form onSubmit={handleRunPushSync} className="mt-3 space-y-3">
            <label htmlFor="sync-push-json" className="sr-only">
              JSON payload sinkronisasi
            </label>
            <textarea
              id="sync-push-json"
              rows={11}
              value={pushInput}
              onChange={(e) => setPushInput(e.target.value)}
              className="w-full border border-neutral-300 bg-white p-3 font-mono text-[11px] leading-relaxed text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#131513] dark:text-neutral-200 dark:focus:border-[#6BB392]"
            />

            {pushFeedback && (
              <p
                className={`text-xs ${
                  pushFeedback.type === 'ok'
                    ? 'text-[#154734] dark:text-[#8CD5B3]'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {pushFeedback.text}
              </p>
            )}

            <button
              type="submit"
              disabled={pushLoading}
              className="rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
            >
              {pushLoading ? 'Menyinkronkan...' : 'Jalankan Sinkronisasi Push'}
            </button>
          </form>
        </section>
      </div>

      {/* Webhook Management */}
      <section aria-label="Webhook sinkronisasi eksternal" className="mt-12 border-t border-neutral-200 pt-8 dark:border-[#262926]">
        <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
          Webhook Tujuan Sinkronisasi
        </h2>

        <form
          onSubmit={handleAddWebhook}
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1.6fr_auto] sm:items-end"
        >
          <div>
            <label htmlFor="wh-name" className="block text-xs text-neutral-500 dark:text-neutral-400">
              Nama Platform
            </label>
            <input
              id="wh-name"
              type="text"
              value={whName}
              onChange={(e) => setWhName(e.target.value)}
              placeholder="mis. Aplikasi Arsip Museum Daerah"
              className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
            />
          </div>
          <div>
            <label htmlFor="wh-url" className="block text-xs text-neutral-500 dark:text-neutral-400">
              URL Endpoint HTTPS
            </label>
            <input
              id="wh-url"
              type="url"
              value={whUrl}
              onChange={(e) => setWhUrl(e.target.value)}
              placeholder="https://platform-tujuan.example.org/api/sync"
              className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
            />
          </div>
          <button
            type="submit"
            disabled={whSaving}
            className="rounded-md bg-neutral-950 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
          >
            {whSaving ? 'Menyimpan...' : 'Daftarkan Webhook'}
          </button>
        </form>
        {whError && <p className="mt-2 text-xs text-red-700 dark:text-red-400">{whError}</p>}

        <div className="mt-5 divide-y divide-neutral-100 text-xs dark:divide-[#1D201D]">
          {webhooks.map((wh) => (
            <div key={wh.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium text-neutral-900 dark:text-neutral-100">{wh.name}</p>
                <p className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                  {wh.url} · {wh.events.join(', ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDeleteWebhook(wh.id)}
                aria-label={`Hapus webhook ${wh.name}`}
                className="p-1.5 text-neutral-400 hover:text-red-700 dark:hover:text-red-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Sync Audit Table */}
      <section aria-label="Riwayat sinkronisasi" className="mt-12 border-t border-neutral-200 pt-8 dark:border-[#262926]">
        <h2 className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
          Riwayat Sinkronisasi
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-200 text-neutral-500 dark:border-[#262926] dark:text-neutral-400">
                <th className="py-2.5 pr-4 font-medium">Waktu</th>
                <th className="py-2.5 pr-4 font-medium">Arah</th>
                <th className="py-2.5 pr-4 font-medium">Platform</th>
                <th className="py-2.5 pr-4 font-medium">Rekaman</th>
                <th className="py-2.5 font-medium">Ringkasan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-[#1D201D]">
              {syncLogs.map((log) => (
                <tr key={log.id} className="text-neutral-800 dark:text-neutral-200">
                  <td className="py-3 pr-4 font-mono tabular-nums text-neutral-500 whitespace-nowrap dark:text-neutral-400">
                    {new Date(log.timestamp).toLocaleString('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </td>
                  <td className="py-3 pr-4 capitalize whitespace-nowrap">{log.direction}</td>
                  <td className="py-3 pr-4 font-medium whitespace-nowrap">{log.platform}</td>
                  <td className="py-3 pr-4 font-mono tabular-nums">{log.recordsAffected}</td>
                  <td className="py-3 text-neutral-600 dark:text-neutral-400">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
