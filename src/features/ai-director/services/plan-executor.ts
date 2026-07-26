import { createLogger } from '@/shared/logging/logger';
import type { AiDirectorPlan, AiDirectorItemPlan, AiDirectorProgress } from '../types';
import { useItemsStore } from '@/features/ai-director/deps/timeline-stores-contract';
import { useTimelineSettingsStore } from '@/features/ai-director/deps/timeline-stores-contract';
import { useSelectionStore } from '@/shared/state/selection';
import { addTransition } from '@/features/ai-director/deps/timeline-actions-contract';
import { addKeyframes } from '@/features/ai-director/deps/timeline-actions-contract';
import { execute, applyTransitionRepairs } from '@/features/ai-director/deps/timeline-actions-contract';
import { mediaLibraryService } from '@/features/ai-director/deps/timeline-media-library-contract';
import type { KeyframeAddPayload } from '@/features/ai-director/deps/timeline-stores-contract';
import type { TextItem, VideoItem } from '@/types/timeline';
import type { WipeDirection } from '@/types/transition';
import type { VisualEffect } from '@/types/effects';
import type { MediaInfo } from './frame-sampler';

const log = createLogger('AiDirector:PlanExecutor');

let nextId = 0;
function genId(): string {
  nextId++;
  return `ai-dir-${Date.now()}-${nextId}`;
}

interface ExecutePlanContext {
  plan: AiDirectorPlan;
  mediaIds: string[];
  mediaInfos: MediaInfo[];
  fps: number;
  canvasWidth: number;
  canvasHeight: number;
  onProgress?: (progress: AiDirectorProgress) => void;
}

function getMediaDurationFrames(mediaInfos: MediaInfo[], mediaIndex: number, fps: number): number {
  const info = mediaInfos.find((m) => m.mediaIndex === mediaIndex);
  if (info) return Math.round(info.durationSeconds * fps);
  return Math.round(5 * fps);
}

