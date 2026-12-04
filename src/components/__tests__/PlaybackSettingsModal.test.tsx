// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PlaybackSettingsModal } from '../PlaybackSettingsModal';

describe('PlaybackSettingsModal', () => {
  it('lets user choose horizontal mobile fullscreen behavior and saves preference', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <PlaybackSettingsModal
        preferences={{ horizontalFullscreenMode: 'auto-rotate' }}
        onSave={onSave}
        onClose={onClose}
      />
    );

    expect(screen.getByText(/Pengaturan Pemutaran & Layar Penuh/i)).toBeInTheDocument();
    expect(screen.getByText(/Video Vertikal \(9:16\)/i)).toBeInTheDocument();

    const keepPortraitRadio = screen.getByRole('radio', { name: /Tetap tegak tanpa rotasi/i });
    await user.click(keepPortraitRadio);
    expect(keepPortraitRadio).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Simpan Pengaturan' }));
    expect(onSave).toHaveBeenCalledWith({ horizontalFullscreenMode: 'keep-portrait' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
