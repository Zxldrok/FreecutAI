/**
 * Auto Cut Actions
 * Splits timeline items at silence boundaries using the waveform cache.
 * Uses the existing mediabunny-based waveform infrastructure (works for
 * video AND audio files). All timeline mutations are atomic (undo/redo).
 */

import { toast } from 'sonner';
import { execute, applyTransitionRepairs, logger } from './shared';
import { useItemsStore } from '../items-store';
import { useTransitionsStore } from '../transitions-store';
import { useKeyframesStore } from '../keyframes-store';
import { useTimelineSettingsStore } from '../timeline-settings-store';
import { useMarkersStore } from '../markers-store';
import { mediaLibraryService } from '@/features/timeline/deps/media-library-service';
import { waveformCache } from '@/features/timeline/services/waveform-cache';
import { findSilenceRegions, type AutoCutOptions, type SilenceRegion } from '../../services/auto-cut-service';
import { sourceToTimelineFrames } from '../../utils/source-calculations';

function silenceToFrames(
  region: SilenceRegion,
  item: { from: number; durationInFrames: number; sourceStart?: number; sourceFps?: number; speed?: number },
  timelineFps: number
): { startFrame: number; endFrame: number } | null {
  const sourceStart = item.sourceStart ?? 0;
  const sourceFps = item.sourceFps ?? timelineFps;
  const speed = item.speed ?? 1;
  const relStart = region.startSeconds * sourceFps - sourceStart;
  const relEnd = region.endSeconds * sourceFps - sourceStart;
  const tlStart = item.from + sourceToTimelineFrames(Math.max(0, relStart), speed, sourceFps, timelineFps);
  const tlEnd = item.from + sourceToTimelineFrames(Math.max(0, relEnd), speed, sourceFps, timelineFps);
  const itemEnd = item.from + item.durationInFrames;
  const clampedStart = Math.max(item.from + 1, tlStart);
  const clampedEnd = Math.min(itemEnd - 1, tlEnd);
  if (clampedEnd <= clampedStart) return null;
  return { startFrame: clampedStart, endFrame: clampedEnd };
}

function compactTrackInPlace(trackId: string): void {
  const items = useItemsStore.getState().items;
  const trackItems = items.filter((i) => i.trackId === trackId).sort((a, b) => a.from - b.from);
  if (trackItems.length === 0) return;
  const updates: Array<{ id: string; from: number }> = [];
  let cursor = 0;
  for (const item of trackItems) {
    if (cursor !== item.from) updates.push({ id: item.id, from: cursor });
    cursor = cursor + item.durationInFrames;
  }
  if (updates.length > 0) useItemsStore.getState()._moveItems(updates);
}

