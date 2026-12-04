import type {
  EvaluationOutcome,
  FaceDetection,
  FaceEvaluationCase,
  FaceEvaluationReport,
  FaceModelState,
  FaceTrainingAction,
  FaceTrainingEvent,
  PersonEvaluationMetric,
  PersonProfile,
  ThresholdSweepPoint,
  VideoItem,
} from '../types/archive';

export const EMBEDDING_DIM = 12;

/**
 * Deterministic L2 normalization for face descriptor vectors.
 */
export function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm <= 1e-9) {
    return Array.from({ length: vec.length }, (_, i) => (i === 0 ? 1 : 0));
  }
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

/**
 * Cosine similarity between two equal-length vectors in [0, 1] after clamping negatives.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA <= 1e-9 || normB <= 1e-9) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Number(Math.max(0, Math.min(1, (raw + 1) / 2)).toFixed(4));
}

/**
 * Derives a deterministic 12-D normalized visual/facial embedding from visual traits,
 * regional context, and optional frame geometry when a raw neural embedding is absent.
 */
export function deriveEmbeddingFromTraits(
  traits: string[],
  regionHint = '',
  box?: { x: number; y: number }
): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = [
    ...traits.map((t) => t.trim().toLowerCase()).filter(Boolean),
    regionHint.trim().toLowerCase(),
  ].filter(Boolean);

  for (const token of tokens) {
    // Stable FNV-1a-like multi-bucket projection so shared traits align strongly in vector space
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx1 = Math.abs(h) % EMBEDDING_DIM;
    const idx2 = Math.abs(h >> 5) % EMBEDDING_DIM;
    const sign1 = (h & 1) === 0 ? 1 : -1;
    const sign2 = (h & 2) === 0 ? 0.65 : -0.65;
    vec[idx1] += sign1 * 1.15;
    vec[idx2] += sign2 * 0.7;
  }

  if (box) {
    vec[EMBEDDING_DIM - 2] += ((box.x / 100) - 0.5) * 0.18;
    vec[EMBEDDING_DIM - 1] += ((box.y / 100) - 0.5) * 0.18;
  }

  return normalizeVector(vec);
}

/**
 * Ensures a PersonProfile has an initialized prototypeVector and traitWeights.
 */
export function ensurePersonPrototype(person: PersonProfile): PersonProfile {
  const prototypeVector =
    person.prototypeVector && person.prototypeVector.length === EMBEDDING_DIM
      ? normalizeVector(person.prototypeVector)
      : deriveEmbeddingFromTraits(person.knownTraits, person.region);

  const traitWeights: Record<string, number> = { ...(person.traitWeights ?? {}) };
  for (const t of person.knownTraits) {
    const key = t.trim().toLowerCase();
    if (key && traitWeights[key] === undefined) {
      traitWeights[key] = 1.0;
    }
  }

  return {
    ...person,
    prototypeVector,
    traitWeights,
    confirmedCount: person.confirmedCount ?? person.sampleCount,
    correctedCount: person.correctedCount ?? 0,
  };
}

/**
 * Ensures a FaceDetection has a normalized 12-D embedding vector.
 */
export function ensureFaceEmbedding(face: FaceDetection, regionHint = ''): FaceDetection {
  const embedding =
    face.embedding && face.embedding.length === EMBEDDING_DIM
      ? normalizeVector(face.embedding)
      : deriveEmbeddingFromTraits(face.traitSignature, regionHint, face.box);

  return {
    ...face,
    embedding,
    rejectedPersonIds: face.rejectedPersonIds ?? [],
  };
}

export interface FaceCandidateScore {
  person: PersonProfile;
  confidence: number;
  vectorSimilarity: number;
  traitSimilarity: number;
  matchedTraits: string[];
}

/**
 * Predicts ranked candidate identities for a face detection using:
 *  - Prototype vector cosine similarity (55%)
 *  - Learned weighted trait overlap (25%)
 *  - Sample depth calibration + regional prior (20%)
 * Explicitly excludes any personId previously rejected by a curator for this face.
 */
