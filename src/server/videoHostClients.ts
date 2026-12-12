import fs from 'node:fs/promises';
import { isSafePublicHttpsUrl, parseProviderSourceInput } from '../lib/videoSources';
import { getMediaMimeType } from '../lib/videoPlayback';

export type ExternalHostProvider = 'doodstream' | 'filemoon' | 'vidara' | 'streamtape';

export interface ExternalUploadResult {
  provider: ExternalHostProvider;
  fileCode: string;
  embedUrl: string;
  downloadUrl?: string;
}

export type FetchLike = typeof fetch;

const DOODSTREAM_API_BASE = 'https://doodapi.com/api';
const FILEMOON_API_BASE = 'https://api.byse.sx';
const VIDARA_API_BASE = 'https://api.vidara.so/v1';
const STREAMTAPE_API_BASE = 'https://api.streamtape.com';

/**
 * Uploads a local video file to DoodStream via its official 2-step API:
 * 1. GET /api/upload/server?key={apiKey} -> dynamic upload server URL
 * 2. POST {uploadUrl}?{apiKey} multipart/form-data (api_key + file) -> filecode / protected_embed
 */
export async function uploadLocalVideoToDoodStream(params: {
  filePath: string;
  fileName: string;
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<ExternalUploadResult> {
  const fetcher = params.fetchImpl ?? fetch;
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('DOODSTREAM_API_KEY belum dikonfigurasi di server.');
  }

  const slotUrl = `${DOODSTREAM_API_BASE}/upload/server?key=${encodeURIComponent(apiKey)}`;
  const slotRes = await fetcher(slotUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (!slotRes.ok) {
    throw new Error(`DoodStream gagal mengembalikan server unggah (HTTP ${slotRes.status}).`);
  }

  const slotText = await slotRes.text();
  let slotJson: { status?: number; msg?: string; result?: string } = {};
  try {
    slotJson = JSON.parse(slotText) as { status?: number; msg?: string; result?: string };
  } catch {
    throw new Error('DoodStream mengembalikan respons non-JSON saat meminta server unggah.');
  }
  const uploadServerUrl = typeof slotJson.result === 'string' ? slotJson.result.trim() : '';
  if (!uploadServerUrl || !isSafePublicHttpsUrl(uploadServerUrl)) {
    throw new Error(
      `URL server unggah DoodStream tidak valid (${slotJson.msg || 'respons kosong'}).`
    );
  }

  const fileBytes = await fs.readFile(params.filePath);
  const form = new FormData();
  form.append('api_key', apiKey);
  form.append(
    'file',
    new Blob([fileBytes], { type: getMediaMimeType(params.fileName) }),
    params.fileName
  );

  const uploadEndpoint = uploadServerUrl.includes('?')
    ? `${uploadServerUrl}&${encodeURIComponent(apiKey)}`
    : `${uploadServerUrl}?${encodeURIComponent(apiKey)}`;

  const upRes = await fetcher(uploadEndpoint, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!upRes.ok) {
    throw new Error(`Unggah berkas ke DoodStream gagal (HTTP ${upRes.status}).`);
  }

  const upText = await upRes.text();
  let upJson: {
    status?: number;
    msg?: string;
    result?: Array<{
      filecode?: string;
      protected_embed?: string;
      protected_dl?: string;
      download_url?: string;
    }>;
  } = {};
  try {
    upJson = JSON.parse(upText);
  } catch {
    throw new Error('DoodStream mengembalikan respons non-JSON setelah unggah.');
  }

  const first = Array.isArray(upJson.result) ? upJson.result[0] : undefined;
  const fileCode = typeof first?.filecode === 'string' ? first.filecode.trim() : '';
  const rawEmbed =
    typeof first?.protected_embed === 'string' && first.protected_embed.trim()
      ? first.protected_embed.trim()
      : fileCode;

  if (!rawEmbed) {
    throw new Error(
      `DoodStream tidak mengembalikan kode berkas (${upJson.msg || 'respons tidak lengkap'}).`
    );
  }

  let normalized = parseProviderSourceInput('doodstream', rawEmbed);
  if (!normalized.ok && fileCode) {
    normalized = parseProviderSourceInput('doodstream', fileCode);
  }
  if (!normalized.ok) {
    throw new Error(`Respons embed DoodStream ditolak validasi keamanan: ${normalized.error}`);
  }

  return {
    provider: 'doodstream',
    fileCode: normalized.fileCode || fileCode,
    embedUrl: normalized.url,
    downloadUrl:
      typeof first?.protected_dl === 'string' && isSafePublicHttpsUrl(first.protected_dl)
        ? first.protected_dl
        : undefined,
  };
}

/**
 * Uploads a local video file to Filemoon (Byse) via its official 2-step API (https://filemoon.sx/api-docs):
 * 1. GET https://api.byse.sx/upload/server?key={apiKey} -> dynamic upload server URL
 * 2. POST {uploadUrl} multipart/form-data (key + file) -> files[0].filecode
 */
export async function uploadLocalVideoToFilemoon(params: {
  filePath: string;
  fileName: string;
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<ExternalUploadResult> {
  const fetcher = params.fetchImpl ?? fetch;
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('FILEMOON_API_KEY belum dikonfigurasi di server.');
  }

  const slotUrl = `${FILEMOON_API_BASE}/upload/server?key=${encodeURIComponent(apiKey)}`;
  const slotRes = await fetcher(slotUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (!slotRes.ok) {
    throw new Error(`Filemoon gagal mengembalikan server unggah (HTTP ${slotRes.status}).`);
  }

  const slotText = await slotRes.text();
  let slotJson: { status?: number; msg?: string; result?: string } = {};
  try {
    slotJson = JSON.parse(slotText) as { status?: number; msg?: string; result?: string };
  } catch {
    throw new Error('Filemoon mengembalikan respons non-JSON saat meminta server unggah.');
  }
  if (slotJson.status && slotJson.status !== 200) {
    throw new Error(
      `Filemoon menolak permintaan server unggah (${slotJson.msg || `status ${slotJson.status}`}).`
    );
  }
  const uploadServerUrl = typeof slotJson.result === 'string' ? slotJson.result.trim() : '';
  if (!uploadServerUrl || !isSafePublicHttpsUrl(uploadServerUrl)) {
    throw new Error(
      `URL server unggah Filemoon tidak valid (${slotJson.msg || 'respons kosong'}).`
    );
  }

  const fileBytes = await fs.readFile(params.filePath);
  const form = new FormData();
  form.append('key', apiKey);
  form.append(
    'file',
    new Blob([fileBytes], { type: getMediaMimeType(params.fileName) }),
    params.fileName
  );

  const upRes = await fetcher(uploadServerUrl, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!upRes.ok) {
    throw new Error(`Unggah berkas ke Filemoon gagal (HTTP ${upRes.status}).`);
  }

  const upText = await upRes.text();
  let upJson: {
    status?: number;
    msg?: string;
    files?: Array<{ filecode?: string; file_code?: string; filename?: string; status?: string }>;
    result?: Array<{ filecode?: string; file_code?: string }>;
  } = {};
  try {
    upJson = JSON.parse(upText);
  } catch {
    throw new Error('Filemoon mengembalikan respons non-JSON setelah unggah.');
  }

  if (upJson.status && upJson.status !== 200) {
    throw new Error(
      `Unggah ke Filemoon ditolak (${upJson.msg || `status ${upJson.status}`}).`
    );
  }

  const first =
    (Array.isArray(upJson.files) ? upJson.files[0] : undefined) ??
    (Array.isArray(upJson.result) ? upJson.result[0] : undefined);
  const rawCode = first?.filecode ?? first?.file_code;
  const fileCode = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!fileCode) {
    throw new Error(
      `Filemoon tidak mengembalikan filecode (${upJson.msg || 'respons tidak lengkap'}).`
    );
  }

  const normalized = parseProviderSourceInput('filemoon', fileCode);
  if (!normalized.ok) {
    throw new Error(`Respons embed Filemoon ditolak validasi keamanan: ${normalized.error}`);
  }

  return {
    provider: 'filemoon',
    fileCode: normalized.fileCode || fileCode,
    embedUrl: normalized.url,
  };
}

/**
 * Uploads a local video file to Vidara via its official 2-step API (https://vidara.to/api):
 * 1. GET https://api.vidara.so/v1/upload/server?api_key={apiKey} -> result.upload_server
 * 2. POST {upload_server} multipart/form-data (api_key + key + file) -> filecode / url
 */
export async function uploadLocalVideoToVidara(params: {
  filePath: string;
  fileName: string;
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<ExternalUploadResult> {
  const fetcher = params.fetchImpl ?? fetch;
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('VIDARA_API_KEY belum dikonfigurasi di server.');
  }

  const slotUrl = `${VIDARA_API_BASE}/upload/server?api_key=${encodeURIComponent(apiKey)}`;
  const slotRes = await fetcher(slotUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (!slotRes.ok) {
    throw new Error(`Vidara gagal mengembalikan server unggah (HTTP ${slotRes.status}).`);
  }

  const slotText = await slotRes.text();
  let slotJson: {
    status?: number;
    msg?: string;
    result?: string | { upload_server?: string; url?: string } | null;
  } = {};
  try {
    slotJson = JSON.parse(slotText);
  } catch {
    throw new Error('Vidara mengembalikan respons non-JSON saat meminta server unggah.');
  }

  if (slotJson.status && slotJson.status !== 200) {
    throw new Error(
      `Vidara menolak permintaan server unggah (${slotJson.msg || `status ${slotJson.status}`}).`
    );
  }

  const rawUploadUrl =
    typeof slotJson.result === 'string'
      ? slotJson.result
      : slotJson.result?.upload_server ?? slotJson.result?.url ?? '';
  const uploadServerUrl = typeof rawUploadUrl === 'string' ? rawUploadUrl.trim() : '';

  if (!uploadServerUrl || !isSafePublicHttpsUrl(uploadServerUrl)) {
    throw new Error(
      `URL server unggah Vidara tidak valid (${slotJson.msg || 'respons kosong'}).`
    );
  }

  const fileBytes = await fs.readFile(params.filePath);
  const form = new FormData();
  // Vidara docs list both `api_key` (curl/HTML form) and `key` (table) — include both safely
  form.append('api_key', apiKey);
  form.append('key', apiKey);
  form.append(
    'file',
    new Blob([fileBytes], { type: getMediaMimeType(params.fileName) }),
    params.fileName
  );

  const upRes = await fetcher(uploadServerUrl, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!upRes.ok) {
    throw new Error(`Unggah berkas ke Vidara gagal (HTTP ${upRes.status}).`);
  }

  const upText = await upRes.text();
  let upJson: {
    status?: number;
    msg?: string;
    filecode?: string;
    file_code?: string;
    url?: string;
    result?: { filecode?: string; file_code?: string; url?: string } | Array<{ filecode?: string; file_code?: string; url?: string }>;
  } = {};
  try {
    upJson = JSON.parse(upText);
  } catch {
    throw new Error('Vidara mengembalikan respons non-JSON setelah unggah.');
  }

  if (upJson.status && upJson.status !== 200) {
    throw new Error(
      `Unggah ke Vidara ditolak (${upJson.msg || `status ${upJson.status}`}).`
    );
  }

  const resultEntry = Array.isArray(upJson.result) ? upJson.result[0] : upJson.result;
  const rawCode =
    upJson.filecode ??
    upJson.file_code ??
    resultEntry?.filecode ??
    resultEntry?.file_code ??
    '';
  const fileCode = typeof rawCode === 'string' ? rawCode.trim() : '';
  const rawUrl =
    typeof upJson.url === 'string' && upJson.url.trim()
      ? upJson.url.trim()
      : typeof resultEntry?.url === 'string' && resultEntry.url.trim()
      ? resultEntry.url.trim()
      : '';

  const candidateInput = fileCode || rawUrl;
  if (!candidateInput) {
    throw new Error(
      `Vidara tidak mengembalikan filecode (${upJson.msg || 'respons tidak lengkap'}).`
    );
  }

  let normalized = parseProviderSourceInput('vidara', candidateInput);
  if (!normalized.ok && rawUrl && candidateInput !== rawUrl) {
    normalized = parseProviderSourceInput('vidara', rawUrl);
  }
  if (!normalized.ok) {
    throw new Error(`Respons embed Vidara ditolak validasi keamanan: ${normalized.error}`);
  }

  return {
    provider: 'vidara',
    fileCode: normalized.fileCode || fileCode,
    embedUrl: normalized.url,
  };
}

/**
 * Uploads a local video file to Streamtape via its official 2-step API (https://streamtape.com/api):
 * 1. GET https://api.streamtape.com/file/ul?login={apiLogin}&key={apiKey} -> result.url
 * 2. POST {result.url} multipart/form-data (file) -> result.id / result.url
 */
export async function uploadLocalVideoToStreamtape(params: {
  filePath: string;
  fileName: string;
  apiLogin: string;
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<ExternalUploadResult> {
  const fetcher = params.fetchImpl ?? fetch;
  const apiLogin = params.apiLogin.trim();
  const apiKey = params.apiKey.trim();
  if (!apiLogin || !apiKey) {
    throw new Error('STREAMTAPE_API_LOGIN dan STREAMTAPE_API_KEY belum dikonfigurasi di server.');
  }

  const slotUrl = `${STREAMTAPE_API_BASE}/file/ul?login=${encodeURIComponent(apiLogin)}&key=${encodeURIComponent(apiKey)}`;
  const slotRes = await fetcher(slotUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (!slotRes.ok) {
    throw new Error(`Streamtape gagal mengembalikan server unggah (HTTP ${slotRes.status}).`);
  }

  const slotText = await slotRes.text();
  let slotJson: {
    status?: number;
    msg?: string;
    result?: string | { url?: string; valid_until?: string } | null;
  } = {};
  try {
    slotJson = JSON.parse(slotText);
  } catch {
    throw new Error('Streamtape mengembalikan respons non-JSON saat meminta server unggah.');
  }

  if (slotJson.status && slotJson.status !== 200) {
    throw new Error(
      `Streamtape menolak permintaan server unggah (${slotJson.msg || `status ${slotJson.status}`}).`
    );
  }

  const rawUploadUrl =
    typeof slotJson.result === 'string' ? slotJson.result : slotJson.result?.url ?? '';
  const uploadServerUrl = typeof rawUploadUrl === 'string' ? rawUploadUrl.trim() : '';

  if (!uploadServerUrl || !isSafePublicHttpsUrl(uploadServerUrl)) {
    throw new Error(
      `URL server unggah Streamtape tidak valid (${slotJson.msg || 'respons kosong'}).`
    );
  }

  const fileBytes = await fs.readFile(params.filePath);
  const form = new FormData();
  form.append(
    'file',
    new Blob([fileBytes], { type: getMediaMimeType(params.fileName) }),
    params.fileName
  );

  const upRes = await fetcher(uploadServerUrl, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!upRes.ok) {
    throw new Error(`Unggah berkas ke Streamtape gagal (HTTP ${upRes.status}).`);
  }

  const upText = await upRes.text();
  let upJson: {
    status?: number;
    msg?: string;
    id?: string;
    url?: string;
    result?: { id?: string; url?: string; name?: string } | null;
  } = {};
  try {
    upJson = JSON.parse(upText);
  } catch {
    throw new Error('Streamtape mengembalikan respons non-JSON setelah unggah.');
  }

  if (upJson.status && upJson.status !== 200) {
    throw new Error(
      `Unggah ke Streamtape ditolak (${upJson.msg || `status ${upJson.status}`}).`
    );
  }

  const rawId = upJson.result?.id ?? upJson.id ?? '';
  const fileCode = typeof rawId === 'string' ? rawId.trim() : '';
  const rawUrl =
    typeof upJson.result?.url === 'string' && upJson.result.url.trim()
      ? upJson.result.url.trim()
      : typeof upJson.url === 'string' && upJson.url.trim()
      ? upJson.url.trim()
      : '';

  const candidateInput = fileCode || rawUrl;
  if (!candidateInput) {
    throw new Error(
      `Streamtape tidak mengembalikan ID berkas (${upJson.msg || 'respons tidak lengkap'}).`
    );
  }

  let normalized = parseProviderSourceInput('streamtape', candidateInput);
  if (!normalized.ok && rawUrl && candidateInput !== rawUrl) {
    normalized = parseProviderSourceInput('streamtape', rawUrl);
  }
  if (!normalized.ok) {
    throw new Error(`Respons embed Streamtape ditolak validasi keamanan: ${normalized.error}`);
  }

  return {
    provider: 'streamtape',
    fileCode: normalized.fileCode || fileCode,
    embedUrl: normalized.url,
  };
}
