import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';
import type { UserRole } from '../types/archive.ts';

export interface DbUserRecord {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
}

function normalizeRole(raw: string): UserRole {
  if (raw === 'admin' || raw === 'contributor' || raw === 'viewer') return raw;
  return 'contributor';
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string
): Promise<DbUserRecord> {
  const safeEmail = email.trim() || `${uid}@users.local`;
  const safeName =
    (displayName ?? '').trim() || safeEmail.split('@')[0] || 'Kontributor Arsip';

  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
        role: 'contributor',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail,
          displayName: safeName,
          updatedAt: new Date(),
        },
      })
      .returning();

    const row = result[0];
    return {
      ...row,
      role: normalizeRole(row.role),
    };
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Gagal menyinkronkan profil pengguna ke database.', { cause: error });
  }
}

export async function getUserByUid(uid: string): Promise<DbUserRecord | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (!rows[0]) return null;
    return {
      ...rows[0],
      role: normalizeRole(rows[0].role),
    };
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('Gagal membaca profil pengguna dari database.', { cause: error });
  }
}

export async function listDbUsers(): Promise<DbUserRecord[]> {
  try {
    const rows = await db.select().from(users);
    return rows.map((row) => ({
      ...row,
      role: normalizeRole(row.role),
    }));
  } catch (error) {
    console.error('Database user list failed:', error);
    throw new Error('Gagal memuat daftar akun pengguna dari database.', { cause: error });
  }
}