export async function executeAiDirectorPlan(
  ctx: ExecutePlanContext,
): Promise<{ success: boolean; warnings: string[] }> {
  const { plan, mediaIds, mediaInfos, canvasWidth, canvasHeight, fps, onProgress } = ctx;
  const warnings: string[] = [];

  onProgress?.({
    phase: 'applying',
    percent: 10,
    message: 'Préparation de la timeline...',
  });

  const primaryTrackId = ensurePrimaryTrack();

  // Resolve real blob URLs for every media reference up front — buildTimelineItem
  // runs inside a synchronous `execute(...)` batch below, so this can't be awaited there.
  const mediaBlobUrls = new Map<string, string>();
  for (const mediaId of mediaIds) {
    try {
      const blobUrl = await mediaLibraryService.getMediaBlobUrl(mediaId);
      if (blobUrl) {
        mediaBlobUrls.set(mediaId, blobUrl);
      } else {
        warnings.push(`No blob URL available for media ${mediaId}`);
      }
    } catch (error) {
      log.warn(`Failed to resolve blob URL for media ${mediaId}:`, error);
      warnings.push(`No blob URL available for media ${mediaId}`);
    }
  }

  const createdItems: VideoItem[][] = [];

  execute('AI_DIRECTOR_APPLY', () => {
    for (let t = 0; t < plan.tracks.length; t++) {
      const trackPlan = plan.tracks[t];
      if (!trackPlan) continue;
      const trackItems: VideoItem[] = [];
      let cursorFrame = 0;

      for (let i = 0; i < trackPlan.items.length; i++) {
        const itemPlan = trackPlan.items[i];
        if (!itemPlan) continue;
        const mediaId = mediaIds[itemPlan.mediaIndex];

        if (!mediaId) {
          warnings.push(`No media at index ${itemPlan.mediaIndex}`);
          continue;
        }

        const sourceDuration = getMediaDurationFrames(mediaInfos, itemPlan.mediaIndex, fps);
        const speed = itemPlan.speed ?? 1.0;
        const durationInFrames = Math.max(1, Math.round(sourceDuration / speed));

        const item = buildTimelineItem(
          {
            ...itemPlan,
            startFrame: cursorFrame,
            durationInFrames,
            sourceStart: 0,
            sourceEnd: sourceDuration,
          },
          mediaId,
          primaryTrackId,
          mediaBlobUrls.get(mediaId) ?? '',
          canvasWidth,
          canvasHeight,
        );

        if (item) {
          useItemsStore.getState()._addItem(item);
          trackItems.push(item);
          cursorFrame += durationInFrames;
        }
      }

      createdItems.push(trackItems);
    }

    if (plan.transitions.length > 0) {
      onProgress?.({
        phase: 'applying',
        percent: 40,
        message: 'Ajout des transitions...',
      });

      for (const transPlan of plan.transitions) {
        const trackItems = createdItems[transPlan.trackIndex];
        if (!trackItems) continue;

        const leftIdx = transPlan.afterItemIndex;
        const rightIdx = leftIdx + 1;

        if (leftIdx < 0 || rightIdx >= trackItems.length) continue;

        const leftItem = trackItems[leftIdx];
        const rightItem = trackItems[rightIdx];

        if (!leftItem || !rightItem) continue;

        const maxDuration = Math.min(
          Math.floor(leftItem.durationInFrames * 0.4),
          Math.floor(rightItem.durationInFrames * 0.4),
        );
        const duration = Math.min(transPlan.durationInFrames, maxDuration);

        if (duration < 1) continue;

        addTransition(
          leftItem.id,
          rightItem.id,
          'crossfade',
          duration,
          transPlan.presentation as 'fade',
          transPlan.direction as WipeDirection | undefined,
        );
      }
    }

    if (plan.effects.length > 0) {
      onProgress?.({
        phase: 'applying',
        percent: 60,
        message: 'Application des effets...',
      });

      for (const effectPlan of plan.effects) {
        const trackItems = createdItems[effectPlan.trackIndex];
        if (!trackItems) continue;

        const item = trackItems[effectPlan.itemIndex];
        if (!item) continue;

        const effect: VisualEffect = {
          type: 'gpu-effect',
          gpuEffectType: effectPlan.effectType,
          params: effectPlan.params,
        };

        const currentEffects = item.effects ? [...item.effects] : [];
        currentEffects.push({
          id: genId(),
          effect,
          enabled: true,
        });

        useItemsStore.getState()._updateItem(item.id, {
          effects: currentEffects,
        });
      }
    }

    if (plan.keyframes.length > 0) {
      onProgress?.({
        phase: 'applying',
        percent: 75,
        message: 'Création des keyframes...',
      });

      const keyframePayloads: KeyframeAddPayload[] = [];

      for (const kfPlan of plan.keyframes) {
        const trackItems = createdItems[kfPlan.trackIndex];
        if (!trackItems) continue;

        const item = trackItems[kfPlan.itemIndex];
        if (!item) continue;

        for (const kf of kfPlan.keyframes) {
          let value = kf.value;

          if (kfPlan.property === 'opacity') {
            if (kf.frame === 0 && value < 0.1) {
              value = 0.5;
              log.warn(`Clamped initial opacity from ${kf.value} to 0.5 for item ${item.id}`);
            }
            value = Math.max(0, Math.min(1, value));
          }

          if (kfPlan.property === 'width' || kfPlan.property === 'height') {
            if (value < 10) {
              log.warn(`Skipping tiny ${kfPlan.property}=${value} for item ${item.id}`);
              continue;
            }
          }

          if (kfPlan.property === 'x' || kfPlan.property === 'y') {
            const limit = kfPlan.property === 'x' ? canvasWidth : canvasHeight;
            if (Math.abs(value) > limit * 2) {
              log.warn(`Skipping offscreen ${kfPlan.property}=${value} for item ${item.id}`);
              continue;
            }
          }

          keyframePayloads.push({
            itemId: item.id,
            property: kfPlan.property,
            frame: kf.frame,
            value,
            easing: kf.easing,
          });
        }
      }

      if (keyframePayloads.length > 0) {
        addKeyframes(keyframePayloads);
      }
    }

    if (plan.textOverlays.length > 0) {
      onProgress?.({
        phase: 'applying',
        percent: 85,
        message: 'Ajout des textes...',
      });

      for (const textPlan of plan.textOverlays) {
        const textItem: TextItem = {
          id: genId(),
          trackId: primaryTrackId,
          type: 'text',
          from: textPlan.startFrame,
          durationInFrames: textPlan.durationInFrames,
          label: textPlan.text.slice(0, 30),
          text: textPlan.text,
          color: textPlan.color ?? '#FFFFFF',
          fontSize: textPlan.fontSize ?? 48,
          fontFamily: textPlan.fontFamily ?? 'Inter',
          fontWeight: 'bold',
          textAlign: 'center',
          verticalAlign: 'middle',
        };

        if (textPlan.position) {
          textItem.transform = {
            x: (textPlan.position.x - 0.5) * canvasWidth,
            y: (textPlan.position.y - 0.5) * canvasHeight,
          };
        }

        useItemsStore.getState()._addItem(textItem);
      }
    }

    if (plan.audio.normalize) {
      onProgress?.({
        phase: 'applying',
        percent: 90,
        message: 'Normalisation audio...',
      });

      for (const trackItems of createdItems) {
        for (const item of trackItems) {
          if (item.type === 'video' || item.type === 'audio') {
            const updates: Partial<VideoItem> = {};

            if (plan.audio.fadeInFrames && plan.audio.fadeInFrames > 0) {
              updates.audioFadeIn = plan.audio.fadeInFrames / fps;
            }
            if (plan.audio.fadeOutFrames && plan.audio.fadeOutFrames > 0) {
              updates.audioFadeOut = plan.audio.fadeOutFrames / fps;
            }

            if (Object.keys(updates).length > 0) {
              useItemsStore.getState()._updateItem(item.id, updates);
            }
          }
        }
      }
    }

    const allItemIds = createdItems.flat().map((i) => i.id);
    if (allItemIds.length > 0) {
      applyTransitionRepairs(allItemIds);
    }

    useTimelineSettingsStore.getState().markDirty();
  });

  const allCreated = createdItems.flat();
  useSelectionStore.getState().selectItems(allCreated.map((i) => i.id));

  onProgress?.({
    phase: 'complete',
    percent: 100,
    message: `Montage appliqué : ${allCreated.length} éléments, ${plan.transitions.length} transitions, ${plan.effects.length} effets`,
  });

  log.info('Plan executed successfully', {
    items: allCreated.length,
    transitions: plan.transitions.length,
    effects: plan.effects.length,
    keyframes: plan.keyframes.length,
    textOverlays: plan.textOverlays.length,
    warnings: warnings.length,
  });

  return { success: true, warnings };
}

