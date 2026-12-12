import type {
  VideoItem,
  VideoSourceMirror,
  VideoSourcePlaybackType,
  VideoSourceProvider,
} from '../types/archive';
import { isSafeMediaFilename } from './videoPlayback';

export const ALLOWED_DOODSTREAM_HOSTS = [
  'doodstream.com',
  'www.doodstream.com',
  'dood.to',
  'dood.so',
  'dood.la',
  'dood.ws',
  'dood.sh',
  'dood.pm',
  'dood.re',
  'dood.wf',
  'dood.yt',
  'dood.li',
  'd000d.com',
  'd0000d.com',
  'ds2play.com',
  'doods.pro',
] as const;

export const ALLOWED_FILEMOON_HOSTS = [
  'filemoon.sx',
  'www.filemoon.sx',
  'filemoon.to',
  'www.filemoon.to',
  'filemoon.in',
  'filemoon.wf',
  'filemoon.eu',
  'filemoon.org',
  'moonmov.pro',
  'byse.sx',
  'www.byse.sx',
] as const;

export const ALLOWED_VIDARA_HOSTS = [
  'vidara.to',
  'www.vidara.to',
  'vidara.so',
  'www.vidara.so',
] as const;

export const ALLOWED_STREAMTAPE_HOSTS = [
  'streamtape.com',
  'www.streamtape.com',
  'streamtape.to',
  'www.streamtape.to',
  'streamtape.net',
  'streamtape.xyz',
  'strtape.tech',
  'strcloud.in',
  'strcloud.link',
  'streamta.pe',
  'tapecontent.net',
] as const;

const VIDARA_RESERVED_PATHS = new Set([
  'api',
  'v1',
  'docs',
  'login',
  'register',
  'signup',
  'upload',
  'embed',
  'dashboard',
  'settings',
  'account',
  'privacy',
  'terms',
  'dmca',
  'contact',
  'faq',
  'pricing',
]);

const FILE_CODE_RE = /^[a-zA-Z0-9_-]{4,48}$/;

export interface ProviderMeta {
  provider: VideoSourceProvider;
  name: string;
  shortLabel: string;
  playbackType: VideoSourcePlaybackType;
  supportsCustomControls: boolean;
  description: string;
}

export const VIDEO_PROVIDER_META: Record<VideoSourceProvider, ProviderMeta> = {
  local: {
    provider: 'local',
    name: 'Server Utama (Arsip Langsung)',
    shortLabel: 'Server Utama',
    playbackType: 'native',
    supportsCustomControls: true,
    description:
      'Pemutar penuh dengan overlay wajah, lompat penanda waktu, 8 cuplikan, dan layar penuh cerdas.',
  },
  direct: {
    provider: 'direct',
    name: 'Cermin Langsung (MP4 / CDN)',
    shortLabel: 'Cermin Langsung',
    playbackType: 'native',
    supportsCustomControls: true,
    description:
      'Streaming langsung dari server cermin / Object Storage (R2, GCS, S3) dengan fitur pemutar lengkap.',
  },
  doodstream: {
    provider: 'doodstream',
    name: 'DoodStream',
    shortLabel: 'DoodStream',
    playbackType: 'iframe',
    supportsCustomControls: false,
    description:
      'Pemutar embed cadangan DoodStream untuk menghemat beban bandwidth server utama.',
  },
  filemoon: {
    provider: 'filemoon',
    name: 'Filemoon',
    shortLabel: 'Filemoon',
    playbackType: 'iframe',
    supportsCustomControls: false,
    description:
      'Pemutar embed cadangan Filemoon.sx sebagai alternatif pemutaran cepat.',
  },
  vidara: {
    provider: 'vidara',
    name: 'Vidara',
    shortLabel: 'Vidara',
    playbackType: 'iframe',
    supportsCustomControls: false,
    description:
      'Pemutar embed cadangan Vidara.to untuk pemutaran lintas perangkat tanpa membebani server utama.',
  },
  streamtape: {
    provider: 'streamtape',
    name: 'Streamtape',
    shortLabel: 'Streamtape',
    playbackType: 'iframe',
    supportsCustomControls: false,
    description:
      'Pemutar embed cadangan Streamtape sebagai cermin alternatif pemutaran jarak jauh.',
  },
};

export function isValidSourceProvider(value: unknown): value is VideoSourceProvider {
  return (
    value === 'local' ||
    value === 'direct' ||
    value === 'doodstream' ||
    value === 'filemoon' ||
    value === 'vidara' ||
    value === 'streamtape'
  );
}

export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT blocks
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 unique local / link-local
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }

  return false;
}

