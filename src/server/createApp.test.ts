import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createArchiveApp } from './createApp';

describe('Balai Pelestarian Backend API & Stability Integration Tests', () => {
  let tmpDir: string;
  let storePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balai-test-'));
    storePath = path.join(tmpDir, 'archive.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function setupAdminToken(app: ReturnType<typeof createArchiveApp>['app'], password = 'AdminKurator2026!') {
    const res = await request(app)
      .post('/api/auth/admin-setup')
      .send({ name: 'Admin Uji', password })
      .expect(201);
    return res.body.token as string;
  }

  async function loginAdminToken(app: ReturnType<typeof createArchiveApp>['app'], password = 'AdminKurator2026!') {
    const res = await request(app)
      .post('/api/auth/admin-login')
      .send({ password })
      .expect(200);
    return res.body.token as string;
  }

  async function registerContributorToken(
    app: ReturnType<typeof createArchiveApp>['app'],
    username = 'relawan.uji',
    password = 'Kontributor2026!'
  ) {
    const res = await request(app)
      .post('/api/auth/register-contributor')
      .send({ name: 'Relawan Arsip', username, password })
      .expect(201);
    return res.body.token as string;
  }

  it('exposes /api/health and /api/bootstrap with hydrated faceModel and timestampTemplates', async () => {
    const { app } = createArchiveApp({ storePath });

    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.videosCount).toBeGreaterThan(0);
    expect(health.body.faceModelVersion).toBeGreaterThanOrEqual(1);

    const boot = await request(app).get('/api/bootstrap').expect(200);
    expect(Array.isArray(boot.body.videos)).toBe(true);
    expect(Array.isArray(boot.body.timestampTemplates)).toBe(true);
    expect(boot.body.faceModel).toBeDefined();
    expect(boot.body.faceModel.estimatedAccuracy).toBeGreaterThan(0.5);
  });

  it('recovers cleanly from a corrupted archive.json file on startup', async () => {
    fs.writeFileSync(storePath, '{corrupted json content!!!', 'utf-8');
    const { app } = createArchiveApp({ storePath });

    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.videosCount).toBeGreaterThan(0);
  });

  it('returns HTTP 400 JSON on malformed JSON request bodies without crashing', async () => {
    const { app } = createArchiveApp({ storePath });

    const res = await request(app)
      .post('/api/videos')
      .set('Content-Type', 'application/json')
      .send('{"title": "broken json')
      .expect(400);

    expect(res.body.error).toMatch(/JSON tidak valid/i);
  });

  it('uploads video, validates required fields, and persists across server restart', async () => {
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app);

    await request(app)
      .post('/api/videos')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ title: '', region: 'Solo', eventYear: 1990 })
      .expect(400);

    await request(app)
      .post('/api/videos')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ title: 'Arsip Lama', region: 'Solo', eventYear: 1850 })
      .expect(400);

    const created = await request(app)
      .post('/api/videos')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        title: 'Tari Bedhaya Ketawang\u0000',
        description: 'Dokumentasi tari sakral keraton.',
        region: 'Surakarta',
        province: 'Jawa Tengah',
        eventYear: 1992,
        durationSec: 1800,
        thumbnailUrl: 'javascript:alert(1)', // should be stripped by isSafeMediaSrc
        sceneDetails: ['tari sakral', 'pendopo agung'],
        faces: [null, { personName: 'Ibu Sulastri', role: 'Penari Utama', firstSeenSec: 45 }],
        timestamps: [{ timeSec: 0, title: 'Masuknya Penari', stageType: 'pembukaan' }],
      })
      .expect(201);

    expect(created.body.video.title).toBe('Tari Bedhaya Ketawang');
    expect(created.body.video.thumbnailUrl).toBe('');
    expect(created.body.video.faces).toHaveLength(1);
    expect(created.body.video.faces[0].personName).toBe('Ibu Sulastri');

    // Simulate server restart pointing to same storePath
    const restarted = createArchiveApp({ storePath });
    const boot = await request(restarted.app).get('/api/bootstrap').expect(200);
    expect(boot.body.videos.some((v: { title: string }) => v.title === 'Tari Bedhaya Ketawang')).toBe(
      true
    );
  });

  it('handles like/dislike toggling, watch history, comments, tags, and timestamps', async () => {
    const { app } = createArchiveApp({ storePath });
    const boot = await request(app).get('/api/bootstrap').expect(200);
    const unReacted = boot.body.videos.find(
      (v: { id: string }) => !boot.body.interactions.reactions[v.id]
    );
    const videoId = unReacted ? unReacted.id : 'vid-gamelan-1984';

    await request(app).post(`/api/videos/${videoId}/react`).send({ reaction: 'invalid' }).expect(400);

    const liked = await request(app).post(`/api/videos/${videoId}/react`).send({ reaction: 'like' }).expect(200);
    const likesAfterLike = liked.body.video.likes;
    expect(liked.body.interactions.reactions[videoId]).toBe('like');

    const disliked = await request(app).post(`/api/videos/${videoId}/react`).send({ reaction: 'dislike' }).expect(200);
    expect(disliked.body.video.likes).toBe(likesAfterLike - 1);
    expect(disliked.body.interactions.reactions[videoId]).toBe('dislike');

    const cleared = await request(app).post(`/api/videos/${videoId}/react`).send({ reaction: 'dislike' }).expect(200);
    expect(cleared.body.interactions.reactions[videoId]).toBeUndefined();

    const watched = await request(app).post(`/api/videos/${videoId}/watch`).send({ watchedSec: 300 }).expect(200);
    expect(watched.body.interactions.watchHistorySec[videoId]).toBe(300);

    await request(app).post(`/api/videos/${videoId}/comments`).send({ text: '   ' }).expect(400);
    const comment = await request(app)
      .post(`/api/videos/${videoId}/comments`)
      .send({ author: 'Peneliti', text: 'Catatan penting pada menit ke-2', timestampRefSec: 120 })
      .expect(201);
    expect(comment.body.comment.timestampRefSec).toBe(120);

    const contribToken = await registerContributorToken(app);

    const tagged = await request(app)
      .patch(`/api/videos/${videoId}/tags`)
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ communityCategories: ['Karawitan Klasik'], clothingColors: ['batik parang'] })
      .expect(200);
    expect(tagged.body.video.metadata.communityCategories).toContain('Karawitan Klasik');

    const ts = await request(app)
      .post(`/api/videos/${videoId}/timestamps`)
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ chapters: [{ timeSec: 95, title: 'Masuk Saron Demung', stageType: 'inti' }] })
      .expect(201);
    expect(ts.body.video.timestamps.some((c: { title: string }) => c.title === 'Masuk Saron Demung')).toBe(
      true
    );
  });

  it('trains face model via label, reject, direct frame marking, and batch retrain', async () => {
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app);
    const adminToken = await setupAdminToken(app);
    const videoId = 'vid-gamelan-1984';

    // 1. Reject top suggestion on face-gam-2
    const boot = await request(app).get('/api/bootstrap').expect(200);
    const targetFace = boot.body.videos
      .find((v: { id: string }) => v.id === videoId)
      .faces.find((f: { id: string }) => f.id === 'face-gam-2');
    expect(targetFace.suggestedPersonId).toBeTruthy();

    const rejected = await request(app)
      .post(`/api/videos/${videoId}/faces/face-gam-2/reject`)
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ rejectedPersonId: targetFace.suggestedPersonId })
      .expect(200);
    expect(rejected.body.event.action).toBe('reject_suggestion');

    // 2. Label face-gam-2 with new identity
    const labeled = await request(app)
      .post(`/api/videos/${videoId}/faces/face-gam-2/label`)
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ personName: 'Pak Harjono', role: 'Penabuh Demung', additionalTraits: ['kacamata'] })
      .expect(200);
    expect(labeled.body.faceModel.version).toBeGreaterThanOrEqual(2);
    expect(labeled.body.people.some((p: { name: string }) => p.name === 'Pak Harjono')).toBe(true);

    // 3. Direct frame mark with out-of-bounds coordinates -> clamped safely
    const marked = await request(app)
      .post(`/api/videos/${videoId}/faces`)
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        personName: 'Ki Ageng Suryo',
        role: 'Penabuh Kendhang',
        firstSeenSec: 999999,
        x: 500,
        y: -20,
        width: 200,
        height: 2,
      })
      .expect(201);

    const addedFace = marked.body.video.faces.find(
      (f: { personName: string }) => f.personName === 'Ki Ageng Suryo'
    );
    expect(addedFace).toBeDefined();
    expect(addedFace.box.x).toBeGreaterThanOrEqual(1);
    expect(addedFace.box.x + addedFace.box.width).toBeLessThanOrEqual(100);
    expect(addedFace.firstSeenSec).toBeLessThanOrEqual(marked.body.video.durationSec);

    // 4. Status & batch retrain (admin only)
    const status = await request(app).get('/api/face-model/status').expect(200);
    expect(status.body.faceModel.version).toBe(marked.body.faceModel.version);

    const retrained = await request(app)
      .post('/api/face-model/retrain')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(retrained.body.event.action).toBe('batch_retrain');
    expect(retrained.body.faceModel.version).toBe(status.body.faceModel.version + 1);
  });

  it('supports channels follow, collections management, and Sync API v1 with SSRF protection', async () => {
    const { app } = createArchiveApp({ storePath });
    const adminToken = await setupAdminToken(app);
    const boot = await request(app).get('/api/bootstrap').expect(200);
    const unfollowed = boot.body.channels.find(
      (c: { id: string }) => !boot.body.interactions.followedChannelIds.includes(c.id)
    );
    const channelId = unfollowed ? unfollowed.id : boot.body.channels[0].id;

    // Follow / unfollow
    const followed = await request(app).post(`/api/channels/${channelId}/follow`).expect(200);
    expect(followed.body.interactions.followedChannelIds).toContain(channelId);
    const unfollowedRes = await request(app).post(`/api/channels/${channelId}/follow`).expect(200);
    expect(unfollowedRes.body.interactions.followedChannelIds).not.toContain(channelId);

    // Collections
    const col = await request(app)
      .post('/api/collections')
      .send({ name: 'Riset Gamelan 1980-an', description: 'Arsip terpilih' })
      .expect(201);
    const colId = col.body.collection.id;

    const toggled = await request(app)
      .post(`/api/collections/${colId}/toggle`)
      .send({ videoId: 'vid-gamelan-1984' })
      .expect(200);
    expect(toggled.body.interactions.savedVideoIds).toContain('vid-gamelan-1984');

    // Sync catalog filter
    const catalog = await request(app).get('/api/v1/sync/catalog?region=Yogyakarta').expect(200);
    expect(catalog.body.schemaVersion).toBe('1.0');
    expect(catalog.body.totalRecords).toBeGreaterThanOrEqual(1);

    // Sync push create + upsert (admin only)
    const pushed1 = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        platform: 'Museum Daerah',
        videos: [
          {
            externalId: 'ext-museum-01',
            title: 'Upacara Sekaten 1978',
            region: 'Surakarta',
            eventYear: 1978,
            categories: ['Ritual Adat'],
          },
        ],
      })
      .expect(200);
    expect(pushed1.body.created).toBe(1);

    const pushed2 = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        platform: 'Museum Daerah',
        videos: [
          {
            externalId: 'ext-museum-01',
            title: 'Upacara Sekaten 1978 (Restorasi)',
            region: 'Surakarta',
            eventYear: 1978,
            sceneDetails: ['prosesi gunungan'],
          },
        ],
      })
      .expect(200);
    expect(pushed2.body.updated).toBe(1);

    // Webhook SSRF block & valid registration + delete (admin only)
    await request(app)
      .post('/api/v1/sync/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Internal', url: 'http://127.0.0.1:8080/hook' })
      .expect(400);

    await request(app)
      .post('/api/v1/sync/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Cloud Metadata', url: 'http://169.254.169.254/latest/meta-data' })
      .expect(400);

    const hook = await request(app)
      .post('/api/v1/sync/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Portal Budaya', url: 'https://portal.budaya.example.org/webhook' })
      .expect(201);

    await request(app)
      .delete(`/api/v1/sync/webhooks/${hook.body.webhook.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app).get('/api/unknown-route').expect(404);
  });

  it('returns transparent 502 with deterministic fallbackHits when AI client is unavailable', async () => {
    const { app } = createArchiveApp({
      storePath,
      getAiClient: () => {
        throw new Error('GEMINI_API_KEY tidak tersedia pada mode pengujian');
      },
    });

    const res = await request(app)
      .post('/api/ai/semantic-search')
      .send({ query: 'gamelan pendopo yogyakarta' })
      .expect(502);

    expect(res.body.error).toMatch(/gagal/i);
    expect(Array.isArray(res.body.fallbackHits)).toBe(true);
    expect(res.body.fallbackHits.length).toBeGreaterThan(0);
  });

  it('combines gemini-embedding-2 vectors with weighted exact-keyword boosting and caches video embeddings', async () => {
    const embedCalls: Array<{ model: string; count: number }> = [];

    const mockAiClient = {
      models: {
        embedContent: async (args: {
          model: string;
          contents: Array<{ role?: string; parts?: Array<{ text?: string }> }>;
        }) => {
          embedCalls.push({ model: args.model, count: args.contents.length });
          // Verify each item is a Content object (required by multimodal gemini-embedding-2 batch embedding)
          const embeddings = args.contents.map((entry, idx) => {
            expect(Array.isArray(entry.parts)).toBe(true);
            const text = entry.parts?.[0]?.text ?? '';
            expect(text.length).toBeGreaterThan(0);
            if (idx === 0) return { values: [1, 0, 0] };
            const lower = text.toLowerCase();
            if (lower.includes('ndalem kotagede')) {
              return { values: [0.85, 0.52, 0] };
            }
            if (lower.includes('prailiu') && lower.includes('pewarnaan indigo')) {
              return { values: [0.92, 0.39, 0] };
            }
            return { values: [0, 0, 1] };
          });
          return { embeddings };
        },
      },
    };

    const { app, getStore } = createArchiveApp({
      storePath,
      getAiClient: () => mockAiClient as never,
    });

    const activeCount = getStore().videos.filter((v) => !v.archivedDuplicateOf).length;
    const gamelanVideo = getStore().videos.find((v) => v.id === 'vid-gamelan-1984');
    const sumbaVideo = getStore().videos.find((v) => v.id === 'vid-tenun-1996');
    expect(gamelanVideo).toBeDefined();
    expect(sumbaVideo).toBeDefined();

    // First query: embeds query + all active videos
    const firstRes = await request(app)
      .post('/api/ai/semantic-search')
      .send({ query: 'Ndalem Kotagede' })
      .expect(200);

    expect(firstRes.body.mode).toBe('hybrid-embedding');
    expect(firstRes.body.embeddingModel).toBe('gemini-embedding-2');
    expect(embedCalls).toHaveLength(1);
    expect(embedCalls[0]).toEqual({
      model: 'gemini-embedding-2',
      count: activeCount + 1,
    });

    // Exact keyword match ("Ndalem Kotagede" -> vid-gamelan-1984) must outrank purely semantic hit (vid-tenun-1996)
    // even though vid-tenun-1996 had higher raw cosine similarity (0.92 vs 0.85)
    const hits = firstRes.body.hits as Array<{
      videoId: string;
      score: number;
      matchType: string;
      exactBoost: number;
      semanticScore: number;
    }>;
    expect(hits[0].videoId).toBe(gamelanVideo!.id);
    expect(hits[0].matchType).toBe('hybrid');
    expect(hits[0].exactBoost).toBeGreaterThan(0);

    const semanticOnlyHit = hits.find((h) => h.videoId === sumbaVideo!.id);
    expect(semanticOnlyHit).toBeDefined();
    expect(semanticOnlyHit!.matchType).toBe('semantic');
    expect(semanticOnlyHit!.semanticScore).toBeGreaterThan(0.8);

    // Second query via /api/search/hybrid reuses cached video embeddings (only 1 text embedded: the query)
    const secondRes = await request(app)
      .post('/api/search/hybrid')
      .send({ query: 'musik pendopo kayu' })
      .expect(200);

    expect(secondRes.body.mode).toBe('hybrid-embedding');
    expect(embedCalls).toHaveLength(2);
    expect(embedCalls[1]).toEqual({
      model: 'gemini-embedding-2',
      count: 1,
    });
  });

  it('evaluates face recognition model Precision/Recall/F1/FAR/FRR via GET /api/face-model/evaluate', async () => {
    const { app } = createArchiveApp({ storePath });
    const adminToken = await setupAdminToken(app);

    const res = await request(app)
      .get('/api/face-model/evaluate?threshold=0.65')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const { report } = res.body;

    expect(report).toBeDefined();
    expect(report.threshold).toBeCloseTo(0.65, 2);
    expect(report.totalGenuineTrials).toBeGreaterThan(0);
    expect(report.totalImpostorTrials).toBe(report.totalGenuineTrials);
    expect(report.precision).toBeGreaterThanOrEqual(0);
    expect(report.precision).toBeLessThanOrEqual(1);
    expect(report.recall).toBeGreaterThanOrEqual(0);
    expect(report.recall).toBeLessThanOrEqual(1);
    expect(report.f1Score).toBeGreaterThanOrEqual(0);
    expect(report.f1Score).toBeLessThanOrEqual(1);
    expect(report.far).toBeGreaterThanOrEqual(0);
    expect(report.frr).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(report.thresholdSweep)).toBe(true);
    expect(report.thresholdSweep).toHaveLength(5);
    expect(Array.isArray(report.perPerson)).toBe(true);
    expect(Array.isArray(report.cases)).toBe(true);
  });

  it('detects faces from video frame via Gemini Vision, skips IoU duplicates, and persists new detections', async () => {
    const mockAiClient = {
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            faces: [
              // Overlaps existing face-gam-1 box (x:18, y:40, w:13, h:22 => xMin:180, yMin:400, xMax:310, yMax:620)
              {
                xMin: 185,
                yMin: 405,
                xMax: 305,
                yMax: 615,
                visibilityScore: 0.94,
                traits: ['blangkon-yogya', 'beskap-hitam'],
                estimatedRole: 'Pemain gamelan utama',
              },
              // Distinct new face region
              {
                xMin: 720,
                yMin: 240,
                xMax: 840,
                yMax: 450,
                visibilityScore: 0.89,
                traits: ['blangkon-yogya', 'beskap-hitam', 'penabuh-saron'],
                estimatedRole: 'Pengrawit di sisi kanan pendopo',
              },
            ],
          }),
        }),
      },
    } as never;

    const { app } = createArchiveApp({
      storePath,
      getAiClient: () => mockAiClient,
    });
    const contribToken = await registerContributorToken(app);

    const bootBefore = await request(app).get('/api/bootstrap').expect(200);
    const beforeCount = bootBefore.body.videos.find(
      (v: { id: string }) => v.id === 'vid-gamelan-1984'
    ).faces.length;

    const detected = await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ firstSeenSec: 42 })
      .expect(200);

    expect(detected.body.source).toBe('archive-still');
    expect(detected.body.detectedCount).toBe(2);
    expect(detected.body.addedCount).toBe(1);
    expect(detected.body.skippedDuplicateCount).toBe(1);
    expect(detected.body.video.faces).toHaveLength(beforeCount + 1);

    const newFace = detected.body.detections[0];
    expect(newFace.box.x).toBeGreaterThanOrEqual(70);
    expect(newFace.firstSeenSec).toBe(42);
    expect(newFace.suggestedPersonName).toBeTruthy();

    // Also test uploaded base64 frame path (valid PNG >= 64 bytes)
    const samplePngBase64 = Buffer.alloc(128, 0x41).toString('base64');
    const uploadedRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        imageBase64: `data:image/png;base64,${samplePngBase64}`,
        mimeType: 'image/png',
        firstSeenSec: 60,
      })
      .expect(200);
    expect(uploadedRes.body.source).toBe('uploaded-frame');
    // Both boxes now overlap existing faces so addedCount === 0
    expect(uploadedRes.body.addedCount).toBe(0);
    expect(uploadedRes.body.skippedDuplicateCount).toBe(2);
  });

  it('enforces MIME, size, unknown video, and transparent 502 error handling on vision face detection', async () => {
    const { app } = createArchiveApp({
      storePath,
      getAiClient: () => {
        throw new Error('GEMINI_API_KEY tidak tersedia pada mode pengujian');
      },
    });
    const contribToken = await registerContributorToken(app);

    await request(app)
      .post('/api/videos/no-such-video/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({})
      .expect(404);

    // Unsupported MIME type -> 400
    await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        imageBase64: Buffer.alloc(128, 0x42).toString('base64'),
        mimeType: 'image/gif',
      })
      .expect(400);

    // Too small payload (< 64 bytes) -> 400
    await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        imageBase64: Buffer.from('tiny').toString('base64'),
        mimeType: 'image/jpeg',
      })
      .expect(400);

    // Missing / failing AI key -> transparent 502 (never fabricates detections)
    const failRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/detect-vision')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({})
      .expect(502);
    expect(failRes.body.error).toMatch(/deteksi wajah|GEMINI_API_KEY|gagal/i);
  });

  it('persists per-user horizontal fullscreen preferences via /api/preferences and vertical video orientation on upload', async () => {
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app);

    // Default preference is auto-rotate
    const initial = await request(app).get('/api/preferences').expect(200);
    expect(initial.body.userPreferences.horizontalFullscreenMode).toBe('auto-rotate');

    // Invalid option rejected with 400
    await request(app)
      .patch('/api/preferences')
      .send({ horizontalFullscreenMode: 'bogus-mode' })
      .expect(400);

    // Update to keep-portrait and verify persistence across restart
    const updated = await request(app)
      .patch('/api/preferences')
      .send({ horizontalFullscreenMode: 'keep-portrait' })
      .expect(200);
    expect(updated.body.userPreferences.horizontalFullscreenMode).toBe('keep-portrait');

    // Upload vertical video (requires contributor or admin)
    const verticalUpload = await request(app)
      .post('/api/videos')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        title: 'Dokumentasi Tari Pendet Vertikal',
        region: 'Denpasar',
        eventYear: 2024,
        durationSec: 240,
        orientation: 'portrait',
        aspectRatio: 0.5625,
      })
      .expect(201);
    expect(verticalUpload.body.video.orientation).toBe('portrait');
    expect(verticalUpload.body.video.aspectRatio).toBeCloseTo(0.5625, 3);

    // Restart server & verify preference + vertical video persisted
    const restarted = createArchiveApp({ storePath });
    const boot = await request(restarted.app).get('/api/bootstrap').expect(200);
    expect(boot.body.userPreferences.horizontalFullscreenMode).toBe('keep-portrait');
    const savedVertical = boot.body.videos.find(
      (v: { title: string }) => v.title === 'Dokumentasi Tari Pendet Vertikal'
    );
    expect(savedVertical).toBeDefined();
    expect(savedVertical.orientation).toBe('portrait');
  });

  it('detects near-duplicate videos, resolves with metadata merge, dismisses pairs, and persists across restart', async () => {
    const { app } = createArchiveApp({ storePath });
    const adminToken = await setupAdminToken(app);

    const scanRes = await request(app)
      .get('/api/duplicates')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(scanRes.body.report.duplicatePairs).toHaveLength(3);
    expect(scanRes.body.report.potentialSavingsMb).toBeGreaterThan(1500);

    // Resolve gamelan duplicate pair by keeping master and archiving watermarked TV copy
    const resolveRes = await request(app)
      .post('/api/duplicates/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        keepVideoId: 'vid-gamelan-1984',
        archiveVideoId: 'vid-gamelan-1984-salinan-wm',
        mergeMetadata: true,
      })
      .expect(200);

    expect(resolveRes.body.archivedVideo.archivedDuplicateOf).toBe('vid-gamelan-1984');
    expect(resolveRes.body.keepVideo.metadata.communityCategories).toContain('Salinan Siaran');
    expect(resolveRes.body.report.duplicatePairs).toHaveLength(2);

    // Dismiss one of the remaining duplicate pairs
    const nextPairKey = resolveRes.body.report.duplicatePairs[0].pairKey;
    const dismissRes = await request(app)
      .post('/api/duplicates/dismiss')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pairKey: nextPairKey })
      .expect(200);
    expect(dismissRes.body.dismissedDuplicatePairs).toContain(nextPairKey);
    expect(dismissRes.body.report.duplicatePairs).toHaveLength(1);

    // Verify persistence across server restart (re-login as admin with claimed password)
    const restarted = createArchiveApp({ storePath });
    const restartedAdminToken = await loginAdminToken(restarted.app);
    const afterRestart = await request(restarted.app)
      .get('/api/duplicates')
      .set('Authorization', `Bearer ${restartedAdminToken}`)
      .expect(200);
    expect(afterRestart.body.report.duplicatePairs).toHaveLength(1);
    expect(afterRestart.body.report.archivedDuplicatesCount).toBe(1);
  });

  it('supports following a person independently of channels and editing person bio & multiple aliases', async () => {
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app);
    const boot = await request(app).get('/api/bootstrap').expect(200);
    const initialChannelsFollowed = [...boot.body.interactions.followedChannelIds];
    const sastroBefore = boot.body.people.find((p: { id: string }) => p.id === 'person-sastro');

    // Follow Ki Sastro Wijoyo directly (open to viewer)
    const followRes = await request(app).post('/api/people/person-sastro/follow').expect(200);
    expect(followRes.body.interactions.followedPersonIds).toContain('person-sastro');
    expect(followRes.body.interactions.followedChannelIds).toEqual(initialChannelsFollowed);
    expect(followRes.body.person.followersCount).toBe(sastroBefore.followersCount + 1);

    // Add a new alias and update bio (contributor/admin)
    const patchRes = await request(app)
      .patch('/api/people/person-sastro')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        addAlias: 'Eyang Sastro Kotagede',
        bio: 'Empu karawitan senior yang membina generasi muda di Kotagede.',
      })
      .expect(200);
    expect(patchRes.body.person.aliases).toContain('Eyang Sastro Kotagede');
    expect(patchRes.body.person.bio).toMatch(/Kotagede/);

    // Reject adding canonical name as alias
    await request(app)
      .patch('/api/people/person-sastro')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ addAlias: 'Ki Sastro Wijoyo' })
      .expect(400);

    // Restart & verify persistence
    const restarted = createArchiveApp({ storePath });
    const bootAfter = await request(restarted.app).get('/api/bootstrap').expect(200);
    expect(bootAfter.body.interactions.followedPersonIds).toContain('person-sastro');
    const persistedSastro = bootAfter.body.people.find(
      (p: { id: string }) => p.id === 'person-sastro'
    );
    expect(persistedSastro.aliases).toContain('Eyang Sastro Kotagede');
  });

  it('enforces server-side RBAC across viewer, contributor, and admin roles and never leaks credentials', async () => {
    const { app } = createArchiveApp({ storePath });

    // 1. Guest Viewer (unauthenticated) is blocked with 403 on contributor & admin routes
    await request(app)
      .post('/api/videos')
      .send({ title: 'Uji Penonton', region: 'Solo', eventYear: 1995 })
      .expect(403);
    await request(app)
      .patch('/api/people/person-sastro')
      .send({ addAlias: 'Alias Ilegal' })
      .expect(403);
    await request(app)
      .post('/api/videos/vid-gamelan-1984/faces/face-gam-2/label')
      .send({ personName: 'Anonim' })
      .expect(403);
    await request(app).get('/api/duplicates').expect(403);
    await request(app).post('/api/face-model/retrain').expect(403);
    await request(app).get('/api/face-model/evaluate').expect(403);
    await request(app).get('/api/admin/users').expect(403);

    // Bootstrap for viewer strips authStore and hides admin webhooks/logs
    const viewerBoot = await request(app).get('/api/bootstrap').expect(200);
    expect(viewerBoot.body.authStore).toBeUndefined();
    expect(viewerBoot.body.webhooks).toEqual([]);
    expect(viewerBoot.body.syncLogs).toEqual([]);
    expect(viewerBoot.body.auth.user.role).toBe('viewer');
    expect(viewerBoot.body.auth.adminSetupRequired).toBe(true);

    // 2. Contributor can register, log in, and use contributor routes, but gets 403 on Admin routes
    const contribToken = await registerContributorToken(app, 'dina.arsip', 'SandiDina2026!');
    await request(app)
      .post('/api/auth/login')
      .send({ username: 'dina.arsip', password: 'WrongPassword!' })
      .expect(401);

    await request(app)
      .patch('/api/people/person-sastro')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ addAlias: 'Mbah Sastro Kotagede' })
      .expect(200);

    await request(app)
      .get('/api/duplicates')
      .set('Authorization', `Bearer ${contribToken}`)
      .expect(403);
    await request(app)
      .post('/api/face-model/retrain')
      .set('Authorization', `Bearer ${contribToken}`)
      .expect(403);
    await request(app)
      .get('/api/face-model/evaluate')
      .set('Authorization', `Bearer ${contribToken}`)
      .expect(403);
    await request(app)
      .post('/api/v1/sync/webhooks')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ name: 'Test', url: 'https://example.org/hook' })
      .expect(403);
    await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${contribToken}`)
      .expect(403);

    // 3. One-time Admin setup claims password and immediately locks itself against second claim
    const adminToken = await setupAdminToken(app, 'AdminUtama2026!');
    await request(app)
      .post('/api/auth/admin-setup')
      .send({ password: 'AttemptedOverride99!' })
      .expect(409);

    const adminUsers = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminUsers.body.contributors).toHaveLength(1);
    expect(adminUsers.body.contributors[0].username).toBe('dina.arsip');
    expect(adminUsers.body.contributors[0].passwordHash).toBeUndefined();

    // 4. Configured ADMIN_PASSCODE overrides any claimed fallback hash
    const envOverrideApp = createArchiveApp({
      storePath,
      adminPasscode: 'EnvSecretOverride2026!',
    });
    await request(envOverrideApp.app)
      .post('/api/auth/admin-login')
      .send({ password: 'AdminUtama2026!' })
      .expect(401);
    await request(envOverrideApp.app)
      .post('/api/auth/admin-login')
      .send({ password: 'EnvSecretOverride2026!' })
      .expect(200);
  });

  it('supports video-page frame thumbnails, custom catalog thumbnails, replay heatmaps, broken-video reports, and safe archival downloads', async () => {
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app, 'kurator.frame', 'SandiFrame2026!');

    // 1. Guest viewer cannot change video thumbnail frame (403)
    await request(app)
      .patch('/api/videos/vid-gamelan-1984/thumbnail-frame')
      .send({ videoFrameTimeSec: 120 })
      .expect(403);

    // 2. Rejects SVG data URL payloads for XSS safety
    await request(app)
      .patch('/api/videos/vid-gamelan-1984/thumbnail-frame')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ customThumbnailUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })
      .expect(400);

    // 3. Contributor saves video-page frame point & safe JPEG custom catalog thumbnail
    const safeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const patchRes = await request(app)
      .patch('/api/videos/vid-gamelan-1984/thumbnail-frame')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        videoFrameTimeSec: 345,
        customThumbnailUrl: safeJpeg,
      })
      .expect(200);
    expect(patchRes.body.video.videoFrameTimeSec).toBe(345);
    expect(patchRes.body.video.customThumbnailUrl).toBe(safeJpeg);

    // 4. Watch progress updates replayHeatmap for popular hover previews
    const watchRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/watch')
      .send({ watchedSec: 600 })
      .expect(200);
    expect(Array.isArray(watchRes.body.video.replayHeatmap)).toBe(true);
    expect(watchRes.body.video.replayHeatmap).toHaveLength(16);

    // 5. Viewer can report a broken/unplayable video (and invalid reason returns 400)
    await request(app)
      .post('/api/videos/vid-gamelan-1984/reports')
      .send({ reason: 'alasan-tidak-sah' })
      .expect(400);

    const reportRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/reports')
      .send({
        reason: 'video-rusak',
        details: 'Gambar terputus pada menit keempat.',
        reporterName: 'Budi',
        timestampSec: 240,
      })
      .expect(201);
    expect(reportRes.body.report.reason).toBe('video-rusak');
    expect(reportRes.body.report.timestampSec).toBe(240);
    expect(reportRes.body.video.reports).toHaveLength(1);

    // 6. Safe archival download streams real MP4 by default and JSON manifest when ?format=metadata
    const dlMp4 = await request(app).get('/api/videos/vid-gamelan-1984/download').expect(200);
    expect(dlMp4.headers['content-type']).toMatch(/^video\/mp4/);
    expect(dlMp4.headers['content-disposition']).toMatch(/^attachment; filename=".*\.mp4"$/);
    expect(dlMp4.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.isBuffer(dlMp4.body) ? dlMp4.body.length : 0).toBeGreaterThan(1024);

    const dlMeta = await request(app)
      .get('/api/videos/vid-gamelan-1984/download?format=metadata')
      .expect(200);
    expect(dlMeta.headers['content-disposition']).toMatch(/^attachment; filename=".*\.json"$/);
    expect(dlMeta.headers['x-content-type-options']).toBe('nosniff');
    const pkg = JSON.parse(dlMeta.text);
    expect(pkg.accessionCode).toBe('BP.1984.014');
    expect(pkg.videoFrameTimeSec).toBe(345);

    // 7. Persists across restart
    const restarted = createArchiveApp({ storePath });
    const bootAfter = await request(restarted.app).get('/api/bootstrap').expect(200);
    const persisted = bootAfter.body.videos.find(
      (v: { id: string }) => v.id === 'vid-gamelan-1984'
    );
    expect(persisted.videoFrameTimeSec).toBe(345);
    expect(persisted.customThumbnailUrl).toBe(safeJpeg);
    expect(persisted.reports).toHaveLength(1);
  });

  it('streams playable MP4 videos with HTTP 206 Partial Content and validates authenticated media uploads', async () => {
    // 1. Seeded archival MP4 streams via default public/media directory with 206 Range support
    const { app } = createArchiveApp({ storePath });
    const fullHead = await request(app).head('/api/media/vid-gamelan-1984.mp4').expect(200);
    expect(fullHead.headers['accept-ranges']).toBe('bytes');
    expect(fullHead.headers['content-type']).toMatch(/^video\/mp4/);
    const totalLength = Number(fullHead.headers['content-length']);
    expect(totalLength).toBeGreaterThan(10000);

    const partial = await request(app)
      .get('/api/media/vid-gamelan-1984.mp4')
      .set('Range', 'bytes=0-1023')
      .expect(206);
    expect(partial.headers['content-range']).toBe(`bytes 0-1023/${totalLength}`);
    expect(partial.headers['accept-ranges']).toBe('bytes');
    expect(partial.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.isBuffer(partial.body) ? partial.body.length : 0).toBe(1024);

    // Out-of-bounds range -> 416
    await request(app)
      .get('/api/media/vid-gamelan-1984.mp4')
      .set('Range', `bytes=${totalLength + 500}-${totalLength + 999}`)
      .expect(416);

    // Invalid filename -> 400
    await request(app).get('/api/media/evil.svg').expect(400);

    // 2. Authenticated media upload in isolated temporary mediaDir
    const mediaDir = path.join(tmpDir, 'media');
    const isolated = createArchiveApp({ storePath, mediaDir });
    const contribToken = await registerContributorToken(
      isolated.app,
      'unggah.media',
      'SandiMedia2026!'
    );

    // Minimal valid ISO BMFF ftyp MP4 header buffer
    const validMp4Header = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'ascii'),
      Buffer.alloc(128, 0x00),
    ]);

    // Guest viewer is rejected (403)
    await request(isolated.app)
      .post('/api/media/upload')
      .set('Content-Type', 'video/mp4')
      .send(validMp4Header)
      .expect(403);

    // Non-video payload is rejected (400)
    await request(isolated.app)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${contribToken}`)
      .set('Content-Type', 'video/mp4')
      .send(Buffer.from('<html><script>alert(1)</script></html>', 'utf-8'))
      .expect(400);

    // Valid MP4 upload succeeds and is immediately streamable with HTTP 206
    const uploaded = await request(isolated.app)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${contribToken}`)
      .set('Content-Type', 'video/mp4')
      .set('X-File-Name', 'tari_uji_2026.mp4')
      .send(validMp4Header)
      .expect(201);

    expect(uploaded.body.videoUrl).toMatch(/^\/api\/media\/upload-.*\.mp4$/);
    expect(uploaded.body.sizeBytes).toBe(validMp4Header.length);

    const streamed = await request(isolated.app)
      .get(uploaded.body.videoUrl)
      .set('Range', 'bytes=0-15')
      .expect(206);
    expect(Buffer.isBuffer(streamed.body) ? streamed.body.length : 0).toBe(16);
  });

  it('supports hybrid playback sources (DoodStream, Filemoon, Vidara, Streamtape, Direct CDN), RBAC, allowlists, persistence across restarts, and server-side API push', async () => {
    // 1. Without API keys configured, providerStatus reports false (never leaks secrets) and push returns 503
    const { app } = createArchiveApp({ storePath });
    const contribToken = await registerContributorToken(app, 'hybrid.kurator', 'SandiHybrid2026!');

    const statusRes = await request(app).get('/api/providers/status').expect(200);
    expect(statusRes.headers['cache-control']).toBe('no-store');
    expect(statusRes.body.providerStatus).toEqual({
      doodstreamConfigured: false,
      filemoonConfigured: false,
      vidaraConfigured: false,
      streamtapeConfigured: false,
    });

    const boot = await request(app).get('/api/bootstrap').expect(200);
    expect(boot.headers['cache-control']).toBe('no-store');
    expect(boot.body.providerStatus).toEqual({
      doodstreamConfigured: false,
      filemoonConfigured: false,
      vidaraConfigured: false,
      streamtapeConfigured: false,
    });

    // Guest viewer is blocked from managing sources (403)
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .send({ provider: 'filemoon', input: 'tnklyibwwpsh' })
      .expect(403);
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .send({ provider: 'vidara' })
      .expect(403);

    // Push returns 503 when credentials are unset for any supported external host
    for (const host of ['doodstream', 'filemoon', 'vidara', 'streamtape'] as const) {
      await request(app)
        .post('/api/videos/vid-gamelan-1984/sources/push')
        .set('Authorization', `Bearer ${contribToken}`)
        .send({ provider: host })
        .expect(503);
    }

    // Reject disallowed embed hosts and private SSRF direct URLs (400)
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ provider: 'filemoon', input: 'https://evil.example/e/tnklyibwwpsh' })
      .expect(400);
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ provider: 'vidara', input: 'https://vidara.to/api' })
      .expect(400);
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ provider: 'streamtape', input: 'https://evil.example/e/l4K3pBlRKAC7g2M' })
      .expect(400);
    await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({ provider: 'direct', input: 'https://127.0.0.1/internal.mp4' })
      .expect(400);

    // Contributor adds Filemoon, DoodStream, Vidara, and Streamtape mirrors manually
    const addFilemoon = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        provider: 'filemoon',
        input: 'https://filemoon.sx/d/tnklyibwwpsh',
        label: 'Filemoon Cadangan',
        qualityLabel: 'HD',
      })
      .expect(201);
    expect(addFilemoon.body.source.url).toBe('https://filemoon.sx/e/tnklyibwwpsh');
    expect(addFilemoon.body.source.fileCode).toBe('tnklyibwwpsh');
    expect(addFilemoon.body.source.playbackType).toBe('iframe');

    const addDood = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        provider: 'doodstream',
        input: 'doodcode7788',
      })
      .expect(201);
    expect(addDood.body.source.url).toBe('https://doodstream.com/e/doodcode7788');
    expect(addDood.body.source.fileCode).toBe('doodcode7788');

    const addVidara = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        provider: 'vidara',
        input: 'https://vidara.so/v/VidaraCode01',
        label: 'Vidara HD',
      })
      .expect(201);
    expect(addVidara.body.source.url).toBe('https://vidara.so/e/VidaraCode01');
    expect(addVidara.body.source.fileCode).toBe('VidaraCode01');

    const addStreamtape = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${contribToken}`)
      .send({
        provider: 'streamtape',
        input: 'https://streamtape.com/v/TapeId9988AA/gamelan.mp4',
        label: 'Streamtape 720p',
      })
      .expect(201);
    expect(addStreamtape.body.source.url).toBe('https://streamtape.com/e/TapeId9988AA');
    expect(addStreamtape.body.source.fileCode).toBe('TapeId9988AA');

    // Delete DoodStream manual mirror
    const delRes = await request(app)
      .delete(`/api/videos/vid-gamelan-1984/sources/${addDood.body.source.id}`)
      .set('Authorization', `Bearer ${contribToken}`)
      .expect(200);
    expect(
      delRes.body.video.sources.some((s: { id: string }) => s.id === addDood.body.source.id)
    ).toBe(false);
    expect(
      delRes.body.video.sources.some((s: { id: string }) => s.id === addFilemoon.body.source.id)
    ).toBe(true);

    // 2. Server-side 2-step push to DoodStream, Filemoon, Vidara, and Streamtape APIs
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);

      if (url.startsWith('https://doodapi.com/api/upload/server')) {
        return new Response(
          JSON.stringify({ status: 200, msg: 'OK', result: 'https://upload-node.doodcdn.io/upload/01' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://upload-node.doodcdn.io/upload/01')) {
        return new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            result: [{ filecode: 'pushedDood99', protected_embed: 'https://doodstream.com/e/pushedDood99' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.byse.sx/upload/server')) {
        return new Response(
          JSON.stringify({ status: 200, msg: 'OK', result: 'https://s22.filemooncdn.net/upload/01' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s22.filemooncdn.net/upload/01')) {
        return new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            files: [{ filecode: 'pushedMoon88', filename: 'vid-gamelan-1984.mp4', status: 'OK' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.vidara.so/v1/upload/server')) {
        return new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            result: { upload_server: 'https://s1.vidara.so/api/upload' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s1.vidara.so/api/upload')) {
        return new Response(
          JSON.stringify({
            url: 'https://vidara.so/v/pushedVidara77',
            title: 'vid-gamelan-1984.mp4',
            video_id: 2494951,
            filecode: 'pushedVidara77',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.streamtape.com/file/ul')) {
        return new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            result: {
              url: 'https://3652634755.tapecontent.net/xfsproupload/tok123',
              valid_until: '2026-12-31 23:59:59',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://3652634755.tapecontent.net/xfsproupload/tok123')) {
        return new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            result: {
              id: 'pushedTape66',
              url: 'https://streamtape.com/v/pushedTape66/vid-gamelan-1984.mp4',
              name: 'vid-gamelan-1984.mp4',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const configuredApp = createArchiveApp({
      storePath,
      doodstreamApiKey: 'test-dood-secret-key',
      filemoonApiKey: 'test-moon-secret-key',
      vidaraApiKey: 'test-vidara-secret-key',
      streamtapeApiLogin: 'test-tape-login',
      streamtapeApiKey: 'test-tape-secret-key',
      externalFetch: mockFetch,
    });

    const loginRes = await request(configuredApp.app)
      .post('/api/auth/login')
      .send({ username: 'hybrid.kurator', password: 'SandiHybrid2026!' })
      .expect(200);
    const token2 = loginRes.body.token as string;

    const statusConfigured = await request(configuredApp.app)
      .get('/api/providers/status')
      .expect(200);
    expect(statusConfigured.body.providerStatus).toEqual({
      doodstreamConfigured: true,
      filemoonConfigured: true,
      vidaraConfigured: true,
      streamtapeConfigured: true,
    });
    expect(JSON.stringify(statusConfigured.body)).not.toContain('test-dood-secret-key');
    expect(JSON.stringify(statusConfigured.body)).not.toContain('test-moon-secret-key');
    expect(JSON.stringify(statusConfigured.body)).not.toContain('test-vidara-secret-key');
    expect(JSON.stringify(statusConfigured.body)).not.toContain('test-tape-login');
    expect(JSON.stringify(statusConfigured.body)).not.toContain('test-tape-secret-key');

    const pushDood = await request(configuredApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${token2}`)
      .send({ provider: 'doodstream' })
      .expect(201);
    expect(pushDood.body.source.url).toBe('https://doodstream.com/e/pushedDood99');
    expect(pushDood.body.source.fileCode).toBe('pushedDood99');

    const pushMoon = await request(configuredApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${token2}`)
      .send({ provider: 'filemoon' })
      .expect(201);
    expect(pushMoon.body.source.url).toBe('https://filemoon.sx/e/pushedMoon88');
    expect(pushMoon.body.source.fileCode).toBe('pushedMoon88');

    const pushVidara = await request(configuredApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${token2}`)
      .send({ provider: 'vidara' })
      .expect(201);
    expect(pushVidara.body.source.url).toBe('https://vidara.to/e/pushedVidara77');
    expect(pushVidara.body.source.fileCode).toBe('pushedVidara77');

    const pushStreamtape = await request(configuredApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${token2}`)
      .send({ provider: 'streamtape' })
      .expect(201);
    expect(pushStreamtape.body.source.url).toBe('https://streamtape.com/e/pushedTape66');
    expect(pushStreamtape.body.source.fileCode).toBe('pushedTape66');

    // Re-pushing the same Streamtape video deduplicates instead of creating duplicate buttons
    const pushStreamtapeAgain = await request(configuredApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${token2}`)
      .send({ provider: 'streamtape' })
      .expect(201);
    const matchingTapeEntries = pushStreamtapeAgain.body.video.sources.filter(
      (s: { provider: string; fileCode?: string }) =>
        s.provider === 'streamtape' && s.fileCode === 'pushedTape66'
    );
    expect(matchingTapeEntries).toHaveLength(1);

    expect(calls.some((u) => u.startsWith('https://doodapi.com/api/upload/server'))).toBe(true);
    expect(calls.some((u) => u.startsWith('https://api.byse.sx/upload/server'))).toBe(true);
    expect(calls.some((u) => u.startsWith('https://api.vidara.so/v1/upload/server'))).toBe(true);
    expect(calls.some((u) => u.startsWith('https://api.streamtape.com/file/ul'))).toBe(true);

    // 3. Full persistence verification across server restart (both /api/bootstrap and /api/videos/:id/sources)
    const restartedApp = createArchiveApp({ storePath });
    const sourcesAfterRestart = await request(restartedApp.app)
      .get('/api/videos/vid-gamelan-1984/sources')
      .expect(200);
    expect(sourcesAfterRestart.headers['cache-control']).toBe('no-store');
    const persistedUrls = sourcesAfterRestart.body.sources.map((s: { url: string }) => s.url);
    expect(persistedUrls).toContain('https://filemoon.sx/e/tnklyibwwpsh');
    expect(persistedUrls).toContain('https://vidara.so/e/VidaraCode01');
    expect(persistedUrls).toContain('https://streamtape.com/e/TapeId9988AA');
    expect(persistedUrls).toContain('https://doodstream.com/e/pushedDood99');
    expect(persistedUrls).toContain('https://filemoon.sx/e/pushedMoon88');
    expect(persistedUrls).toContain('https://vidara.to/e/pushedVidara77');
    expect(persistedUrls).toContain('https://streamtape.com/e/pushedTape66');
    expect(persistedUrls).not.toContain('https://doodstream.com/e/doodcode7788');

    const bootAfterRestart = await request(restartedApp.app).get('/api/bootstrap').expect(200);
    const restartedVideo = bootAfterRestart.body.videos.find(
      (v: { id: string }) => v.id === 'vid-gamelan-1984'
    );
    expect(restartedVideo.sources.map((s: { url: string }) => s.url)).toEqual(persistedUrls);

    // 4. Rejects partial Streamtape credentials (login without key -> 503) & SSRF private upload server URL (502)
    const partialTapeApp = createArchiveApp({
      storePath,
      streamtapeApiLogin: 'only-login',
      streamtapeApiKey: '',
    });
    const loginPartial = await request(partialTapeApp.app)
      .post('/api/auth/login')
      .send({ username: 'hybrid.kurator', password: 'SandiHybrid2026!' })
      .expect(200);
    await request(partialTapeApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${loginPartial.body.token}`)
      .send({ provider: 'streamtape' })
      .expect(503);

    const ssrfApp = createArchiveApp({
      storePath,
      filemoonApiKey: 'test-moon-secret-key',
      vidaraApiKey: 'test-vidara-secret-key',
      streamtapeApiLogin: 'test-tape-login',
      streamtapeApiKey: 'test-tape-secret-key',
      externalFetch: async () =>
        new Response(
          JSON.stringify({
            status: 200,
            msg: 'OK',
            result: { upload_server: 'https://169.254.169.254/latest', url: 'https://127.0.0.1/ul' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    const loginRes3 = await request(ssrfApp.app)
      .post('/api/auth/login')
      .send({ username: 'hybrid.kurator', password: 'SandiHybrid2026!' })
      .expect(200);
    await request(ssrfApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${loginRes3.body.token}`)
      .send({ provider: 'vidara' })
      .expect(502);
    await request(ssrfApp.app)
      .post('/api/videos/vid-gamelan-1984/sources/push')
      .set('Authorization', `Bearer ${loginRes3.body.token}`)
      .send({ provider: 'streamtape' })
      .expect(502);
  });
});
