import { describe, expect, it } from 'vitest';
import {
  EMBEDDING_DIM,
  computeBoxIoU,
  computeModelMetrics,
  cosineSimilarity,
  deriveEmbeddingFromTraits,
  evaluateFaceRecognitionModel,
  inferUnlabeledFacesAcrossArchive,
  normalizeVector,
  normalizeVisionBox,
  predictFaceIdentities,
  rejectFaceSuggestion,
  retrainArchiveFaceModel,
  trainFaceRecognitionFromLabel,
} from './faceTraining';
import { createSeedArchiveState } from '../data/seedData';

describe('faceTraining vector geometry & invariants', () => {
  it('maintains unit L2 norm and [0, 1] symmetric cosine similarity', () => {
    const vecA = deriveEmbeddingFromTraits(['blangkon-yogya', 'beskap-hitam', 'penabuh-saron'], 'Yogyakarta');
    const vecB = deriveEmbeddingFromTraits(['blangkon-yogya', 'beskap-hitam', 'penabuh-saron'], 'Yogyakarta');
    const vecC = deriveEmbeddingFromTraits(['sarung-gelap', 'kapak-kayu', 'tukang-perahu'], 'Bulukumba');

    expect(vecA).toHaveLength(EMBEDDING_DIM);
    const normA = Math.sqrt(vecA.reduce((s, v) => s + v * v, 0));
    expect(normA).toBeCloseTo(1, 3);

    expect(cosineSimilarity(vecA, vecB)).toBeGreaterThanOrEqual(0.99);
    expect(cosineSimilarity(vecA, vecC)).toBeLessThan(cosineSimilarity(vecA, vecB));
    expect(cosineSimilarity(vecA, vecC)).toBeCloseTo(cosineSimilarity(vecC, vecA), 4);
    expect(cosineSimilarity(vecA, vecC)).toBeGreaterThanOrEqual(0);
    expect(cosineSimilarity(vecA, vecC)).toBeLessThanOrEqual(1);
  });

  it('handles zero vectors safely without NaN', () => {
    const normalized = normalizeVector(new Array(EMBEDDING_DIM).fill(0));
    expect(normalized).toHaveLength(EMBEDDING_DIM);
    expect(normalized.every((v) => Number.isFinite(v))).toBe(true);
    expect(cosineSimilarity([], [])).toBe(0);
  });
});

