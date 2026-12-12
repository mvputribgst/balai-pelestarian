// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createArchiveApp } from './createApp.ts';
import { isCloudSqlConfigured } from '../db/index.ts';

function makeTempStore(): { dir: string; storePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balai-cloudsql-auth-'));
  return { dir, storePath: path.join(dir, 'archive.json') };
}

describe('Firebase Auth & Cloud SQL configuration', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects unauthenticated or invalid Bearer tokens on /api/auth/firebase-sync', async () => {
    const { dir, storePath } = makeTempStore();
    tempDirs.push(dir);
    const { app } = createArchiveApp({
      storePath,
      useDatabase: false,
      verifyFirebaseToken: async () => null,
    });

    const missingRes = await request(app).post('/api/auth/firebase-sync');
    expect(missingRes.status).toBe(401);

    const invalidRes = await request(app)
      .post('/api/auth/firebase-sync')
      .set('Authorization', 'Bearer bad-token');
    expect(invalidRes.status).toBe(401);
  });

  it('grants contributor role via verified Firebase ID token while blocking admin-only routes', async () => {
    const { dir, storePath } = makeTempStore();
    tempDirs.push(dir);
    const { app } = createArchiveApp({
      storePath,
      useDatabase: false,
      verifyFirebaseToken: async (header) => {
        if (header === 'Bearer valid-firebase-token') {
          return {
            uid: 'fb-uid-12345',
            email: 'kurator.lapangan@example.com',
            name: 'Kurator Lapangan',
          };
        }
        return null;
      },
    });

    const syncRes = await request(app)
      .post('/api/auth/firebase-sync')
      .set('Authorization', 'Bearer valid-firebase-token');
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.user.role).toBe('contributor');
    expect(syncRes.body.user.name).toBe('Kurator Lapangan');
    expect(syncRes.body.user.username).toBe('kurator.lapangan@example.com');

    // Contributor can link an external Vidara source mirror
    const addSourceRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', 'Bearer valid-firebase-token')
      .send({
        provider: 'vidara',
        input: 'vidaraCode99',
        label: 'Vidara Firebase Test',
      });
    expect(addSourceRes.status).toBe(201);
    expect(addSourceRes.body.source.provider).toBe('vidara');
    expect(addSourceRes.body.source.addedBy).toBe('Kurator Lapangan');

    // Contributor cannot access admin-only user directory
    const adminRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', 'Bearer valid-firebase-token');
    expect(adminRes.status).toBe(403);
  });

  it('detects discrete SQL_* environment variables without using DATABASE_URL', () => {
    const saved = {
      SQL_HOST: process.env.SQL_HOST,
      SQL_USER: process.env.SQL_USER,
      SQL_PASSWORD: process.env.SQL_PASSWORD,
      SQL_DB_NAME: process.env.SQL_DB_NAME,
    };

    try {
      delete process.env.SQL_HOST;
      delete process.env.SQL_USER;
      delete process.env.SQL_PASSWORD;
      delete process.env.SQL_DB_NAME;
      expect(isCloudSqlConfigured()).toBe(false);

      process.env.SQL_HOST = '127.0.0.1';
      process.env.SQL_USER = 'app_user';
      process.env.SQL_PASSWORD = 'secret';
      process.env.SQL_DB_NAME = 'balai_db';
      expect(isCloudSqlConfigured()).toBe(true);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) {
          delete process.env[k];
        } else {
          process.env[k] = v;
        }
      }
    }
  });
});

function extractCookiePair(setCookieHeader: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = list.find((entry) => entry.startsWith(`${name}=`));
  if (!match) return '';
  return match.split(';')[0] ?? '';
}

function getSetCookieLine(setCookieHeader: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return list.find((entry) => entry.startsWith(`${name}=`)) ?? '';
}

