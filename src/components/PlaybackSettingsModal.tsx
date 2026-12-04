import React, { useState } from 'react';
import { Check, Smartphone, X } from 'lucide-react';
import type {
  HorizontalFullscreenBehavior,
  UserPlaybackPreferences,
} from '../types/archive';
import { HORIZONTAL_FULLSCREEN_OPTIONS } from '../lib/videoFullscreen';

interface PlaybackSettingsModalProps {
  preferences: UserPlaybackPreferences;
  saving?: boolean;
  error?: string | null;
  onSave: (next: UserPlaybackPreferences) => Promise<void> | void;
  onClose: () => void;
}

export const PlaybackSettingsModal: React.FC<PlaybackSettingsModalProps> = ({
  preferences,
  saving = false,
  error = null,
  onSave,
  onClose,
}) => {
  const [selectedMode, setSelectedMode] = useState<HorizontalFullscreenBehavior>(
    preferences.horizontalFullscreenMode
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave({ horizontalFullscreenMode: selectedMode });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="playback-settings-title"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto border-t border-neutral-200 bg-white p-6 shadow-2xl sm:border sm:p-7 dark:border-[#2C302C] dark:bg-[#111311]">
        <div className="flex items-start justify-between gap-4 border-b border-neutral-200 pb-4 dark:border-[#262926]">
          <div>
            <h2
              id="playback-settings-title"
              className="font-serif text-xl font-medium text-neutral-950 dark:text-[#F2F2EF]"
            >
              Pengaturan Pemutaran &amp; Layar Penuh
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
              Preferensi layar penuh cerdas pada perangkat mobile tersimpan khusus untuk akun Anda.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan pemutaran"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center text-neutral-500 transition-colors hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-6">
          {/* Vertical Video Smart Behavior Summary */}
          <div className="border-b border-neutral-200 pb-4 dark:border-[#262926]">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-900 dark:text-[#F2F2EF]">
              <Smartphone className="h-3.5 w-3.5 text-[#154734] dark:text-[#8CD5B3]" />
              <span>Video Vertikal (9:16)</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
              Rekaman berformat vertikal secara otomatis tampil penuh dalam posisi tegak memenuhi
              seluruh layar ponsel tanpa rotasi.
            </p>
          </div>

          {/* Horizontal Video Fullscreen Behavior Selector */}
          <fieldset className="space-y-2.5">
            <legend className="text-xs font-medium text-neutral-900 dark:text-[#F2F2EF]">
              Perilaku Video Horizontal (16:9) saat Layar Penuh Mobile
            </legend>
            <div className="mt-2 space-y-2">
              {HORIZONTAL_FULLSCREEN_OPTIONS.map((option) => {
                const isSelected = selectedMode === option.id;
                return (
                  <label
                    key={option.id}
                    className={`flex min-h-[56px] cursor-pointer items-start gap-3 border p-3.5 transition-colors ${
                      isSelected
                        ? 'border-[#154734] bg-[#154734]/[0.05] dark:border-[#6BB392] dark:bg-[#6BB392]/[0.08]'
                        : 'border-neutral-200 bg-white hover:border-neutral-300 dark:border-[#262926] dark:bg-[#141614] dark:hover:border-[#383E38]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="horizontalFullscreenMode"
                      value={option.id}
                      checked={isSelected}
                      onChange={() => setSelectedMode(option.id)}
                      className="mt-0.5 h-4 w-4 accent-[#154734] dark:accent-[#6BB392]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-950 dark:text-[#F2F2EF]">
                          {option.label}
                        </span>
                        {isSelected && (
                          <Check
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 text-[#154734] dark:text-[#8CD5B3]"
                          />
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                        {option.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {error && (
            <p className="text-xs font-medium text-red-700 dark:text-red-400">{error}</p>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-neutral-200 pt-4 dark:border-[#262926]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-md px-4 py-2 text-xs font-medium text-neutral-600 transition-colors hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] rounded-md bg-[#154734] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#103828] disabled:opacity-50 dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
            >
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