export function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (isPrivateOrLoopbackHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function hostMatchesAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const normalized = hostname.trim().toLowerCase();
  return allowlist.some((allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`));
}

export type ParsedProviderSource =
  | {
      ok: true;
      provider: VideoSourceProvider;
      playbackType: VideoSourcePlaybackType;
      url: string;
      fileCode?: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Validates and normalizes user-supplied provider input (either a raw file_code or full URL)
 * into a safe embed URL (for DoodStream / Filemoon) or a safe direct stream URL.
 */
export function parseProviderSourceInput(
  provider: VideoSourceProvider,
  rawInput: string
): ParsedProviderSource {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Masukkan tautan atau kode berkas video terlebih dahulu.' };
  }
  if (trimmed.length > 500) {
    return { ok: false, error: 'Tautan sumber terlalu panjang (maksimal 500 karakter).' };
  }

  if (provider === 'doodstream') {
    if (FILE_CODE_RE.test(trimmed)) {
      return {
        ok: true,
        provider: 'doodstream',
        playbackType: 'iframe',
        url: `https://doodstream.com/e/${trimmed}`,
        fileCode: trimmed,
      };
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Tautan DoodStream wajib menggunakan protokol HTTPS.' };
      }
      if (!hostMatchesAllowlist(parsed.hostname, ALLOWED_DOODSTREAM_HOSTS)) {
        return {
          ok: false,
          error: 'Domain DoodStream tidak dikenali. Gunakan tautan doodstream.com / dood.to atau masukkan kode berkasnya.',
        };
      }
      const match = /^\/(?:e|d|f)\/([a-zA-Z0-9_-]{4,48})\/?$/.exec(parsed.pathname);
      if (!match) {
        return {
          ok: false,
          error: 'Format tautan DoodStream tidak valid. Contoh: https://doodstream.com/e/kodeberkas',
        };
      }
      const fileCode = match[1];
      return {
        ok: true,
        provider: 'doodstream',
        playbackType: 'iframe',
        url: `https://${parsed.hostname.toLowerCase()}/e/${fileCode}`,
        fileCode,
      };
    } catch {
      return {
        ok: false,
        error: 'Masukkan tautan HTTPS DoodStream yang valid atau kode berkas (file_code).',
      };
    }
  }

  if (provider === 'filemoon') {
    if (FILE_CODE_RE.test(trimmed)) {
      return {
        ok: true,
        provider: 'filemoon',
        playbackType: 'iframe',
        url: `https://filemoon.sx/e/${trimmed}`,
        fileCode: trimmed,
      };
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Tautan Filemoon wajib menggunakan protokol HTTPS.' };
      }
      if (!hostMatchesAllowlist(parsed.hostname, ALLOWED_FILEMOON_HOSTS)) {
        return {
          ok: false,
          error: 'Domain Filemoon tidak dikenali. Gunakan tautan filemoon.sx / filemoon.to atau masukkan kode berkasnya.',
        };
      }
      const match = /^\/(?:e|d|f)\/([a-zA-Z0-9_-]{4,48})\/?$/.exec(parsed.pathname);
      if (!match) {
        return {
          ok: false,
          error: 'Format tautan Filemoon tidak valid. Contoh: https://filemoon.sx/e/kodeberkas',
        };
      }
      const fileCode = match[1];
      return {
        ok: true,
        provider: 'filemoon',
        playbackType: 'iframe',
        url: `https://${parsed.hostname.toLowerCase()}/e/${fileCode}`,
        fileCode,
      };
    } catch {
      return {
        ok: false,
        error: 'Masukkan tautan HTTPS Filemoon yang valid atau kode berkas (file_code).',
      };
    }
  }

  if (provider === 'vidara') {
    if (FILE_CODE_RE.test(trimmed)) {
      return {
        ok: true,
        provider: 'vidara',
        playbackType: 'iframe',
        url: `https://vidara.to/e/${trimmed}`,
        fileCode: trimmed,
      };
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Tautan Vidara wajib menggunakan protokol HTTPS.' };
      }
      if (!hostMatchesAllowlist(parsed.hostname, ALLOWED_VIDARA_HOSTS)) {
        return {
          ok: false,
          error: 'Domain Vidara tidak dikenali. Gunakan tautan vidara.to / vidara.so atau masukkan kode berkasnya.',
        };
      }
      const prefixedMatch = /^\/(?:e|v|d|f)\/([a-zA-Z0-9_-]{4,48})(?:\/[^/]*)?\/?$/.exec(
        parsed.pathname
      );
      const rootMatch = !prefixedMatch
        ? /^\/([a-zA-Z0-9_-]{4,48})\/?$/.exec(parsed.pathname)
        : null;
      const candidateCode = prefixedMatch?.[1] ?? rootMatch?.[1] ?? '';
      if (!candidateCode || (rootMatch && VIDARA_RESERVED_PATHS.has(candidateCode.toLowerCase()))) {
        return {
          ok: false,
          error: 'Format tautan Vidara tidak valid. Contoh: https://vidara.to/e/kodeberkas atau https://vidara.so/v/kodeberkas',
        };
      }
      return {
        ok: true,
        provider: 'vidara',
        playbackType: 'iframe',
        url: `https://${parsed.hostname.toLowerCase()}/e/${candidateCode}`,
        fileCode: candidateCode,
      };
    } catch {
      return {
        ok: false,
        error: 'Masukkan tautan HTTPS Vidara yang valid atau kode berkas (filecode).',
      };
    }
  }

  if (provider === 'streamtape') {
    if (FILE_CODE_RE.test(trimmed)) {
      return {
        ok: true,
        provider: 'streamtape',
        playbackType: 'iframe',
        url: `https://streamtape.com/e/${trimmed}`,
        fileCode: trimmed,
      };
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Tautan Streamtape wajib menggunakan protokol HTTPS.' };
      }
      if (!hostMatchesAllowlist(parsed.hostname, ALLOWED_STREAMTAPE_HOSTS)) {
        return {
          ok: false,
          error: 'Domain Streamtape tidak dikenali. Gunakan tautan streamtape.com / streamtape.to atau masukkan kode berkasnya.',
        };
      }
      const match = /^\/(?:e|v|d)\/([a-zA-Z0-9_-]{4,48})(?:\/[^/]*)?\/?$/.exec(parsed.pathname);
      if (!match) {
        return {
          ok: false,
          error: 'Format tautan Streamtape tidak valid. Contoh: https://streamtape.com/e/kodeberkas',
        };
      }
      const fileCode = match[1];
      return {
        ok: true,
        provider: 'streamtape',
        playbackType: 'iframe',
        url: `https://${parsed.hostname.toLowerCase()}/e/${fileCode}`,
        fileCode,
      };
    } catch {
      return {
        ok: false,
        error: 'Masukkan tautan HTTPS Streamtape yang valid atau kode berkas (id).',
      };
    }
  }

  // Direct stream or local mirror
  if (trimmed.startsWith('/api/media/') || trimmed.startsWith('/media/')) {
    const cleanPath = trimmed.split('?')[0].split('#')[0];
    const filename = cleanPath.replace(/^\/(?:api\/)?media\//, '');
    if (!isSafeMediaFilename(filename)) {
      return { ok: false, error: 'Nama berkas media lokal tidak valid.' };
    }
    return {
      ok: true,
      provider: provider === 'local' ? 'local' : 'direct',
      playbackType: 'native',
      url: `/api/media/${filename}`,
    };
  }

  if (!isSafePublicHttpsUrl(trimmed)) {
    return {
      ok: false,
      error: 'Cermin langsung harus berupa tautan HTTPS publik (mis. Cloudflare R2 / GCS / CDN) atau berkas /api/media/.',
    };
  }

  return {
    ok: true,
    provider: 'direct',
    playbackType: 'native',
    url: trimmed,
  };
}

