import React from 'react';
import type { Channel, UserInteractionState, VideoItem } from '../types/archive';
import { archiveApi } from '../lib/api';

interface ChannelsViewProps {
  channels: Channel[];
  videos: VideoItem[];
  interactions: UserInteractionState;
  onSelectChannel: (channelId: string) => void;
  onChannelUpdated: (channel: Channel, interactions: UserInteractionState) => void;
}

export const ChannelsView: React.FC<ChannelsViewProps> = ({
  channels,
  videos,
  interactions,
  onSelectChannel,
  onChannelUpdated,
}) => {
  const handleToggleFollow = async (channelId: string) => {
    try {
      const res = await archiveApi.toggleFollowChannel(channelId);
      onChannelUpdated(res.channel, res.interactions);
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      <div className="border-b border-neutral-200 pb-6 dark:border-[#262926]">
        <h1 className="font-serif text-3xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
          Kanal Pengunggah &amp; Lembaga Arsip
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Ikuti kanal yang selaras dengan bidang kajian Anda. Kanal yang diikuti secara otomatis memperkuat rekomendasi di beranda Untuk Anda.
        </p>
      </div>

      <div className="mt-6 divide-y divide-neutral-200 dark:divide-[#262926]">
        {channels.map((ch) => {
          const isFollowing = interactions.followedChannelIds.includes(ch.id);
          const count = videos.filter((v) => v.channelId === ch.id).length;

          return (
            <div
              key={ch.id}
              className="flex flex-col justify-between gap-4 py-6 sm:flex-row sm:items-center"
            >
              <div className="max-w-2xl">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                  <span>{ch.region}</span>
                  <span aria-hidden="true">·</span>
                  <span>Sejak {ch.foundedYear}</span>
                  <span aria-hidden="true">·</span>
                  <span>{count} video arsip</span>
                  <span aria-hidden="true">·</span>
                  <span>{ch.followersCount.toLocaleString('id-ID')} pengikut</span>
                </div>

                <h2 className="mt-1.5 font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.id)}
                    className="text-left hover:text-[#154734] dark:hover:text-[#6BB392]"
                  >
                    {ch.name}
                  </button>
                </h2>

                <p className="mt-1.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
                  {ch.description}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectChannel(ch.id)}
                  className="text-xs font-medium text-neutral-700 underline-offset-4 hover:underline whitespace-nowrap shrink-0 dark:text-neutral-300"
                >
                  Lihat Arsip
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleFollow(ch.id)}
                  aria-pressed={isFollowing}
                  className={`rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isFollowing
                      ? 'border border-neutral-300 text-neutral-800 hover:bg-neutral-50 dark:border-[#343934] dark:text-neutral-200 dark:hover:bg-[#191C19]'
                      : 'bg-[#154734] text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white'
                  }`}
                >
                  {isFollowing ? 'Mengikuti' : 'Ikuti Kanal'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
