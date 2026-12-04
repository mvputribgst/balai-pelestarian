import { describe, expect, it } from 'vitest';
import {
  computeBalancedFramePoints,
  deriveReplayHeatmap,
  getMostPopularPreviewSegment,
  isSafeImageDataUrl,
  isValidIssueReason,
  parseFrameTimeInput,
  recordSegmentHeat,
  REPLAY_HEATMAP_BUCKETS,
  sanitizeDownloadFilename,
  stepFrameTimeByWheel,
  STORYBOARD_FRAME_COUNT,
} from './videoPreview';

describe('Video Preview, Popular Segment, 8-Frame Storyboard & Frame Picker logic', () => {
  it('computes exactly 8 evenly balanced frame points spanning start to end', () => {
    const frames = computeBalancedFramePoints(1800, [
      { id: 't1', timeSec: 0, title: 'Pembukaan', stageType: 'pembukaan', source: 'manual' },
      { id: 't2', timeSec: 900, title: 'Inti Acara', stageType: 'inti', source: 'manual' },
    ]);

    expect(frames).toHaveLength(STORYBOARD_FRAME_COUNT);
    // Strictly ascending from near start to near end
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].timeSec).toBeGreaterThan(frames[i - 1].timeSec);
    }
    expect(frames[0].timeSec).toBeLessThan(100);
    expect(frames[7].timeSec).toBeGreaterThan(1650);
    expect(frames[7].timeSec).toBeLessThan(1800);
    expect(frames[4].chapterTitle).toBe('Inti Acara');
  });

  it('selects the highest-replay bucket as the hover preview segment and updates via recordSegmentHeat', () => {
    const heatmap = Array.from({ length: REPLAY_HEATMAP_BUCKETS }, () => 10);
    heatmap[10] = 240; // ~62.5% into a 1600s video = 1000s

    const segment = getMostPopularPreviewSegment({
      durationSec: 1600,
      timestamps: [{ id: 't-peak', timeSec: 980, title: 'Puncak Pertunjukan', stageType: 'inti', source: 'manual' }],
      replayHeatmap: heatmap,
    });

    expect(segment.peakBucketIndex).toBe(10);
    expect(segment.startSec).toBe(1000);
    expect(segment.endSec).toBeGreaterThan(1000);
    expect(segment.chapterTitle).toBe('Puncak Pertunjukan');

    // Recording repeated viewer watches at 200s (bucket 2) increments bucket 2
    const updatedHeat = recordSegmentHeat(heatmap, 1600, 200, 300);
    expect(updatedHeat[2]).toBe(310);
    const updatedSeg = getMostPopularPreviewSegment({
      durationSec: 1600,
      timestamps: [],
      replayHeatmap: updatedHeat,
    });
    expect(updatedSeg.peakBucketIndex).toBe(2);
  });

  it('derives deterministic fallback replay heatmaps anchored on core chapters', () => {
    const derived = deriveReplayHeatmap({
      durationSec: 1000,
      timestamps: [{ id: 't1', timeSec: 500, title: 'Bagian Inti', stageType: 'inti', source: 'manual' }],
    });
    expect(derived).toHaveLength(REPLAY_HEATMAP_BUCKETS);
    expect(derived[8]).toBeGreaterThan(derived[0]);
  });

  it('steps video frame time via mouse wheel scroll and parses mm:ss or plain seconds', () => {
    // Scroll up (deltaY < 0) advances time; scroll down (deltaY > 0) rewinds time
    expect(stepFrameTimeByWheel(100, -100, 600)).toBeGreaterThan(100);
    expect(stepFrameTimeByWheel(100, 100, 600)).toBeLessThan(100);
    expect(stepFrameTimeByWheel(100, -100, 600, true)).toBe(101);
    expect(stepFrameTimeByWheel(0, 100, 600)).toBe(0);
    expect(stepFrameTimeByWheel(600, -100, 600)).toBe(600);

    expect(parseFrameTimeInput('05:30', 600)).toBe(330);
    expect(parseFrameTimeInput('145', 600)).toBe(145);
    expect(parseFrameTimeInput('999', 600)).toBe(600);
    expect(parseFrameTimeInput('invalid', 600)).toBeNull();
  });

  it('validates safe raster image URLs, issue reasons, and download filenames', () => {
    expect(isSafeImageDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
    expect(isSafeImageDataUrl('data:image/webp;base64,UklGRh4AAABXRUJQ')).toBe(true);
    expect(isSafeImageDataUrl('/src/assets/images/gamelan.jpg')).toBe(true);
    // Block SVG XSS & javascript URLs
    expect(isSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeImageDataUrl('javascript:alert(1)')).toBe(false);

    expect(isValidIssueReason('video-rusak')).toBe(true);
    expect(isValidIssueReason('tidak-dapat-diputar')).toBe(true);
    expect(isValidIssueReason('arbitrary-value')).toBe(false);

    expect(sanitizeDownloadFilename('../../etc/passwd\r\nfoo', 'json')).toBe('etc_passwd_foo.json');
  });
});
