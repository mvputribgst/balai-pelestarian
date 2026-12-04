import type {
  Channel,
  PersonProfile,
  SemanticSearchHit,
  VideoItem,
} from '../types/archive';

export interface HybridRankingWeights {
  /** Weight applied to normalized semantic embedding cosine similarity [0..1] */
  semantic: number;
  /** Weight applied to normalized token-level keyword relevance [0..1] */
  keyword: number;
  /** Maximum additive boost granted when an exact keyword / phrase / code / alias matches */
  exactBoostCap: number;
  /** Minimum cosine similarity required for a purely semantic hit (without keyword match) */
  minSemanticThreshold: number;
}

export const DEFAULT_HYBRID_WEIGHTS: HybridRankingWeights = {
  semantic: 0.58,
  keyword: 0.42,
  exactBoostCap: 0.55,
  minSemanticThreshold: 0.44,
};

export interface VideoSearchDocument {
  videoId: string;
  text: string;
  hash: string;
}

export interface KeywordMatchBreakdown {
  /** Normalized token-level keyword relevance in [0..1] */
  keywordScore: number;
  /** Additive boost in [0..exactBoostCap] when exact query / accession code / title / person / tag matches */
  exactBoost: number;
  /** True if the query matched an exact phrase, title, accession code, person/alias, region, or tag */
  exactMatch: boolean;
  /** Concise Indonesian labels of matched facets */
  matchedFacets: string[];
}

export interface RankHybridOptions {
  /** Map of videoId -> semantic similarity score in [0..1] (e.g. from embedding vector cosine similarity) */
  semanticScoresByVideoId?: Map<string, number>;
  /** Known people registry so alias names also receive exact keyword matches */
  people?: PersonProfile[];
  /** Channel list so channel names are searchable */
  channels?: Channel[];
  /** Optional custom ranking weights */
  weights?: Partial<HybridRankingWeights>;
}

/**
 * Simple deterministic 32-bit FNV-1a hex hash used to detect when a video's searchable
 * document has changed and requires re-embedding.
 */
