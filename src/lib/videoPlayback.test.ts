import { describe, expect, it } from 'vitest';
import {
  extractLocalMediaFilename,
  getMediaMimeType,
  isSafeMediaFilename,
  isScaledArchivalReel,
  mapArchiveSecToMediaSec,
  mapMediaSecToArchiveSec,
  parseByteRangeHeader,
} from './videoPlayback';

describe('videoPlayback helpers', () => {
  it('validates safe media filenames and blocks path traversal', () => {
    expect(isSafeMediaFilename('vid-gamelan-1984.mp4')).toBe(true);
    expect(isSafeMediaFilename('clip_01.webm')).toBe(true);
    expect(isSafeMediaFilename('../etc/passwd.mp4')).toBe(false);
    expect(isSafeMediaFilename('sub/dir.mp4')).toBe(false);
    expect(isSafeMediaFilename('evil.svg')).toBe(false);
    expect(isSafeMediaFilename('')).toBe(false);
  });

  it('extracts local media filenames safely from API and public media paths', () => {
    expect(extractLocalMediaFilename('/api/media/vid-gamelan-1984.mp4')).toBe(
      'vid-gamelan-1984.mp4'
    );
    expect(extractLocalMediaFilename('/media/vid-tenun-1996.mp4?v=2')).toBe('vid-tenun-1996.mp4');
    expect(extractLocalMediaFilename('/api/media/../../secret.mp4')).toBeNull();
    expect(extractLocalMediaFilename('https://example.com/video.mp4')).toBeNull();
  });

  it('resolves accurate MIME types for supported video containers', () => {
    expect(getMediaMimeType('sample.mp4')).toBe('video/mp4');
    expect(getMediaMimeType('sample.webm')).toBe('video/webm');
    expect(getMediaMimeType('sample.mov')).toBe('video/quicktime');
    expect(getMediaMimeType('sample.m4v')).toBe('video/x-m4v');
  });

  it('uses 1:1 mapping when media duration matches archive duration', () => {
    expect(isScaledArchivalReel(120, 120.4)).toBe(false);
    expect(mapArchiveSecToMediaSec(45, 120, 120.4)).toBe(45);
    expect(mapMediaSecToArchiveSec(45.8, 120.4, 120)).toBe(45);
  });

  it('uses proportional mapping for scaled archival highlight reels', () => {
    expect(isScaledArchivalReel(1842, 20.5)).toBe(true);
    const midMedia = mapArchiveSecToMediaSec(921, 1842, 20.5);
    expect(midMedia).toBeGreaterThan(9.5);
    expect(midMedia).toBeLessThan(11);

    const mappedBack = mapMediaSecToArchiveSec(10.25, 20.5, 1842);
    expect(mappedBack).toBe(921);
  });

  it('parses HTTP byte range headers including open-ended, suffix, and invalid ranges', () => {
    expect(parseByteRangeHeader(undefined, 1000)).toBeNull();
    expect(parseByteRangeHeader('bytes=0-1023', 5000)).toEqual({ start: 0, end: 1023 });
    expect(parseByteRangeHeader('bytes=100-', 500)).toEqual({ start: 100, end: 499 });
    expect(parseByteRangeHeader('bytes=-200', 500)).toEqual({ start: 300, end: 499 });
    expect(parseByteRangeHeader('bytes=0-99999', 500)).toEqual({ start: 0, end: 499 });
    expect(parseByteRangeHeader('bytes=500-600', 500)).toBe('invalid');
    expect(parseByteRangeHeader('bytes=300-100', 500)).toBe('invalid');
    expect(parseByteRangeHeader('bytes=-', 500)).toBe('invalid');
  });
});
