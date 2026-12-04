import type {
  DuplicateDifference,
  DuplicateDifferenceType,
  DuplicatePairMatch,
  DuplicateScanReport,
  VideoItem,
  VideoQualityAssessment,
  VideoTechnicalSpec,
} from '../types/archive';

const VARIANT_STOPWORDS = new Set([
  'salinan',
  'copy',
  'potongan',
  'klip',
  'web',
  'siaran',
  'tv',
  'daerah',
  'konversi',
  'master',
  'arsip',
  'video',
  'format',
  'vertikal',
  'horizontal',
  'hd',
  'sd',
  '480p',
  '720p',
  '1080p',
  '4k',
  'mp4',
  'mkv',
  'mov',
  'webm',
  'avi',
  'm4v',
  'wm',
  'watermark',
  'crop',
  'medsos',
  'reupload',
  'di',
  'dan',
  'yang',
  'dari',
  'ke',
  'untuk',
  'pada',
]);

const POPCOUNT_NIBBLE = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/**
 * Deterministic canonical key for an unordered video pair.
 */
export function makeDuplicatePairKey(videoAId: string, videoBId: string): string {
  return videoAId < videoBId ? `${videoAId}::${videoBId}` : `${videoBId}::${videoAId}`;
}

/**
 * Computes normalized Hamming similarity (0..1) between two 64-bit hex perceptual hashes.
 */
export function computeFingerprintSimilarity(fpA?: string, fpB?: string): number {
  if (!fpA || !fpB) return 0;
  const cleanA = fpA.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  const cleanB = fpB.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  if (cleanA.length < 8 || cleanA.length !== cleanB.length) return 0;

  let diffBits = 0;
  const totalBits = cleanA.length * 4;
  for (let i = 0; i < cleanA.length; i += 1) {
    const xor = parseInt(cleanA[i], 16) ^ parseInt(cleanB[i], 16);
    diffBits += POPCOUNT_NIBBLE[xor];
  }
  return Number(((totalBits - diffBits) / totalBits).toFixed(4));
}

/**
 * Strips file extension and common re-encode/copy suffixes to compare base archival stems.
 */
export function normalizeFilenameStem(fileName: string): string {
  const withoutExt = fileName.trim().toLowerCase().replace(/\.[^.]+$/, '');
  const tokens = withoutExt
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !VARIANT_STOPWORDS.has(t));
  return tokens.join(' ');
}

function tokenizeSemantic(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !VARIANT_STOPWORDS.has(t))
  );
}