export function predictFaceIdentities(
  rawFace: FaceDetection,
  people: PersonProfile[],
  regionHint = ''
): FaceCandidateScore[] {
  const face = ensureFaceEmbedding(rawFace, regionHint);
  const rejectedSet = new Set(face.rejectedPersonIds ?? []);
  const faceTraits = new Set(face.traitSignature.map((t) => t.trim().toLowerCase()).filter(Boolean));

  const candidates: FaceCandidateScore[] = [];

  for (const rawPerson of people) {
    if (rejectedSet.has(rawPerson.id)) continue;
    const person = ensurePersonPrototype(rawPerson);

    const vectorSimilarity = cosineSimilarity(face.embedding!, person.prototypeVector!);

    let weightedMatch = 0;
    let totalWeight = 0;
    const matchedTraits: string[] = [];

    for (const [trait, weight] of Object.entries(person.traitWeights ?? {})) {
      const safeW = Math.max(0.1, weight);
      totalWeight += safeW;
      if (faceTraits.has(trait)) {
        weightedMatch += safeW;
        matchedTraits.push(trait);
      }
    }

    const traitSimilarity =
      totalWeight > 0 ? Math.min(1, weightedMatch / Math.max(1, totalWeight * 0.7)) : 0;

    // Sample maturity bonus grows smoothly as users verify more examples of this person
    const maturityBonus = Math.min(0.16, Math.log2(person.sampleCount + 1) * 0.045);
    const regionPrior =
      regionHint && person.region.toLowerCase().includes(regionHint.toLowerCase()) ? 0.06 : 0;

    const rawConfidence =
      vectorSimilarity * 0.54 + traitSimilarity * 0.28 + maturityBonus + regionPrior;

    const confidence = Number(Math.max(0.12, Math.min(0.99, rawConfidence)).toFixed(2));
    if (confidence >= 0.35) {
      candidates.push({
        person,
        confidence,
        vectorSimilarity: Number(vectorSimilarity.toFixed(2)),
        traitSimilarity: Number(traitSimilarity.toFixed(2)),
        matchedTraits,
      });
    }
  }

  return candidates.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Computes global estimated model accuracy from verified prototype maturity,
 * average confidence across verified faces, and historical confirmation ratio.
 */
export function computeModelMetrics(
  videos: VideoItem[],
  people: PersonProfile[],
  previousModel?: FaceModelState
): FaceModelState {
  let verifiedFacesCount = 0;
  let pendingFacesCount = 0;
  let verifiedConfidenceSum = 0;

  for (const v of videos) {
    for (const f of v.faces) {
      if (f.verifiedByCommunity && f.personName) {
        verifiedFacesCount += 1;
        verifiedConfidenceSum += f.confidence;
      } else {
        pendingFacesCount += 1;
      }
    }
  }

  const totalLabeledSamples = people.reduce((sum, p) => sum + p.sampleCount, 0);
  const avgPersonAccuracy =
    people.length > 0
      ? people.reduce((sum, p) => sum + p.accuracyScore, 0) / people.length
      : 0.72;
  const avgVerifiedConf =
    verifiedFacesCount > 0 ? verifiedConfidenceSum / verifiedFacesCount : avgPersonAccuracy;

  // Accuracy scales meaningfully with both prototype quality and corpus sample volume
  const volumeFactor = Math.min(0.08, Math.log2(totalLabeledSamples + 1) * 0.015);
  const estimatedAccuracy = Number(
    Math.min(0.985, Math.max(0.62, avgPersonAccuracy * 0.6 + avgVerifiedConf * 0.32 + volumeFactor)).toFixed(4)
  );

  return {
    version: previousModel?.version ?? 1,
    estimatedAccuracy,
    totalLabeledSamples,
    verifiedFacesCount,
    pendingFacesCount,
    lastTrainedAt: previousModel?.lastTrainedAt ?? new Date().toISOString(),
    history: previousModel?.history ?? [],
  };
}

/**
 * Runs inference across all unlabeled faces in the archive using the latest prototypes.
 * Returns how many unlabeled faces received an updated or stronger suggestion.
 */
export function inferUnlabeledFacesAcrossArchive(
  videos: VideoItem[],
  people: PersonProfile[]
): { updatedVideos: VideoItem[]; updatedSuggestionsCount: number } {
  let updatedSuggestionsCount = 0;

  const updatedVideos = videos.map((video) => {
    const nextFaces = video.faces.map((rawFace) => {
      const face = ensureFaceEmbedding(rawFace, video.metadata.region);
      if (face.verifiedByCommunity && face.personName) {
        // Keep verified face aligned with the updated person accuracy
        const matchedPerson = people.find((p) => p.id === face.personId);
        return matchedPerson
          ? { ...face, confidence: Math.max(face.confidence, matchedPerson.accuracyScore) }
          : face;
      }

      const candidates = predictFaceIdentities(face, people, video.metadata.region);
      const top = candidates[0] ?? null;
      const nextSuggestedId = top ? top.person.id : null;
      const nextSuggestedName = top ? top.person.name : null;
      const nextConf = top ? top.confidence : 0.35;

      if (
        nextSuggestedId !== face.suggestedPersonId ||
        Math.abs(nextConf - face.confidence) >= 0.01
      ) {
        updatedSuggestionsCount += 1;
      }

      return {
        ...face,
        suggestedPersonId: nextSuggestedId,
        suggestedPersonName: nextSuggestedName,
        confidence: nextConf,
      };
    });

    return { ...video, faces: nextFaces };
  });

  return { updatedVideos, updatedSuggestionsCount };
}

export interface TrainFaceLabelInput {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel?: FaceModelState;
  videoId: string;
  faceId: string;
  personName: string;
  role?: string;
  additionalTraits?: string[];
}

export interface TrainFaceLabelResult {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel: FaceModelState;
  updatedVideo: VideoItem;
  targetPerson: PersonProfile;
  event: FaceTrainingEvent;
}

/**
 * Core backend training pipeline executed whenever a user labels, confirms, or corrects a face:
 * 1. Measures current model prediction & global accuracy before update.
 * 2. Updates target PersonProfile centroid prototype vector via online mean + trait weights.
 * 3. If correcting a wrong prediction, applies hard-negative margin repulsion to the confused prototype.
 * 4. Marks the face verified and triggers cross-video re-inference for all remaining unlabeled faces.
 * 5. Increments model version and appends a transparent training event log.
 */
export function trainFaceRecognitionFromLabel(
  input: TrainFaceLabelInput
): TrainFaceLabelResult {
  const { videoId, faceId, personName, role = '', additionalTraits = [] } = input;
  const cleanName = personName.trim();
  const cleanRole = role.trim();

  const videoIndex = input.videos.findIndex((v) => v.id === videoId);
  if (videoIndex < 0) {
    throw new Error('Video tidak ditemukan.');
  }
  const sourceVideo = input.videos[videoIndex];
  const faceIndex = sourceVideo.faces.findIndex((f) => f.id === faceId);
  if (faceIndex < 0) {
    throw new Error('Deteksi wajah tidak ditemukan.');
  }

  let nextPeople = input.people.map(ensurePersonPrototype);
  const currentModel = computeModelMetrics(input.videos, nextPeople, input.faceModel);

  const rawFace = ensureFaceEmbedding(sourceVideo.faces[faceIndex], sourceVideo.metadata.region);
  const mergedFaceTraits = Array.from(
    new Set([
      ...rawFace.traitSignature,
      ...additionalTraits.map((t) => t.trim().toLowerCase()).filter(Boolean),
    ])
  ).slice(0, 14);
  const sampleVector =
    additionalTraits.length > 0
      ? deriveEmbeddingFromTraits(mergedFaceTraits, sourceVideo.metadata.region, rawFace.box)
      : rawFace.embedding!;

  // Evaluate model's prediction BEFORE training on this sample
  const preCandidates = predictFaceIdentities(
    { ...rawFace, traitSignature: mergedFaceTraits, embedding: sampleVector },
    nextPeople,
    sourceVideo.metadata.region
  );
  const topPre = preCandidates[0] ?? null;
  const previousPrediction = rawFace.personName ?? rawFace.suggestedPersonName ?? topPre?.person.name ?? null;
  const confidenceBefore = rawFace.confidence;

  const existingPersonIdx = nextPeople.findIndex(
    (p) => p.name.toLowerCase() === cleanName.toLowerCase()
  );

  let action: FaceTrainingAction = 'new_label';
  let targetPerson: PersonProfile;
  const nowIso = new Date().toISOString();

  if (existingPersonIdx >= 0) {
    const existing = nextPeople[existingPersonIdx];
    const wasTopPrediction =
      (rawFace.suggestedPersonId && rawFace.suggestedPersonId === existing.id) ||
      (topPre && topPre.person.id === existing.id);

    action = wasTopPrediction ? 'confirm' : 'correct';

    // Online centroid update: weighted average of existing prototype and new sample
    const n = Math.max(1, existing.sampleCount);
    const updatedVector = normalizeVector(
      existing.prototypeVector!.map((v, idx) => (v * n + sampleVector[idx]) / (n + 1))
    );

    const nextTraitWeights = { ...(existing.traitWeights ?? {}) };
    for (const t of mergedFaceTraits) {
      const k = t.toLowerCase();
      nextTraitWeights[k] = Number(Math.min(3.0, (nextTraitWeights[k] ?? 0.8) + 0.25).toFixed(2));
    }

    const nextSampleCount = existing.sampleCount + 1;
    const nextConfirmedCount = (existing.confirmedCount ?? existing.sampleCount) + (action === 'confirm' ? 1 : 0);
    const nextCorrectedCount = (existing.correctedCount ?? 0) + (action === 'correct' ? 1 : 0);
    const nextAccuracy = Number(
      Math.min(0.99, 0.72 + Math.log2(nextSampleCount + 1) * 0.075 + (action === 'confirm' ? 0.015 : 0.02)).toFixed(3)
    );

    targetPerson = {
      ...existing,
      role: cleanRole || existing.role,
      knownTraits: Array.from(new Set([...existing.knownTraits, ...mergedFaceTraits])).slice(0, 16),
      prototypeVector: updatedVector,
      traitWeights: nextTraitWeights,
      sampleCount: nextSampleCount,
      confirmedCount: nextConfirmedCount,
      correctedCount: nextCorrectedCount,
      accuracyScore: nextAccuracy,
      lastTrainedAt: nowIso,
    };
    nextPeople[existingPersonIdx] = targetPerson;

    // Hard-negative repulsion: if model previously predicted someone else, push that wrong prototype away
    if (action === 'correct' && topPre && topPre.person.id !== existing.id) {
      const wrongIdx = nextPeople.findIndex((p) => p.id === topPre.person.id);
      if (wrongIdx >= 0) {
        const wrong = nextPeople[wrongIdx];
        const lr = 0.14;
        const pushedVec = normalizeVector(
          wrong.prototypeVector!.map((v, idx) => v - lr * sampleVector[idx])
        );
        nextPeople[wrongIdx] = {
          ...wrong,
          prototypeVector: pushedVec,
          lastTrainedAt: nowIso,
        };
      }
    }
  } else {
    action = 'new_label';
    const initialWeights: Record<string, number> = {};
    for (const t of mergedFaceTraits) {
      initialWeights[t.toLowerCase()] = 1.0;
    }
    targetPerson = {
      id: `person-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      role: cleanRole || 'Tokoh / Pelaku Budaya',
      region: sourceVideo.metadata.region,
      knownTraits: mergedFaceTraits,
      prototypeVector: sampleVector,
      traitWeights: initialWeights,
      sampleCount: 1,
      confirmedCount: 1,
      correctedCount: 0,
      accuracyScore: 0.78,
      lastTrainedAt: nowIso,
    };
    nextPeople = [...nextPeople, targetPerson];
  }

  // Update the labeled face inside its video
  const updatedFace: FaceDetection = {
    ...rawFace,
    personId: targetPerson.id,
    personName: targetPerson.name,
    role: cleanRole || targetPerson.role,
    traitSignature: mergedFaceTraits,
    embedding: sampleVector,
    suggestedPersonId: targetPerson.id,
    suggestedPersonName: targetPerson.name,
    confidence: targetPerson.accuracyScore,
    verifiedByCommunity: true,
    labelCount: rawFace.labelCount + 1,
  };

  const videosWithLabeledFace = input.videos.map((v, vIdx) => {
    if (vIdx !== videoIndex) return v;
    return {
      ...v,
      faces: v.faces.map((f, fIdx) => (fIdx === faceIndex ? updatedFace : f)),
    };
  });

  // Re-run inference on all unlabeled faces across the entire archive
  const { updatedVideos, updatedSuggestionsCount } = inferUnlabeledFacesAcrossArchive(
    videosWithLabeledFace,
    nextPeople
  );

  const nextVersion = currentModel.version + 1;
  const nextMetrics = computeModelMetrics(updatedVideos, nextPeople, {
    ...currentModel,
    version: nextVersion,
    lastTrainedAt: nowIso,
  });

  const event: FaceTrainingEvent = {
    id: `ft-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    timestamp: nowIso,
    videoId: sourceVideo.id,
    videoTitle: sourceVideo.title,
    faceId: updatedFace.id,
    personId: targetPerson.id,
    personName: targetPerson.name,
    action,
    previousPrediction,
    confidenceBefore: Number(confidenceBefore.toFixed(2)),
    confidenceAfter: Number(updatedFace.confidence.toFixed(2)),
    estimatedAccuracyBefore: currentModel.estimatedAccuracy,
    estimatedAccuracyAfter: nextMetrics.estimatedAccuracy,
    affectedUnlabeledCount: updatedSuggestionsCount,
    modelVersion: nextVersion,
  };

  const faceModel: FaceModelState = {
    ...nextMetrics,
    history: [event, ...currentModel.history].slice(0, 40),
  };

  return {
    videos: updatedVideos,
    people: nextPeople,
    faceModel,
    updatedVideo: updatedVideos[videoIndex],
    targetPerson,
    event,
  };
}

/**
 * Processes explicit negative feedback ("Bukan tokoh ini") on a suggested face identity:
 * pushes the rejected prototype slightly away from this face's embedding, records the exclusion,
 * and computes the next-best candidate identity.
 */
export function rejectFaceSuggestion(input: {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel?: FaceModelState;
  videoId: string;
  faceId: string;
  rejectedPersonId: string;
}): {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel: FaceModelState;
  updatedVideo: VideoItem;
  event: FaceTrainingEvent;
} {
  const videoIndex = input.videos.findIndex((v) => v.id === input.videoId);
  if (videoIndex < 0) throw new Error('Video tidak ditemukan.');
  const sourceVideo = input.videos[videoIndex];
  const faceIndex = sourceVideo.faces.findIndex((f) => f.id === input.faceId);
  if (faceIndex < 0) throw new Error('Deteksi wajah tidak ditemukan.');

  const nextPeople = input.people.map(ensurePersonPrototype);
  const currentModel = computeModelMetrics(input.videos, nextPeople, input.faceModel);
  const face = ensureFaceEmbedding(sourceVideo.faces[faceIndex], sourceVideo.metadata.region);
  const rejectedPerson = nextPeople.find((p) => p.id === input.rejectedPersonId);

  const nowIso = new Date().toISOString();
  if (rejectedPerson) {
    const idx = nextPeople.findIndex((p) => p.id === rejectedPerson.id);
    const lr = 0.12;
    const pushedVec = normalizeVector(
      rejectedPerson.prototypeVector!.map((v, i) => v - lr * face.embedding![i])
    );
    nextPeople[idx] = {
      ...rejectedPerson,
      prototypeVector: pushedVec,
      lastTrainedAt: nowIso,
    };
  }

  const nextRejectedIds = Array.from(
    new Set([...(face.rejectedPersonIds ?? []), input.rejectedPersonId])
  );
  const faceWithExclusion: FaceDetection = {
    ...face,
    rejectedPersonIds: nextRejectedIds,
  };

  const nextCandidates = predictFaceIdentities(
    faceWithExclusion,
    nextPeople,
    sourceVideo.metadata.region
  );
  const nextTop = nextCandidates[0] ?? null;

  const updatedFace: FaceDetection = {
    ...faceWithExclusion,
    suggestedPersonId: nextTop?.person.id ?? null,
    suggestedPersonName: nextTop?.person.name ?? null,
    confidence: nextTop?.confidence ?? 0.35,
  };

  const updatedVideos = input.videos.map((v, vIdx) =>
    vIdx === videoIndex
      ? { ...v, faces: v.faces.map((f, fIdx) => (fIdx === faceIndex ? updatedFace : f)) }
      : v
  );

  const nextVersion = currentModel.version + 1;
  const nextMetrics = computeModelMetrics(updatedVideos, nextPeople, {
    ...currentModel,
    version: nextVersion,
    lastTrainedAt: nowIso,
  });

  const event: FaceTrainingEvent = {
    id: `ft-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    timestamp: nowIso,
    videoId: sourceVideo.id,
    videoTitle: sourceVideo.title,
    faceId: updatedFace.id,
    personId: rejectedPerson?.id ?? null,
    personName: rejectedPerson?.name ?? 'Usulan ditolak',
    action: 'reject_suggestion',
    previousPrediction: rejectedPerson?.name ?? face.suggestedPersonName ?? null,
    confidenceBefore: Number(face.confidence.toFixed(2)),
    confidenceAfter: Number(updatedFace.confidence.toFixed(2)),
    estimatedAccuracyBefore: currentModel.estimatedAccuracy,
    estimatedAccuracyAfter: nextMetrics.estimatedAccuracy,
    affectedUnlabeledCount: 1,
    modelVersion: nextVersion,
  };

  return {
    videos: updatedVideos,
    people: nextPeople,
    faceModel: {
      ...nextMetrics,
      history: [event, ...currentModel.history].slice(0, 40),
    },
    updatedVideo: updatedVideos[videoIndex],
    event,
  };
}

/**
 * Full batch retrain across all verified face samples in the archive:
 * recomputes clean centroids from verified samples and refreshes all unlabeled predictions.
 */
export function retrainArchiveFaceModel(
  videos: VideoItem[],
  people: PersonProfile[],
  faceModel?: FaceModelState
): {
  videos: VideoItem[];
  people: PersonProfile[];
  faceModel: FaceModelState;
  event: FaceTrainingEvent;
} {
  const nowIso = new Date().toISOString();
  const basePeople = people.map(ensurePersonPrototype);
  const currentModel = computeModelMetrics(videos, basePeople, faceModel);

  // Collect all verified face embeddings grouped by personId
  const embeddingsByPerson = new Map<string, number[][]>();
  for (const video of videos) {
    for (const rawFace of video.faces) {
      if (!rawFace.verifiedByCommunity || !rawFace.personId) continue;
      const face = ensureFaceEmbedding(rawFace, video.metadata.region);
      const list = embeddingsByPerson.get(rawFace.personId) ?? [];
      list.push(face.embedding!);
      embeddingsByPerson.set(rawFace.personId, list);
    }
  }

  const retrainedPeople = basePeople.map((person) => {
    const samples = embeddingsByPerson.get(person.id) ?? [];
    if (samples.length === 0) return person;

    const avg = new Array<number>(EMBEDDING_DIM).fill(0);
    for (const s of samples) {
      for (let i = 0; i < EMBEDDING_DIM; i++) {
        avg[i] += s[i];
      }
    }
    // Blend base prototype with verified sample mean for stability
    const blended = avg.map((sum, i) => (sum + person.prototypeVector![i]) / (samples.length + 1));
    const prototypeVector = normalizeVector(blended);
    const boostedAccuracy = Number(
      Math.min(0.99, Math.max(person.accuracyScore, 0.74 + Math.log2(person.sampleCount + 1) * 0.078)).toFixed(3)
    );

    return {
      ...person,
      prototypeVector,
      accuracyScore: boostedAccuracy,
      lastTrainedAt: nowIso,
    };
  });

  const { updatedVideos, updatedSuggestionsCount } = inferUnlabeledFacesAcrossArchive(
    videos,
    retrainedPeople
  );

  const nextVersion = currentModel.version + 1;
  const nextMetrics = computeModelMetrics(updatedVideos, retrainedPeople, {
    ...currentModel,
    version: nextVersion,
    lastTrainedAt: nowIso,
  });

  const event: FaceTrainingEvent = {
    id: `ft-batch-${Date.now()}`,
    timestamp: nowIso,
    videoId: '',
    videoTitle: 'Seluruh Katalog Arsip',
    faceId: '',
    personId: null,
    personName: `${retrainedPeople.length} profil tokoh`,
    action: 'batch_retrain',
    previousPrediction: null,
    confidenceBefore: currentModel.estimatedAccuracy,
    confidenceAfter: nextMetrics.estimatedAccuracy,
    estimatedAccuracyBefore: currentModel.estimatedAccuracy,
    estimatedAccuracyAfter: nextMetrics.estimatedAccuracy,
    affectedUnlabeledCount: updatedSuggestionsCount,
    modelVersion: nextVersion,
  };

  return {
    videos: updatedVideos,
    people: retrainedPeople,
    faceModel: {
      ...nextMetrics,
      history: [event, ...currentModel.history].slice(0, 40),
    },
    event,
  };
}

/**
 * Computes Intersection-over-Union (IoU) between two percentage bounding boxes in [0, 1].
 */
export function computeBoxIoU(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a.width) * Math.max(0, a.height);
  const areaB = Math.max(0, b.width) * Math.max(0, b.height);
  const union = areaA + areaB - interArea;
  if (union <= 0) return 0;
  return Number((interArea / union).toFixed(4));
}

/**
 * Converts normalized 0–1000 Gemini vision bounding coordinates into safe percentage boxes (0–100).
 */
export function normalizeVisionBox(raw: {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}): { x: number; y: number; width: number; height: number } | null {
  const xMinNum = Number(raw.xMin);
  const yMinNum = Number(raw.yMin);
  const xMaxNum = Number(raw.xMax);
  const yMaxNum = Number(raw.yMax);

  if (
    !Number.isFinite(xMinNum) ||
    !Number.isFinite(yMinNum) ||
    !Number.isFinite(xMaxNum) ||
    !Number.isFinite(yMaxNum)
  ) {
    return null;
  }

  // Gemini spatial coordinates use 0..1000 scale; if all <= 100 and max > 1, treat as already percentage
  const scale = Math.max(xMaxNum, yMaxNum) <= 100 && Math.max(xMaxNum, yMaxNum) > 1 ? 1 : 0.1;
  const x1 = Math.max(0.5, Math.min(98, Math.min(xMinNum, xMaxNum) * scale));
  const y1 = Math.max(0.5, Math.min(98, Math.min(yMinNum, yMaxNum) * scale));
  const x2 = Math.max(x1 + 4, Math.min(99.5, Math.max(xMinNum, xMaxNum) * scale));
  const y2 = Math.max(y1 + 6, Math.min(99.5, Math.max(yMinNum, yMaxNum) * scale));

  const width = Number(Math.min(60, Math.max(5, x2 - x1)).toFixed(1));
  const height = Number(Math.min(75, Math.max(7, y2 - y1)).toFixed(1));
  const x = Number(Math.max(1, Math.min(99 - width, x1)).toFixed(1));
  const y = Number(Math.max(1, Math.min(99 - height, y1)).toFixed(1));

  return { x, y, width, height };
}

interface RawEvaluationTrial {
  id: string;
  videoId: string;
  videoTitle: string;
  faceId: string;
  trialType: 'genuine' | 'impostor';
  expectedPersonId: string | null;
  expectedName: string | null;
  predictedPersonId: string | null;
  predictedName: string | null;
  confidence: number;
}

function scoreTrialsAtThreshold(
  trials: RawEvaluationTrial[],
  threshold: number,
  people: PersonProfile[]
): {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1Score: number;
  accuracy: number;
  far: number;
  frr: number;
  perPerson: PersonEvaluationMetric[];
  cases: FaceEvaluationCase[];
} {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let totalGenuine = 0;
  let totalImpostor = 0;
  let falseAccepts = 0;
  let falseRejects = 0;

  const personStats = new Map<
    string,
    { personId: string; personName: string; sampleCount: number; tp: number; fp: number; fn: number }
  >();
  for (const p of people) {
    personStats.set(p.id, {
      personId: p.id,
      personName: p.name,
      sampleCount: p.sampleCount,
      tp: 0,
      fp: 0,
      fn: 0,
    });
  }

  const cases: FaceEvaluationCase[] = [];

  for (const trial of trials) {
    const accepted = Boolean(trial.predictedPersonId) && trial.confidence >= threshold;
    let outcome: EvaluationOutcome;

    if (trial.trialType === 'genuine') {
      totalGenuine += 1;
      const expectedStat = trial.expectedPersonId ? personStats.get(trial.expectedPersonId) : undefined;
      if (accepted && trial.predictedPersonId === trial.expectedPersonId) {
        tp += 1;
        outcome = 'TP';
        if (expectedStat) expectedStat.tp += 1;
      } else if (accepted && trial.predictedPersonId !== trial.expectedPersonId) {
        // Misidentification counts as both FP (wrong person accepted) and FN (true person missed)
        fp += 1;
        fn += 1;
        falseRejects += 1;
        outcome = 'FP';
        if (expectedStat) expectedStat.fn += 1;
        const predStat = trial.predictedPersonId ? personStats.get(trial.predictedPersonId) : undefined;
        if (predStat) predStat.fp += 1;
      } else {
        fn += 1;
        falseRejects += 1;
        outcome = 'FN';
        if (expectedStat) expectedStat.fn += 1;
      }
    } else {
      totalImpostor += 1;
      if (accepted) {
        fp += 1;
        falseAccepts += 1;
        outcome = 'FP';
        const predStat = trial.predictedPersonId ? personStats.get(trial.predictedPersonId) : undefined;
        if (predStat) predStat.fp += 1;
      } else {
        tn += 1;
        outcome = 'TN';
      }
    }

    cases.push({
      id: trial.id,
      videoId: trial.videoId,
      videoTitle: trial.videoTitle,
      faceId: trial.faceId,
      trialType: trial.trialType,
      expectedName: trial.expectedName,
      predictedName: accepted ? trial.predictedName : null,
      confidence: trial.confidence,
      outcome,
    });
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : 0;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : 0;
  const f1Score =
    precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4)) : 0;
  const totalDecisions = tp + tn + fp + fn;
  const accuracy = totalDecisions > 0 ? Number(((tp + tn) / totalDecisions).toFixed(4)) : 0;
  const far = totalImpostor > 0 ? Number((falseAccepts / totalImpostor).toFixed(4)) : 0;
  const frr = totalGenuine > 0 ? Number((falseRejects / totalGenuine).toFixed(4)) : 0;

  const perPerson: PersonEvaluationMetric[] = Array.from(personStats.values())
    .filter((s) => s.tp + s.fp + s.fn > 0)
    .map((s) => {
      const p = s.tp + s.fp > 0 ? Number((s.tp / (s.tp + s.fp)).toFixed(4)) : 0;
      const r = s.tp + s.fn > 0 ? Number((s.tp / (s.tp + s.fn)).toFixed(4)) : 0;
      const f1 = p + r > 0 ? Number(((2 * p * r) / (p + r)).toFixed(4)) : 0;
      return {
        personId: s.personId,
        personName: s.personName,
        sampleCount: s.sampleCount,
        tp: s.tp,
        fp: s.fp,
        fn: s.fn,
        precision: p,
        recall: r,
        f1Score: f1,
      };
    })
    .sort((a, b) => b.f1Score - a.f1Score || b.sampleCount - a.sampleCount);

  return {
    tp,
    fp,
    fn,
    tn,
    precision,
    recall,
    f1Score,
    accuracy,
    far,
    frr,
    perPerson,
    cases,
  };
}

/**
 * Evaluates the current face recognition model using leave-one-out genuine hold-out trials
 * and open-set impostor (unknown person) rejection trials to compute real Precision, Recall,
 * F1-Score, FAR, FRR, and threshold sweep curves.
 */
export function evaluateFaceRecognitionModel(
  videos: VideoItem[],
  people: PersonProfile[],
  faceModel?: FaceModelState,
  options?: { threshold?: number }
): FaceEvaluationReport {
  const threshold = Number(
    Math.max(0.35, Math.min(0.95, options?.threshold ?? 0.6)).toFixed(2)
  );
  const normalizedPeople = people.map(ensurePersonPrototype);
  const modelMetrics = computeModelMetrics(videos, normalizedPeople, faceModel);

  const verifiedEntries: Array<{ video: VideoItem; face: FaceDetection }> = [];
  for (const video of videos) {
    for (const rawFace of video.faces) {
      if (rawFace.verifiedByCommunity && rawFace.personId && rawFace.personName) {
        verifiedEntries.push({
          video,
          face: ensureFaceEmbedding(rawFace, video.metadata.region),
        });
      }
    }
  }

  const trials: RawEvaluationTrial[] = [];

  for (const entry of verifiedEntries) {
    const { video, face } = entry;
    const personId = face.personId!;

    // 1. Genuine Leave-One-Out Trial: exclude this face's own contribution from its person's prototype
    const siblingSamples = verifiedEntries.filter(
      (e) => e.face.personId === personId && !(e.video.id === video.id && e.face.id === face.id)
    );

    const holdOutPeople = normalizedPeople.map((p) => {
      if (p.id !== personId) return p;
      if (siblingSamples.length > 0) {
        const centroid = new Array<number>(EMBEDDING_DIM).fill(0);
        for (const s of siblingSamples) {
          for (let i = 0; i < EMBEDDING_DIM; i++) {
            centroid[i] += s.face.embedding![i];
          }
        }
        return {
          ...p,
          prototypeVector: normalizeVector(centroid),
          sampleCount: Math.max(1, p.sampleCount - 1),
        };
      }
      // Single-sample person: drop one trait on the prototype to test out-of-sample robustness
      const reducedTraits = p.knownTraits.length > 1 ? p.knownTraits.slice(0, -1) : p.knownTraits;
      return {
        ...p,
        prototypeVector: deriveEmbeddingFromTraits(reducedTraits, p.region),
      };
    });

    const genuineProbe: FaceDetection = {
      ...face,
      rejectedPersonIds: [],
    };
    const genuinePreds = predictFaceIdentities(genuineProbe, holdOutPeople, video.metadata.region);
    const genuineTop = genuinePreds[0] ?? null;

    trials.push({
      id: `eval-gen-${video.id}-${face.id}`,
      videoId: video.id,
      videoTitle: video.title,
      faceId: face.id,
      trialType: 'genuine',
      expectedPersonId: personId,
      expectedName: face.personName,
      predictedPersonId: genuineTop?.person.id ?? null,
      predictedName: genuineTop?.person.name ?? null,
      confidence: genuineTop?.confidence ?? 0,
    });

    // 2. Open-Set Impostor Trial: remove the true person from the registry to test unknown rejection
    const impostorRegistry = normalizedPeople.filter((p) => p.id !== personId);
    const impostorPreds = predictFaceIdentities(genuineProbe, impostorRegistry, video.metadata.region);
    const impostorTop = impostorPreds[0] ?? null;

    trials.push({
      id: `eval-imp-${video.id}-${face.id}`,
      videoId: video.id,
      videoTitle: video.title,
      faceId: face.id,
      trialType: 'impostor',
      expectedPersonId: null,
      expectedName: null,
      predictedPersonId: impostorTop?.person.id ?? null,
      predictedName: impostorTop?.person.name ?? null,
      confidence: impostorTop?.confidence ?? 0,
    });
  }

  const sweepThresholds = [0.45, 0.55, 0.65, 0.75, 0.85];
  const thresholdSweep: ThresholdSweepPoint[] = sweepThresholds.map((t) => {
    const scored = scoreTrialsAtThreshold(trials, t, normalizedPeople);
    return {
      threshold: t,
      precision: scored.precision,
      recall: scored.recall,
      f1Score: scored.f1Score,
      far: scored.far,
      frr: scored.frr,
    };
  });

  // Pick threshold maximizing F1, breaking ties by lower FAR
  let bestPoint = thresholdSweep[0];
  for (const pt of thresholdSweep) {
    if (
      pt.f1Score > bestPoint.f1Score ||
      (pt.f1Score === bestPoint.f1Score && pt.far < bestPoint.far)
    ) {
      bestPoint = pt;
    }
  }

  const activeScore = scoreTrialsAtThreshold(trials, threshold, normalizedPeople);

  return {
    evaluatedAt: new Date().toISOString(),
    modelVersion: modelMetrics.version,
    threshold,
    recommendedThreshold: bestPoint?.threshold ?? threshold,
    totalGenuineTrials: verifiedEntries.length,
    totalImpostorTrials: verifiedEntries.length,
    tp: activeScore.tp,
    fp: activeScore.fp,
    fn: activeScore.fn,
    tn: activeScore.tn,
    precision: activeScore.precision,
    recall: activeScore.recall,
    f1Score: activeScore.f1Score,
    accuracy: activeScore.accuracy,
    far: activeScore.far,
    frr: activeScore.frr,
    perPerson: activeScore.perPerson,
    thresholdSweep,
    cases: activeScore.cases,
  };
}

