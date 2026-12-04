import React from 'react';
import { Shield, Upload, User } from 'lucide-react';
import type { AuthSessionUser, UserRole } from '../types/archive';
import { getNavTabsForRole, hasPermission, ROLE_DEFINITIONS, type AppTabId } from '../lib/roles';

export type ActiveTab = AppTabId;

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenUpload: () => void;
  userRole?: UserRole;
  userName?: string;
  currentUser?: AuthSessionUser;
  onOpenRoleAccess?: () => void;
}

const TAB_LABELS: Record<AppTabId, string> = {
  jelajah: 'Jelajah',
  tokoh: 'Tokoh',
  kanal: 'Kanal',
  pelabelan: 'Pelabelan',
  duplikat: 'Duplikat',
  koleksi: 'Koleksi',
  sinkronisasi: 'Sinkronisasi',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenUpload,
  userRole,
  userName,
  currentUser,
  onOpenRoleAccess,
}) => {
  const effectiveRole: UserRole = currentUser?.role ?? userRole ?? 'viewer';
  const navTabs = getNavTabsForRole(effectiveRole);
  const canUpload = hasPermission(effectiveRole, 'upload_video');
  const roleShortLabel = ROLE_DEFINITIONS[effectiveRole].shortLabel;
  const displayLabel =
    effectiveRole === 'viewer'
      ? 'Masuk · Penonton'
      : currentUser?.name && currentUser.name !== roleShortLabel
      ? `${roleShortLabel}`
      : userName || roleShortLabel;

  return (
    <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/95 backdrop-blur-sm dark:border-[#262926] dark:bg-[#0D0E0D]/95">
      <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-2 px-4 py-3 sm:gap-6 sm:px-8 sm:py-3.5">
        {/* Zone 1: Single-line editorial wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('jelajah')}
          className="font-serif text-base font-medium tracking-tight text-neutral-950 whitespace-nowrap shrink-0 transition-opacity hover:opacity-80 sm:text-xl dark:text-[#F2F2EF]"
        >
          Balai Pelestarian
        </button>

        {/* Zone 2: Concise single-line navigation links tailored to active role */}
        <nav
          aria-label="Navigasi utama"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navTabs.map((tabId) => {
            const isActive = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => onSelectTab(tabId)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  isActive
                    ? 'text-neutral-950 dark:text-[#F2F2EF]'
                    : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-[#F2F2EF]'
                }`}
              >
                {TAB_LABELS[tabId]}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[#154734] dark:bg-[#6BB392]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Role-scoped primary actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {canUpload && (
            <button
              type="button"
              onClick={onOpenUpload}
              aria-label="Unggah Video"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#154734] px-2.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#103828] sm:px-3.5 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" />
              <span>
                Unggah<span className="hidden sm:inline"> Video</span>
              </span>
            </button>
          )}

          {onOpenRoleAccess && (
            <button
              type="button"
              onClick={onOpenRoleAccess}
              aria-label={`Akses peran saat ini: ${ROLE_DEFINITIONS[effectiveRole].label}`}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors sm:px-3 ${
                effectiveRole === 'admin'
                  ? 'border-[#154734] bg-[#F2F8F4] text-[#154734] hover:bg-[#E7F2EB] dark:border-[#6BB392] dark:bg-[#132018] dark:text-[#8CD5B3]'
                  : effectiveRole === 'contributor'
                  ? 'border-neutral-300 bg-neutral-50 text-neutral-900 hover:bg-neutral-100 dark:border-[#343934] dark:bg-[#181B18] dark:text-[#F2F2EF]'
                  : 'border-neutral-300 bg-white text-neutral-800 hover:border-neutral-900 hover:text-neutral-950 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-200 dark:hover:border-neutral-500'
              }`}
            >
              {effectiveRole === 'admin' ? (
                <Shield className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <User className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {effectiveRole === 'viewer' ? (
                  <>
                    <span className="hidden sm:inline">Masuk · </span>Penonton
                  </>
                ) : (
                  displayLabel
                )}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Compact single-row mobile navigation */}
      <nav
        aria-label="Navigasi seluler"
        className="flex md:hidden items-center gap-5 overflow-x-auto border-t border-neutral-100 px-5 py-2 text-xs font-medium dark:border-[#1E211E]"
      >
        {navTabs.map((tabId) => {
          const isActive = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              onClick={() => onSelectTab(tabId)}
              aria-current={isActive ? 'page' : undefined}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'text-[#154734] underline underline-offset-4 dark:text-[#6BB392]'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              {TAB_LABELS[tabId]}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