/**
 * Validates an existing VideoSourceMirror before rendering in <video> or <iframe>.
 */
export function isSafeVideoSourceMirror(source: VideoSourceMirror | null | undefined): boolean {
  if (!source || typeof source.url !== 'string') return false;
  if (!isValidSourceProvider(source.provider)) return false;
  const parsed = parseProviderSourceInput(source.provider, source.url);
  return parsed.ok;
}

/**
 * Builds the complete ordered list of playable sources for a video:
 * 1. Primary native stream (`video.videoUrl`), if present
 * 2. Any validated hybrid mirrors (`video.sources`: direct CDN/R2, DoodStream, Filemoon)
 */
export function buildVideoPlaybackSources(
  video: Pick<VideoItem, 'id' | 'videoUrl' | 'sources' | 'uploadedAt' | 'technical'>
): VideoSourceMirror[] {
  const list: VideoSourceMirror[] = [];
  const seenUrls = new Set<string>();

  if (video.videoUrl && video.videoUrl.trim()) {
    const qualityLabel = video.technical?.height
      ? `${Math.min(video.technical.width, video.technical.height)}p`
      : 'Asli';
    list.push({
      id: `primary-${video.id}`,
      provider: 'local',
      label: 'Server Utama',
      playbackType: 'native',
      url: video.videoUrl,
      qualityLabel,
      addedAt: video.uploadedAt,
    });
    seenUrls.add(video.videoUrl.trim());
  }

  for (const src of video.sources ?? []) {
    if (!isSafeVideoSourceMirror(src)) continue;
    const key = `${src.provider}:${src.url.trim()}`;
    if (seenUrls.has(key) || (src.provider === 'local' && seenUrls.has(src.url.trim()))) {
      continue;
    }
    seenUrls.add(key);
    list.push(src);
  }

  return list;
}
