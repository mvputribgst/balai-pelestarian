// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ArchiveThumbnail } from '../ArchiveThumbnail';
import { VideoStoryboardStrip } from '../VideoStoryboardStrip';
import { VideoDetailView } from '../VideoDetailView';
import { createSeedArchiveState } from '../../data/seedData';
import { archiveApi } from '../../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ArchiveThumbnail popular hover preview & custom thumbnail', () => {
  it('displays customThumbnailUrl when provided and activates popular-segment hover preview on mouse enter', () => {
    const seed = createSeedArchiveState();
    const video = seed.videos[0];
    const customUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

    const { container } = render(
      <ArchiveThumbnail
        src={video.thumbnailUrl}
        customThumbnailUrl={customUrl}
        timestamps={video.timestamps}
        alt={video.title}
        accessionCode={video.accessionCode}
        region={video.metadata.region}
        eventYear={video.metadata.eventYear}
        durationSec={video.durationSec}
      />
    );

    const img = screen.getByRole('img', { name: video.title }) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(customUrl);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute('data-preview-active')).toBe('false');

    fireEvent.mouseEnter(wrapper);
    expect(wrapper.getAttribute('data-preview-active')).toBe('true');
    expect(screen.getByText(/Pratinjau Populer/i)).toBeInTheDocument();

    fireEvent.mouseLeave(wrapper);
    expect(wrapper.getAttribute('data-preview-active')).toBe('false');
  });
});

describe('VideoStoryboardStrip 8-frame balanced strip', () => {
  it('renders 8 balanced frames from start to end and seeks when a frame is clicked', () => {
    const seed = createSeedArchiveState();
    const video = seed.videos[0];
    const onSeek = vi.fn();

    render(<VideoStoryboardStrip video={video} currentTimeSec={0} onSeek={onSeek} />);

    for (let i = 0; i < 8; i++) {
      expect(screen.getByTestId(`storyboard-frame-${i}`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId('storyboard-frame-4'));
    expect(onSeek).toHaveBeenCalledTimes(1);
    const soughtSec = onSeek.mock.calls[0][0] as number;
    expect(soughtSec).toBeGreaterThan(video.durationSec * 0.45);
    expect(soughtSec).toBeLessThan(video.durationSec * 0.65);
  });
});

describe('VideoDetailView download, broken-video report, and video-page frame picker', () => {
  it('shows 8-frame strip, Download, and Report for viewers and submits a broken-video report', async () => {
    const seed = createSeedArchiveState();
    const video = seed.videos[0];
    const onVideoUpdated = vi.fn();

    const reportSpy = vi.spyOn(archiveApi, 'reportVideoIssue').mockResolvedValue({
      report: {
        id: 'rep-test-1',
        reason: 'video-rusak',
        details: 'Gambar macet',
        reporterName: 'Penonton',
        timestampSec: 0,
        createdAt: new Date().toISOString(),
        status: 'tercatat',
      },
      video: {
        ...video,
        reports: [
          {
            id: 'rep-test-1',
            reason: 'video-rusak',
            details: 'Gambar macet',
            reporterName: 'Penonton',
            timestampSec: 0,
            createdAt: new Date().toISOString(),
            status: 'tercatat',
          },
        ],
      },
    });

    render(
      <VideoDetailView
        video={video}
        allVideos={seed.videos}
        channel={seed.channels[0]}
        people={seed.people}
        collections={seed.collections}
        interactions={seed.interactions}
        timestampTemplates={[]}
        onBack={vi.fn()}
        onSelectVideo={vi.fn()}
        onVideoUpdated={onVideoUpdated}
        onFaceModelSynced={vi.fn()}
        onInteractionsUpdated={vi.fn()}
        onSelectChannel={vi.fn()}
        onOpenLabelingStudio={vi.fn()}
        userRole="viewer"
      />
    );

    // 8 balanced storyboard frames rendered below player
    expect(screen.getByTestId('video-storyboard-strip')).toBeInTheDocument();
    expect(screen.getByTestId('storyboard-frame-7')).toBeInTheDocument();

    // Viewer sees Unduh and Lapor, but not Atur Frame Thumbnail
    expect(screen.getByTestId('download-video-btn')).toBeInTheDocument();
    expect(screen.getByTestId('report-video-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('toggle-frame-picker-btn')).not.toBeInTheDocument();

    // Open Lapor panel and submit broken video report
    fireEvent.click(screen.getByTestId('report-video-btn'));
    expect(screen.getByTestId('video-report-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Gambar video rusak/i));
    fireEvent.change(screen.getByLabelText(/Rincian Kendala/i), {
      target: { value: 'Gambar macet pada menit kedua' },
    });
    fireEvent.click(screen.getByTestId('submit-video-report-btn'));

    await waitFor(() => expect(reportSpy).toHaveBeenCalledTimes(1));
    expect(reportSpy).toHaveBeenCalledWith(
      video.id,
      expect.objectContaining({
        reason: 'video-rusak',
        details: 'Gambar macet pada menit kedua',
      })
    );
    expect(await screen.findByTestId('video-report-confirmation')).toBeInTheDocument();
    expect(onVideoUpdated).toHaveBeenCalled();
  });

  it('allows contributor to pick video-page frame via slider, manual input, and wheel scroll', async () => {
    const seed = createSeedArchiveState();
    const video = seed.videos[0];
    const onVideoUpdated = vi.fn();

    const saveSpy = vi.spyOn(archiveApi, 'updateVideoThumbnailFrame').mockResolvedValue({
      video: { ...video, videoFrameTimeSec: 185 },
    });

    render(
      <VideoDetailView
        video={video}
        allVideos={seed.videos}
        channel={seed.channels[0]}
        people={seed.people}
        collections={seed.collections}
        interactions={seed.interactions}
        timestampTemplates={[]}
        onBack={vi.fn()}
        onSelectVideo={vi.fn()}
        onVideoUpdated={onVideoUpdated}
        onFaceModelSynced={vi.fn()}
        onInteractionsUpdated={vi.fn()}
        onSelectChannel={vi.fn()}
        onOpenLabelingStudio={vi.fn()}
        userRole="contributor"
      />
    );

    fireEvent.click(screen.getByTestId('toggle-frame-picker-btn'));
    expect(screen.getByTestId('video-frame-picker')).toBeInTheDocument();

    // 1. Slider adjustment
    const slider = screen.getByTestId('frame-time-slider') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '120' } });
    expect(slider.value).toBe('120');

    // 2. Manual input adjustment
    const manualInput = screen.getByTestId('frame-time-manual') as HTMLInputElement;
    fireEvent.change(manualInput, { target: { value: '03:00' } });
    fireEvent.blur(manualInput);
    expect(slider.value).toBe('180');

    // 3. Mouse wheel scroll adjustment (Shift + scroll up -> +1 second)
    fireEvent.wheel(manualInput, { deltaY: -100, shiftKey: true });
    expect(slider.value).toBe('181');

    // 4. Save frame thumbnail
    fireEvent.click(screen.getByTestId('save-frame-thumbnail-btn'));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy).toHaveBeenCalledWith(
      video.id,
      expect.objectContaining({ videoFrameTimeSec: 181 })
    );
  });
});