describe('faceTraining online learning, corrections & negative feedback', () => {
  it('updates prototype, increases samples, and increments model version on labeling', () => {
    const seed = createSeedArchiveState();
    const initialInference = inferUnlabeledFacesAcrossArchive(seed.videos, seed.people);

    const result = trainFaceRecognitionFromLabel({
      videos: initialInference.updatedVideos,
      people: seed.people,
      faceModel: seed.faceModel,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-2',
      personName: 'Pak Harjono',
      role: 'Penabuh Demung',
      additionalTraits: ['kacamata-tipis', 'blangkon-yogya'],
    });

    expect(result.targetPerson.name).toBe('Pak Harjono');
    expect(result.targetPerson.sampleCount).toBe(1);
    expect(result.event.action).toBe('new_label');
    expect(result.faceModel.version).toBe(2);

    const second = trainFaceRecognitionFromLabel({
      videos: result.videos,
      people: result.people,
      faceModel: result.faceModel,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-3',
      personName: 'Ki Sastro Wijoyo',
      role: 'Empu Karawitan',
    });

    const sastroBefore = seed.people.find((p) => p.id === 'person-sastro')!;
    const sastroAfter = second.people.find((p) => p.id === 'person-sastro')!;
    expect(sastroAfter.sampleCount).toBe(sastroBefore.sampleCount + 1);
    expect(sastroAfter.accuracyScore).toBeGreaterThanOrEqual(sastroBefore.accuracyScore);
    expect(second.faceModel.version).toBe(3);
    expect(second.faceModel.history).toHaveLength(2);
  });

  it('applies hard-negative correction when user overrides a wrong prediction', () => {
    const seed = createSeedArchiveState();
    const { updatedVideos } = inferUnlabeledFacesAcrossArchive(seed.videos, seed.people);
    const face = updatedVideos[0].faces.find((f) => f.id === 'face-gam-2')!;
    const predictedName = face.suggestedPersonName;
    expect(predictedName).toBeTruthy();

    const corrected = trainFaceRecognitionFromLabel({
      videos: updatedVideos,
      people: seed.people,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-2',
      personName: 'Ki Hadi Darmono',
      role: 'Dalang Wayang',
      additionalTraits: ['kacamata-tebal'],
    });

    expect(corrected.event.action).toBe('correct');
    expect(corrected.event.previousPrediction).toBe(predictedName);
    const updatedFace = corrected.updatedVideo.faces.find((f) => f.id === 'face-gam-2')!;
    expect(updatedFace.personName).toBe('Ki Hadi Darmono');
    expect(updatedFace.verifiedByCommunity).toBe(true);
  });

  it('rejects a suggested identity, excludes it idempotently, and logs negative feedback', () => {
    const seed = createSeedArchiveState();
    const { updatedVideos } = inferUnlabeledFacesAcrossArchive(seed.videos, seed.people);
    const targetFace = updatedVideos[0].faces.find((f) => f.id === 'face-gam-2')!;
    expect(targetFace.suggestedPersonId).toBeTruthy();

    const rejectedId = targetFace.suggestedPersonId!;
    const res = rejectFaceSuggestion({
      videos: updatedVideos,
      people: seed.people,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-2',
      rejectedPersonId: rejectedId,
    });

    const updatedFace = res.updatedVideo.faces.find((f) => f.id === 'face-gam-2')!;
    expect(updatedFace.rejectedPersonIds).toContain(rejectedId);
    expect(updatedFace.suggestedPersonId).not.toBe(rejectedId);
    expect(res.event.action).toBe('reject_suggestion');

    // Second rejection of the same person should not duplicate rejectedPersonIds
    const res2 = rejectFaceSuggestion({
      videos: res.videos,
      people: res.people,
      faceModel: res.faceModel,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-2',
      rejectedPersonId: rejectedId,
    });
    const updatedFace2 = res2.updatedVideo.faces.find((f) => f.id === 'face-gam-2')!;
    expect(updatedFace2.rejectedPersonIds?.filter((id) => id === rejectedId)).toHaveLength(1);
  });

  it('propagates newly learned identity across other videos via re-inference', () => {
    const seed = createSeedArchiveState();
    const cloneVideo = {
      ...seed.videos[0],
      id: 'vid-gamelan-1986',
      title: 'Latihan Karawitan Malam 1986',
      faces: [
        {
          id: 'face-new-unlabeled',
          personId: null,
          personName: null,
          traitSignature: ['blangkon-yogya', 'beskap-hitam', 'penabuh-demung', 'kacamata-tipis'],
          box: { x: 40, y: 35, width: 12, height: 20 },
          firstSeenSec: 30,
          confidence: 0.45,
          verifiedByCommunity: false,
          labelCount: 0,
        },
      ],
    };

    const trained = trainFaceRecognitionFromLabel({
      videos: [...seed.videos, cloneVideo],
      people: seed.people,
      videoId: 'vid-gamelan-1984',
      faceId: 'face-gam-2',
      personName: 'Pak Harjono',
      role: 'Penabuh Demung',
      additionalTraits: ['kacamata-tipis'],
    });

    const otherVideo = trained.videos.find((v) => v.id === 'vid-gamelan-1986')!;
    const inferredFace = otherVideo.faces[0];
    const predictions = predictFaceIdentities(inferredFace, trained.people, 'Yogyakarta');

    expect(predictions.length).toBeGreaterThan(0);
    expect(inferredFace.suggestedPersonName).toBe('Pak Harjono');
    expect(inferredFace.confidence).toBeGreaterThanOrEqual(0.65);
  });

  it('remains numerically stable across 25 sequential training updates and batch retrain', () => {
    const seed = createSeedArchiveState();
    let videos = seed.videos;
    let people = seed.people;
    let faceModel = seed.faceModel;

    for (let i = 0; i < 25; i++) {
      const step = trainFaceRecognitionFromLabel({
        videos,
        people,
        faceModel,
        videoId: 'vid-gamelan-1984',
        faceId: 'face-gam-2',
        personName: i % 2 === 0 ? 'Ki Sastro Wijoyo' : 'Pak Harjono',
        role: 'Pengrawit',
        additionalTraits: [`ciri-${i % 4}`],
      });
      videos = step.videos;
      people = step.people;
      faceModel = step.faceModel;
    }

    for (const p of people) {
      expect(p.accuracyScore).toBeGreaterThanOrEqual(0);
      expect(p.accuracyScore).toBeLessThanOrEqual(0.99);
      if (p.prototypeVector) {
        const norm = Math.sqrt(p.prototypeVector.reduce((s, v) => s + v * v, 0));
        expect(norm).toBeCloseTo(1, 2);
      }
    }

    const retrained = retrainArchiveFaceModel(videos, people, faceModel);
    expect(retrained.event.action).toBe('batch_retrain');
    expect(retrained.faceModel.estimatedAccuracy).toBeGreaterThanOrEqual(0.75);
    expect(retrained.faceModel.estimatedAccuracy).toBeLessThanOrEqual(0.99);
    expect(retrained.faceModel.history.length).toBeLessThanOrEqual(40);
  });

  it('throws descriptive errors for invalid videoId, faceId, or empty archive metrics', () => {
    const seed = createSeedArchiveState();
    expect(() =>
      trainFaceRecognitionFromLabel({
        videos: seed.videos,
        people: seed.people,
        videoId: 'does-not-exist',
        faceId: 'face-gam-2',
        personName: 'Test',
      })
    ).toThrow(/Video tidak ditemukan/);

    expect(() =>
      trainFaceRecognitionFromLabel({
        videos: seed.videos,
        people: seed.people,
        videoId: 'vid-gamelan-1984',
        faceId: 'no-such-face',
        personName: 'Test',
      })
    ).toThrow(/Deteksi wajah tidak ditemukan/);

    const emptyMetrics = computeModelMetrics([], []);
    expect(emptyMetrics.verifiedFacesCount).toBe(0);
    expect(emptyMetrics.pendingFacesCount).toBe(0);
    expect(emptyMetrics.estimatedAccuracy).toBeGreaterThan(0);
  });
});

