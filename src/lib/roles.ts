import type { UserRole } from '../types/archive';

export type ArchivePermission =
  | 'browse_catalog'
  | 'watch_video'
  | 'react_and_comment'
  | 'follow_entities'
  | 'manage_collections'
  | 'upload_video'
  | 'edit_metadata_tags'
  | 'edit_timestamps'
  | 'label_and_detect_faces'
  | 'edit_person_profile'
  | 'manage_duplicates'
  | 'retrain_and_evaluate_model'
  | 'manage_sync_api'
  | 'view_admin_overview';

export type AppTabId =
  | 'jelajah'
  | 'tokoh'
  | 'kanal'
  | 'pelabelan'
  | 'duplikat'
  | 'koleksi'
  | 'sinkronisasi';

export interface RoleDefinition {
  role: UserRole;
  label: string;
  shortLabel: string;
  tagline: string;
  summary: string;
  highlights: string[];
  permissions: ArchivePermission[];
  navTabs: AppTabId[];
  allowedTabs: AppTabId[];
}

const VIEWER_PERMISSIONS: ArchivePermission[] = [
  'browse_catalog',
  'watch_video',
  'react_and_comment',
  'follow_entities',
  'manage_collections',
];

const CONTRIBUTOR_PERMISSIONS: ArchivePermission[] = [
  ...VIEWER_PERMISSIONS,
  'upload_video',
  'edit_metadata_tags',
  'edit_timestamps',
  'label_and_detect_faces',
  'edit_person_profile',
];

const ADMIN_PERMISSIONS: ArchivePermission[] = [
  ...CONTRIBUTOR_PERMISSIONS,
  'manage_duplicates',
  'retrain_and_evaluate_model',
  'manage_sync_api',
  'view_admin_overview',
];

export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  viewer: {
    role: 'viewer',
    label: 'Penonton',
    shortLabel: 'Penonton',
    tagline: 'Menonton & Menjelajahi Arsip',
    summary:
      'Pengalaman menonton bersih tanpa distraksi alat kurasi. Cocok untuk menikmati rekaman, mencari adegan, mengikuti tokoh/kanal, dan menyimpan koleksi pribadi.',
    highlights: [
      'Menjelajahi katalog, pencarian semantik adegan, dan rekomendasi personal',
      'Menonton video (termasuk layar penuh cerdas), memberi suka/kurang sesuai, dan berkomentar',
      'Mengikuti kanal pengunggah maupun tokoh secara langsung serta menyimpan koleksi favorit',
    ],
    permissions: VIEWER_PERMISSIONS,
    navTabs: ['jelajah', 'tokoh', 'kanal', 'koleksi'],
    allowedTabs: ['jelajah', 'tokoh', 'kanal', 'koleksi'],
  },
  contributor: {
    role: 'contributor',
    label: 'Kontributor Arsip',
    shortLabel: 'Kontributor',
    tagline: 'Mengunggah & Menyempurnakan Data',
    summary:
      'Untuk pengguna yang ingin berpartisipasi memperkaya arsip dengan mengunggah video baru, melengkapi tag/penanda waktu, melabeli wajah, serta memperbarui profil dan alias tokoh.',
    highlights: [
      'Semua fitur Penonton, ditambah tombol Unggah Video arsip baru',
      'Studio Pelabelan Wajah, penandaan kotak wajah di bingkai, dan deteksi visi AI',
      'Melengkapi tag metadata, penanda waktu manual/AI, serta profil singkat & nama alias tokoh',
    ],
    permissions: CONTRIBUTOR_PERMISSIONS,
    navTabs: ['jelajah', 'tokoh', 'pelabelan', 'koleksi'],
    allowedTabs: ['jelajah', 'tokoh', 'kanal', 'pelabelan', 'koleksi'],
  },
  admin: {
    role: 'admin',
    label: 'Admin Kurator',
    shortLabel: 'Admin',
    tagline: 'Tata Kelola Arsip & Sistem',
    summary:
      'Kontrol penuh tata kelola kualitas koleksi: kurasi & penggabungan video duplikat, pelatihan ulang dan evaluasi akurasi model wajah, serta sinkronisasi API lintas platform.',
    highlights: [
      'Semua fitur Penonton & Kontributor Arsip',
      'Dashboard Duplikat: perbandingan video duplikat, rekomendasi master, gabung metadata & arsipkan salinan',
      'Pelatihan ulang penuh & evaluasi akurasi (Precision/Recall) model wajah serta API Sinkronisasi v1',
    ],
    permissions: ADMIN_PERMISSIONS,
    navTabs: ['jelajah', 'tokoh', 'pelabelan', 'duplikat', 'koleksi'],
    allowedTabs: ['jelajah', 'tokoh', 'kanal', 'pelabelan', 'duplikat', 'koleksi', 'sinkronisasi'],
  },
};

export const ROLE_ORDER: UserRole[] = ['viewer', 'contributor', 'admin'];

export function isValidUserRole(value: unknown): value is UserRole {
  return value === 'viewer' || value === 'contributor' || value === 'admin';
}

export function hasPermission(role: UserRole, permission: ArchivePermission): boolean {
  return ROLE_DEFINITIONS[role].permissions.includes(permission);
}

export function canAccessTab(role: UserRole, tab: AppTabId): boolean {
  return ROLE_DEFINITIONS[role].allowedTabs.includes(tab);
}

export function getNavTabsForRole(role: UserRole): AppTabId[] {
  return ROLE_DEFINITIONS[role].navTabs;
}

export function resolveFallbackTab(role: UserRole, requestedTab: AppTabId): AppTabId {
  return canAccessTab(role, requestedTab) ? requestedTab : 'jelajah';
}

export function getRequiredRoleForTab(tab: AppTabId): UserRole {
  if (tab === 'duplikat' || tab === 'sinkronisasi') return 'admin';
  if (tab === 'pelabelan') return 'contributor';
  return 'viewer';
}
