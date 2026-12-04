import { describe, expect, it } from 'vitest';
import { createSeedArchiveState } from '../data/seedData';
import {
  buildVideoSearchDocument,
  computeKeywordMatch,
  cosineSimilarity,
  rankHybridSearchResults,
} from './hybridSearch';

describe('Unified Hybrid Search (Embedding Vectors + Exact Keyword Boost)', () => {
  it('computes accurate cosine similarity across vector pairs', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
    expect(cosineSimilarity([2, 2], [4, 4])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 2], [1])).toBe(0);
  });

  it('builds rich archival search documents whose hash updates when metadata changes', () => {
    const seed = createSeedArchiveState();
    const video = seed.videos[0];
    const doc1 = buildVideoSearchDocument(video, {
      channelName: seed.channels[0].name,
      people: seed.people,
    });
    expect(doc1.text).toContain(video.title);
    expect(doc1.text).toContain(video.accessionCode);
    expect(doc1.text).toContain(video.metadata.region);

    const modified = {
      ...video,
      metadata: {
        ...video.metadata,
        sceneDetails: [...video.metadata.sceneDetails, 'penerangan obor malam'],
      },
    };
    const doc2 = buildVideoSearchDocument(modified, {
      channelName: seed.channels[0].name,
      people: seed.people,
    });
    expect(doc2.hash).not.toBe(doc1.hash);
  });

  it('boosts a semantically relevant video with an exact keyword match above a purely semantic match', () => {
    const seed = createSeedArchiveState();
    const gamelanVideo = seed.videos.find((v) => v.id === 'vid-gamelan-1984')!;
    const tenunVideo = seed.videos.find((v) => v.id === 'vid-tenun-1996')!;

    // Suppose tenunVideo has slightly higher raw semantic similarity than gamelanVideo,
    // but the query contains exact keyword "Kotagede" matching gamelanVideo.
    const semanticScores = new Map<string, number>([
      [tenunVideo.id, 0.84],
      [gamelanVideo.id, 0.78],
    ]);

    const hits = rankHybridSearchResults([tenunVideo, gamelanVideo], 'Kotagede', {
      semanticScoresByVideoId: semanticScores,
      people: seed.people,
      channels: seed.channels,
    });

    expect(hits).toHaveLength(2);
    expect(hits[0].videoId).toBe(gamelanVideo.id);
    expect(hits[0].matchType).toBe('hybrid');
    expect((hits[0].exactBoost ?? 0)).toBeGreaterThan(0);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);

    // The purely semantic match is still preserved in the single unified list
    expect(hits[1].videoId).toBe(tenunVideo.id);
    expect(hits[1].matchType).toBe('semantic');
  });

  it('surfaces purely semantic matches from embedding vectors even with zero keyword overlap', () => {
    const seed = createSeedArchiveState();
    const phinisiVideo = seed.videos.find((v) => v.id === 'vid-phinisi-2011')!;

    const semanticScores = new Map<string, number>([[phinisiVideo.id, 0.82]]);
    // Abstract conceptual query with no literal keywords in phinisi metadata
    const hits = rankHybridSearchResults([phinisiVideo], 'arsitektur kapal layar maritim tradisional', {
      semanticScoresByVideoId: semanticScores,
      people: seed.people,
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].videoId).toBe(phinisiVideo.id);
    expect(hits[0].semanticScore).toBeCloseTo(0.82, 2);
    expect(hits[0].reason).toMatch(/semantik/i);
  });

  it('grants strong exact boosts for accession codes and person aliases', () => {
    const seed = createSeedArchiveState();
    const gamelanVideo = seed.videos.find((v) => v.id === 'vid-gamelan-1984')!;

    const codeMatch = computeKeywordMatch(gamelanVideo, gamelanVideo.accessionCode, {
      people: seed.people,
    });
    expect(codeMatch.exactMatch).toBe(true);
    expect(codeMatch.exactBoost).toBeGreaterThanOrEqual(0.5);

    const sastro = seed.people.find((p) => p.id === 'person-sastro')!;
    const alias = sastro.aliases?.[0];
    expect(alias).toBeTruthy();
    const aliasMatch = computeKeywordMatch(gamelanVideo, alias!, {
      people: seed.people,
    });
    expect(aliasMatch.exactMatch).toBe(true);
    expect(aliasMatch.exactBoost).toBeGreaterThanOrEqual(0.4);
  });
});
