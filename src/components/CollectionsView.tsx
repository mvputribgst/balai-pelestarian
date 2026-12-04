import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Collection, UserInteractionState, VideoItem } from '../types/archive';
import { archiveApi } from '../lib/api';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface CollectionsViewProps {
  collections: Collection[];
  videos: VideoItem[];
  onSelectVideo: (videoId: string) => void;
  onCollectionsUpdated: (collections: Collection[], interactions?: UserInteractionState) => void;
}

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  collections,
  videos,
  onSelectVideo,
  onCollectionsUpdated,
}) => {
  const [activeCollectionId, setActiveCollectionId] = useState<string>(
    collections[0]?.id ?? ''
  );
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const activeCollection =
    collections.find((c) => c.id === activeCollectionId) ?? collections[0] ?? null;

  const videoMap = new Map(videos.map((v) => [v.id, v]));
  const collectionVideos = activeCollection
    ? activeCollection.videoIds
        .map((id) => videoMap.get(id))
        .filter((v): v is VideoItem => Boolean(v))
    : [];

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nameInput.trim()) {
      setError('Nama koleksi wajib diisi.');
      return;
    }
    try {
      const res = await archiveApi.createCollection({
        name: nameInput.trim(),
        description: descInput.trim(),
      });
      onCollectionsUpdated(res.collections);
      setActiveCollectionId(res.collection.id);
      setNameInput('');
      setDescInput('');
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat koleksi.');
    }
  };

  const handleRemoveFromCollection = async (collectionId: string, videoId: string) => {
    try {
      const res = await archiveApi.toggleVideoInCollection(collectionId, videoId);
      onCollectionsUpdated(res.collections, res.interactions);
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] px-5 pb-20 pt-8 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-6 dark:border-[#262926]">
        <div>
          <h1 className="font-serif text-3xl font-medium text-neutral-950 dark:text-[#F2F2EF]">
            Koleksi Tersimpan
          </h1>
          <p className="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
            Kelola daftar tontonan pribadi dan arsip favorit untuk disimak kembali kapan saja.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((s) => !s)}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3.5 py-2 text-xs font-medium text-neutral-900 hover:bg-neutral-50 dark:border-[#2E322E] dark:text-neutral-100 dark:hover:bg-[#191C19]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Koleksi Baru</span>
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreateCollection}
          className="mt-6 grid grid-cols-1 gap-4 border-b border-neutral-200 pb-6 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end dark:border-[#262926]"
        >
          <div>
            <label htmlFor="col-name" className="block text-xs text-neutral-500 dark:text-neutral-400">
              Nama Koleksi
            </label>
            <input
              id="col-name"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="mis. Kajian Musik Jawa 1980-an"
              className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
            />
          </div>
          <div>
            <label htmlFor="col-desc" className="block text-xs text-neutral-500 dark:text-neutral-400">
              Keterangan Singkat
            </label>
            <input
              id="col-desc"
              type="text"
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
              placeholder="Catatan tujuan koleksi ini (opsional)"
              className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-[#2E322E] dark:bg-[#141614] dark:text-neutral-100"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D]"
            >
              Simpan
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-2 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200"
            >
              Batal
            </button>
          </div>
          {error && <p className="text-xs text-red-700 sm:col-span-3 dark:text-red-400">{error}</p>}
        </form>
      )}

      {/* Collection Tabs */}
      <div className="mt-6 flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-4 dark:border-[#262926]">
        {collections.map((col) => {
          const isActive = activeCollection?.id === col.id;
          return (
            <button
              key={col.id}
              type="button"
              onClick={() => setActiveCollectionId(col.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-neutral-950 text-white dark:bg-[#E8EFEA] dark:text-[#0D0E0D]'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-[#1A1D1A]'
              }`}
            >
              {col.name} ({col.videoIds.length})
            </button>
          );
        })}
      </div>

      {activeCollection && (
        <div className="mt-6">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {activeCollection.description}
          </p>

          {collectionVideos.length === 0 ? (
            <div className="py-16 text-center">
              <p className="font-serif text-lg text-neutral-800 dark:text-neutral-200">
                Koleksi &ldquo;{activeCollection.name}&rdquo; masih kosong.
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Buka video mana saja di Jelajah lalu pilih tombol Simpan untuk menambahkannya ke sini.
              </p>
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-x-7 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {collectionVideos.map((video) => (
                <article key={video.id} className="group flex flex-col">
                  <button
                    type="button"
                    onClick={() => onSelectVideo(video.id)}
                    className="block w-full text-left"
                  >
                    <ArchiveThumbnail
                      src={video.thumbnailUrl}
                      customThumbnailUrl={video.customThumbnailUrl}
                      videoUrl={video.videoUrl}
                      timestamps={video.timestamps}
                      replayHeatmap={video.replayHeatmap}
                      faces={video.faces}
                      alt={video.title}
                      accessionCode={video.accessionCode}
                      region={video.metadata.region}
                      eventYear={video.metadata.eventYear}
                      durationSec={video.durationSec}
                      orientation={video.orientation}
                    />
                  </button>
                  <div className="mt-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                        {video.metadata.region} · {video.metadata.eventYear}
                      </p>
                      <h3 className="mt-1 text-[15px] font-semibold leading-snug text-neutral-950 dark:text-[#F2F2EF]">
                        <button
                          type="button"
                          onClick={() => onSelectVideo(video.id)}
                          className="text-left hover:text-[#154734] dark:hover:text-[#6BB392]"
                        >
                          {video.title}
                        </button>
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveFromCollection(activeCollection.id, video.id)}
                      aria-label={`Hapus ${video.title} dari koleksi ${activeCollection.name}`}
                      className="p-1.5 text-neutral-400 transition-colors hover:text-red-700 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
