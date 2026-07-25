/**
 * Auto Normalize Audio
 * Analyzes the waveform RMS of each clip and adjusts its volume
 * so all clips hit the same target loudness (-3 dB by default).
 */
import { toast } from 'sonner';
import { execute, logger } from './shared';
import { useItemsStore } from '../items-store';
import { useTimelineSettingsStore } from '../timeline-settings-store';
import { mediaLibraryService } from '@/features/timeline/deps/media-library-service';
import { waveformCache } from '@/features/timeline/services/waveform-cache';

/** Compute RMS of an entire peak array (values 0..1). */
function computeRms(peaks: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < peaks.length; i++) sum += peaks[i]! * peaks[i]!;
  return Math.sqrt(sum / peaks.length);
}

/** Convert linear gain to dB. */
function linearToDb(linear: number): number {
  return linear <= 0 ? -Infinity : 20 * Math.log10(linear);
}

export async function normalizeAudioItems(
  itemIds: string[],
  targetDb = -3,
  onProgress?: (i: number, total: number) => void
): Promise<void> {
  if (itemIds.length === 0) return;

  const allItems = useItemsStore.getState().items;
  const targets = allItems.filter(
    (i) => itemIds.includes(i.id) && (i.type === 'video' || i.type === 'audio') && i.mediaId
  );

  if (targets.length === 0) return;

  const updates: Array<{ id: string; volume: number }> = [];

  for (let idx = 0; idx < targets.length; idx++) {
    const item = targets[idx]!;
    onProgress?.(idx, targets.length);

    try {
      const blobUrl = await mediaLibraryService.getMediaBlobUrl(item.mediaId!);
      if (!blobUrl) continue;

      const waveform = await waveformCache.getWaveform(item.mediaId!, blobUrl);
      if (!waveform?.peaks?.length) continue;

      const rms = computeRms(waveform.peaks);
      if (rms <= 0) continue;

      const currentDb = linearToDb(rms);
      const gainNeeded = targetDb - currentDb; // dB to add
      // Clamp: never boost more than +20 dB, never cut below -60 dB
      const clampedGain = Math.max(-60, Math.min(20, gainNeeded));
      // Store volume as dB offset on top of any existing volume
      const existingVolume = (item as { volume?: number }).volume ?? 0;
      const newVolume = Math.max(-60, Math.min(12, existingVolume + clampedGain));
      updates.push({ id: item.id, volume: newVolume });
    } catch (err) {
      logger.error('[Normalize] Error on item:', item.id, err);
    }
  }

  onProgress?.(targets.length, targets.length);

  if (updates.length === 0) {
    toast.info('Normalize: Could not analyze audio for the selected clips');
    return;
  }

  execute('NORMALIZE_AUDIO', () => {
    for (const u of updates) {
      useItemsStore.getState()._updateItem(u.id, { volume: u.volume });
    }
    useTimelineSettingsStore.getState().markDirty();
  }, { count: updates.length, targetDb });

  toast.success(`Normalized ${updates.length} clip${updates.length > 1 ? 's' : ''} to ${targetDb} dB`);
}