describe('vision bounding box geometry & Precision/Recall hold-out evaluation', () => {
  it('computes accurate IoU for identical, disjoint, and overlapping boxes', () => {
    const a = { x: 20, y: 20, width: 20, height: 20 };
    const identical = { x: 20, y: 20, width: 20, height: 20 };
    const disjoint = { x: 70, y: 70, width: 15, height: 15 };
    const halfOverlap = { x: 30, y: 20, width: 20, height: 20 };

    expect(computeBoxIoU(a, identical)).toBeCloseTo(1, 5);
    expect(computeBoxIoU(a, disjoint)).toBe(0);
    // Intersection = 10x20 = 200, Union = 400+400-200 = 600 => 1/3
    expect(computeBoxIoU(a, halfOverlap)).toBeCloseTo(1 / 3, 4);
  });

  it('normalizes Gemini 0-1000 spatial boxes and 0-100 percent boxes safely', () => {
    const fromThousand = normalizeVisionBox({ xMin: 220, yMin: 180, xMax: 360, yMax: 420 });
    expect(fromThousand).not.toBeNull();
    expect(fromThousand!.x).toBeCloseTo(22, 1);
    expect(fromThousand!.y).toBeCloseTo(18, 1);
    expect(fromThousand!.width).toBeCloseTo(14, 1);
    expect(fromThousand!.height).toBeCloseTo(24, 1);

    const fromPercent = normalizeVisionBox({ xMin: 10, yMin: 20, xMax: 30, yMax: 50 });
    expect(fromPercent).not.toBeNull();
    expect(fromPercent!.x).toBeCloseTo(10, 1);
    expect(fromPercent!.width).toBeCloseTo(20, 1);

    // Reversed coordinates should still normalize properly
    const reversed = normalizeVisionBox({ xMin: 800, yMin: 600, xMax: 650, yMax: 400 });
    expect(reversed).not.toBeNull();
    expect(reversed!.x).toBeCloseTo(65, 1);
    expect(reversed!.width).toBeCloseTo(15, 1);

    // Non-finite input returns null
    expect(normalizeVisionBox({ xMin: Number.NaN, yMin: 0, xMax: 100, yMax: 100 })).toBeNull();
  });

  it('computes hold-out Precision, Recall, F1, FAR, FRR, and monotone threshold sweep', () => {
    const seed = createSeedArchiveState();
    const report = evaluateFaceRecognitionModel(seed.videos, seed.people, seed.faceModel, {
      threshold: 0.65,
    });

    expect(report.totalGenuineTrials).toBeGreaterThan(0);
    expect(report.totalImpostorTrials).toBe(report.totalGenuineTrials);
    expect(report.precision).toBeGreaterThanOrEqual(0);
    expect(report.precision).toBeLessThanOrEqual(1);
    expect(report.recall).toBeGreaterThanOrEqual(0);
    expect(report.recall).toBeLessThanOrEqual(1);
    expect(report.f1Score).toBeGreaterThanOrEqual(0);
    expect(report.f1Score).toBeLessThanOrEqual(1);
    expect(report.far).toBeGreaterThanOrEqual(0);
    expect(report.far).toBeLessThanOrEqual(1);
    expect(report.frr).toBeGreaterThanOrEqual(0);
    expect(report.frr).toBeLessThanOrEqual(1);
    expect(report.tp + report.fp + report.fn + report.tn).toBe(
      report.totalGenuineTrials + report.totalImpostorTrials
    );

    expect(report.thresholdSweep).toHaveLength(5);
    // Higher threshold must never increase FAR and never decrease FRR
    for (let i = 1; i < report.thresholdSweep.length; i++) {
      expect(report.thresholdSweep[i].far).toBeLessThanOrEqual(report.thresholdSweep[i - 1].far + 1e-6);
      expect(report.thresholdSweep[i].frr).toBeGreaterThanOrEqual(report.thresholdSweep[i - 1].frr - 1e-6);
    }

    expect(report.perPerson.length).toBeGreaterThan(0);
    expect(report.cases.length).toBe(report.totalGenuineTrials + report.totalImpostorTrials);
    expect(report.recommendedThreshold).toBeGreaterThanOrEqual(0.45);
    expect(report.recommendedThreshold).toBeLessThanOrEqual(0.85);
  });
});

