import { describe, expect, it } from 'vitest';
import { createSeedArchiveState } from '../data/seedData';
import {
  assessVideoArchivalQuality,
  computeFingerprintSimilarity,
  detectDuplicateVideos,
  makeDuplicatePairKey,
  normalizeFilenameStem,
} from './duplicateDetection';

describe('Near-Duplicate Video Detection & Smart Archival Recommendation', () => {
  it('computes accurate 64-bit perceptual fingerprint Hamming similarity', () => {
    expect(computeFingerprintSimilarity('a4c9e27b18f3056d', 'a4c9e27b18f3056d')).toBe(1);
    // 1 bit difference out of 64 bits -> 63/64 = 0.9844
    expect(computeFingerprintSimilarity('a4c9e27b18f3056d', 'a4c9e27b18f3056f')).toBeCloseTo(
      63 / 64,
      3
    );
    // Unrelated signatures should have low similarity (~0.4-0.6)
    expect(computeFingerprintSimilarity('a4c9e27b18f3056d', '1906d5e43a8bc27f')).toBeLessThan(0.65);
  });

  it('normalizes file stems ignoring extension and variant suffixes', () => {
    expect(normalizeFilenameStem('gamelan_kotagede_1984_master.mkv')).toBe(
      'gamelan kotagede 1984'
    );
    expect(normalizeFilenameStem('gamelan_kotagede_1984_siaran_tv.mp4')).toBe(
      'gamelan kotagede 1984'
    );
  });

  it('detects all 3 seeded near-duplicate pairs across extension, duration, resolution, crop, and watermark without false positives', () => {
    const seed = createSeedArchiveState();
    const report = detectDuplicateVideos(seed.videos);

    expect(report.duplicatePairs).toHaveLength(3);
    expect(report.potentialSavingsMb).toBeGreaterThan(1500);
    expect(report.byDifferenceType.extension).toBe(3);
    expect(report.byDifferenceType.duration).toBe(3);
    expect(report.byDifferenceType.resolution).toBe(3);
    expect(report.byDifferenceType.crop).toBeGreaterThanOrEqual(2);
    expect(report.byDifferenceType.watermark).toBeGreaterThanOrEqual(2);

    // Pair 1: Gamelan 1984 master (.mkv 1080p clean) vs TV watermarked copy (.mp4 480p trimmed)
    const gamelanPair = report.duplicatePairs.find(
      (p) => p.pairKey === makeDuplicatePairKey('vid-gamelan-1984', 'vid-gamelan-1984-salinan-wm')
    );
    expect(gamelanPair).toBeDefined();
    expect(gamelanPair?.recommendedVideoId).toBe('vid-gamelan-1984');
    expect(gamelanPair?.differences.map((d) => d.type)).toEqual(
      expect.arrayContaining(['extension', 'duration', 'resolution', 'watermark'])
    );

    // Pair 2: Phinisi 2011 master (.mov 1080p uncropped) vs cropped + watermarked .webm
    const phinisiPair = report.duplicatePairs.find(
      (p) =>
        p.pairKey === makeDuplicatePairKey('vid-phinisi-2011', 'vid-phinisi-2011-salinan-crop')
    );
    expect(phinisiPair).toBeDefined();
    expect(phinisiPair?.recommendedVideoId).toBe('vid-phinisi-2011');
    expect(phinisiPair?.differences.map((d) => d.type)).toEqual(
      expect.arrayContaining(['extension', 'duration', 'resolution', 'crop', 'watermark'])
    );

    // Pair 3: Tenun 1996 master (.mkv 1080p) vs .avi 720p slight crop
    const tenunPair = report.duplicatePairs.find(
      (p) => p.pairKey === makeDuplicatePairKey('vid-tenun-1996', 'vid-tenun-1996-salinan-avi')
    );
    expect(tenunPair).toBeDefined();
    expect(tenunPair?.recommendedVideoId).toBe('vid-tenun-1996');
  });

  it('scores clean uncut high-res uncropped masters significantly higher than degraded duplicates', () => {
    const seed = createSeedArchiveState();
    const master = seed.videos.find((v) => v.id === 'vid-phinisi-2011')!;
    const croppedWm = seed.videos.find((v) => v.id === 'vid-phinisi-2011-salinan-crop')!;

    const qMaster = assessVideoArchivalQuality(master, master.durationSec);
    const qCopy = assessVideoArchivalQuality(croppedWm, master.durationSec);

    expect(qMaster.score).toBeGreaterThan(85);
    expect(qCopy.score).toBeLessThan(65);
    expect(qCopy.drawbacks.some((d) => d.toLowerCase().includes('watermark'))).toBe(true);
    expect(qCopy.drawbacks.some((d) => d.toLowerCase().includes('crop'))).toBe(true);
  });

  it('excludes dismissed pairs and already-archived duplicates from future scans', () => {
    const seed = createSeedArchiveState();
    const dismissedKey = makeDuplicatePairKey('vid-gamelan-1984', 'vid-gamelan-1984-salinan-wm');
    const reportDismissed = detectDuplicateVideos(seed.videos, {
      dismissedPairs: [dismissedKey],
    });
    expect(reportDismissed.duplicatePairs).toHaveLength(2);

    const archivedCopy = seed.videos.map((v) =>
      v.id === 'vid-phinisi-2011-salinan-crop'
        ? { ...v, archivedDuplicateOf: 'vid-phinisi-2011' }
        : v
    );
    const reportArchived = detectDuplicateVideos(archivedCopy, {
      dismissedPairs: [dismissedKey],
    });
    expect(reportArchived.duplicatePairs).toHaveLength(1);
    expect(reportArchived.archivedDuplicatesCount).toBe(1);
  });
});