describe('Persistent local Contributor and Admin cookie sessions', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('issues HttpOnly Secure SameSite=None Partitioned cookies and keeps Contributor & Admin sessions active across server restarts', async () => {
    const { dir, storePath } = makeTempStore();
    tempDirs.push(dir);

    const { app: appBeforeRestart } = createArchiveApp({
      storePath,
      useDatabase: false,
      verifyFirebaseToken: async () => null,
    });

    // 1. Register local Contributor
    const contribRes = await request(appBeforeRestart)
      .post('/api/auth/register-contributor')
      .send({
        name: 'Siti Arsiparis',
        username: 'siti.arsip',
        password: 'PasswordKuat123!',
      });
    expect(contribRes.status).toBe(201);
    const contribSetCookie = getSetCookieLine(contribRes.headers['set-cookie'], 'bp_session');
    expect(contribSetCookie).toContain('HttpOnly');
    expect(contribSetCookie).toContain('Secure');
    expect(contribSetCookie).toContain('SameSite=None');
    expect(contribSetCookie).toContain('Partitioned');
    expect(contribSetCookie).toContain('Path=/');
    expect(contribSetCookie).toContain('Max-Age=604800');
    const contribCookie = extractCookiePair(contribRes.headers['set-cookie'], 'bp_session');
    expect(contribCookie).toMatch(/^bp_session=[A-Za-z0-9_-]{40,}$/);

    // 2. Claim Admin Kurator
    const adminRes = await request(appBeforeRestart)
      .post('/api/auth/admin-setup')
      .send({
        name: 'Kurator Kepala',
        username: 'kurator.utama',
        password: 'AdminPassword123!',
      });
    expect(adminRes.status).toBe(201);
    const adminSetCookie = getSetCookieLine(adminRes.headers['set-cookie'], 'bp_session');
    expect(adminSetCookie).toContain('HttpOnly');
    expect(adminSetCookie).toContain('Secure');
    expect(adminSetCookie).toContain('SameSite=None');
    expect(adminSetCookie).toContain('Partitioned');
    const adminCookie = extractCookiePair(adminRes.headers['set-cookie'], 'bp_session');
    expect(adminCookie).toMatch(/^bp_session=[A-Za-z0-9_-]{40,}$/);

    // Verify stored store file never saves plaintext session tokens
    const rawStore = fs.readFileSync(storePath, 'utf8');
    expect(rawStore).not.toContain(contribCookie.replace('bp_session=', ''));
    expect(rawStore).not.toContain(adminCookie.replace('bp_session=', ''));

    // 3. Simulate a full server restart with a brand-new Express app instance & fresh secret
    const { app: appAfterRestart } = createArchiveApp({
      storePath,
      useDatabase: false,
      verifyFirebaseToken: async () => null,
    });

    const contribStatus = await request(appAfterRestart)
      .get('/api/auth/status')
      .set('Cookie', contribCookie);
    expect(contribStatus.status).toBe(200);
    expect(contribStatus.headers['cache-control']).toContain('no-store');
    expect(contribStatus.body.user.role).toBe('contributor');
    expect(contribStatus.body.user.username).toBe('siti.arsip');

    const contribBootstrap = await request(appAfterRestart)
      .get('/api/bootstrap')
      .set('Cookie', contribCookie);
    expect(contribBootstrap.status).toBe(200);
    expect(contribBootstrap.body.auth.user.role).toBe('contributor');
    expect(contribBootstrap.body.authStore).toBeUndefined();

    const adminStatus = await request(appAfterRestart)
      .get('/api/auth/status')
      .set('Cookie', adminCookie);
    expect(adminStatus.status).toBe(200);
    expect(adminStatus.body.user.role).toBe('admin');
    expect(adminStatus.body.user.username).toBe('admin');
    expect(adminStatus.body.user.name).toBe('Kurator Kepala');

    // Admin can still access admin-only route using only the persisted cookie after restart
    const adminUsers = await request(appAfterRestart)
      .get('/api/admin/users')
      .set('Cookie', adminCookie);
    expect(adminUsers.status).toBe(200);
    expect(Array.isArray(adminUsers.body.contributors)).toBe(true);
    expect(adminUsers.body.contributors.some((c: { username: string }) => c.username === 'siti.arsip')).toBe(true);
  });

  it('enforces CSRF header or same-origin check on cookie-authenticated mutations and revokes sessions on logout', async () => {
    const { dir, storePath } = makeTempStore();
    tempDirs.push(dir);

    const { app } = createArchiveApp({
      storePath,
      useDatabase: false,
      verifyFirebaseToken: async () => null,
    });

    const regRes = await request(app)
      .post('/api/auth/register-contributor')
      .send({
        name: 'Budi Pengarsip',
        username: 'budi.arsip',
        password: 'PasswordKuat123!',
      });
    expect(regRes.status).toBe(201);
    const cookie = extractCookiePair(regRes.headers['set-cookie'], 'bp_session');
    const bearerToken = regRes.body.token as string;

    // Cross-site cookie-only POST without X-Requested-With or matching Origin is rejected (CSRF guard)
    const blockedRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil-site.example')
      .send({
        provider: 'vidara',
        input: 'csrfTestCode1',
        label: 'Blocked Mirror',
      });
    expect(blockedRes.status).toBe(403);

    // Same mutation WITH X-Requested-With header succeeds
    const allowedRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'BalaiPelestarian')
      .send({
        provider: 'vidara',
        input: 'csrfTestCode2',
        label: 'Allowed Mirror',
      });
    expect(allowedRes.status).toBe(201);
    expect(allowedRes.body.source.provider).toBe('vidara');

    // Logout revokes the persisted session server-side and clears the cookie
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'BalaiPelestarian');
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.user.role).toBe('viewer');
    const clearCookieLine = getSetCookieLine(logoutRes.headers['set-cookie'], 'bp_session');
    expect(clearCookieLine).toContain('Max-Age=0');

    // Replaying the revoked cookie or Bearer token immediately resolves to viewer
    const statusAfterLogout = await request(app)
      .get('/api/auth/status')
      .set('Cookie', cookie);
    expect(statusAfterLogout.status).toBe(200);
    expect(statusAfterLogout.body.user.role).toBe('viewer');

    const replayBearerRes = await request(app)
      .post('/api/videos/vid-gamelan-1984/sources')
      .set('Authorization', `Bearer ${bearerToken}`)
      .send({
        provider: 'vidara',
        input: 'revokedTestCode',
      });
    expect(replayBearerRes.status).toBe(403);
  });
});

