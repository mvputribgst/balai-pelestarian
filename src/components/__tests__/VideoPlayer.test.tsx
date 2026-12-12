// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { VideoPlayer } from '../VideoPlayer';
import { createSeedArchiveState } from '../../data/seedData';
import { inferUnlabeledFacesAcrossArchive } from '../../lib/faceTraining';

describe('VideoPlayer', () => {
  const seed = createSeedArchiveState();
  const { updatedVideos } = inferUnlabeledFacesAcrossArchive(seed.videos, seed.people);
  const sampleVideo = updatedVideos[0];

  it('toggles playback, cycles speed, and toggles face overlay visibility', async () => {
    const user = userEvent.setup();
    const onTimeChange = vi.fn();
    const onSelectFace = vi.fn();

    render(
      <VideoPlayer
        video={sampleVideo}
        currentTimeSec={0}
        onTimeChange={onTimeChange}
        selectedFaceId={sampleVideo.faces[0].id}
        onSelectFace={onSelectFace}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Putar video' }));
    expect(screen.getByRole('button', { name: 'Jeda video' })).toBeInTheDocument();

    const speedBtn = screen.getByRole('button', { name: 'Ubah kecepatan putar' });
    expect(speedBtn).toHaveTextContent('1x');
    await user.click(speedBtn);
    expect(speedBtn).toHaveTextContent('1.25x');

    const toggleFacesBtn = screen.getByRole('button', { name: /Sembunyikan Wajah/i });
    await user.click(toggleFacesBtn);
    expect(screen.getByRole('button', { name: /Tampilkan Wajah/i })).toBeInTheDocument();
  });

  it('supports direct click-to-mark face bounding box placement in marking mode', () => {
    const onFrameMark = vi.fn();
    const onToggleMarkingMode = vi.fn();

    const { container } = render(
      <VideoPlayer
        video={sampleVideo}
        currentTimeSec={15}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
        markingMode={true}
        onToggleMarkingMode={onToggleMarkingMode}
        draftBox={{ x: 34, y: 26, width: 12, height: 20 }}
        onFrameMark={onFrameMark}
      />
    );

    expect(screen.getByText(/Mode penandaan wajah aktif/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Kotak penanda wajah baru')).toBeInTheDocument();

    const viewport = container.querySelector('.cursor-crosshair') as HTMLElement;
    expect(viewport).toBeTruthy();
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 500,
      right: 1000,
      bottom: 500,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(viewport, { clientX: 500, clientY: 250 });
    expect(onFrameMark).toHaveBeenCalledWith({
      x: 44,
      y: 40,
      width: 12,
      height: 20,
    });
  });

  it('invokes onDetectVision when Deteksi Visi AI button is clicked', async () => {
    const user = userEvent.setup();
    const onDetectVision = vi.fn();

    render(
      <VideoPlayer
        video={sampleVideo}
        currentTimeSec={12}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
        onDetectVision={onDetectVision}
      />
    );

    const visionBtn = screen.getByRole('button', { name: /Deteksi Visi AI/i });
    await user.click(visionBtn);
    expect(onDetectVision).toHaveBeenCalledTimes(1);
  });

  it('uses vertical upright fullscreen (0deg) on mobile portrait for vertical videos', async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

    const verticalVideo = updatedVideos.find((v) => v.orientation === 'portrait')!;
    expect(verticalVideo).toBeDefined();

    render(
      <VideoPlayer
        video={verticalVideo}
        currentTimeSec={0}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
        userPreferences={{ horizontalFullscreenMode: 'auto-rotate' }}
      />
    );

    expect(screen.getByTestId('vertical-video-stage')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Masuk layar penuh' }));
    const overlay = screen.getByTestId('smart-fullscreen-overlay');
    expect(overlay).toHaveAttribute('data-fullscreen-mode', 'vertical-fill');
    expect(overlay).toHaveAttribute('data-rotation', '0');
    expect(overlay).toHaveAttribute('data-video-orientation', 'portrait');

    await user.click(screen.getByRole('button', { name: 'Keluar layar penuh' }));
    expect(screen.queryByTestId('smart-fullscreen-overlay')).not.toBeInTheDocument();
  });

  it('rotates horizontal videos 90deg on mobile fullscreen by default and respects keep-portrait preference', async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

    const { rerender } = render(
      <VideoPlayer
        video={sampleVideo}
        currentTimeSec={0}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
        userPreferences={{ horizontalFullscreenMode: 'auto-rotate' }}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Masuk layar penuh' }));
    const overlay = screen.getByTestId('smart-fullscreen-overlay');
    expect(overlay).toHaveAttribute('data-fullscreen-mode', 'rotated-landscape');
    expect(overlay).toHaveAttribute('data-rotation', '90');

    // Quick-rotate button toggles back to 0deg upright
    await user.click(screen.getByRole('button', { name: 'Kembalikan ke posisi tegak' }));
    expect(overlay).toHaveAttribute('data-rotation', '0');

    await user.click(screen.getByRole('button', { name: 'Keluar layar penuh' }));

    // Re-render with user preference = keep-portrait
    rerender(
      <VideoPlayer
        video={sampleVideo}
        currentTimeSec={0}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
        userPreferences={{ horizontalFullscreenMode: 'keep-portrait' }}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Masuk layar penuh' }));
    const overlay2 = screen.getByTestId('smart-fullscreen-overlay');
    expect(overlay2).toHaveAttribute('data-fullscreen-mode', 'portrait-letterbox');
    expect(overlay2).toHaveAttribute('data-rotation', '0');
  });

  it('switches cleanly between Server Utama (native video) and Filemoon/DoodStream/Vidara/Streamtape hardened iframes', async () => {
    const user = userEvent.setup();
    const hybridVideo = {
      ...sampleVideo,
      videoUrl: '/api/media/vid-gamelan-1984.mp4',
      sources: [
        {
          id: 'src-filemoon-1',
          provider: 'filemoon' as const,
          label: 'Filemoon',
          playbackType: 'iframe' as const,
          url: 'https://filemoon.sx/e/tnklyibwwpsh',
          fileCode: 'tnklyibwwpsh',
          qualityLabel: 'Embed',
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'src-dood-1',
          provider: 'doodstream' as const,
          label: 'DoodStream',
          playbackType: 'iframe' as const,
          url: 'https://doodstream.com/e/dood9988',
          fileCode: 'dood9988',
          qualityLabel: 'Embed',
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'src-vidara-1',
          provider: 'vidara' as const,
          label: 'Vidara',
          playbackType: 'iframe' as const,
          url: 'https://vidara.to/e/AbC123xY',
          fileCode: 'AbC123xY',
          qualityLabel: 'Embed',
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'src-streamtape-1',
          provider: 'streamtape' as const,
          label: 'Streamtape',
          playbackType: 'iframe' as const,
          url: 'https://streamtape.com/e/l4K3pBlRKAC7g2M',
          fileCode: 'l4K3pBlRKAC7g2M',
          qualityLabel: 'Embed',
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };

    const { container } = render(
      <VideoPlayer
        video={hybridVideo}
        currentTimeSec={0}
        onTimeChange={vi.fn()}
        selectedFaceId={null}
        onSelectFace={vi.fn()}
      />
    );

    // Starts on Server Utama (native HTML5 <video>)
    expect(screen.getByTestId('video-source-switcher')).toBeInTheDocument();
    expect(container.querySelector('video')).toBeTruthy();
    expect(screen.queryByTestId('external-source-iframe')).not.toBeInTheDocument();

    // Switch to Filemoon -> renders sandboxed iframe without allow-popups or allow-top-navigation
    await user.click(screen.getByRole('button', { name: /Filemoon/i }));
    const fmIframe = screen.getByTestId('external-source-iframe');
    expect(fmIframe).toHaveAttribute('src', 'https://filemoon.sx/e/tnklyibwwpsh');
    expect(fmIframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    const sandboxAttr = fmIframe.getAttribute('sandbox') ?? '';
    expect(sandboxAttr).toContain('allow-scripts');
    expect(sandboxAttr).not.toContain('allow-popups');
    expect(sandboxAttr).not.toContain('allow-top-navigation');
    expect(screen.getByTestId('external-source-notice')).toBeInTheDocument();

    // Switch to DoodStream
    await user.click(screen.getByRole('button', { name: /DoodStream/i }));
    expect(screen.getByTestId('external-source-iframe')).toHaveAttribute(
      'src',
      'https://doodstream.com/e/dood9988'
    );

    // Switch to Vidara
    await user.click(screen.getByRole('button', { name: /Vidara/i }));
    const vdIframe = screen.getByTestId('external-source-iframe');
    expect(vdIframe).toHaveAttribute('src', 'https://vidara.to/e/AbC123xY');
    expect(vdIframe.getAttribute('sandbox') ?? '').not.toContain('allow-popups');

    // Switch to Streamtape
    await user.click(screen.getByRole('button', { name: /Streamtape/i }));
    const stIframe = screen.getByTestId('external-source-iframe');
    expect(stIframe).toHaveAttribute('src', 'https://streamtape.com/e/l4K3pBlRKAC7g2M');
    expect(stIframe.getAttribute('sandbox') ?? '').not.toContain('allow-top-navigation');

    // Click Kembali ke Server Utama -> restores native <video>
    await user.click(screen.getByTestId('back-to-primary-source-btn'));
    expect(screen.queryByTestId('external-source-iframe')).not.toBeInTheDocument();
    expect(container.querySelector('video')).toBeTruthy();
  });
});
