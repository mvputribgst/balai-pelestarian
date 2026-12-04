// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CatalogView } from '../CatalogView';
import { createSeedArchiveState } from '../../data/seedData';
import { SEMANTIC_SEARCH_HISTORY_KEY } from '../../lib/searchHistory';
import { archiveApi } from '../../lib/api';

describe('CatalogView unified hybrid search and persistent search history', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  const renderCatalog = () => {
    const state = createSeedArchiveState();
    return {
      state,
      ...render(
        <CatalogView
          videos={state.videos}
          channels={state.channels}
          people={state.people}
          interactions={state.interactions}
          sortMode="untuk-anda"
          onSortModeChange={vi.fn()}
          selectedChannelFilter={null}
          onClearChannelFilter={vi.fn()}
          onSelectVideo={vi.fn()}
          darkMode={false}
          onToggleDarkMode={vi.fn()}
        />
      ),
    };
  };

  it('renders a unified search bar without mode toggle buttons and displays a single ranked result list', async () => {
    const user = userEvent.setup();
    const state = createSeedArchiveState();
    const firstVideo = state.videos[0];
    const secondVideo = state.videos[1];

    const hybridSpy = vi.spyOn(archiveApi, 'semanticSearchAi').mockResolvedValue({
      query: firstVideo.metadata.region,
      mode: 'hybrid-embedding',
      embeddingModel: 'gemini-embedding-2',
      hits: [
        {
          videoId: firstVideo.id,
          score: 1.24,
          reason: `Kecocokan persis & semantik · Wilayah: ${firstVideo.metadata.region}`,
          matchedFacets: [`Wilayah: ${firstVideo.metadata.region}`],
          matchType: 'hybrid',
          semanticScore: 0.78,
          keywordScore: 0.85,
          exactBoost: 0.38,
        },
        {
          videoId: secondVideo.id,
          score: 0.49,
          reason: `Relevan secara semantik (84%) · Wilayah: ${secondVideo.metadata.region}`,
          matchedFacets: [`Wilayah: ${secondVideo.metadata.region}`],
          matchType: 'semantic',
          semanticScore: 0.84,
          keywordScore: 0,
          exactBoost: 0,
        },
      ],
    });

    renderCatalog();

    // No mode toggle group or mode toggle buttons should exist
    expect(screen.queryByRole('group', { name: 'Mode pencarian' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Semantik' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kata Kunci' })).not.toBeInTheDocument();

    const searchInput = screen.getByRole('textbox', {
      name: /Cari arsip video berdasarkan kata kunci atau deskripsi adegan/i,
    });
    await user.type(searchInput, firstVideo.metadata.region);
    await user.click(screen.getByRole('button', { name: 'Cari' }));

    expect(hybridSpy).toHaveBeenCalledWith(firstVideo.metadata.region);

    // Single unified results section displaying both the exact-boosted and semantic-only hit in rank order
    const resultsSection = screen.getByRole('region', { name: 'Daftar arsip video' });
    const headings = within(resultsSection).getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent(firstVideo.title);
    expect(headings[1]).toHaveTextContent(secondVideo.title);
    expect(screen.getByText(/Kecocokan persis & semantik/i)).toBeVisible();
    expect(screen.getByText(/Relevan secara semantik \(84%\)/i)).toBeVisible();
  });

  it('saves up to 5 recent unified queries to localStorage, re-runs on click, and restores on remount', async () => {
    const user = userEvent.setup();
    const state = createSeedArchiveState();
    const firstVideoId = state.videos[0].id;
    const searchSpy = vi
      .spyOn(archiveApi, 'semanticSearchAi')
      .mockImplementation(async (query) => ({
        query,
        mode: 'hybrid-embedding',
        embeddingModel: 'gemini-embedding-2',
        hits: [
          {
            videoId: firstVideoId,
            score: 0.92,
            reason: `Cocok untuk ${query}`,
            matchedFacets: ['adegan'],
          },
        ],
      }));

    const { unmount } = renderCatalog();

    // Initially no history strip rendered
    expect(
      screen.queryByRole('region', { name: 'Riwayat pencarian' })
    ).not.toBeInTheDocument();

    const searchInput = screen.getByRole('textbox', {
      name: /Cari arsip video berdasarkan kata kunci atau deskripsi adegan/i,
    });
    const submitBtn = screen.getByRole('button', { name: 'Cari' });

    const queries = [
      'beskap hitam gamelan',
      'tenun ikat indigo sumba',
      'perahu phinisi kayu ulin',
      'wayang kulit semalam',
      'tari saman gayo',
      'terasering subak bali',
    ];

    for (const q of queries) {
      await user.clear(searchInput);
      await user.type(searchInput, q);
      await user.click(submitBtn);
    }

    const historyRegion = screen.getByRole('region', { name: 'Riwayat pencarian' });
    const items = within(historyRegion).getAllByRole('listitem');
    expect(items).toHaveLength(5);

    // Top 5 most recent, newest first (oldest "beskap hitam gamelan" evicted)
    expect(within(items[0]).getByRole('button', { name: 'terasering subak bali' })).toBeVisible();
    expect(within(items[4]).getByRole('button', { name: 'tenun ikat indigo sumba' })).toBeVisible();
    expect(
      within(historyRegion).queryByRole('button', { name: 'beskap hitam gamelan' })
    ).not.toBeInTheDocument();

    // Persisted in localStorage
    const persisted = JSON.parse(
      window.localStorage.getItem(SEMANTIC_SEARCH_HISTORY_KEY) || '[]'
    );
    expect(persisted).toEqual([
      'terasering subak bali',
      'tari saman gayo',
      'wayang kulit semalam',
      'perahu phinisi kayu ulin',
      'tenun ikat indigo sumba',
    ]);

    // Click oldest remaining query to re-access & promote to position 0
    await user.click(within(historyRegion).getByRole('button', { name: 'tenun ikat indigo sumba' }));
    expect(searchSpy).toHaveBeenLastCalledWith('tenun ikat indigo sumba');
    expect(searchInput).toHaveValue('tenun ikat indigo sumba');
    const reordered = within(historyRegion).getAllByRole('listitem');
    expect(within(reordered[0]).getByRole('button', { name: 'tenun ikat indigo sumba' })).toBeVisible();

    // Remount simulates page reload -> history restored from localStorage
    unmount();
    renderCatalog();
    const restoredRegion = screen.getByRole('region', { name: 'Riwayat pencarian' });
    const restoredItems = within(restoredRegion).getAllByRole('listitem');
    expect(restoredItems).toHaveLength(5);
    expect(
      within(restoredItems[0]).getByRole('button', { name: 'tenun ikat indigo sumba' })
    ).toBeVisible();

    // Remove a single item and then clear all
    await user.click(
      screen.getByRole('button', { name: 'Hapus riwayat "tenun ikat indigo sumba"' })
    );
    expect(within(restoredRegion).getAllByRole('listitem')).toHaveLength(4);

    await user.click(
      screen.getByRole('button', { name: 'Hapus semua riwayat pencarian' })
    );
    expect(
      screen.queryByRole('region', { name: 'Riwayat pencarian' })
    ).not.toBeInTheDocument();
    expect(window.localStorage.getItem(SEMANTIC_SEARCH_HISTORY_KEY)).toBeNull();
  });
});
