import { describe, expect, it } from 'vitest';
import {
  addQueryToHistory,
  clearSemanticSearchHistory,
  loadSemanticSearchHistory,
  MAX_SEARCH_HISTORY_ITEMS,
  normalizeSearchQuery,
  removeQueryFromHistory,
  sanitizeSearchHistory,
  saveSemanticSearchHistory,
  SEMANTIC_SEARCH_HISTORY_KEY,
} from './searchHistory';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('Semantic Search History (localStorage top-5 persistence)', () => {
  it('normalizes extra whitespace and ignores blank queries', () => {
    expect(normalizeSearchQuery('  beskap   hitam   gamelan  ')).toBe('beskap hitam gamelan');
    expect(addQueryToHistory(['tari saman'], '   ')).toEqual(['tari saman']);
  });

  it('keeps newest first, deduplicates case-insensitively, and caps at 5 items', () => {
    let history: string[] = [];
    const queries = [
      'gamelan pendopo',
      'tenun ikat indigo',
      'perahu phinisi',
      'wayang kulit malam',
      'tari saman gayo',
      'subak bali pagi',
    ];
    for (const q of queries) {
      history = addQueryToHistory(history, q);
    }

    expect(history).toHaveLength(MAX_SEARCH_HISTORY_ITEMS);
    expect(history).toEqual([
      'subak bali pagi',
      'tari saman gayo',
      'wayang kulit malam',
      'perahu phinisi',
      'tenun ikat indigo',
    ]);

    // Re-running an existing query (different casing) promotes it to the top without duplicating
    const promoted = addQueryToHistory(history, 'Perahu Phinisi');
    expect(promoted).toEqual([
      'Perahu Phinisi',
      'subak bali pagi',
      'tari saman gayo',
      'wayang kulit malam',
      'tenun ikat indigo',
    ]);
  });

  it('removes individual queries cleanly', () => {
    const initial = ['subak bali', 'tari saman', 'tenun sumba'];
    expect(removeQueryFromHistory(initial, 'TARI SAMAN')).toEqual(['subak bali', 'tenun sumba']);
  });

  it('persists, retrieves, sanitizes corrupted data, and clears storage safely', () => {
    const storage = createMemoryStorage();

    saveSemanticSearchHistory(
      ['a', 'b', 'c', 'd', 'e', 'f'],
      storage
    );
    expect(loadSemanticSearchHistory(storage)).toEqual(['a', 'b', 'c', 'd', 'e']);

    // Corrupted JSON recovers cleanly
    storage.setItem(SEMANTIC_SEARCH_HISTORY_KEY, '{broken-json');
    expect(loadSemanticSearchHistory(storage)).toEqual([]);

    // Non-string items and duplicates in stored payload are sanitized
    storage.setItem(
      SEMANTIC_SEARCH_HISTORY_KEY,
      JSON.stringify(['  batik tulis ', 123, null, 'BATIK TULIS', 'topeng cirebon'])
    );
    expect(loadSemanticSearchHistory(storage)).toEqual(['batik tulis', 'topeng cirebon']);
    expect(sanitizeSearchHistory('not-an-array')).toEqual([]);

    clearSemanticSearchHistory(storage);
    expect(loadSemanticSearchHistory(storage)).toEqual([]);
  });
});
