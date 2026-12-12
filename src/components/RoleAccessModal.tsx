import React, { useEffect, useState } from 'react';
import { Check, Eye, LogOut, Shield, Upload, UserCheck, Users, X } from 'lucide-react';
import type {
  AuthSessionUser,
  AuthStatusResponse,
  PublicContributorAccount,
  UserRole,
} from '../types/archive';
import { ROLE_DEFINITIONS, ROLE_ORDER } from '../lib/roles';
import { archiveApi } from '../lib/api';
import { signInWithGoogle } from '../lib/firebase';

interface RoleAccessModalProps {
  authStatus: AuthStatusResponse;
  initialFocusRole?: UserRole;
  onAuthChanged: (nextAuth: AuthStatusResponse) => void;
  onNavigateTab?: (tab: 'pelabelan' | 'duplikat' | 'sinkronisasi') => void;
  onOpenUpload?: () => void;
  onClose: () => void;
}

export const RoleAccessModal: React.FC<RoleAccessModalProps> = ({
  authStatus,
  initialFocusRole,
  onAuthChanged,
  onNavigateTab,
  onOpenUpload,
  onClose,
}) => {
  const activeUser: AuthSessionUser = authStatus.user;
  const [selectedRoleTab, setSelectedRoleTab] = useState<UserRole>(
    initialFocusRole ?? activeUser.role
  );
  const [contributorMode, setContributorMode] = useState<'register' | 'login'>(
    authStatus.contributorCount > 0 ? 'login' : 'register'
  );

  // Contributor form state
  const [contribName, setContribName] = useState('');
  const [contribUsername, setContribUsername] = useState('');
  const [contribPassword, setContribPassword] = useState('');

  // Admin form state
  const [adminName, setAdminName] = useState('Admin Kurator');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');

  // Admin overview contributors
  const [contributors, setContributors] = useState<PublicContributorAccount[]>([]);
  const [loadingContributors, setLoadingContributors] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (activeUser.role !== 'admin') {
      setContributors([]);
      return;
    }
    let active = true;
    setLoadingContributors(true);
    archiveApi
      .getAdminUsers()
      .then((res) => {
        if (active) setContributors(res.contributors);
      })
      .catch(() => {
        // Ignore transient fetch errors
      })
      .finally(() => {
        if (active) setLoadingContributors(false);
      });
    return () => {
      active = false;
    };
  }, [activeUser.role]);

  const roleDef = ROLE_DEFINITIONS[selectedRoleTab];

  const handleRegisterContributor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (contribName.trim().length < 2) {
      setError('Masukkan nama tampilan minimal 2 karakter.');
      return;
    }
    if (contribUsername.trim().length < 3) {
      setError('Nama pengguna minimal 3 karakter.');
      return;
    }
    if (contribPassword.length < 8) {
      setError('Kata sandi minimal 8 karakter.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await archiveApi.registerContributor({
        name: contribName.trim(),
        username: contribUsername.trim(),
        password: contribPassword,
      });
      setContribPassword('');
      onAuthChanged(res.auth);
      setNotice(`Akun kontributor "${res.user.name}" aktif. Anda kini dapat mengunggah video dan melabeli data.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mendaftarkan kontributor.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginContributor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!contribUsername.trim() || !contribPassword) {
      setError('Nama pengguna dan kata sandi wajib diisi.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await archiveApi.loginContributor({
        username: contribUsername.trim(),
        password: contribPassword,
      });
      setContribPassword('');
      onAuthChanged(res.auth);
      setNotice(`Masuk sebagai Kontributor "${res.user.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk sebagai kontributor.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const credential = await signInWithGoogle();
      const idToken = await credential.user.getIdToken();
      const res = await archiveApi.syncFirebaseAuth(idToken);
      onAuthChanged(res.auth);
      setNotice(`Masuk dengan Google sebagai Kontributor "${res.user.name}".`);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Proses masuk dengan Google dibatalkan.');
      } else {
        setError(err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (adminPassword.length < 8) {
      setError('Kata sandi Admin Kurator minimal 8 karakter.');
      return;
    }
    if (adminPassword !== adminConfirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await archiveApi.setupAdmin({
        name: adminName.trim() || 'Admin Kurator',
        password: adminPassword,
      });
      setAdminPassword('');
      setAdminConfirmPassword('');
      onAuthChanged(res.auth);
      setNotice('Kata sandi Admin Kurator berhasil ditetapkan dan sesi Admin telah aktif.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menetapkan kata sandi Admin.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!adminPassword) {
      setError('Masukkan kata sandi Admin Kurator.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await archiveApi.loginAdmin({ password: adminPassword });
      setAdminPassword('');
      onAuthChanged(res.auth);
      setNotice('Masuk sebagai Admin Kurator. Seluruh fitur tata kelola arsip kini terbuka.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kata sandi Admin Kurator tidak sesuai.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await archiveApi.logout();
      onAuthChanged(res.auth);
      setSelectedRoleTab('viewer');
      setNotice('Anda kini kembali ke mode Penonton.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal keluar sesi.');
    } finally {
      setSubmitting(false);
    }
  };

  const getRoleIcon = (role: UserRole) => {
    if (role === 'admin') return <Shield className="h-4 w-4" />;
    if (role === 'contributor') return <Upload className="h-4 w-4" />;
    return <Eye className="h-4 w-4" />;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Peran dan Hak Akses Balai Pelestarian"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-neutral-200 bg-white text-neutral-950 shadow-2xl dark:border-[#2C302C] dark:bg-[#121412] dark:text-[#F2F2EF]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-neutral-200 px-6 py-5 dark:border-[#262926]">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#154734] dark:text-[#6BB392]">
              Pembagian Peran &amp; Hak Akses
            </p>
            <h2 className="mt-1 font-serif text-2xl font-medium">
              Akses Balai Pelestarian
            </h2>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Sesi aktif saat ini:{' '}
              <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                {activeUser.name}
              </span>{' '}
              ({ROLE_DEFINITIONS[activeUser.role].label})
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela akses peran"
            className="flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-[#1E211E] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Role Selector Tabs */}
        <div
          role="tablist"
          aria-label="Pilih kategori peran"
          className="grid grid-cols-3 divide-x divide-neutral-100 border-b border-neutral-200 dark:divide-[#202320] dark:border-[#262926]"
        >
          {ROLE_ORDER.map((role) => {
            const def = ROLE_DEFINITIONS[role];
            const isSelected = selectedRoleTab === role;
            const isCurrent = activeUser.role === role;
            return (
              <button
                key={role}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setSelectedRoleTab(role);
                  setError(null);
                  setNotice(null);
                }}
                className={`relative flex min-w-0 flex-col items-start gap-1 overflow-hidden px-2.5 py-3 text-left transition-colors sm:px-4 sm:py-3.5 ${
                  isSelected
                    ? 'bg-[#F6F8F6] text-neutral-950 dark:bg-[#181C18] dark:text-[#F2F2EF]'
                    : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-[#161916] dark:hover:text-neutral-200'
                }`}
              >
                <div className="flex w-full min-w-0 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold">
                    <span className="shrink-0">{getRoleIcon(role)}</span>
                    <span className="truncate">{def.shortLabel}</span>
                  </span>
                  {isCurrent && (
                    <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#154734] dark:text-[#8CD5B3]">
                      Aktif
                    </span>
                  )}
                </div>
                <span className="hidden w-full truncate text-[11px] text-neutral-500 sm:block dark:text-neutral-400">
                  {def.tagline}
                </span>
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#154734] dark:bg-[#6BB392]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="space-y-6 px-6 py-6">
          {/* Role Scope Summary */}
          <div className="border border-neutral-200 bg-[#FAFAF8] p-4 dark:border-[#262926] dark:bg-[#161816]">
            <h3 className="font-serif text-lg font-medium text-neutral-950 dark:text-[#F2F2EF]">
              {roleDef.label}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
              {roleDef.summary}
            </p>
            <ul className="mt-3 space-y-1.5 text-xs text-neutral-700 dark:text-neutral-300">
              {roleDef.highlights.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#154734] dark:text-[#6BB392]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {notice && (
            <div
              role="status"
              className="border border-[#154734]/30 bg-[#F3F8F5] px-4 py-3 text-xs text-[#154734] dark:border-[#6BB392]/30 dark:bg-[#131E17] dark:text-[#8CD5B3]"
            >
              {notice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* TAB 1: PENONTON (VIEWER) */}
          {selectedRoleTab === 'viewer' && (
            <div className="space-y-4">
              {activeUser.role === 'viewer' ? (
                <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                  Anda sedang menggunakan mode <strong>Penonton</strong>. Tidak diperlukan akun
                  untuk menjelajahi katalog, menonton video, mengikuti tokoh atau kanal, dan
                  menyimpan koleksi favorit.
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 dark:border-[#262926]">
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    Ingin kembali ke tampilan menonton yang ringkas tanpa alat kurasi?
                  </p>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleLogout}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:text-neutral-200 dark:hover:bg-[#1B1F1B]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Keluar ke Mode Penonton</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: KONTRIBUTOR ARSIP */}
          {selectedRoleTab === 'contributor' && (
            <div className="space-y-4">
              {activeUser.role === 'contributor' || activeUser.role === 'admin' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border border-[#154734]/25 bg-[#F4F9F6] px-4 py-3 text-xs dark:border-[#6BB392]/25 dark:bg-[#131C16]">
                    <div className="flex items-center gap-2 text-[#154734] dark:text-[#8CD5B3]">
                      <UserCheck className="h-4 w-4" />
                      <span>
                        Akses Kontributor aktif sebagai <strong>{activeUser.name}</strong> (
                        {activeUser.role === 'admin' ? 'Admin Kurator' : `@${activeUser.username}`})
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {onOpenUpload && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenUpload();
                          }}
                          className="min-h-[40px] rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                        >
                          Unggah Video Arsip
                        </button>
                      )}
                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('pelabelan');
                          }}
                          className="min-h-[40px] rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-900 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-100 dark:hover:bg-[#1B1F1B]"
                        >
                          Buka Studio Pelabelan
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleLogout}
                      className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Keluar</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleSignIn}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2.5 rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-900 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF] dark:hover:bg-[#1D211D]"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                    <span>Masuk dengan Google</span>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-neutral-200 dark:bg-[#262926]" />
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      atau akun kontributor
                    </span>
                    <div className="h-px flex-1 bg-neutral-200 dark:bg-[#262926]" />
                  </div>

                  <div className="flex items-center gap-4 border-b border-neutral-200 pb-2 text-xs dark:border-[#262926]">
                    <button
                      type="button"
                      onClick={() => {
                        setContributorMode('register');
                        setError(null);
                      }}
                      className={`pb-1.5 font-medium transition-colors ${
                        contributorMode === 'register'
                          ? 'border-b-2 border-[#154734] text-neutral-950 dark:border-[#6BB392] dark:text-white'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      Daftar Kontributor Baru
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContributorMode('login');
                        setError(null);
                      }}
                      className={`pb-1.5 font-medium transition-colors ${
                        contributorMode === 'login'
                          ? 'border-b-2 border-[#154734] text-neutral-950 dark:border-[#6BB392] dark:text-white'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      Masuk Akun Kontributor
                    </button>
                  </div>

                  {contributorMode === 'register' ? (
                    <form onSubmit={handleRegisterContributor} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="contrib-reg-name"
                            className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                          >
                            Nama Tampilan
                          </label>
                          <input
                            id="contrib-reg-name"
                            type="text"
                            value={contribName}
                            onChange={(e) => setContribName(e.target.value)}
                            placeholder="mis. Ratna Wulandari"
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="contrib-reg-username"
                            className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                          >
                            Nama Pengguna
                          </label>
                          <input
                            id="contrib-reg-username"
                            type="text"
                            value={contribUsername}
                            onChange={(e) => setContribUsername(e.target.value)}
                            placeholder="mis. ratna.arsip"
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                          />
                        </div>
                      </div>
                      <div>
                        <label
                          htmlFor="contrib-reg-password"
                          className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                        >
                          Kata Sandi (minimal 8 karakter)
                        </label>
                        <input
                          id="contrib-reg-password"
                          type="password"
                          value={contribPassword}
                          onChange={(e) => setContribPassword(e.target.value)}
                          placeholder="Buat kata sandi akun kontributor"
                          className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="min-h-[42px] w-full rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                      >
                        {submitting ? 'Mendaftarkan...' : 'Daftar & Masuk sebagai Kontributor'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleLoginContributor} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="contrib-login-username"
                            className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                          >
                            Nama Pengguna
                          </label>
                          <input
                            id="contrib-login-username"
                            type="text"
                            value={contribUsername}
                            onChange={(e) => setContribUsername(e.target.value)}
                            placeholder="nama.pengguna"
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="contrib-login-password"
                            className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                          >
                            Kata Sandi
                          </label>
                          <input
                            id="contrib-login-password"
                            type="password"
                            value={contribPassword}
                            onChange={(e) => setContribPassword(e.target.value)}
                            placeholder="Masukkan kata sandi"
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="min-h-[42px] w-full rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                      >
                        {submitting ? 'Memverifikasi...' : 'Masuk sebagai Kontributor'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ADMIN KURATOR */}
          {selectedRoleTab === 'admin' && (
            <div className="space-y-5">
              {activeUser.role === 'admin' ? (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border border-[#154734]/25 bg-[#F4F9F6] px-4 py-3 text-xs dark:border-[#6BB392]/25 dark:bg-[#131C16]">
                    <div className="flex items-center gap-2 text-[#154734] dark:text-[#8CD5B3]">
                      <Shield className="h-4 w-4" />
                      <span>
                        Sesi <strong>Admin Kurator</strong> aktif ({activeUser.name}).
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleLogout}
                      className="inline-flex items-center gap-1.5 font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Keluar Admin</span>
                    </button>
                  </div>

                  {/* Quick Admin Operations */}
                  <div className="flex flex-wrap gap-2">
                    {onNavigateTab && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('duplikat');
                          }}
                          className="min-h-[40px] rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
                        >
                          Buka Dashboard Duplikat
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('pelabelan');
                          }}
                          className="min-h-[40px] rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-900 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-100 dark:hover:bg-[#1B1F1B]"
                        >
                          Evaluasi &amp; Latih Ulang Model
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('sinkronisasi');
                          }}
                          className="min-h-[40px] rounded-md border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-900 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-100 dark:hover:bg-[#1B1F1B]"
                        >
                          API Sinkronisasi v1
                        </button>
                      </>
                    )}
                  </div>

                  {/* Registered Contributors Directory (Admin-only) */}
                  <div className="border-t border-neutral-200 pt-4 dark:border-[#262926]">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                        <Users className="h-3.5 w-3.5" />
                        <span>Kontributor Terdaftar ({contributors.length})</span>
                      </h4>
                      {loadingContributors && (
                        <span className="text-[11px] text-neutral-500">Memuat...</span>
                      )}
                    </div>
                    {contributors.length === 0 ? (
                      <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                        Belum ada akun kontributor komunitas yang terdaftar.
                      </p>
                    ) : (
                      <ul className="mt-2 divide-y divide-neutral-100 border-y border-neutral-200 text-xs dark:divide-[#1F221F] dark:border-[#262926]">
                        {contributors.map((c) => (
                          <li key={c.id} className="flex items-center justify-between py-2">
                            <div>
                              <span className="font-medium text-neutral-900 dark:text-neutral-100">
                                {c.name}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-neutral-500">
                                @{c.username}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                              {new Date(c.createdAt).toLocaleDateString('id-ID')}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : authStatus.adminSetupRequired ? (
                <form onSubmit={handleAdminSetup} className="space-y-3">
                  <div className="border-l-2 border-[#154734] bg-[#F7F9F7] px-3.5 py-2.5 text-xs text-neutral-700 dark:border-[#6BB392] dark:bg-[#171B17] dark:text-neutral-300">
                    <p className="font-medium text-neutral-950 dark:text-white">
                      Klaim Kata Sandi Admin Kurator (Pengaturan Awal Satu Kali)
                    </p>
                    <p className="mt-1 leading-relaxed">
                      Tetapkan kata sandi Admin Kurator untuk mengaktifkan akses tata kelola arsip.
                      Formulir pengaturan ini otomatis terkunci setelah diklaim pertama kali.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-setup-name"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                    >
                      Nama Admin (opsional)
                    </label>
                    <input
                      id="admin-setup-name"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="admin-setup-password"
                        className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                      >
                        Kata Sandi Admin (min. 8 karakter)
                      </label>
                      <input
                        id="admin-setup-password"
                        type="password"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        placeholder="Buat kata sandi kuat"
                        className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="admin-setup-confirm"
                        className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                      >
                        Konfirmasi Kata Sandi
                      </label>
                      <input
                        id="admin-setup-confirm"
                        type="password"
                        value={adminConfirmPassword}
                        onChange={(e) => setAdminConfirmPassword(e.target.value)}
                        placeholder="Ulangi kata sandi"
                        className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[42px] w-full rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                  >
                    {submitting ? 'Menyimpan...' : 'Tetapkan Kata Sandi & Masuk Admin'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAdminLogin} className="space-y-3">
                  <div>
                    <label
                      htmlFor="admin-login-password"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
                    >
                      Kata Sandi Admin Kurator
                    </label>
                    <input
                      id="admin-login-password"
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Masukkan kata sandi Admin Kurator"
                      className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-[#154734] focus:outline-none dark:border-[#2E322E] dark:bg-[#161916] dark:text-[#F2F2EF]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[42px] w-full rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
                  >
                    {submitting ? 'Memverifikasi...' : 'Masuk sebagai Admin Kurator'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
