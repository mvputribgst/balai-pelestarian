export const SEMANTIC_SEARCH_HISTORY_KEY = 'balai-pelestarian-semantic-search-history';
export const MAX_SEARCH_HISTORY_ITEMS = 5;

export function normalizeSearchQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function sanitizeSearchHistory(
  raw: unknown,
  maxItems: number = MAX_SEARCH_HISTORY_ITEMS
): string[] {
  if (!Array.isArray(raw) || maxItems <= 0) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const normalized = normalizeSearchQuery(entry);
    if (!normalized) continue;
    const key = normalized.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(normalized);
    if (cleaned.length >= maxItems) break;
  }

  return cleaned;
}

export function addQueryToHistory(
  history: string[],
  query: string,
  maxItems: number = MAX_SEARCH_HISTORY_ITEMS
): string[] {
  const normalized = normalizeSearchQuery(query);
  if (!normalized || maxItems <= 0) {
    return sanitizeSearchHistory(history, maxItems);
  }
  const targetKey = normalized.toLocaleLowerCase();
  const filtered = sanitizeSearchHistory(history, maxItems).filter(
    (item) => item.toLocaleLowerCase() !== targetKey
  );
  return [normalized, ...filtered].slice(0, maxItems);
}

export function removeQueryFromHistory(history: string[], query: string): string[] {
  const targetKey = normalizeSearchQuery(query).toLocaleLowerCase();
  if (!targetKey) return history;
  return history.filter((item) => normalizeSearchQuery(item).toLocaleLowerCase() !== targetKey);
}

function getSafeStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSemanticSearchHistory(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string[] {
  const store = getSafeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(SEMANTIC_SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSearchHistory(parsed, MAX_SEARCH_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveSemanticSearchHistory(
  history: string[],
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string[] {
  const sanitized = sanitizeSearchHistory(history, MAX_SEARCH_HISTORY_ITEMS);
  const store = getSafeStorage(storage);
  if (!store) return sanitized;
  try {
    if (sanitized.length === 0) {
      store.removeItem(SEMANTIC_SEARCH_HISTORY_KEY);
    } else {
      store.setItem(SEMANTIC_SEARCH_HISTORY_KEY, JSON.stringify(sanitized));
    }
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
  return sanitized;
}

export function clearSemanticSearchHistory(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.removeItem(SEMANTIC_SEARCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}