function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function normalizeForMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function tokenizeQuery(cleanedLower: string): string[] {
  return Array.from(
    new Set(
      cleanedLower
        .split(/[\s,.;:!?/()\-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeWord(haystackLower: string, needleLower: string): boolean {
  if (!needleLower) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(needleLower)}($|[^a-z0-9])`);
  return pattern.test(haystackLower);
}

function collectPeopleTermsForVideo(video: VideoItem, people?: PersonProfile[]): string[] {
  const names = new Set<string>();
  const peopleById = new Map<string, PersonProfile>();
  if (people) {
    for (const p of people) peopleById.set(p.id, p);
  }

  for (const face of video.faces) {
    if (face.personName) names.add(face.personName.trim());
    if (face.personId) {
      const profile = peopleById.get(face.personId);
      if (profile) {
        names.add(profile.name.trim());
        for (const alias of profile.aliases ?? []) {
          if (alias.trim()) names.add(alias.trim());
        }
      }
    }
  }
  return Array.from(names).filter(Boolean);
}

/**
 * Builds a rich, natural archival document representing a video for embedding generation.
 */
export function buildVideoSearchDocument(
  video: VideoItem,
  options?: { channelName?: string; people?: PersonProfile[] }
): VideoSearchDocument {
  const categories = Array.from(
    new Set([...video.metadata.aiCategories, ...video.metadata.communityCategories])
  );
  const peopleTerms = collectPeopleTermsForVideo(video, options?.people);
  const chapters = video.timestamps.map((t) =>
    t.description ? `${t.title} (${t.description})` : t.title
  );

  const lines = [
    `Judul: ${video.title}`,
    `Kode Arsip: ${video.accessionCode}`,
    options?.channelName ? `Kanal: ${options.channelName}` : '',
    `Wilayah: ${video.metadata.region}, ${video.metadata.province}`,
    `Tahun Kejadian: ${video.metadata.eventYear}`,
    `Deskripsi: ${video.description}`,
    categories.length > 0 ? `Kategori: ${categories.join(', ')}` : '',
    video.metadata.sceneDetails.length > 0
      ? `Rincian Adegan: ${video.metadata.sceneDetails.join(', ')}`
      : '',
    video.metadata.environment.length > 0
      ? `Lingkungan: ${video.metadata.environment.join(', ')}`
      : '',
    video.metadata.clothingColors.length > 0
      ? `Warna & Busana: ${video.metadata.clothingColors.join(', ')}`
      : '',
    peopleTerms.length > 0 ? `Tokoh & Alias: ${peopleTerms.join(', ')}` : '',
    chapters.length > 0 ? `Tahapan Video: ${chapters.join('; ')}` : '',
  ].filter(Boolean);

  const text = lines.join('\n');
  return {
    videoId: video.id,
    text,
    hash: hashString(text),
  };
}

/**
 * Computes cosine similarity between two numeric embedding vectors in [-1, 1].
 */
export function cosineSimilarity(vecA: readonly number[], vecB: readonly number[]): number {
  if (!vecA.length || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Evaluates both exact phrase/field matches (which grant a ranking boost) and multi-facet
 * token matches across all archival metadata fields.
 */
export function computeKeywordMatch(
  video: VideoItem,
  query: string,
  options?: {
    people?: PersonProfile[];
    channelName?: string;
    exactBoostCap?: number;
  }
): KeywordMatchBreakdown {
  const cleaned = normalizeForMatch(query);
  if (!cleaned) {
    return { keywordScore: 0, exactBoost: 0, exactMatch: false, matchedFacets: [] };
  }

  const exactBoostCap = options?.exactBoostCap ?? DEFAULT_HYBRID_WEIGHTS.exactBoostCap;
  const tokens = tokenizeQuery(cleaned);
  const matchedFacets = new Set<string>();

  const titleLower = normalizeForMatch(video.title);
  const descLower = normalizeForMatch(video.description);
  const accessionLower = normalizeForMatch(video.accessionCode);
  const regionLower = normalizeForMatch(video.metadata.region);
  const provinceLower = normalizeForMatch(video.metadata.province);
  const channelLower = normalizeForMatch(options?.channelName ?? '');
  const yearStr = String(video.metadata.eventYear);

  const peopleTerms = collectPeopleTermsForVideo(video, options?.people);
  const allCategories = Array.from(
    new Set([...video.metadata.aiCategories, ...video.metadata.communityCategories])
  );
  const chapterTexts = video.timestamps.map((t) => `${t.title} ${t.description ?? ''}`.trim());

  let exactBoost = 0;
  let exactMatch = false;

  // 1. Exact full-query / accession code / field matches provide a decisive ranking boost
  if (accessionLower === cleaned || (cleaned.length >= 4 && accessionLower.includes(cleaned))) {
    exactBoost = Math.max(exactBoost, 0.55);
    exactMatch = true;
    matchedFacets.add(`Kode Arsip: ${video.accessionCode}`);
  }

  if (titleLower === cleaned) {
    exactBoost = Math.max(exactBoost, 0.52);
    exactMatch = true;
    matchedFacets.add('Judul Persis');
  } else if (cleaned.length >= 3 && hasWholeWord(titleLower, cleaned)) {
    exactBoost = Math.max(exactBoost, 0.42);
    exactMatch = true;
    matchedFacets.add('Judul');
  } else if (cleaned.length >= 4 && titleLower.includes(cleaned)) {
    exactBoost = Math.max(exactBoost, 0.34);
    exactMatch = true;
    matchedFacets.add('Judul');
  }

  for (const personTerm of peopleTerms) {
    const pLower = normalizeForMatch(personTerm);
    if (pLower === cleaned || (cleaned.length >= 3 && hasWholeWord(pLower, cleaned))) {
      exactBoost = Math.max(exactBoost, 0.46);
      exactMatch = true;
      matchedFacets.add(`Tokoh: ${personTerm}`);
      break;
    }
  }

  if (
    regionLower === cleaned ||
    provinceLower === cleaned ||
    (cleaned.length >= 4 && (hasWholeWord(regionLower, cleaned) || hasWholeWord(provinceLower, cleaned)))
  ) {
    exactBoost = Math.max(exactBoost, 0.38);
    exactMatch = true;
    matchedFacets.add(`Wilayah: ${video.metadata.region}`);
  }

  if (yearStr === cleaned) {
    exactBoost = Math.max(exactBoost, 0.36);
    exactMatch = true;
    matchedFacets.add(`Tahun: ${video.metadata.eventYear}`);
  }

  if (channelLower && (channelLower === cleaned || (cleaned.length >= 4 && hasWholeWord(channelLower, cleaned)))) {
    exactBoost = Math.max(exactBoost, 0.34);
    exactMatch = true;
    matchedFacets.add(`Kanal: ${options?.channelName}`);
  }

  const checkExactTagList = (items: string[], facetLabel: string, boostAmount: number) => {
    for (const item of items) {
      const lower = normalizeForMatch(item);
      if (lower === cleaned || (cleaned.length >= 4 && hasWholeWord(lower, cleaned))) {
        exactBoost = Math.max(exactBoost, boostAmount);
        exactMatch = true;
        matchedFacets.add(`${facetLabel}: ${item}`);
        return;
      }
    }
  };

  checkExactTagList(video.metadata.sceneDetails, 'Adegan', 0.34);
  checkExactTagList(video.metadata.environment, 'Lingkungan', 0.32);
  checkExactTagList(video.metadata.clothingColors, 'Pakaian', 0.34);
  checkExactTagList(allCategories, 'Kategori', 0.32);

  if (cleaned.length >= 4 && hasWholeWord(descLower, cleaned)) {
    exactBoost = Math.max(exactBoost, 0.24);
    exactMatch = true;
    matchedFacets.add('Deskripsi');
  }

  // 2. Multi-facet token relevance across all archival fields
  let rawTokenPoints = 0;
  let matchedTokenCount = 0;

  for (const token of tokens) {
    let tokenBest = 0;

    if (accessionLower.includes(token)) {
      tokenBest = Math.max(tokenBest, 6.0);
      matchedFacets.add(`Kode Arsip: ${video.accessionCode}`);
    }
    if (hasWholeWord(titleLower, token)) {
      tokenBest = Math.max(tokenBest, 5.4);
      matchedFacets.add('Judul');
    } else if (titleLower.includes(token)) {
      tokenBest = Math.max(tokenBest, 4.0);
      matchedFacets.add('Judul');
    }

    for (const personTerm of peopleTerms) {
      const pLower = normalizeForMatch(personTerm);
      if (hasWholeWord(pLower, token)) {
        tokenBest = Math.max(tokenBest, 5.2);
        matchedFacets.add(`Tokoh: ${personTerm}`);
      } else if (pLower.includes(token)) {
        tokenBest = Math.max(tokenBest, 3.8);
        matchedFacets.add(`Tokoh: ${personTerm}`);
      }
    }

    if (hasWholeWord(`${regionLower} ${provinceLower}`, token)) {
      tokenBest = Math.max(tokenBest, 4.8);
      matchedFacets.add(`Wilayah: ${video.metadata.region}`);
    } else if (`${regionLower} ${provinceLower}`.includes(token)) {
      tokenBest = Math.max(tokenBest, 3.4);
      matchedFacets.add(`Wilayah: ${video.metadata.region}`);
    }

    if (
      yearStr === token ||
      (token.length >= 3 && yearStr.includes(token)) ||
      (token.endsWith('an') && token.length >= 5 && yearStr.startsWith(token.slice(0, 3)))
    ) {
      tokenBest = Math.max(tokenBest, 4.2);
      matchedFacets.add(`Tahun: ${video.metadata.eventYear}`);
    }

    const scoreList = (items: string[], facetName: string, exactWeight: number, subWeight: number) => {
      for (const item of items) {
        const lower = normalizeForMatch(item);
        if (hasWholeWord(lower, token)) {
          tokenBest = Math.max(tokenBest, exactWeight);
          matchedFacets.add(`${facetName}: ${item}`);
        } else if (lower.includes(token)) {
          tokenBest = Math.max(tokenBest, subWeight);
          matchedFacets.add(`${facetName}: ${item}`);
        }
      }
    };

    scoreList(video.metadata.sceneDetails, 'Adegan', 4.5, 3.2);
    scoreList(video.metadata.environment, 'Lingkungan', 4.2, 3.0);
    scoreList(video.metadata.clothingColors, 'Pakaian', 4.4, 3.2);
    scoreList(allCategories, 'Kategori', 3.8, 2.8);
    scoreList(chapterTexts, 'Penanda Waktu', 3.2, 2.2);

    if (channelLower && channelLower.includes(token)) {
      tokenBest = Math.max(tokenBest, 3.4);
      matchedFacets.add(`Kanal: ${options?.channelName}`);
    }

    if (hasWholeWord(descLower, token)) {
      tokenBest = Math.max(tokenBest, 2.8);
      matchedFacets.add('Deskripsi');
    } else if (descLower.includes(token)) {
      tokenBest = Math.max(tokenBest, 2.0);
      matchedFacets.add('Deskripsi');
    }

    if (tokenBest > 0) {
      matchedTokenCount += 1;
      rawTokenPoints += tokenBest;
    }
  }

  // Coverage ratio rewards matching ALL query terms together, not just 1 common word
  const coverage = tokens.length > 0 ? matchedTokenCount / tokens.length : 0;
  const maxPossiblePerToken = 5.4;
  const avgTokenStrength =
    tokens.length > 0 ? Math.min(1, rawTokenPoints / (tokens.length * maxPossiblePerToken)) : 0;
  const keywordScore = Number(
    Math.min(1, avgTokenStrength * 0.72 + coverage * 0.28).toFixed(4)
  );

  // Full multi-word token coverage also earns a modest exact-coverage boost
  if (tokens.length >= 2 && matchedTokenCount === tokens.length && exactBoost < 0.22) {
    exactBoost = Math.max(exactBoost, 0.22);
    exactMatch = true;
  }

  return {
    keywordScore,
    exactBoost: Number(Math.min(exactBoostCap, exactBoost).toFixed(4)),
    exactMatch,
    matchedFacets: Array.from(matchedFacets).slice(0, 4),
  };
}

/**
 * Combines semantic embedding vector similarity and keyword matching using a weighted
 * ranking system where exact keyword matches provide a clear boost to semantically relevant results.
 */
export function rankHybridSearchResults(
  videos: VideoItem[],
  query: string,
  options?: RankHybridOptions
): SemanticSearchHit[] {
  const cleaned = normalizeForMatch(query);
  if (!cleaned) return [];

  const weights: HybridRankingWeights = {
    ...DEFAULT_HYBRID_WEIGHTS,
    ...(options?.weights ?? {}),
  };

  const semanticMap = options?.semanticScoresByVideoId;
  const hasSemanticVectors = Boolean(semanticMap && semanticMap.size > 0);
  const channelNameMap = new Map<string, string>();
  for (const ch of options?.channels ?? []) {
    channelNameMap.set(ch.id, ch.name);
  }

  const hits: SemanticSearchHit[] = [];

  for (const video of videos) {
    const kw = computeKeywordMatch(video, cleaned, {
      people: options?.people,
      channelName: channelNameMap.get(video.channelId),
      exactBoostCap: weights.exactBoostCap,
    });

    const rawSem = hasSemanticVectors ? semanticMap?.get(video.id) ?? 0 : 0;
    const semanticScore = Number(Math.max(0, Math.min(1, rawSem)).toFixed(4));

    const hasKeywordHit = kw.keywordScore > 0 || kw.exactBoost > 0;
    const hasSemanticHit = hasSemanticVectors && semanticScore >= weights.minSemanticThreshold;

    if (!hasKeywordHit && !hasSemanticHit) continue;

    const combinedScore = hasSemanticVectors
      ? semanticScore * weights.semantic + kw.keywordScore * weights.keyword + kw.exactBoost
      : kw.keywordScore + kw.exactBoost;

    let matchType: 'hybrid' | 'exact' | 'semantic';
    if (hasSemanticHit && hasKeywordHit) {
      matchType = 'hybrid';
    } else if (hasKeywordHit) {
      matchType = 'exact';
    } else {
      matchType = 'semantic';
    }

    const facets =
      kw.matchedFacets.length > 0
        ? kw.matchedFacets
        : [
            video.metadata.aiCategories[0] ?? 'Konteks Semantik',
            `Wilayah: ${video.metadata.region}`,
          ].slice(0, 2);

    let reason: string;
    if (matchType === 'hybrid' && kw.exactMatch) {
      reason = `Kecocokan persis & semantik · ${facets.slice(0, 2).join(', ')}`;
    } else if (matchType === 'hybrid') {
      reason = `Relevan secara semantik & kata kunci · ${facets.slice(0, 2).join(', ')}`;
    } else if (matchType === 'exact') {
      reason = kw.exactMatch
        ? `Kecocokan persis · ${facets.slice(0, 2).join(', ')}`
        : `Cocok pada ${facets.slice(0, 3).join(', ')}`;
    } else {
      const simPct = Math.round(semanticScore * 100);
      reason = `Relevan secara semantik (${simPct}%) · ${facets.slice(0, 2).join(', ')}`;
    }

    hits.push({
      videoId: video.id,
      score: Number(combinedScore.toFixed(4)),
      reason,
      matchedFacets: facets,
      matchType,
      semanticScore: hasSemanticVectors ? semanticScore : undefined,
      keywordScore: kw.keywordScore,
      exactBoost: kw.exactBoost,
    });
  }

  return hits.sort((a, b) => b.score - a.score);
}
