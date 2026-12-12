import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveApi, requestJson } from './api';

describe('requestJson & archiveApi client resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns parsed JSON on HTTP 200 responses', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok', count: 3 }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const data = await requestJson<{ status: string; count: number }>('/api/health');
    expect(data).toEqual({ status: 'ok', count: 3 });
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      })
    );
  });

  it('propagates server error message, HTTP status, and fallbackHits on failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({
          error: 'AI sedang sibuk',
          fallbackHits: [{ videoId: 'v-1', score: 0.8, reason: 'Cocok lokal', matchedFacets: [] }],
        }),
      })
    );

    await expect(archiveApi.semanticSearchAi('gamelan')).rejects.toMatchObject({
      message: 'AI sedang sibuk',
      status: 502,
      fallbackHits: [{ videoId: 'v-1', score: 0.8, reason: 'Cocok lokal', matchedFacets: [] }],
    });
  });

  it('surfaces a clean timeout message when fetch aborts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'))
    );

    await expect(requestJson('/api/bootstrap', { timeoutMs: 5 })).rejects.toThrow(
      /batas waktu tunggu/i
    );
  });

  it('URL-encodes dynamic path segments for face labeling and webhook deletion', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ webhooks: [] }),
    });
    vi.stubGlobal('fetch', mockFetch);

    await archiveApi.deleteWebhook('wh/special id');
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/v1/sync/webhooks/wh%2Fspecial%20id',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('rejects non-JSON HTTP 200 responses instead of returning an empty object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      })
    );

    await expect(requestJson('/api/videos/vid-gamelan-1984/watch', { method: 'POST' })).rejects.toThrow(
      /bukan JSON/i
    );
  });
});

