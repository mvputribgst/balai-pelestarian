// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoleAccessModal } from '../RoleAccessModal';
import { archiveApi } from '../../lib/api';

describe('RoleAccessModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays 3 distinct role tabs and handles contributor registration and one-time admin setup', async () => {
    const user = userEvent.setup();
    const onAuthChanged = vi.fn();

    const regSpy = vi.spyOn(archiveApi, 'registerContributor').mockResolvedValueOnce({
      token: 'tok-contrib',
      user: {
        id: 'usr-1',
        username: 'siti.arsip',
        name: 'Siti Aminah',
        role: 'contributor',
      },
      auth: {
        user: {
          id: 'usr-1',
          username: 'siti.arsip',
          name: 'Siti Aminah',
          role: 'contributor',
        },
        adminSetupRequired: true,
        adminEnvConfigured: false,
        contributorCount: 1,
      },
    });

    const adminSetupSpy = vi.spyOn(archiveApi, 'setupAdmin').mockResolvedValueOnce({
      token: 'tok-admin',
      user: {
        id: 'admin-curator',
        username: 'admin',
        name: 'Kurator Utama',
        role: 'admin',
      },
      auth: {
        user: {
          id: 'admin-curator',
          username: 'admin',
          name: 'Kurator Utama',
          role: 'admin',
        },
        adminSetupRequired: false,
        adminEnvConfigured: false,
        contributorCount: 1,
      },
    });

    render(
      <RoleAccessModal
        authStatus={{
          user: { id: 'guest', username: 'penonton', name: 'Penonton', role: 'viewer' },
          adminSetupRequired: true,
          adminEnvConfigured: false,
          contributorCount: 0,
        }}
        onAuthChanged={onAuthChanged}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('tab', { name: /Penonton/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Kontributor/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Admin/i })).toBeInTheDocument();

    // Switch to Contributor tab and register
    await user.click(screen.getByRole('tab', { name: /Kontributor/i }));
    await user.type(screen.getByLabelText(/Nama Tampilan/i), 'Siti Aminah');
    await user.type(screen.getByLabelText(/Nama Pengguna/i), 'siti.arsip');
    await user.type(screen.getByLabelText(/Kata Sandi/i), 'Kontributor2026!');
    await user.click(screen.getByRole('button', { name: /Daftar & Masuk sebagai Kontributor/i }));

    await waitFor(() => expect(regSpy).toHaveBeenCalledTimes(1));
    expect(onAuthChanged).toHaveBeenCalledTimes(1);

    // Switch to Admin tab and complete one-time admin claim
    await user.click(screen.getByRole('tab', { name: /Admin/i }));
    expect(screen.getByText(/Klaim Kata Sandi Admin Kurator/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Kata Sandi Admin/i), 'AdminBalai2026!');
    await user.type(screen.getByLabelText(/Konfirmasi Kata Sandi/i), 'AdminBalai2026!');
    await user.click(screen.getByRole('button', { name: /Tetapkan Kata Sandi & Masuk Admin/i }));

    await waitFor(() => expect(adminSetupSpy).toHaveBeenCalledTimes(1));
    expect(onAuthChanged).toHaveBeenCalledTimes(2);
  });
});
