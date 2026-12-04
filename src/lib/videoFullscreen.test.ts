import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  detectVideoOrientation,
  resolveFullscreenLayout,
  sanitizePlaybackPreferences,
} from './videoFullscreen';

describe('videoFullscreen orientation detection & smart mobile fullscreen layout', () => {
  it('detects portrait, landscape, and square orientation from pixel geometry or declared metadata', () => {
    expect(detectVideoOrientation({ width: 1080, height: 1920 })).toBe('portrait');
    expect(detectVideoOrientation({ width: 1920, height: 1080 })).toBe('landscape');
    expect(detectVideoOrientation({ width: 1080, height: 1080 })).toBe('square');
    expect(detectVideoOrientation(null, 'portrait')).toBe('portrait');
    expect(detectVideoOrientation(null, undefined, 9 / 16)).toBe('portrait');
    expect(detectVideoOrientation(null, undefined, 16 / 9)).toBe('landscape');
  });

  it('keeps vertical videos upright vertical fill (0deg) on mobile portrait fullscreen without rotating', () => {
    const res = resolveFullscreenLayout({
      videoOrientation: 'portrait',
      viewportWidth: 390,
      viewportHeight: 844,
      horizontalPreference: 'auto-rotate',
    });

    expect(res.mode).toBe('vertical-fill');
    expect(res.rotationDeg).toBe(0);
    expect(res.isRotated).toBe(false);
    expect(res.orientationLock).toBe('portrait');
  });

  it('auto-rotates horizontal videos 90deg on mobile portrait fullscreen when user prefers auto-rotate', () => {
    const res = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 390,
      viewportHeight: 844,
      horizontalPreference: 'auto-rotate',
    });

    expect(res.mode).toBe('rotated-landscape');
    expect(res.rotationDeg).toBe(90);
    expect(res.isRotated).toBe(true);
    expect(res.orientationLock).toBe('landscape');
  });

  it('supports counter-clockwise (-90deg) and keep-portrait per-user preferences for horizontal videos', () => {
    const ccw = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 390,
      viewportHeight: 844,
      horizontalPreference: 'auto-rotate-ccw',
    });
    expect(ccw.mode).toBe('rotated-landscape');
    expect(ccw.rotationDeg).toBe(-90);
    expect(ccw.isRotated).toBe(true);

    const keepPortrait = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 390,
      viewportHeight: 844,
      horizontalPreference: 'keep-portrait',
    });
    expect(keepPortrait.mode).toBe('portrait-letterbox');
    expect(keepPortrait.rotationDeg).toBe(0);
    expect(keepPortrait.isRotated).toBe(false);
    expect(keepPortrait.orientationLock).toBeNull();
  });

  it('never double-rotates horizontal videos on desktop or already-landscape mobile viewports', () => {
    const desktop = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 1440,
      viewportHeight: 900,
      horizontalPreference: 'auto-rotate',
    });
    expect(desktop.mode).toBe('natural-landscape');
    expect(desktop.rotationDeg).toBe(0);
    expect(desktop.isRotated).toBe(false);

    const rotatedDevice = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 844,
      viewportHeight: 390,
      horizontalPreference: 'auto-rotate',
    });
    expect(rotatedDevice.mode).toBe('natural-landscape');
    expect(rotatedDevice.rotationDeg).toBe(0);
    expect(rotatedDevice.isRotated).toBe(false);
  });

  it('honors temporary manual rotation override and sanitizes invalid preference inputs safely', () => {
    const overridden = resolveFullscreenLayout({
      videoOrientation: 'landscape',
      viewportWidth: 390,
      viewportHeight: 844,
      horizontalPreference: 'auto-rotate',
      manualRotationOverride: 0,
    });
    expect(overridden.mode).toBe('portrait-letterbox');
    expect(overridden.rotationDeg).toBe(0);

    expect(sanitizePlaybackPreferences({ horizontalFullscreenMode: 'keep-portrait' })).toEqual({
      horizontalFullscreenMode: 'keep-portrait',
    });
    expect(sanitizePlaybackPreferences({ horizontalFullscreenMode: 'invalid-mode' })).toEqual(
      DEFAULT_PLAYBACK_PREFERENCES
    );
    expect(sanitizePlaybackPreferences(null)).toEqual(DEFAULT_PLAYBACK_PREFERENCES);
  });
});
