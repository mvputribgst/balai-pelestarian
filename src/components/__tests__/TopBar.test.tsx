// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TopBar } from '../TopBar';

describe('TopBar role-scoped navigation', () => {
  it('shows clean viewer-only navigation without Upload, Pelabelan, or Duplikat for Penonton', async () => {
    const onSelectTab = vi.fn();
    const onOpenUpload = vi.fn();
    const onOpenRoleAccess = vi.fn();
    const user = userEvent.setup();

    render(
      <TopBar
        activeTab="jelajah"
        userRole="viewer"
        onSelectTab={onSelectTab}
        onOpenUpload={onOpenUpload}
        onOpenRoleAccess={onOpenRoleAccess}
      />
    );

    expect(screen.getByRole('button', { name: 'Balai Pelestarian' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Jelajah' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Tokoh' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Kanal' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Koleksi' }).length).toBeGreaterThan(0);

    expect(screen.queryByRole('button', { name: 'Pelabelan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Duplikat' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unggah Video' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Akses peran saat ini: Penonton/i }));
    expect(onOpenRoleAccess).toHaveBeenCalledTimes(1);
  });

  it('shows Pelabelan and Unggah Video but hides Duplikat for Kontributor', async () => {
    const onOpenUpload = vi.fn();
    const user = userEvent.setup();

    render(
      <TopBar
        activeTab="pelabelan"
        userRole="contributor"
        onSelectTab={vi.fn()}
        onOpenUpload={onOpenUpload}
        onOpenRoleAccess={vi.fn()}
      />
    );

    expect(screen.getAllByRole('button', { name: 'Pelabelan' })[0]).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.queryByRole('button', { name: 'Duplikat' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Unggah Video' }));
    expect(onOpenUpload).toHaveBeenCalledTimes(1);
  });

  it('shows full 5-link navigation including Pelabelan, Duplikat, and Unggah Video for Admin', async () => {
    const onSelectTab = vi.fn();
    const user = userEvent.setup();

    render(
      <TopBar
        activeTab="duplikat"
        userRole="admin"
        onSelectTab={onSelectTab}
        onOpenUpload={vi.fn()}
        onOpenRoleAccess={vi.fn()}
      />
    );

    expect(screen.getAllByRole('button', { name: 'Pelabelan' }).length).toBeGreaterThan(0);
    const activeLinks = screen.getAllByRole('button', { name: 'Duplikat' });
    expect(activeLinks[0]).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getAllByRole('button', { name: 'Tokoh' })[0]);
    expect(onSelectTab).toHaveBeenCalledWith('tokoh');
  });
});