function ensurePrimaryTrack(): string {
  const tracks = useItemsStore.getState().tracks ?? [];
  const existing = tracks.find(
    (t: { isGroup?: boolean; parentTrackId?: string }) => !t.isGroup && t.parentTrackId === undefined,
  );
  if (existing) return existing.id;

  const trackId = genId();
  const newTrack = {
    id: trackId,
    name: 'Main',
    height: 80,
    locked: false,
    visible: true,
    muted: false,
    solo: false,
    order: 0,
  };

  useItemsStore.getState().setTracks([...tracks, newTrack as typeof tracks[number]]);

  return trackId;
}

function sanitizeItemTransform(
  transform: AiDirectorItemPlan['transform'],
  canvasWidth: number,
  canvasHeight: number,
): AiDirectorItemPlan['transform'] {
  if (!transform) return transform;

  const sanitized = { ...transform };

  // Same sanity thresholds already applied to keyframes below — a raw item
  // transform from the VLM gets no validation otherwise, and a degenerate
  // width/height (e.g. 1px) silently makes the clip invisible.
  if (sanitized.width !== undefined && sanitized.width < 10) {
    log.warn(`Dropping degenerate item transform.width=${sanitized.width}`);
    delete sanitized.width;
  }
  if (sanitized.height !== undefined && sanitized.height < 10) {
    log.warn(`Dropping degenerate item transform.height=${sanitized.height}`);
    delete sanitized.height;
  }
  if (sanitized.x !== undefined && Math.abs(sanitized.x) > canvasWidth * 2) {
    log.warn(`Dropping offscreen item transform.x=${sanitized.x}`);
    delete sanitized.x;
  }
  if (sanitized.y !== undefined && Math.abs(sanitized.y) > canvasHeight * 2) {
    log.warn(`Dropping offscreen item transform.y=${sanitized.y}`);
    delete sanitized.y;
  }

  return sanitized;
}

function buildTimelineItem(
  plan: AiDirectorItemPlan,
  mediaId: string,
  trackId: string,
  src: string,
  canvasWidth: number,
  canvasHeight: number,
): VideoItem {
  const id = genId();

  return {
    id,
    trackId,
    type: 'video' as const,
    from: plan.startFrame,
    durationInFrames: plan.durationInFrames,
    label: `AI Clip ${plan.mediaIndex}`,
    mediaId,
    src,
    sourceStart: plan.sourceStart,
    sourceEnd: plan.sourceEnd,
    speed: plan.speed ?? 1.0,
    transform: sanitizeItemTransform(plan.transform, canvasWidth, canvasHeight),
    volume: plan.volume ?? 0,
  };
}