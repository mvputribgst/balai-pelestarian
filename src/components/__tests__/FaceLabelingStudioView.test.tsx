// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FaceLabelingStudioView } from '../FaceLabelingStudioView';
import { createSeedArchiveState } from '../../data/seedData';
import { computeModelMetrics, inferUnlabeledFacesAcrossArchive } from '../../lib/faceTraining';
import { archiveApi } from '../../lib/api';

describe('FaceLabelingStudioView', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createHydratedProps() {
    const seed = createSeedArchiveState();
    const { updatedVideos } = inferUnlabeledFacesAcrossArchive(seed.videos, seed.people);
    const faceModel = computeModelMetrics(updatedVideos, seed.people, seed.faceModel);
    return {
      videos: updatedVideos,
      people: seed.people,
      faceModel,
    };
  }

  it('renders pending face queue, predictions, trained people index, and allows confirming an identity', async () => {
    const user = userEvent.setup();
    const { videos, people, faceModel } = createHydratedProps();
    const onFaceModelSynced = vi.fn();
    const onSelectVideo = vi.fn();

    const labelSpy = vi.spyOn(archiveApi, 'labelFace').mockResolvedValue({
      video: videos[0],
      videos,
      people,
      faceModel: { ...faceModel, version: faceModel.version + 1 },
      event: {
        id: 'evt-1',
        timestamp: new Date().toISOString(),
        videoId: videos[0].id,
        videoTitle: videos[0].title,
        faceId: 'face-1',
        personId: people[0].id,
        personName: people[0].name,
        action: 'confirm',
        confidenceBefore: 0.88,
        confidenceAfter: 0.94,
        estimatedAccuracyBefore: 0.89,
        estimatedAccuracyAfter: 0.91,
        affectedUnlabeledCount: 1,
        modelVersion: faceModel.version + 1,
      },
    });

    render(
      <FaceLabelingStudioView
        videos={videos}
        people={people}
        faceModel={faceModel}
        userRole="contributor"
        onSelectVideo={onSelectVideo}
        onFaceModelSynced={onFaceModelSynced}
      />
    );

    expect(screen.getByText('Pelabelan Wajah & Pelatihan Model')).toBeInTheDocument();
    expect(screen.getByText('Indeks Tokoh Terlatih')).toBeInTheDocument();
    // Contributors cannot access Admin-only batch retrain or Precision/Recall audit tab
    expect(screen.queryByRole('button', { name: 'Latih Ulang Model' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Evaluasi Akurasi' })).not.toBeInTheDocument();

    const confirmBtns = screen.getAllByRole('button', { name: 'Konfirmasi Identitas' });
    await user.click(confirmBtns[0]);

    await waitFor(() => {
      expect(labelSpy).toHaveBeenCalledTimes(1);
      expect(onFaceModelSynced).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/dikonfirmasi/i)).toBeInTheDocument();
  });

  it('invokes batch retrain and handles reject suggestion cleanly', async () => {
    const user = userEvent.setup();
    const { videos, people, faceModel } = createHydratedProps();
    const onFaceModelSynced = vi.fn();

    const retrainSpy = vi.spyOn(archiveApi, 'retrainFaceModel').mockResolvedValue({
      videos,
      people,
      faceModel: { ...faceModel, version: faceModel.version + 1 },
      event: {
        id: 'evt-retrain',
        timestamp: new Date().toISOString(),
        videoId: 'archive',
        videoTitle: 'Seluruh Katalog Arsip',
        faceId: 'batch',
        personId: null,
        personName: `${people.length} profil tokoh`,
        action: 'batch_retrain',
        confidenceBefore: 0.89,
        confidenceAfter: 0.92,
        estimatedAccuracyBefore: 0.89,
        estimatedAccuracyAfter: 0.92,
        affectedUnlabeledCount: 3,
        modelVersion: faceModel.version + 1,
      },
    });

    const rejectSpy = vi.spyOn(archiveApi, 'rejectFaceSuggestion').mockResolvedValue({
      video: videos[0],
      videos,
      people,
      faceModel,
      event: {
        id: 'evt-reject',
        timestamp: new Date().toISOString(),
        videoId: videos[0].id,
        videoTitle: videos[0].title,
        faceId: 'face-1',
        personId: people[0].id,
        personName: people[0].name,
        action: 'reject_suggestion',
        confidenceBefore: 0.85,
        confidenceAfter: 0.5,
        estimatedAccuracyBefore: 0.89,
        estimatedAccuracyAfter: 0.89,
        affectedUnlabeledCount: 0,
        modelVersion: faceModel.version,
      },
    });

    render(
      <FaceLabelingStudioView
        videos={videos}
        people={people}
        faceModel={faceModel}
        userRole="admin"
        onSelectVideo={vi.fn()}
        onFaceModelSynced={onFaceModelSynced}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Latih Ulang Model' }));
    await waitFor(() => expect(retrainSpy).toHaveBeenCalledTimes(1));

    const rejectBtns = screen.getAllByRole('button', { name: 'Tolak Usulan' });
    await user.click(rejectBtns[0]);
    await waitFor(() => expect(rejectSpy).toHaveBeenCalledTimes(1));
  });

  it('displays completion message when no faces remain pending verification', () => {
    const { videos, people, faceModel } = createHydratedProps();
    const allVerified = videos.map((v) => ({
      ...v,
      faces: v.faces.map((f) => ({
        ...f,
        personName: f.personName ?? 'Tokoh Terverifikasi',
        verifiedByCommunity: true,
      })),
    }));

    render(
      <FaceLabelingStudioView
        videos={allVerified}
        people={people}
        faceModel={faceModel}
        onSelectVideo={vi.fn()}
        onFaceModelSynced={vi.fn()}
      />
    );

    expect(screen.getByText('Seluruh deteksi wajah telah terverifikasi')).toBeInTheDocument();
  });

  it('triggers server-side vision face detection and syncs detected faces into model state', async () => {
    const user = userEvent.setup();
    const { videos, people, faceModel } = createHydratedProps();
    const onFaceModelSynced = vi.fn();

    const detectSpy = vi.spyOn(archiveApi, 'detectFacesVision').mockResolvedValue({
      video: videos[0],
      videos,
      people,
      faceModel,
      source: 'archive-still',
      detectedCount: 2,
      addedCount: 1,
      skippedDuplicateCount: 1,
      detections: [videos[0].faces[0]],
    });

    render(
      <FaceLabelingStudioView
        videos={videos}
        people={people}
        faceModel={faceModel}
        onSelectVideo={vi.fn()}
        onFaceModelSynced={onFaceModelSynced}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Deteksi Visi AI' }));

    await waitFor(() => {
      expect(detectSpy).toHaveBeenCalledTimes(1);
      expect(onFaceModelSynced).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/Analisis visi AI menemukan 2 wajah/i)).toBeInTheDocument();
  });

  it('loads and displays Precision/Recall evaluation report on the Evaluasi Akurasi tab', async () => {
    const user = userEvent.setup();
    const { videos, people, faceModel } = createHydratedProps();

    const evalSpy = vi.spyOn(archiveApi, 'evaluateFaceModel').mockResolvedValue({
      report: {
        evaluatedAt: new Date().toISOString(),
        modelVersion: faceModel.version,
        threshold: 0.65,
        totalGenuineTrials: 6,
        totalImpostorTrials: 6,
        tp: 5,
        fp: 1,
        fn: 1,
        tn: 5,
        precision: 0.8333,
        recall: 0.8333,
        f1Score: 0.8333,
        accuracy: 0.8333,
        far: 0.1667,
        frr: 0.1667,
        recommendedThreshold: 0.75,
        thresholdSweep: [
          { threshold: 0.45, precision: 0.6, recall: 1.0, f1Score: 0.75, far: 0.67, frr: 0 },
          { threshold: 0.65, precision: 0.8333, recall: 0.8333, f1Score: 0.8333, far: 0.1667, frr: 0.1667 },
          { threshold: 0.75, precision: 1.0, recall: 0.8333, f1Score: 0.9091, far: 0, frr: 0.1667 },
        ],
        perPerson: [
          {
            personId: people[0].id,
            personName: people[0].name,
            sampleCount: 3,
            tp: 2,
            fp: 0,
            fn: 0,
            precision: 1,
            recall: 1,
            f1Score: 1,
          },
        ],
        cases: [
          {
            id: 'case-1',
            trialType: 'genuine',
            videoId: videos[0].id,
            videoTitle: videos[0].title,
            faceId: videos[0].faces[0].id,
            expectedName: people[0].name,
            predictedName: people[0].name,
            confidence: 0.91,
            outcome: 'TP',
          },
        ],
      },
    });

    render(
      <FaceLabelingStudioView
        videos={videos}
        people={people}
        faceModel={faceModel}
        userRole="admin"
        onSelectVideo={vi.fn()}
        onFaceModelSynced={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Evaluasi Akurasi' }));

    await waitFor(() => {
      expect(evalSpy).toHaveBeenCalledTimes(1);
    });

    expect(screen.getAllByText('Precision').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Recall').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('F1-Score').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Kurva Ambang (Threshold Sweep)')).toBeInTheDocument();
    expect(screen.getByText('Evaluasi per Tokoh')).toBeInTheDocument();
    expect(screen.getByText(/Audit Kasus Uji/i)).toBeInTheDocument();

    // Clicking Terapkan Ambang Optimal triggers re-evaluation at 0.75
    await user.click(screen.getByRole('button', { name: /Terapkan Ambang Optimal/i }));
    await waitFor(() => {
      expect(evalSpy).toHaveBeenCalledWith(0.75);
    });
  });
});

