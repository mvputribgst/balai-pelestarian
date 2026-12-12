import { describe, expect, it } from 'vitest';
import {
  buildVideoPlaybackSources,
  isPrivateOrLoopbackHostname,
  isSafePublicHttpsUrl,
  isSafeVideoSourceMirror,
  parseProviderSourceInput,
} from './videoSources';
import type { VideoItem } from '../types/archive';

describe('videoSources validation & hybrid ordering', () => {
  it('normalizes DoodStream file_code and HTTPS URLs into safe embed URLs', () => {
    const fromCode = parseProviderSourceInput('doodstream', 'abc123XYZ9');
    expect(fromCode).toEqual({
      ok: true,
      provider: 'doodstream',
      playbackType: 'iframe',
      url: 'https://doodstream.com/e/abc123XYZ9',
      fileCode: 'abc123XYZ9',
    });

    const fromDownloadUrl = parseProviderSourceInput('doodstream', 'https://dood.to/d/xy987654');
    expect(fromDownloadUrl).toEqual({
      ok: true,
      provider: 'doodstream',
      playbackType: 'iframe',
      url: 'https://dood.to/e/xy987654',
      fileCode: 'xy987654',
    });
  });

  it('normalizes Filemoon file_code and HTTPS URLs into safe embed URLs', () => {
    const fromCode = parseProviderSourceInput('filemoon', 'tnklyibwwpsh');
    expect(fromCode).toEqual({
      ok: true,
      provider: 'filemoon',
      playbackType: 'iframe',
      url: 'https://filemoon.sx/e/tnklyibwwpsh',
      fileCode: 'tnklyibwwpsh',
    });

    const fromWatchUrl = parseProviderSourceInput('filemoon', 'https://filemoon.sx/d/tnklyibwwpsh');
    expect(fromWatchUrl).toEqual({
      ok: true,
      provider: 'filemoon',
      playbackType: 'iframe',
      url: 'https://filemoon.sx/e/tnklyibwwpsh',
      fileCode: 'tnklyibwwpsh',
    });
  });

  it('normalizes Vidara filecode, /v/, /e/, and root URLs while rejecting reserved paths and untrusted hosts', () => {
    expect(parseProviderSourceInput('vidara', 'AbC123xY')).toEqual({
      ok: true,
      provider: 'vidara',
      playbackType: 'iframe',
      url: 'https://vidara.to/e/AbC123xY',
      fileCode: 'AbC123xY',
    });

    expect(parseProviderSourceInput('vidara', 'https://vidara.so/v/AbC123xY')).toEqual({
      ok: true,
      provider: 'vidara',
      playbackType: 'iframe',
      url: 'https://vidara.so/e/AbC123xY',
      fileCode: 'AbC123xY',
    });

    expect(parseProviderSourceInput('vidara', 'https://vidara.so/AbC123xY')).toEqual({
      ok: true,
      provider: 'vidara',
      playbackType: 'iframe',
      url: 'https://vidara.so/e/AbC123xY',
      fileCode: 'AbC123xY',
    });

    expect(parseProviderSourceInput('vidara', 'https://vidara.to/api').ok).toBe(false);
    expect(parseProviderSourceInput('vidara', 'https://evil.example/e/AbC123xY').ok).toBe(false);
    expect(parseProviderSourceInput('vidara', 'http://vidara.to/e/AbC123xY').ok).toBe(false);
  });

  it('normalizes Streamtape id and /v/ or /e/ URLs with optional trailing filename into embed URLs', () => {
    expect(parseProviderSourceInput('streamtape', 'l4K3pBlRKAC7g2M')).toEqual({
      ok: true,
      provider: 'streamtape',
      playbackType: 'iframe',
      url: 'https://streamtape.com/e/l4K3pBlRKAC7g2M',
      fileCode: 'l4K3pBlRKAC7g2M',
    });

    expect(
      parseProviderSourceInput(
        'streamtape',
        'https://streamtape.com/v/l4K3pBlRKAC7g2M/arsip_gamelan_1984.mp4'
      )
    ).toEqual({
      ok: true,
      provider: 'streamtape',
      playbackType: 'iframe',
      url: 'https://streamtape.com/e/l4K3pBlRKAC7g2M',
      fileCode: 'l4K3pBlRKAC7g2M',
    });

    expect(parseProviderSourceInput('streamtape', 'https://streamtape.to/e/l4K3pBlRKAC7g2M')).toEqual({
      ok: true,
      provider: 'streamtape',
      playbackType: 'iframe',
      url: 'https://streamtape.to/e/l4K3pBlRKAC7g2M',
      fileCode: 'l4K3pBlRKAC7g2M',
    });

    expect(parseProviderSourceInput('streamtape', 'https://evil.example/e/l4K3pBlRKAC7g2M').ok).toBe(false);
    expect(parseProviderSourceInput('streamtape', 'http://streamtape.com/e/l4K3pBlRKAC7g2M').ok).toBe(false);
  });

  it('rejects untrusted embed hosts, non-HTTPS URLs, javascript schemes, and private/loopback SSRF targets', () => {
    expect(parseProviderSourceInput('doodstream', 'https://evil.example/e/abc1234').ok).toBe(false);
    expect(parseProviderSourceInput('filemoon', 'http://filemoon.sx/e/tnklyibwwpsh').ok).toBe(false);
    expect(parseProviderSourceInput('filemoon', 'javascript:alert(1)').ok).toBe(false);
    expect(parseProviderSourceInput('direct', 'https://127.0.0.1/video.mp4').ok).toBe(false);
    expect(parseProviderSourceInput('direct', 'https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(parseProviderSourceInput('direct', 'https://localhost:3000/video.mp4').ok).toBe(false);
    expect(parseProviderSourceInput('direct', 'http://cdn.example.org/video.mp4').ok).toBe(false);
    expect(parseProviderSourceInput('direct', '/api/media/../secret.json').ok).toBe(false);

    expect(isPrivateOrLoopbackHostname('10.0.0.5')).toBe(true);
    expect(isPrivateOrLoopbackHostname('192.168.1.12')).toBe(true);
    expect(isPrivateOrLoopbackHostname('172.20.1.1')).toBe(true);
    expect(isSafePublicHttpsUrl('https://cdn.example.org/archive/clip.mp4')).toBe(true);
    expect(parseProviderSourceInput('direct', 'https://cdn.example.org/archive/clip.mp4').ok).toBe(true);
    expect(parseProviderSourceInput('direct', '/api/media/vid-gamelan-1984.mp4').ok).toBe(true);
  });

  it('builds ordered playback sources with primary Server Utama first and filters unsafe mirrors', () => {
    const sample = {
      id: 'vid-test-1',
      videoUrl: '/api/media/vid-gamelan-1984.mp4',
      uploadedAt: '2026-01-01T00:00:00.000Z',
      technical: {
        fileName: 'vid-gamelan-1984.mp4',
        fileExtension: 'mp4',
        fileSizeMb: 12,
        width: 854,
        height: 480,
        bitrateKbps: 1500,
        codec: 'H.264',
        cropPercent: 0,
        hasWatermark: false,
      },
      sources: [
        {
          id: 'src-bad',
          provider: 'filemoon' as const,
          label: 'Unsafe',
          playbackType: 'iframe' as const,
          url: 'https://evil.example/e/1234',
        },
        {
          id: 'src-fm',
          provider: 'filemoon' as const,
          label: 'Filemoon',
          playbackType: 'iframe' as const,
          url: 'https://filemoon.sx/e/tnklyibwwpsh',
          fileCode: 'tnklyibwwpsh',
        },
        {
          id: 'src-dd',
          provider: 'doodstream' as const,
          label: 'DoodStream',
          playbackType: 'iframe' as const,
          url: 'https://doodstream.com/e/dood12345',
          fileCode: 'dood12345',
        },
        {
          id: 'src-vd',
          provider: 'vidara' as const,
          label: 'Vidara',
          playbackType: 'iframe' as const,
          url: 'https://vidara.to/e/AbC123xY',
          fileCode: 'AbC123xY',
        },
        {
          id: 'src-st',
          provider: 'streamtape' as const,
          label: 'Streamtape',
          playbackType: 'iframe' as const,
          url: 'https://streamtape.com/e/l4K3pBlRKAC7g2M',
          fileCode: 'l4K3pBlRKAC7g2M',
        },
      ],
    } as unknown as VideoItem;

    const list = buildVideoPlaybackSources(sample);
    expect(list.map((s) => s.provider)).toEqual([
      'local',
      'filemoon',
      'doodstream',
      'vidara',
      'streamtape',
    ]);
    expect(list[0].label).toBe('Server Utama');
    expect(list[0].qualityLabel).toBe('480p');
    expect(isSafeVideoSourceMirror(list[1])).toBe(true);
    expect(isSafeVideoSourceMirror(list[3])).toBe(true);
    expect(isSafeVideoSourceMirror(list[4])).toBe(true);
  });
});