export function computeTokenJaccard(textA: string, textB: string): number {
  const setA = tokenizeSemantic(textA);
  const setB = tokenizeSemantic(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? Number((intersection / union).toFixed(4)) : 0;
}

/**
 * Returns effective technical metadata with safe defaults if a video predates technical specs.
 */
export function resolveTechnicalSpec(video: VideoItem): VideoTechnicalSpec {
  if (video.technical) {
    return {
      ...video.technical,
      fileExtension: video.technical.fileExtension.replace(/^\./, '').toLowerCase() || 'mp4',
      cropPercent: Math.max(0, Math.min(60, Number(video.technical.cropPercent) || 0)),
      hasWatermark: Boolean(video.technical.hasWatermark),
    };
  }
  const isPortrait = video.orientation === 'portrait';
  const width = isPortrait ? 1080 : 1280;
  const height = isPortrait ? 1920 : 720;
  const slug = video.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  return {
    fileName: `${slug || video.id}.mp4`,
    fileExtension: 'mp4',
    width,
    height,
    bitrateKbps: 5200,
    codec: 'H.264',
    fileSizeMb: Math.max(40, Math.round((video.durationSec * 5200) / 8192)),
    cropPercent: 0,
    hasWatermark: false,
    visualFingerprint: '',
  };
}

export function getResolutionLabel(width: number, height: number): string {
  const shortSide = Math.min(width, height);
  if (shortSide >= 2160) return `4K (${width}×${height})`;
  if (shortSide >= 1080) return `1080p (${width}×${height})`;
  if (shortSide >= 720) return `720p (${width}×${height})`;
  if (shortSide >= 480) return `480p (${width}×${height})`;
  return `${shortSide}p (${width}×${height})`;
}

function formatDurationDelta(deltaSec: number): string {
  const abs = Math.abs(Math.round(deltaSec));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  if (mins === 0) return `${secs} detik`;
  if (secs === 0) return `${mins} menit`;
  return `${mins}m ${secs}d`;
}

/**
 * Evaluates a single video's archival master quality (0-100) with transparent strengths and drawbacks.
 */
export function assessVideoArchivalQuality(
  video: VideoItem,
  referenceDurationSec?: number
): VideoQualityAssessment {
  const spec = resolveTechnicalSpec(video);
  const strengths: string[] = [];
  const drawbacks: string[] = [];

  // 1. Resolution fidelity (max 30)
  const shortSide = Math.min(spec.width, spec.height);
  let resolutionPts = 6;
  if (shortSide >= 2160) {
    resolutionPts = 30;
    strengths.push(`Resolusi arsip ultra-tajam ${getResolutionLabel(spec.width, spec.height)}`);
  } else if (shortSide >= 1080) {
    resolutionPts = 27;
    strengths.push(`Resolusi penuh ${getResolutionLabel(spec.width, spec.height)}`);
  } else if (shortSide >= 720) {
    resolutionPts = 18;
    drawbacks.push(`Resolusi menengah ${getResolutionLabel(spec.width, spec.height)}`);
  } else {
    resolutionPts = 9;
    drawbacks.push(`Resolusi rendah ${getResolutionLabel(spec.width, spec.height)}`);
  }

  // 2. Watermark cleanliness (max 22)
  let watermarkPts = 22;
  if (spec.hasWatermark) {
    watermarkPts = 3;
    drawbacks.push(
      spec.watermarkLabel ? `Terdapat watermark: ${spec.watermarkLabel}` : 'Terdapat watermark pada bingkai'
    );
  } else {
    strengths.push('Bingkai bersih tanpa watermark');
  }

  // 3. Uncropped original framing (max 16)
  let cropPts = 16;
  if (spec.cropPercent >= 12) {
    cropPts = 3;
    drawbacks.push(`Bidang gambar terpotong (crop ${spec.cropPercent}%)`);
  } else if (spec.cropPercent > 0) {
    cropPts = 10;
    drawbacks.push(`Sedikit pemotongan tepi (crop ${spec.cropPercent}%)`);
  } else {
    strengths.push('Rasio bingkai utuh tanpa crop');
  }

  // 4. Uncut duration completeness (max 14)
  const refDur = Math.max(video.durationSec, referenceDurationSec ?? video.durationSec, 1);
  const completenessRatio = Math.min(1, video.durationSec / refDur);
  const durationPts = Math.round(completenessRatio * 14);
  if (refDur - video.durationSec >= 15) {
    drawbacks.push(`Durasi lebih pendek ${formatDurationDelta(refDur - video.durationSec)}`);
  } else {
    strengths.push('Durasi rekaman utuh');
  }

  // 5. Archival container & bitrate (max 10)
  let containerPts = 4;
  const archivalContainers = new Set(['mkv', 'mov']);
  if (spec.bitrateKbps >= 10000 && archivalContainers.has(spec.fileExtension)) {
    containerPts = 10;
    strengths.push(`Format master .${spec.fileExtension.toUpperCase()} (${(spec.bitrateKbps / 1000).toFixed(1)} Mbps)`);
  } else if (spec.bitrateKbps >= 8000) {
    containerPts = 8;
    strengths.push(`Bitrate tinggi ${(spec.bitrateKbps / 1000).toFixed(1)} Mbps (.${spec.fileExtension.toUpperCase()})`);
  } else if (spec.bitrateKbps >= 3500) {
    containerPts = 5;
  } else {
    containerPts = 2;
    drawbacks.push(`Kompresi tinggi ${(spec.bitrateKbps / 1000).toFixed(1)} Mbps (.${spec.fileExtension.toUpperCase()})`);
  }

  // 6. Archival metadata, timestamps & verified face completeness (max 8)
  const verifiedFaces = video.faces.filter((f) => f.verifiedByCommunity).length;
  const tagCount =
    video.metadata.sceneDetails.length +
    video.metadata.environment.length +
    video.metadata.clothingColors.length +
    video.metadata.communityCategories.length;
  const metadataPts = Math.min(
    8,
    Math.min(3, video.timestamps.length) +
      Math.min(2, verifiedFaces) +
      Math.min(3, Math.floor(tagCount / 3))
  );
  if (video.timestamps.length >= 2) {
    strengths.push(`${video.timestamps.length} penanda waktu & metadata lengkap`);
  } else if (video.timestamps.length === 0) {
    drawbacks.push('Belum memiliki penanda waktu tahapan');
  }

  const score = Math.max(
    0,
    Math.min(100, resolutionPts + watermarkPts + cropPts + durationPts + containerPts + metadataPts)
  );

  return {
    videoId: video.id,
    score,
    resolutionLabel: getResolutionLabel(spec.width, spec.height),
    strengths,
    drawbacks,
  };
}

function detectPairDifferences(
  videoA: VideoItem,
  videoB: VideoItem,
  specA: VideoTechnicalSpec,
  specB: VideoTechnicalSpec
): DuplicateDifference[] {
  const differences: DuplicateDifference[] = [];

  if (specA.fileExtension !== specB.fileExtension) {
    differences.push({
      type: 'extension',
      label: 'Beda Ekstensi',
      detail: `.${specA.fileExtension.toUpperCase()} vs .${specB.fileExtension.toUpperCase()}`,
    });
  }

  const durDiff = Math.abs(videoA.durationSec - videoB.durationSec);
  if (durDiff >= 10) {
    differences.push({
      type: 'duration',
      label: 'Beda Durasi',
      detail: `Selisih ${formatDurationDelta(durDiff)}`,
    });
  }

  const pixelsA = specA.width * specA.height;
  const pixelsB = specB.width * specB.height;
  if (Math.abs(pixelsA - pixelsB) / Math.max(1, Math.max(pixelsA, pixelsB)) >= 0.15) {
    differences.push({
      type: 'resolution',
      label: 'Beda Resolusi',
      detail: `${Math.min(specA.width, specA.height)}p vs ${Math.min(specB.width, specB.height)}p`,
    });
  }

  const maxCrop = Math.max(specA.cropPercent, specB.cropPercent);
  if (maxCrop >= 5 && Math.abs(specA.cropPercent - specB.cropPercent) >= 4) {
    differences.push({
      type: 'crop',
      label: 'Perbedaan Crop',
      detail: `Salah satu terpotong ${maxCrop}% pada tepi bingkai`,
    });
  }

  if (specA.hasWatermark !== specB.hasWatermark || (specA.hasWatermark && specB.hasWatermark)) {
    const wmNote = specA.hasWatermark
      ? specA.watermarkLabel || 'Watermark pada salinan pertama'
      : specB.watermarkLabel || 'Watermark pada salinan kedua';
    differences.push({
      type: 'watermark',
      label: 'Watermark Terdeteksi',
      detail: wmNote,
    });
  }

  return differences;
}

function computeMetadataSimilarity(
  videoA: VideoItem,
  videoB: VideoItem,
  specA: VideoTechnicalSpec,
  specB: VideoTechnicalSpec
): number {
  let score = 0;

  // Normalized title + filename stem overlap (max 0.45)
  const titleSim = computeTokenJaccard(videoA.title, videoB.title);
  const stemSim = computeTokenJaccard(
    normalizeFilenameStem(specA.fileName),
    normalizeFilenameStem(specB.fileName)
  );
  score += Math.max(titleSim, stemSim) * 0.45;

  // Region & event year match (max 0.25)
  const sameRegion =
    videoA.metadata.region.trim().toLowerCase() === videoB.metadata.region.trim().toLowerCase();
  const sameYear = videoA.metadata.eventYear === videoB.metadata.eventYear;
  if (sameRegion) score += 0.13;
  if (sameYear) score += 0.12;

  // Scene/environment/clothing overlap (max 0.18)
  const tagsA = [
    ...videoA.metadata.sceneDetails,
    ...videoA.metadata.environment,
    ...videoA.metadata.clothingColors,
  ].join(' ');
  const tagsB = [
    ...videoB.metadata.sceneDetails,
    ...videoB.metadata.environment,
    ...videoB.metadata.clothingColors,
  ].join(' ');
  score += computeTokenJaccard(tagsA, tagsB) * 0.18;

  // Shared identified faces (max 0.12)
  const peopleA = new Set(
    videoA.faces.map((f) => f.personId || f.personName?.toLowerCase()).filter(Boolean)
  );
  const peopleB = new Set(
    videoB.faces.map((f) => f.personId || f.personName?.toLowerCase()).filter(Boolean)
  );
  if (peopleA.size > 0 && peopleB.size > 0) {
    let shared = 0;
    for (const p of peopleA) {
      if (peopleB.has(p)) shared += 1;
    }
    score += (shared / Math.max(peopleA.size, peopleB.size)) * 0.12;
  }

  return Number(Math.min(1, score).toFixed(4));
}

function buildRecommendationSummary(
  winner: VideoItem,
  loser: VideoItem,
  winnerQuality: VideoQualityAssessment,
  loserQuality: VideoQualityAssessment
): string {
  const winnerSpec = resolveTechnicalSpec(winner);
  const loserSpec = resolveTechnicalSpec(loser);
  const reasons: string[] = [];

  if (!winnerSpec.hasWatermark && loserSpec.hasWatermark) {
    reasons.push('bebas watermark');
  }
  if (winnerSpec.width * winnerSpec.height > loserSpec.width * loserSpec.height) {
    reasons.push(`resolusi lebih tinggi (${Math.min(winnerSpec.width, winnerSpec.height)}p vs ${Math.min(loserSpec.width, loserSpec.height)}p)`);
  }
  if (winnerSpec.cropPercent < loserSpec.cropPercent) {
    reasons.push(`bingkai utuh tanpa crop (${loserSpec.cropPercent}% terpotong pada salinan lain)`);
  }
  if (winner.durationSec - loser.durationSec >= 15) {
    reasons.push(`durasi lebih utuh (+${formatDurationDelta(winner.durationSec - loser.durationSec)})`);
  }
  if (winner.timestamps.length > loser.timestamps.length) {
    reasons.push(`metadata & penanda waktu lebih lengkap`);
  }

  const reasonText =
    reasons.length > 0
      ? reasons.slice(0, 3).join(', ')
      : `skor kualitas arsip lebih unggul (${winnerQuality.score} vs ${loserQuality.score})`;

  return `Disarankan mempertahankan "${winner.accessionCode}" (${winnerSpec.fileName}) sebagai master arsip karena ${reasonText}.`;
}

/**
 * Scans the active archive catalog for exact and near-duplicate videos across differences
 * in file extension, duration/trimming, resolution, cropping, and watermarks.
 */
export function detectDuplicateVideos(
  videos: VideoItem[],
  options?: { dismissedPairs?: string[]; minSimilarity?: number }
): DuplicateScanReport {
  const dismissedSet = new Set(options?.dismissedPairs ?? []);
  const minSimilarity = options?.minSimilarity ?? 0.68;

  const activeVideos = videos.filter((v) => !v.archivedDuplicateOf);
  const archivedDuplicatesCount = videos.length - activeVideos.length;
  const pairs: DuplicatePairMatch[] = [];

  const byDifferenceType: Record<DuplicateDifferenceType, number> = {
    extension: 0,
    duration: 0,
    resolution: 0,
    crop: 0,
    watermark: 0,
  };

  for (let i = 0; i < activeVideos.length; i += 1) {
    for (let j = i + 1; j < activeVideos.length; j += 1) {
      const videoA = activeVideos[i];
      const videoB = activeVideos[j];
      const pairKey = makeDuplicatePairKey(videoA.id, videoB.id);
      if (dismissedSet.has(pairKey)) continue;

      const specA = resolveTechnicalSpec(videoA);
      const specB = resolveTechnicalSpec(videoB);

      const hasExplicitFingerprints = Boolean(specA.visualFingerprint && specB.visualFingerprint);
      const fpSim = hasExplicitFingerprints
        ? computeFingerprintSimilarity(specA.visualFingerprint, specB.visualFingerprint)
        : videoA.thumbnailUrl && videoA.thumbnailUrl === videoB.thumbnailUrl
        ? 0.88
        : 0;

      const metadataSim = computeMetadataSimilarity(videoA, videoB, specA, specB);
      const maxDur = Math.max(videoA.durationSec, videoB.durationSec, 1);
      const minDur = Math.min(videoA.durationSec, videoB.durationSec);
      const durationRatio = Number((minDur / maxDur).toFixed(4));

      let similarityScore = 0;
      let isCandidate = false;

      if (hasExplicitFingerprints) {
        similarityScore = Number((fpSim * 0.62 + metadataSim * 0.28 + durationRatio * 0.1).toFixed(4));
        // Perceptual match invariant to crop/watermark/resolution/trimming
        isCandidate =
          (fpSim >= 0.84 && similarityScore >= minSimilarity) ||
          (fpSim >= 0.72 && metadataSim >= 0.58 && similarityScore >= minSimilarity);
      } else {
        const stemSim = computeTokenJaccard(
          normalizeFilenameStem(specA.fileName),
          normalizeFilenameStem(specB.fileName)
        );
        const visualFallback = fpSim > 0 ? fpSim : stemSim;
        similarityScore = Number(
          (visualFallback * 0.45 + metadataSim * 0.43 + durationRatio * 0.12).toFixed(4)
        );
        isCandidate =
          similarityScore >= Math.max(minSimilarity, 0.7) &&
          (stemSim >= 0.6 || metadataSim >= 0.68) &&
          durationRatio >= 0.45;
      }

      if (!isCandidate) continue;

      const differences = detectPairDifferences(videoA, videoB, specA, specB);
      for (const diff of differences) {
        byDifferenceType[diff.type] += 1;
      }

      const qualityA = assessVideoArchivalQuality(videoA, maxDur);
      const qualityB = assessVideoArchivalQuality(videoB, maxDur);

      const aWins =
        qualityA.score > qualityB.score ||
        (qualityA.score === qualityB.score &&
          (videoA.durationSec > videoB.durationSec || videoA.views >= videoB.views));

      const recommendedVideo = aWins ? videoA : videoB;
      const discardVideo = aWins ? videoB : videoA;
      const recommendedQuality = aWins ? qualityA : qualityB;
      const discardQuality = aWins ? qualityB : qualityA;
      const discardSpec = aWins ? specB : specA;

      pairs.push({
        pairKey,
        videoAId: videoA.id,
        videoBId: videoB.id,
        similarityScore,
        visualSimilarity: hasExplicitFingerprints ? fpSim : Number(Math.max(fpSim, metadataSim).toFixed(4)),
        metadataSimilarity: metadataSim,
        durationRatio,
        differences,
        qualityA,
        qualityB,
        recommendedVideoId: recommendedVideo.id,
        discardCandidateId: discardVideo.id,
        recommendationSummary: buildRecommendationSummary(
          recommendedVideo,
          discardVideo,
          recommendedQuality,
          discardQuality
        ),
        potentialSavingsMb: discardSpec.fileSizeMb,
      });
    }
  }

  pairs.sort((a, b) => b.similarityScore - a.similarityScore);

  const uniqueDiscardSavings = new Map<string, number>();
  for (const pair of pairs) {
    uniqueDiscardSavings.set(pair.discardCandidateId, pair.potentialSavingsMb);
  }
  const potentialSavingsMb = Array.from(uniqueDiscardSavings.values()).reduce(
    (sum, mb) => sum + mb,
    0
  );

  return {
    scannedAt: new Date().toISOString(),
    activeVideosCount: activeVideos.length,
    archivedDuplicatesCount,
    duplicatePairs: pairs,
    potentialSavingsMb,
    byDifferenceType,
  };
}
