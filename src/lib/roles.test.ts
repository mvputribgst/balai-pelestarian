import { describe, expect, it } from 'vitest';
import {
  canAccessTab,
  getNavTabsForRole,
  getRequiredRoleForTab,
  hasPermission,
  resolveFallbackTab,
} from './roles';
import {
  constantTimeCompare,
  createSessionSecret,
  extractBearerToken,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../server/auth';

describe('Role-Based Access Control (viewer, contributor, admin)', () => {
  it('separates viewer, contributor, and admin permissions strictly', () => {
    // Viewer: watching, exploring, reacting, following, personal collections ONLY
    expect(hasPermission('viewer', 'browse_catalog')).toBe(true);
    expect(hasPermission('viewer', 'watch_video')).toBe(true);
    expect(hasPermission('viewer', 'follow_entities')).toBe(true);
    expect(hasPermission('viewer', 'upload_video')).toBe(false);
    expect(hasPermission('viewer', 'label_and_detect_faces')).toBe(false);
    expect(hasPermission('viewer', 'edit_person_profile')).toBe(false);
    expect(hasPermission('viewer', 'manage_duplicates')).toBe(false);
    expect(hasPermission('viewer', 'retrain_and_evaluate_model')).toBe(false);
    expect(hasPermission('viewer', 'manage_sync_api')).toBe(false);

    // Contributor: adds upload, metadata/timestamps, face labeling & vision, person profile editing
    expect(hasPermission('contributor', 'upload_video')).toBe(true);
    expect(hasPermission('contributor', 'edit_metadata_tags')).toBe(true);
    expect(hasPermission('contributor', 'edit_timestamps')).toBe(true);
    expect(hasPermission('contributor', 'label_and_detect_faces')).toBe(true);
    expect(hasPermission('contributor', 'edit_person_profile')).toBe(true);
    expect(hasPermission('contributor', 'manage_duplicates')).toBe(false);
    expect(hasPermission('contributor', 'retrain_and_evaluate_model')).toBe(false);
    expect(hasPermission('contributor', 'manage_sync_api')).toBe(false);

    // Admin: full governance + all contributor & viewer permissions
    expect(hasPermission('admin', 'upload_video')).toBe(true);
    expect(hasPermission('admin', 'label_and_detect_faces')).toBe(true);
    expect(hasPermission('admin', 'manage_duplicates')).toBe(true);
    expect(hasPermission('admin', 'retrain_and_evaluate_model')).toBe(true);
    expect(hasPermission('admin', 'manage_sync_api')).toBe(true);
    expect(hasPermission('admin', 'view_admin_overview')).toBe(true);
  });

  it('scopes navigation tabs and fallback redirects cleanly per role', () => {
    expect(getNavTabsForRole('viewer')).toEqual(['jelajah', 'tokoh', 'kanal', 'koleksi']);
    expect(getNavTabsForRole('contributor')).toEqual(['jelajah', 'tokoh', 'pelabelan', 'koleksi']);
    expect(getNavTabsForRole('admin')).toEqual([
      'jelajah',
      'tokoh',
      'pelabelan',
      'duplikat',
      'koleksi',
    ]);

    expect(canAccessTab('viewer', 'pelabelan')).toBe(false);
    expect(canAccessTab('viewer', 'duplikat')).toBe(false);
    expect(canAccessTab('contributor', 'pelabelan')).toBe(true);
    expect(canAccessTab('contributor', 'duplikat')).toBe(false);
    expect(canAccessTab('contributor', 'sinkronisasi')).toBe(false);
    expect(canAccessTab('admin', 'duplikat')).toBe(true);
    expect(canAccessTab('admin', 'sinkronisasi')).toBe(true);

    expect(resolveFallbackTab('viewer', 'duplikat')).toBe('jelajah');
    expect(resolveFallbackTab('contributor', 'duplikat')).toBe('jelajah');
    expect(resolveFallbackTab('contributor', 'pelabelan')).toBe('pelabelan');
    expect(getRequiredRoleForTab('duplikat')).toBe('admin');
    expect(getRequiredRoleForTab('pelabelan')).toBe('contributor');
    expect(getRequiredRoleForTab('tokoh')).toBe('viewer');
  });

  it('hashes passwords with scrypt and verifies signed HMAC Bearer session tokens', () => {
    const hash = hashPassword('ArsipNusantara2026!');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('ArsipNusantara2026!', hash)).toBe(true);
    expect(verifyPassword('SalahPassword123', hash)).toBe(false);
    expect(constantTimeCompare('rahasia-123', 'rahasia-123')).toBe(true);
    expect(constantTimeCompare('rahasia-123', 'rahasia-456')).toBe(false);

    const secret = createSessionSecret();
    const token = signSessionToken(
      { id: 'usr-1', username: 'ratna', name: 'Ratna', role: 'contributor' },
      secret,
      300
    );
    expect(extractBearerToken(`Bearer ${token}`)).toBe(token);
    expect(extractBearerToken('Basic abc')).toBeNull();

    const verified = verifySessionToken(token, secret);
    expect(verified).toEqual({
      id: 'usr-1',
      username: 'ratna',
      name: 'Ratna',
      role: 'contributor',
    });

    // Tampered token must fail verification
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(verifySessionToken(tampered, secret)).toBeNull();

    // Expired token must fail verification
    const expired = signSessionToken(
      { id: 'usr-2', username: 'budi', name: 'Budi', role: 'admin' },
      secret,
      -5
    );
    expect(verifySessionToken(expired, secret)).toBeNull();
  });
});
