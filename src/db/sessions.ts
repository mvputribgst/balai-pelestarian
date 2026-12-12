import { eq, lt } from 'drizzle-orm';
import { db } from './index.ts';
import { authSessions } from './schema.ts';
import type { AuthSessionUser, UserRole } from '../types/archive.ts';

function normalizeRole(raw: string): UserRole | null {
  if (raw === 'admin' || raw === 'contributor' || raw === 'viewer') return raw;
  return null;
}

/**
 * Persists a hashed opaque session record into PostgreSQL `auth_sessions`.
 */
export async function createDbSession(params: {
  tokenHash: string;
  user: AuthSessionUser;
  expiresAt: Date;
}): Promise<void> {
  try {
    await db
      .insert(authSessions)
      .values({
        tokenHash: params.tokenHash,
        userId: params.user.id,
        username: params.user.username,
        name: params.user.name,
        role: params.user.role,
        expiresAt: params.expiresAt,
      })
      .onConflictDoUpdate({
        target: authSessions.tokenHash,
        set: {
          userId: params.user.id,
          username: params.user.username,
          name: params.user.name,
          role: params.user.role,
          expiresAt: params.expiresAt,
        },
      });
  } catch (error) {
    console.error('Database createDbSession failed:', error);
    throw new Error('Gagal menyimpan sesi login ke database.', { cause: error });
  }
}

/**
 * Looks up a persistent session by SHA-256 token hash.
 * Returns null and cleans up the row if expired or invalid.
 */
export async function findDbSessionByTokenHash(
  tokenHash: string
): Promise<AuthSessionUser | null> {
  try {
    const rows = await db
      .select()
      .from(authSessions)
      .where(eq(authSessions.tokenHash, tokenHash))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    const now = new Date();
    if (row.expiresAt.getTime() <= now.getTime()) {
      await db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash));
      return null;
    }

    const role = normalizeRole(row.role);
    if (!role) return null;

    return {
      id: row.userId,
      username: row.username,
      name: row.name,
      role,
    };
  } catch (error) {
    console.error('Database findDbSessionByTokenHash failed:', error);
    throw new Error('Gagal memverifikasi sesi login di database.', { cause: error });
  }
}

/**
 * Revokes a session row by SHA-256 token hash on logout.
 */
export async function deleteDbSessionByTokenHash(tokenHash: string): Promise<void> {
  try {
    await db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash));
  } catch (error) {
    console.error('Database deleteDbSessionByTokenHash failed:', error);
    throw new Error('Gagal menghapus sesi login dari database.', { cause: error });
  }
}

/**
 * Opportunistically removes expired session records from PostgreSQL.
 */
export async function purgeExpiredDbSessions(): Promise<void> {
  try {
    await db.delete(authSessions).where(lt(authSessions.expiresAt, new Date()));
  } catch (error) {
    console.error('Database purgeExpiredDbSessions failed:', error);
  }
}
