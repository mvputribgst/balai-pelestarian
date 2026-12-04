import { describe, expect, it } from 'vitest';
import {
  buildTimestampTemplates,
  draftTimestampsFromTemplates,
  learnFromFaceLabel,
  localSemanticSearch,
  rankRelatedVideos,
  rankVideos,
  suggestFaceMatches,
} from './recommendation';
import type { PersonProfile, UserInteractionState, VideoItem } from '../types/archive';

const sampleVideos: VideoItem[] = [
  {
    id: 'v-1',
    accessionCode: 'BP-1984-01',
    title: 'Gamelan Sekaten di Pendopo Keraton',
    description: 'Dokumentasi karawitan Jawa menggunakan beskap hitam.',
    channelId: 'ch-yogya',
    thumbnailUrl: '/src/assets/images/test1.jpg',
    durationSec: 1200,
    avgWatchSec: 980,
    views: 5200,
    recentMomentum: 40,
    likes: 420,
    dislikes: 3,
    uploadedAt: '2026-10-01T10:00:00Z',
    metadata: {
      region: 'Yogyakarta',
      province: 'DI Yogyakarta',
      eventYear: 1984,
      sceneDetails: ['permainan gamelan', 'latihan karawitan'],
      environment: ['pendopo kayu jati'],
      clothingColors: ['beskap hitam', 'batik sogan cokelat'],
      aiCategories: ['Musik Tradisional', 'Keraton'],
      communityCategories: ['Karawitan'],
    },
    faces: [
      {
        id: 'f-1',
        personId: 'p-1',
        personName: 'Ki Sastro Wijoyo',
        traitSignature: ['blangkon-yogya', 'beskap-hitam', 'penabuh-saron'],
        box: { x: 20, y: 40, width: 14, height: 22 },
        firstSeenSec: 12,
        confidence: 0.91,
        verifiedByCommunity: true,
        labelCount: 4,
      },
    ],
    timestamps: [
      { id: 't-1', timeSec: 0, title: 'Pembukaan Gendhing', stageType: 'pembukaan', source: 'manual' },
      { id: 't-2', timeSec: 420, title: 'Tabuhan Inti', stageType: 'inti', source: 'manual' },
      { id: 't-3', timeSec: 1020, title: 'Suwuk Penutup', stageType: 'penutup', source: 'manual' },
    ],
    comments: [],
  },
  {
    id: 'v-2',
    accessionCode: 'BP-1996-02',
    title: 'Tenun Ikat Alam Sumba Timur',
    description: 'Pewarnaan benang indigo dan tenun ikat di halaman batu.',
    channelId: 'ch-ntt',
    thumbnailUrl: '/src/assets/images/test2.jpg',
    durationSec: 2400,
    avgWatchSec: 1650,
    views: 14000,
    recentMomentum: 95,
    likes: 1120,
    dislikes: 8,
    uploadedAt: '2026-11-28T10:00:00Z',
    metadata: {
      region: 'Sumba Timur',
      province: 'Nusa Tenggara Timur',
      eventYear: 1996,
      sceneDetails: ['menenun kain ikat', 'pewarnaan alami'],
      environment: ['halaman batu', 'rumah adat'],
      clothingColors: ['kain indigo biru tua', 'motif cokelat karat'],
      aiCategories: ['Kriya Tekstil', 'Etnografi'],
      communityCategories: ['Tenun Ikat'],
    },
    faces: [],
    timestamps: [
      { id: 't-4', timeSec: 0, title: 'Persiapan Benang', stageType: 'pembukaan', source: 'manual' },
      { id: 't-5', timeSec: 900, title: 'Proses Tenun', stageType: 'inti', source: 'manual' },
    ],
    comments: [],
  },
  {
    id: 'v-3',
    accessionCode: 'BP-1987-03',
    title: 'Karawitan Malam di Pendopo Lama',
    description: 'Latihan gamelan klasik bersama penabuh senior di Yogyakarta.',
    channelId: 'ch-yogya',
    thumbnailUrl: '/src/assets/images/test3.jpg',
    durationSec: 600,
    avgWatchSec: 420,
    views: 800,
    recentMomentum: 15,
    likes: 65,
    dislikes: 1,
    uploadedAt: '2026-11-15T10:00:00Z',
    metadata: {
      region: 'Yogyakarta',
      province: 'DI Yogyakarta',
      eventYear: 1987,
      sceneDetails: ['permainan gamelan'],
      environment: ['pendopo kayu jati'],
      clothingColors: ['beskap hitam'],
      aiCategories: ['Musik Tradisional'],
      communityCategories: [],
    },
    faces: [
      {
        id: 'f-2',
        personId: null,
        personName: null,
        traitSignature: ['blangkon-yogya', 'beskap-hitam', 'penabuh-saron'],
        box: { x: 30, y: 35, width: 12, height: 20 },
        firstSeenSec: 25,
        confidence: 0.65,
        verifiedByCommunity: false,
        labelCount: 0,
      },
    ],
    timestamps: [],
    comments: [],
  },
];