async function autoCutSingleItem(
  itemId: string, options: AutoCutOptions, timelineFps: number, onProgress?: (p: number) => void
): Promise<number> {
  const item = useItemsStore.getState().items.find((i) => i.id === itemId);
  if (!item || (item.type !== 'video' && item.type !== 'audio') || !item.mediaId) return 0;

  onProgress?.(0.05);
  const blobUrl = await mediaLibraryService.getMediaBlobUrl(item.mediaId);
  if (!blobUrl) return 0;

  onProgress?.(0.1);
  let waveform;
  try {
    waveform = await waveformCache.getWaveform(item.mediaId, blobUrl, (p) => onProgress?.(0.1 + (p / 100) * 0.75));
  } catch (err) {
    logger.error('[AutoCut] Failed to get waveform:', err);
    toast.error('Auto Cut: Failed to decode audio. Is the file accessible?');
    return 0;
  }

  onProgress?.(0.85);
  if (!waveform?.peaks?.length) return 0;

  const silenceRegions = findSilenceRegions(waveform.peaks, waveform.sampleRate, options);
  onProgress?.(0.9);
  if (silenceRegions.length === 0) return 0;

  const freshItem = useItemsStore.getState().items.find((i) => i.id === itemId);
  if (!freshItem) return 0;

  const cuts = silenceRegions
    .map((r) => silenceToFrames(r, freshItem, timelineFps))
    .filter((c): c is { startFrame: number; endFrame: number } => c !== null)
    .sort((a, b) => a.startFrame - b.startFrame);

  onProgress?.(0.95);
  if (cuts.length === 0) return 0;

  const trackId = freshItem.trackId;
  let cutsApplied = 0;

  execute('AUTO_CUT', () => {
    let currentId = itemId;
    const idsToRemove: string[] = [];
    for (const cut of cuts) {
      const currentItem = useItemsStore.getState().items.find((i) => i.id === currentId);
      if (!currentItem) break;
      if (cut.startFrame <= currentItem.from || cut.startFrame >= currentItem.from + currentItem.durationInFrames) continue;
      const split1 = useItemsStore.getState()._splitItem(currentId, cut.startFrame);
      if (!split1) continue;
      const silenceId = split1.rightItem.id;
      useTransitionsStore.getState().setTransitions(
        useTransitionsStore.getState().transitions.map((t) => t.leftClipId === currentId ? { ...t, leftClipId: silenceId } : t)
      );
      const silenceItem = useItemsStore.getState().items.find((i) => i.id === silenceId);
      if (silenceItem && cut.endFrame > silenceItem.from && cut.endFrame < silenceItem.from + silenceItem.durationInFrames) {
        const split2 = useItemsStore.getState()._splitItem(silenceId, cut.endFrame);
        if (split2) {
          useTransitionsStore.getState().setTransitions(
            useTransitionsStore.getState().transitions.map((t) => t.leftClipId === silenceId ? { ...t, leftClipId: split2.rightItem.id } : t)
          );
          idsToRemove.push(silenceId);
          currentId = split2.rightItem.id;
          cutsApplied++;
        }
      } else {
        idsToRemove.push(silenceId);
        cutsApplied++;
        break;
      }
    }
    if (idsToRemove.length > 0) {
      useItemsStore.getState()._removeItems(idsToRemove);
      useTransitionsStore.getState()._removeTransitionsForItems(idsToRemove);
      useKeyframesStore.getState()._removeKeyframesForItems(idsToRemove);
      compactTrackInPlace(trackId);
      const remainingIds = useItemsStore.getState().items.filter((i) => i.trackId === trackId).map((i) => i.id);
      applyTransitionRepairs(remainingIds);
    }
    useTimelineSettingsStore.getState().markDirty();
  }, { itemId, cutsApplied: cuts.length });

  onProgress?.(1.0);
  return cutsApplied;
}

export async function autoCutItems(
  itemIds: string[],
  options: AutoCutOptions,
  onProgress?: (itemIndex: number, totalItems: number, itemProgress: number) => void,
  addMarkers = false
): Promise<number> {
  if (itemIds.length === 0) return 0;
  const timelineFps = useTimelineSettingsStore.getState().fps;
  let totalCuts = 0;
  const markerFrames: number[] = [];

  for (let i = 0; i < itemIds.length; i++) {
    const itemBefore = useItemsStore.getState().items.find((it) => it.id === itemIds[i]);
    const fromBefore = itemBefore?.from ?? 0;
    const trackId = itemBefore?.trackId;

    try {
      const cuts = await autoCutSingleItem(itemIds[i]!, options, timelineFps, (p) => onProgress?.(i, itemIds.length, p));
      totalCuts += cuts;

      if (addMarkers && cuts > 0 && trackId) {
        const segs = useItemsStore.getState().items
          .filter((it) => it.trackId === trackId && it.from >= fromBefore)
          .map((it) => it.from);
        markerFrames.push(...segs);
      }
    } catch (err) {
      logger.error('[AutoCut] Error on item:', itemIds[i], err);
    }
  }

  if (addMarkers && markerFrames.length > 0) {
    const unique = [...new Set(markerFrames)].sort((a, b) => a - b);
    for (const frame of unique) useMarkersStore.getState().addMarker(frame, '#f59e0b', 'Auto Cut');
    useTimelineSettingsStore.getState().markDirty();
  }

  if (totalCuts > 0) {
    toast.success(`Auto Cut: ${totalCuts} silence${totalCuts > 1 ? 's' : ''} removed${addMarkers ? ' + markers added' : ''}`);
  } else {
    toast.info('Auto Cut: No silence detected — try lowering the threshold');
  }
  return totalCuts;
}

export type { AutoCutOptions };
