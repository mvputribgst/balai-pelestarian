// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createSeedArchiveState } from '../../data/seedData';
import { DuplicatesView } from '../DuplicatesView';
import { archiveApi } from '../../lib/api';

describe('DuplicatesView Dashboard', () => {
  it('renders detected near-duplicate pairs, side-by-side comparison, smart recommendation, and filter tabs', async () => {
    const seed = createSeedArchiveState();
    const onSelectVideo = vi.fn();
    const onDuplicatesUpdated = vi.fn();
    const user = userEvent.setup();

    render(
      <DuplicatesView
        videos={seed.videos}
        channels={seed.channels}
        dismissedDuplicatePairs={[]}
        onSelectVideo={onSelectVideo}
        onDuplicatesUpdated={onDuplicatesUpdated}
      />
    );

    expect(screen.getByText(/Deteksi & Perbandingan Video Duplikat/i)).toBeInTheDocument();
    expect(screen.getByText(/Rekomendasi Cerdas Master Arsip/i)).toBeInTheDocument();
    expect(screen.getByText('Rekomendasi Master Terbaik')).toBeInTheDocument();
    expect(screen.getByText(/Daftar Duplikat \(3\)/i)).toBeInTheDocument();

    // Filter by Watermark
    await user.click(screen.getByRole('tab', { name: /Watermark/i }));
    expect(screen.getByText(/Daftar Duplikat \(2\)/i)).toBeInTheDocument();

    // Filter back to Semua
    await user.click(screen.getByRole('tab', { name: /Semua/i }));
    expect(screen.getByText(/Daftar Duplikat \(3\)/i)).toBeInTheDocument();
  });

  it('invokes resolveDuplicate when user accepts the recommended master', async () => {
    const seed = createSeedArchiveState();
    const onDuplicatesUpdated = vi.fn();
    const user = userEvent.setup();

    const resolveSpy = vi.spyOn(archiveApi, 'resolveDuplicate').mockResolvedValueOnce({
      keepVideo: seed.videos[0],
      archivedVideo: { ...seed.videos[11], archivedDuplicateOf: seed.videos[0].id },
      videos: seed.videos,
      collections: seed.collections,
      interactions: seed.interactions,
      report: {
        scannedAt: new Date().toISOString(),
        activeVideosCount: seed.videos.length - 1,
        archivedDuplicatesCount: 1,
        duplicatePairs: [],
        potentialSavingsMb: 0,
        byDifferenceType: { extension: 0, duration: 0, resolution: 0, crop: 0, watermark: 0 },
      },
    });

    render(
      <DuplicatesView
        videos={seed.videos}
        channels={seed.channels}
        dismissedDuplicatePairs={[]}
        onSelectVideo={vi.fn()}
        onDuplicatesUpdated={onDuplicatesUpdated}
      />
    );

    await user.click(screen.getByRole('button', { name: /Pertahankan Master Ini/i }));
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(onDuplicatesUpdated).toHaveBeenCalledTimes(1);

    resolveSpy.mockRestore();
  });
});