const emptyInteractions: UserInteractionState = {
  reactions: {},
  followedChannelIds: [],
  watchHistorySec: {},
  savedVideoIds: [],
};

describe('rankVideos & rankRelatedVideos', () => {
  it('orders correctly across all standard feed sorting modes', () => {
    expect(rankVideos(sampleVideos, 'populer', emptyInteractions)[0].video.id).toBe('v-2');
    expect(rankVideos(sampleVideos, 'tren', emptyInteractions)[0].video.id).toBe('v-2');

    const byLongest = rankVideos(sampleVideos, 'terpanjang', emptyInteractions);
    expect(byLongest[0].video.id).toBe('v-2');
    expect(byLongest[2].video.id).toBe('v-3');

    expect(rankVideos(sampleVideos, 'durasi-tonton', emptyInteractions)[0].video.id).toBe('v-2');

    const byNewest = rankVideos(sampleVideos, 'terbaru', emptyInteractions);
    expect(byNewest[0].video.id).toBe('v-2');
    expect(byNewest[1].video.id).toBe('v-3');
  });

  it('boosts liked/followed categories and demotes disliked videos in Untuk Anda mode', () => {
    const interactions: UserInteractionState = {
      reactions: { 'v-1': 'like', 'v-2': 'dislike' },
      followedChannelIds: ['ch-yogya'],
      watchHistorySec: { 'v-1': 1100 },
      savedVideoIds: ['v-1'],
    };

    const ranked = rankVideos(sampleVideos, 'untuk-anda', interactions);
    expect(ranked[0].video.id).toBe('v-1');
    expect(ranked[1].video.id).toBe('v-3');
    expect(ranked[2].video.id).toBe('v-2');
  });

  it('ranks related videos excluding the current video and prefers same region/category', () => {
    const related = rankRelatedVideos(sampleVideos[0], sampleVideos, emptyInteractions);
    expect(related.every((r) => r.video.id !== 'v-1')).toBe(true);
    expect(related[0].video.id).toBe('v-3');
  });

  it('handles empty catalogs gracefully', () => {
    expect(rankVideos([], 'untuk-anda', emptyInteractions)).toEqual([]);
    expect(rankRelatedVideos(sampleVideos[0], [], emptyInteractions)).toEqual([]);
  });
});

describe('legacy face matching & timestamp template learning', () => {
  it('improves face match confidence as community labels grow', () => {
    const initialPeople: PersonProfile[] = [
      {
        id: 'p-1',
        name: 'Ki Sastro Wijoyo',
        role: 'Empu Karawitan',
        region: 'Yogyakarta',
        knownTraits: ['blangkon-yogya', 'beskap-hitam'],
        sampleCount: 1,
        accuracyScore: 0.76,
      },
    ];

    const unknownFace = sampleVideos[2].faces[0];
    const before = suggestFaceMatches(unknownFace, initialPeople, 'Yogyakarta');
    expect(before.length).toBeGreaterThan(0);

    const { updatedPeople } = learnFromFaceLabel(
      initialPeople,
      unknownFace,
      'Ki Sastro Wijoyo',
      'Empu Karawitan',
      'Yogyakarta'
    );
    const after = suggestFaceMatches(unknownFace, updatedPeople, 'Yogyakarta');

    expect(updatedPeople[0].sampleCount).toBe(2);
    expect(after[0].confidence).toBeGreaterThan(before[0].confidence);
  });

  it('extracts manual timestamp templates and drafts ordered chapters within duration', () => {
    const templates = buildTimestampTemplates(sampleVideos);
    const musikTemplate = templates.find((t) => t.category === 'Musik Tradisional');
    expect(musikTemplate).toBeDefined();
    expect(musikTemplate!.stages).toHaveLength(3);

    const draft = draftTimestampsFromTemplates(sampleVideos[2], templates);
    expect(draft).toHaveLength(3);
    expect(draft[0].source).toBe('ai-learned');
    expect(draft[1].timeSec).toBeGreaterThan(draft[0].timeSec);
    expect(draft.every((ch) => ch.timeSec >= 0 && ch.timeSec < sampleVideos[2].durationSec)).toBe(true);
  });
});

describe('localSemanticSearch', () => {
  it('matches scene details, clothing colors, year, and region', () => {
    const hits = localSemanticSearch(sampleVideos, 'beskap hitam di pendopo Yogyakarta 1984');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].videoId).toBe('v-1');

    const textileHits = localSemanticSearch(sampleVideos, 'benang indigo halaman batu Sumba');
    expect(textileHits[0].videoId).toBe('v-2');
  });

  it('returns empty array for blank or unmatched queries', () => {
    expect(localSemanticSearch(sampleVideos, '   ')).toEqual([]);
    expect(localSemanticSearch(sampleVideos, 'pesawat luar angkasa mars')).toEqual([]);
  });
});
