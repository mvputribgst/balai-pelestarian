import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  isSafeExternalUrl,
  isSafeMediaSrc,
  parseTimestampInput,
  sanitizeStringList,
  sanitizeText,
} from './validation';

describe('isSafeExternalUrl (SSRF & scheme protection)', () => {
  it('allows valid public http and https URLs', () => {
    expect(isSafeExternalUrl('https://arsip.kemdikbud.go.id/sync/v1').valid).toBe(true);
    expect(isSafeExternalUrl('http://katalog.museum-nusantara.org/webhook').valid).toBe(true);
  });

  it('rejects empty, malformed, and non-http(s) schemes', () => {
    expect(isSafeExternalUrl('').valid).toBe(false);
    expect(isSafeExternalUrl('   ').valid).toBe(false);
    expect(isSafeExternalUrl('not-a-url').valid).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)').valid).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd').valid).toBe(false);
    expect(isSafeExternalUrl('ftp://arsip.example.com/file').valid).toBe(false);
  });

  it('blocks localhost, RFC1918, link-local metadata, IPv6 loopback, and internal hosts', () => {
    const blocked = [
      'http://localhost:3000/api',
      'http://127.0.0.1/admin',
      'http://10.0.0.5/internal',
      'http://192.168.1.10/router',
      'http://172.16.0.1/private',
      'http://172.31.255.254/private',
      'http://169.254.169.254/latest/meta-data',
      'http://0.0.0.0:8080/',
      'http://[::1]:3000/',
      'http://[::ffff:127.0.0.1]/secret',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://db.corp.internal/sync',
      'http://printer.local/hook',
    ];
    for (const url of blocked) {
      expect(isSafeExternalUrl(url).valid, `expected ${url} to be blocked`).toBe(false);
    }
  });
});

describe('isSafeMediaSrc', () => {
  it('accepts local asset paths, blob URLs, and http(s) URLs', () => {
    expect(isSafeMediaSrc('/src/assets/images/archive_test.jpg')).toBe(true);
    expect(isSafeMediaSrc('blob:http://localhost:3000/1234-5678')).toBe(true);
    expect(isSafeMediaSrc('https://cdn.example.org/thumb.jpg')).toBe(true);
  });

  it('rejects empty, javascript:, data:, and traversal paths', () => {
    expect(isSafeMediaSrc('')).toBe(false);
    expect(isSafeMediaSrc(undefined)).toBe(false);
    expect(isSafeMediaSrc('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaSrc('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeMediaSrc('/etc/passwd')).toBe(false);
  });
});

describe('formatDuration', () => {
  it('formats standard minute:second and hour:minute:second values', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(9)).toBe('00:09');
    expect(formatDuration(125)).toBe('02:05');
    expect(formatDuration(3665)).toBe('1:01:05');
  });

  it('handles negative, decimal, NaN, and Infinity inputs safely', () => {
    expect(formatDuration(-40)).toBe('00:00');
    expect(formatDuration(65.9)).toBe('01:05');
    expect(formatDuration(Number.NaN)).toBe('00:00');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});

describe('parseTimestampInput', () => {
  it('parses raw seconds, mm:ss, and h:mm:ss', () => {
    expect(parseTimestampInput('0')).toBe(0);
    expect(parseTimestampInput('95')).toBe(95);
    expect(parseTimestampInput('04:30')).toBe(270);
    expect(parseTimestampInput('1:02:10')).toBe(3730);
  });

  it('returns null for malformed or out-of-range inputs', () => {
    expect(parseTimestampInput('')).toBe(null);
    expect(parseTimestampInput('04:60')).toBe(null);
    expect(parseTimestampInput('04:99')).toBe(null);
    expect(parseTimestampInput('1:65:00')).toBe(null);
    expect(parseTimestampInput('1:2:3:4')).toBe(null);
    expect(parseTimestampInput('abc:de')).toBe(null);
    expect(parseTimestampInput('999999')).toBe(null);
  });
});

describe('sanitizeText & sanitizeStringList', () => {
  it('strips control characters, trims whitespace, and enforces max length', () => {
    expect(sanitizeText('  Gamelan\u0000\u0007 Sekaten  ', 20)).toBe('Gamelan Sekaten');
    expect(sanitizeText('abcdefghij', 5)).toBe('abcde');
    expect(sanitizeText(12345, 10)).toBe('');
    expect(sanitizeText(null, 10)).toBe('');
  });

  it('deduplicates case-insensitively and enforces item/length limits', () => {
    const cleaned = sanitizeStringList(
      [' Batik ', 'batik', 'BATIK', 'Pendopo\u0000', '', 42, 'Saron'],
      2,
      6
    );
    expect(cleaned).toEqual(['Batik', 'Pendop']);
    expect(sanitizeStringList('not-an-array')).toEqual([]);
  });
});
