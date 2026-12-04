// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ErrorBoundary';

function ExplodingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Simulasi gangguan komponen');
  }
  return <p>Konten arsip normal</p>;
}

describe('ErrorBoundary', () => {
  it('renders children normally when no error occurs', () => {
    render(
      <ErrorBoundary>
        <ExplodingChild shouldThrow={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText('Konten arsip normal')).toBeInTheDocument();
  });

  it('catches runtime errors, renders Indonesian fallback UI, and invokes onReset', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReset = vi.fn();
    const user = userEvent.setup();

    render(
      <ErrorBoundary onReset={onReset}>
        <ExplodingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Tampilan mengalami kendala sementara')).toBeInTheDocument();
    expect(screen.getByText('Simulasi gangguan komponen')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Muat Ulang Halaman' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    consoleSpy.mockRestore();
  });
});
