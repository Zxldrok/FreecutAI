import { toast } from 'sonner';
import type { KeyframeAddPayload } from '../keyframes-store';
import type { ItemEffect, VisualEffect } from '@/types/effects';
import type { MediaMetadata } from '@/types/storage';
import type {
  AudioItem,
  TimelineItem,
  TimelineTrack,
  VideoItem,
  TextItem,
} from '@/types/timeline';
import { useItemsStore } from '../items-store';
import { useTransitionsStore } from '../transitions-store';
import { useKeyframesStore } from '../keyframes-store';
import { useTimelineSettingsStore } from '../timeline-settings-store';
import { useSelectionStore } from '@/shared/state/selection';
import { useProjectStore } from '@/features/timeline/deps/projects';
import { useMediaLibraryStore } from '@/features/timeline/deps/media-library-store';
import { mediaLibraryService } from '@/features/timeline/deps/media-library-service';
import { mediaTranscriptionService } from '@/features/timeline/deps/media-transcription-service';
import { getTranscript } from '@/infrastructure/storage/indexeddb/transcripts';
import { buildDroppedMediaTimelineItem, getDroppedMediaDurationInFrames } from '../../utils/dropped-media';
import { DEFAULT_TRACK_HEIGHT } from '../../constants';
import { sourceToTimelineFrames, timelineToSourceFrames } from '../../utils/source-calculations';
import { waveformCache } from '../../services/waveform-cache';
import { findSilenceRegions } from '../../services/auto-cut-service';
import {
  inferCaptionSourceLanguage,
  translateCaptionSegments,
  type TranslationLanguage,
} from '../../services/caption-translation-service';
import {
  analyzeAudioActivityWindows,
  buildTikTokCaptionStyle,
  combineActivityWindows,
  computeGamingClipFocusPoint,
  computeTikTokCropTransform,
  detectGamingFacecamLayout,
  detectPrimarySubjectFocus,
  findLowActivityRegionsFromWindows,
  mergeTimeRanges,
  sampleMotionActivity,
  sampleFaceObservations,
  getVisualPresetEffects,
  buildSmartTransitionSequence,
  type TimeRange,
  type VisualPresetId,
  type SubjectFocusPoint,
} from '../../services/tiktok-auto-edit-service';
import { generateCaptionAnimationKeyframes, type CaptionAnimationStyle } from '../../services/caption-animation-service';
import { detectBeats, type BeatDetectionResult } from '../../services/beat-detection-service';
import { analyzeIntelligentCuts, type PacingPreset } from '../../services/intelligent-cut-service';
import { scoreSegments, assessOverallQuality, type ViralScoreResult } from '../../services/viral-scoring-service';
import { generateSmartCameraPaths, analyzeFaceTrajectory, toMotionPathParams, type FaceTrajectory } from '../../services/smart-camera-service';
import { analyzeAudioCleanup, generateCleanupRegions } from '../../services/audio-cleanup-service';
import { addTransition } from './transition-actions';
import { addKeyframes } from './keyframe-actions';
import { normalizeAudioItems } from './normalize-audio-actions';
import { execute, applyTransitionRepairs, logger } from './shared';

const TIKTOK_WIDTH = 1080;
const TIKTOK_HEIGHT = 1920;
const DEFAULT_BACKGROUND = '#000000';
const TIKTOK_AUTO_EFFECT_PREFIX = 'tiktok-auto:';

export interface TikTokAutoEditOptions {
  scope?: 'auto' | 'timeline-selection' | 'media-selection' | 'all-video-clips';
  convertToVertical?: boolean;
  cutSilence?: boolean;
  trimLowActivity?: boolean;
  addCaptions?: boolean;
  addDynamicMotion?: boolean;
  aggressiveMotion?: boolean;
  punchierCaptions?: boolean;
  boostVisuals?: boolean;
  normalizeAudio?: boolean;
  cleanupAudio?: boolean;
  silenceThresholdDb?: number;
  minSilenceDurationMs?: number;
  cutPaddingMs?: number;
  lowActivityAudioThresholdDb?: number;
  lowActivityMotionThreshold?: number;
  lowActivityMinDurationMs?: number;
  analysisWindowMs?: number;
  targetAudioDb?: number;
  platformId?: 'tiktok' | 'youtube-shorts' | 'instagram-reels' | 'kwai' | 'custom';
  visualPreset?: 'standard' | 'cinematic' | 'vibrant' | 'moody' | 'noir' | 'vintage';
  captionAnimation?: 'karaoke' | 'pop-in' | 'highlight' | 'bounce' | 'none';
  captionLanguage?: 'en' | 'fr' | 'es' | 'de' | 'pt' | 'it' | 'nl';
  useBeatSync?: boolean;
  useSmartCuts?: boolean;
  useSmartCamera?: boolean;
  pacingPreset?: PacingPreset;
}

export interface TikTokAutoEditProgress {
  percent: number;
  phase:
    | 'preparing'
    | 'beating'
    | 'retargeting'
    | 'cutting'
    | 'captions'
    | 'attention'
    | 'audio'
    | 'complete';
  message: string;
}

export interface TikTokAutoEditResult {
  processedClipIds: string[];
  placedClipIds: string[];
  captionItemCount: number;
  removedRegionCount: number;
  transitionsAdded: number;
  warnings: string[];
  beatInfo?: { bpm: number; confidence: number } | null;
}

interface ProcessedClipSeed {
  clipId: string;
  mediaId: string;
  originId: string;
  trackId: string;
  sourceStart: number;
  sourceEnd: number;
}

interface ClipSourceBounds {
  sourceStart: number;
  sourceEnd: number;
  sourceFps: number;
  speed: number;
}

const DEFAULT_OPTIONS: Required<TikTokAutoEditOptions> = {
  scope: 'auto',
  convertToVertical: false,
  cutSilence: true,
  trimLowActivity: true,
  addCaptions: true,
  addDynamicMotion: true,
  aggressiveMotion: false,
  punchierCaptions: false,
  boostVisuals: false,
  normalizeAudio: true,
  cleanupAudio: false,
  silenceThresholdDb: -28,
  minSilenceDurationMs: 700,
  cutPaddingMs: 250,
  lowActivityAudioThresholdDb: -28,
  lowActivityMotionThreshold: 0.1,
  lowActivityMinDurationMs: 1200,
  analysisWindowMs: 800,
  targetAudioDb: -3,
  platformId: 'tiktok',
  visualPreset: 'standard',
  captionAnimation: 'karaoke',
  captionLanguage: 'fr',
  useBeatSync: true,
  useSmartCuts: true,
  useSmartCamera: false,
  pacingPreset: 'balanced' as PacingPreset,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function sampleFaceObservationsForSmartCamera(params: {
  blobUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  durationSeconds: number;
  sampleCount?: number;
}): Promise<SubjectFocusPoint[]> {
  const observations = await sampleFaceObservations({
    ...params,
    sampleCount: params.sampleCount ?? 8,
    maxDetectedFaces: 1,
  });

  return observations.map((obs) => ({
    x: obs.x + obs.width / 2,
    y: obs.y + obs.height / 2,
    confidence: Math.max(0.01, obs.weight),
  }));
}

function getClipSourceBounds(clip: AudioItem | VideoItem, timelineFps: number): ClipSourceBounds {
  const speed = clip.speed ?? 1;
  const sourceStart = clip.sourceStart ?? 0;
  const sourceFps = clip.sourceFps ?? timelineFps;
  const derivedSourceEnd = sourceStart + timelineToSourceFrames(
    clip.durationInFrames,
    speed,
    timelineFps,
    sourceFps,
  );

  return {
    sourceStart,
    sourceEnd: clip.sourceEnd ?? derivedSourceEnd,
    sourceFps,
    speed,
  };
}

function compactTrackInPlace(trackId: string): void {
  const items = useItemsStore.getState().items;
  const trackItems = items
    .filter((item) => item.trackId === trackId)
    .sort((a, b) => a.from - b.from);

  if (trackItems.length === 0) {
    return;
  }

  const updates: Array<{ id: string; from: number }> = [];
  let cursor = 0;
  for (const item of trackItems) {
    if (cursor !== item.from) {
      updates.push({ id: item.id, from: cursor });
    }
    cursor += item.durationInFrames;
  }

  if (updates.length > 0) {
    useItemsStore.getState()._moveItems(updates);
  }
}

function mergeGenericRanges(ranges: Array<{ startFrame: number; endFrame: number }>) {
  if (ranges.length === 0) {
    return [];
  }

  const ordered = [...ranges]
    .filter((range) => range.endFrame > range.startFrame)
    .sort((a, b) => a.startFrame - b.startFrame);
  const merged = [ordered[0]!];

  for (let index = 1; index < ordered.length; index++) {
    const current = ordered[index]!;
    const last = merged[merged.length - 1]!;
    if (current.startFrame <= last.endFrame + 1) {
      last.endFrame = Math.max(last.endFrame, current.endFrame);
      continue;
    }
    merged.push({ ...current });
  }

  return merged;
}

function timeRangeToTimelineFrames(
  range: TimeRange,
  item: AudioItem | VideoItem,
  timelineFps: number,
): { startFrame: number; endFrame: number } | null {
  const { sourceStart, sourceFps, speed } = getClipSourceBounds(item, timelineFps);
  const relativeStart = range.startSeconds * sourceFps - sourceStart;
  const relativeEnd = range.endSeconds * sourceFps - sourceStart;
  const itemEnd = item.from + item.durationInFrames;
  const startFrame = item.from + sourceToTimelineFrames(Math.max(0, relativeStart), speed, sourceFps, timelineFps);
  const endFrame = item.from + sourceToTimelineFrames(Math.max(0, relativeEnd), speed, sourceFps, timelineFps);
  const clampedStart = Math.max(item.from + 1, startFrame);
  const clampedEnd = Math.min(itemEnd - 1, endFrame);

  if (clampedEnd <= clampedStart) {
    return null;
  }

  return {
    startFrame: clampedStart,
    endFrame: clampedEnd,
  };
}

function removeRangesFromClip(
  itemId: string,
  ranges: Array<{ startFrame: number; endFrame: number }>,
): number {
  if (ranges.length === 0) {
    return 0;
  }

  const item = useItemsStore.getState().items.find((entry) => entry.id === itemId);
  if (!item || (item.type !== 'video' && item.type !== 'audio')) {
    return 0;
  }

  const trackId = item.trackId;
  let removedCount = 0;

  execute('TIKTOK_REMOVE_DEAD_TIME', () => {
    let currentId = itemId;
    const idsToRemove: string[] = [];

    for (const range of mergeGenericRanges(ranges)) {
      const currentItem = useItemsStore.getState().items.find((entry) => entry.id === currentId);
      if (!currentItem) {
        break;
      }

      if (
        range.startFrame <= currentItem.from
        || range.startFrame >= currentItem.from + currentItem.durationInFrames
      ) {
        continue;
      }

      const splitBefore = useItemsStore.getState()._splitItem(currentId, range.startFrame);
      if (!splitBefore) {
        continue;
      }

      const removableId = splitBefore.rightItem.id;
      useTransitionsStore.getState().setTransitions(
        useTransitionsStore.getState().transitions.map((transition) =>
          transition.leftClipId === currentId
            ? { ...transition, leftClipId: removableId }
            : transition
        )
      );

      const removableItem = useItemsStore.getState().items.find((entry) => entry.id === removableId);
      if (
        removableItem
        && range.endFrame > removableItem.from
        && range.endFrame < removableItem.from + removableItem.durationInFrames
      ) {
        const splitAfter = useItemsStore.getState()._splitItem(removableId, range.endFrame);
        if (!splitAfter) {
          continue;
        }

        useTransitionsStore.getState().setTransitions(
          useTransitionsStore.getState().transitions.map((transition) =>
            transition.leftClipId === removableId
              ? { ...transition, leftClipId: splitAfter.rightItem.id }
              : transition
          )
        );

        idsToRemove.push(removableId);
        currentId = splitAfter.rightItem.id;
        removedCount += 1;
        continue;
      }

      idsToRemove.push(removableId);
      removedCount += 1;
      break;
    }

    if (idsToRemove.length > 0) {
      useItemsStore.getState()._removeItems(idsToRemove);
      useTransitionsStore.getState()._removeTransitionsForItems(idsToRemove);
      useKeyframesStore.getState()._removeKeyframesForItems(idsToRemove);
      compactTrackInPlace(trackId);
      const remainingIds = useItemsStore.getState().items
        .filter((entry) => entry.trackId === trackId)
        .map((entry) => entry.id);
      applyTransitionRepairs(remainingIds);
      useTimelineSettingsStore.getState().markDirty();
    }
  }, { itemId, count: ranges.length });

  return removedCount;
}

function buildTransitionPresentation(
  index: number,
  aggressiveMotion = false,
): 'dissolve' | 'lightLeak' | 'chromatic' | 'glitch' | 'radialBlur' {
  const presentations: Array<'dissolve' | 'lightLeak' | 'chromatic' | 'glitch' | 'radialBlur'> =
    aggressiveMotion
      ? ['glitch', 'chromatic', 'radialBlur', 'lightLeak']
      : ['dissolve', 'lightLeak', 'chromatic'];
  return presentations[index % presentations.length]!;
}

function buildTikTokVisualBoostEffects(aggressiveMotion = false, visualPreset: VisualPresetId = 'standard'): ItemEffect[] {
  const presetEffects = getVisualPresetEffects(visualPreset, aggressiveMotion);

  const effects: VisualEffect[] = presetEffects.map((presetEffect) => ({
    type: 'gpu-effect' as const,
    gpuEffectType: presetEffect.gpuEffectType,
    params: presetEffect.params,
  }));

  return effects.map((effect) => ({
    id: `${TIKTOK_AUTO_EFFECT_PREFIX}${effect.gpuEffectType}`,
    effect,
    enabled: true,
  }));
}

function mergeTikTokAutoEffects(
  existing: readonly ItemEffect[] | undefined,
  autoEffects: readonly ItemEffect[],
): ItemEffect[] {
  const retained = (existing ?? []).filter((effect) => !effect.id.startsWith(TIKTOK_AUTO_EFFECT_PREFIX));
  return [...retained, ...autoEffects];
}

function buildVisualBoostUpdates(
  items: readonly VideoItem[],
  aggressiveMotion = false,
  visualPreset: VisualPresetId = 'standard',
): Array<{ id: string; updates: Partial<TimelineItem> }> {
  const autoEffects = buildTikTokVisualBoostEffects(aggressiveMotion, visualPreset);

  return items.map((item) => ({
    id: item.id,
    updates: {
      effects: mergeTikTokAutoEffects(item.effects, autoEffects),
    },
  }));
}

function applyItemUpdates(updates: Array<{ id: string; updates: Partial<TimelineItem> }>, actionType: string): void {
  if (updates.length === 0) {
    return;
  }

  execute(actionType, () => {
    const store = useItemsStore.getState();
    for (const update of updates) {
      store._updateItem(update.id, update.updates);
    }
    useTimelineSettingsStore.getState().markDirty();
  }, { count: updates.length });
}

function ensureTimelineTrack(): string {
  const tracks = useItemsStore.getState().tracks;
  const primaryTrack = [...tracks]
    .filter((track) => !track.isGroup)
    .sort((a, b) => a.order - b.order)[0];

  if (primaryTrack) {
    return primaryTrack.id;
  }

  const createdTrack: TimelineTrack = {
    id: `track-${Date.now()}`,
    name: 'Track 1',
    height: DEFAULT_TRACK_HEIGHT,
    locked: false,
    visible: true,
    muted: false,
    solo: false,
    order: 0,
    items: [],
  };

  execute('TIKTOK_CREATE_TRACK', () => {
    useItemsStore.getState().setTracks([createdTrack]);
    useTimelineSettingsStore.getState().markDirty();
  }, { trackId: createdTrack.id });

  return createdTrack.id;
}

async function placeSelectedMediaOnTimeline(
  mediaIds: readonly string[],
  timelineFps: number,
  canvasWidth: number,
  canvasHeight: number,
): Promise<VideoItem[]> {
  const placementTrackId = ensureTimelineTrack();
  const currentItems = useItemsStore.getState().items;
  let cursor = currentItems.reduce(
    (highest, item) => Math.max(highest, item.from + item.durationInFrames),
    0,
  );

  const createdItems: VideoItem[] = [];
  for (const mediaId of mediaIds) {
    const media =
      useMediaLibraryStore.getState().mediaById[mediaId]
      ?? await mediaLibraryService.getMedia(mediaId);
    if (!media || !media.mimeType.startsWith('video/')) {
      continue;
    }

    const blobUrl = await mediaLibraryService.getMediaBlobUrl(mediaId);
    if (!blobUrl) {
      continue;
    }

    const durationInFrames = getDroppedMediaDurationInFrames(media, 'video', timelineFps);
    const item = buildDroppedMediaTimelineItem({
      media,
      mediaId,
      mediaType: 'video',
      label: media.fileName,
      timelineFps,
      blobUrl,
      canvasWidth,
      canvasHeight,
      placement: {
        trackId: placementTrackId,
        from: cursor,
        durationInFrames,
      },
    });

    if (item.type === 'video') {
      createdItems.push(item);
      cursor += durationInFrames;
    }
  }

  if (createdItems.length > 0) {
    execute('TIKTOK_PLACE_MEDIA', () => {
      useItemsStore.getState()._addItems(createdItems);
      useTimelineSettingsStore.getState().markDirty();
    }, { count: createdItems.length });
  }

  return createdItems;
}

async function resolveTargetSeeds(
  options: Required<TikTokAutoEditOptions>,
): Promise<{ seeds: ProcessedClipSeed[]; placedClipIds: string[] }> {
  const timelineFps = useTimelineSettingsStore.getState().fps;
  const items = useItemsStore.getState().items;
  const selectedTimelineIds = [...useSelectionStore.getState().selectedItemIds];
  const selectedMediaIds = useMediaLibraryStore.getState().selectedMediaIds;
  const currentProject = useProjectStore.getState().currentProject;
  const canvasWidth = currentProject?.metadata.width ?? TIKTOK_WIDTH;
  const canvasHeight = currentProject?.metadata.height ?? TIKTOK_HEIGHT;

  let timelineTargets: VideoItem[] = [];
  let placedClipIds: string[] = [];

  const selectedTimelineClips = selectedTimelineIds
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is VideoItem => item?.type === 'video');

  const selectedMediaVideoIds = selectedMediaIds.filter((mediaId) => {
    const media = useMediaLibraryStore.getState().mediaById[mediaId];
    return media?.mimeType.startsWith('video/') ?? false;
  });

  if (options.scope === 'timeline-selection' || (options.scope === 'auto' && selectedTimelineClips.length > 0)) {
    timelineTargets = selectedTimelineClips;
  } else if (options.scope === 'media-selection' || (options.scope === 'auto' && selectedMediaVideoIds.length > 0)) {
    const matchedClips = items.filter(
      (item): item is VideoItem =>
        item.type === 'video' && !!item.mediaId && selectedMediaVideoIds.includes(item.mediaId)
    );
    const matchedMediaIds = new Set(matchedClips.map((item) => item.mediaId));
    const missingMediaIds = selectedMediaVideoIds.filter((mediaId) => !matchedMediaIds.has(mediaId));
    const placedItems = missingMediaIds.length > 0
      ? await placeSelectedMediaOnTimeline(missingMediaIds, timelineFps, canvasWidth, canvasHeight)
      : [];

    timelineTargets = [...matchedClips, ...placedItems];
    placedClipIds = placedItems.map((item) => item.id);
  } else {
    timelineTargets = items.filter((item): item is VideoItem => item.type === 'video');
  }

  const seeds = timelineTargets.map((clip) => {
    const bounds = getClipSourceBounds(clip, timelineFps);
    return {
      clipId: clip.id,
      mediaId: clip.mediaId ?? '',
      originId: clip.originId ?? clip.id,
      trackId: clip.trackId,
      sourceStart: bounds.sourceStart,
      sourceEnd: bounds.sourceEnd,
    };
  }).filter((seed) => seed.mediaId.length > 0);

  return { seeds, placedClipIds };
}

async function loadMediaMetadata(mediaId: string): Promise<MediaMetadata | null> {
  return (
    useMediaLibraryStore.getState().mediaById[mediaId]
    ?? await mediaLibraryService.getMedia(mediaId)
    ?? null
  );
}

function collectSegmentsForSeed(seed: ProcessedClipSeed, timelineFps: number): VideoItem[] {
  return useItemsStore.getState().items
    .filter((item): item is VideoItem => {
      if (item.type !== 'video' || item.mediaId !== seed.mediaId) {
        return false;
      }

      if ((item.originId ?? item.id) !== seed.originId || item.trackId !== seed.trackId) {
        return false;
      }

      const bounds = getClipSourceBounds(item, timelineFps);
      return bounds.sourceStart >= seed.sourceStart - 1 && bounds.sourceEnd <= seed.sourceEnd + 1;
    })
    .sort((a, b) => a.from - b.from);
}

async function analyzeDeadRegionsForClip(
  clip: VideoItem,
  media: MediaMetadata,
  options: Required<TikTokAutoEditOptions>,
  warnings: string[],
): Promise<Array<{ startFrame: number; endFrame: number }>> {
  if (!clip.mediaId) {
    return [];
  }

  const blobUrl = await mediaLibraryService.getMediaBlobUrl(clip.mediaId);
  if (!blobUrl) {
    return [];
  }

  const waveform = await waveformCache.getWaveform(clip.mediaId, blobUrl);
  if (!waveform?.peaks?.length) {
    return [];
  }

  const timelineFps = useTimelineSettingsStore.getState().fps;
  const bounds = getClipSourceBounds(clip, timelineFps);
  const clipWindow: TimeRange = {
    startSeconds: bounds.sourceStart / bounds.sourceFps,
    endSeconds: bounds.sourceEnd / bounds.sourceFps,
  };

  // Try intelligent cuts (transcript-aware) first
  let regionsToCut: Array<{ startSeconds: number; endSeconds: number }> = [];

  try {
    const existingTranscript = await getTranscript(clip.mediaId);
    const segments = existingTranscript?.segments ?? [];

    if (options.cutSilence && segments.length > 0) {
      const intelligentResult = analyzeIntelligentCuts(
        waveform.peaks,
        waveform.sampleRate,
        segments,
        {
          pacingPreset: options.pacingPreset,
          sourceStartSeconds: clipWindow.startSeconds,
          sourceEndSeconds: clipWindow.endSeconds,
          sourceFps: bounds.sourceFps,
          timelineFps,
        },
      );

      regionsToCut = intelligentResult.regionsToRemove;

      if (intelligentResult.restartsDetected > 0) {
        const restartWarning = `${intelligentResult.restartsDetected} phrase restart(s) detected and cleaned.`;
        if (!warnings.includes(restartWarning)) {
          warnings.push(restartWarning);
        }
      }
    } else if (options.cutSilence) {
      // Fallback to basic silence detection when no transcript available
      regionsToCut = findSilenceRegions(waveform.peaks, waveform.sampleRate, {
        thresholdDb: options.silenceThresholdDb,
        minSilenceDurationMs: options.minSilenceDurationMs,
        paddingMs: options.cutPaddingMs,
      })
        .map((range) => ({
          startSeconds: Math.max(range.startSeconds, clipWindow.startSeconds),
          endSeconds: Math.min(range.endSeconds, clipWindow.endSeconds),
        }))
        .filter((range) => range.endSeconds > range.startSeconds);
    }
  } catch (error) {
    logger.warn('[TikTokAutoEdit] Intelligent cut analysis failed, falling back to basic:', error);
    if (options.cutSilence) {
      regionsToCut = findSilenceRegions(waveform.peaks, waveform.sampleRate, {
        thresholdDb: options.silenceThresholdDb,
        minSilenceDurationMs: options.minSilenceDurationMs,
        paddingMs: options.cutPaddingMs,
      })
        .map((range) => ({
          startSeconds: Math.max(range.startSeconds, clipWindow.startSeconds),
          endSeconds: Math.min(range.endSeconds, clipWindow.endSeconds),
        }))
        .filter((range) => range.endSeconds > range.startSeconds);
    }
  }

  // Also detect low-activity regions (motion + audio combined)
  let lowActivityRegions: TimeRange[] = [];
  if (options.trimLowActivity) {
    const audioWindows = analyzeAudioActivityWindows(
      waveform.peaks,
      waveform.sampleRate,
      options.analysisWindowMs,
      clipWindow,
    );

    if (audioWindows.length > 0) {
      try {
        const motionWindows = await sampleMotionActivity({
          blobUrl,
          durationSeconds: media.duration,
          startSeconds: clipWindow.startSeconds,
          endSeconds: clipWindow.endSeconds,
          windowMs: options.analysisWindowMs,
        });
        const combinedWindows = combineActivityWindows(audioWindows, motionWindows);
        lowActivityRegions = findLowActivityRegionsFromWindows(combinedWindows, {
          minDurationMs: options.lowActivityMinDurationMs,
          audioThresholdDb: options.lowActivityAudioThresholdDb,
          motionThreshold: options.lowActivityMotionThreshold,
        });
      } catch (error) {
        if (!warnings.includes('Low-motion analysis unavailable; only silence trimming was applied.')) {
          warnings.push('Low-motion analysis unavailable; only silence trimming was applied.');
        }
        logger.warn('[TikTokAutoEdit] Motion analysis failed:', error);
      }
    }
  }

  // AI Director: detect noise and breaths for audio cleanup
  let cleanupRegions: TimeRange[] = [];
  if (options.cleanupAudio) {
    try {
      const existingTranscript = await getTranscript(clip.mediaId);
      const transcriptSegments = existingTranscript?.segments ?? [];
      const cleanupResult = analyzeAudioCleanup(
        waveform.peaks,
        waveform.sampleRate,
        transcriptSegments,
      );
      const cleanupRanges = generateCleanupRegions(cleanupResult, false);
      cleanupRegions = cleanupRanges
        .map((r) => ({
          startSeconds: Math.max(r.startSeconds, clipWindow.startSeconds),
          endSeconds: Math.min(r.endSeconds, clipWindow.endSeconds),
        }))
        .filter((r) => r.endSeconds > r.startSeconds);

      if (cleanupResult.overallQuality.assessment === 'poor') {
        if (!warnings.includes('Audio quality is poor. Consider re-recording with better equipment.')) {
          warnings.push('Audio quality is poor. Consider re-recording with better equipment.');
        }
      }
    } catch (error) {
      logger.warn('[TikTokAutoEdit] Audio cleanup analysis failed:', error);
    }
  }

  return mergeTimeRanges([...regionsToCut, ...lowActivityRegions, ...cleanupRegions], 0.12)
    .map((range) => timeRangeToTimelineFrames(range, clip, timelineFps))
    .filter((range): range is { startFrame: number; endFrame: number } => range !== null);
}

function buildFallbackTransform(item: VideoItem): Partial<TimelineItem> {
  const sourceWidth = item.sourceWidth ?? TIKTOK_WIDTH;
  const sourceHeight = item.sourceHeight ?? TIKTOK_HEIGHT;
  return {
    transform: computeTikTokCropTransform({
      sourceWidth,
      sourceHeight,
      canvasWidth: TIKTOK_WIDTH,
      canvasHeight: TIKTOK_HEIGHT,
    }),
  };
}

function clearDynamicKeyframes(itemIds: readonly string[]): void {
  if (itemIds.length === 0) {
    return;
  }

  execute('TIKTOK_CLEAR_KEYFRAMES', () => {
    const keyframeStore = useKeyframesStore.getState();
    for (const itemId of itemIds) {
      keyframeStore._removeKeyframesForProperty(itemId, 'x');
      keyframeStore._removeKeyframesForProperty(itemId, 'y');
      keyframeStore._removeKeyframesForProperty(itemId, 'width');
      keyframeStore._removeKeyframesForProperty(itemId, 'height');
    }
    useTimelineSettingsStore.getState().markDirty();
  }, { count: itemIds.length });
}

function buildPunchInKeyframes(
  items: readonly VideoItem[],
  aggressiveMotion = false,
  faceTrajectories?: Array<FaceTrajectory | null>,
): KeyframeAddPayload[] {
  const payloads: KeyframeAddPayload[] = [];

  // 5 varied motion paths inspired by Ken Burns research — no two consecutive clips
  // use the same motion, and the pattern rotates deterministically per index.
  type MotionPath = {
    name: string;
    zoomScale: number;
    panX: number;  // -1 = left, 0 = center, 1 = right
    panY: number;  // -1 = up, 0 = center, 1 = down
    easing: 'ease-out' | 'ease-in-out';
    hasPeak: boolean;
    peakRatio: number;  // when the peak happens (0-1 of clip duration)
  };

  const fallbackPaths: MotionPath[] = [
    // Path 0: Zoom in centered — classic subtle push
    { name: 'push-center', zoomScale: 1.08, panX: 0, panY: 0, easing: 'ease-in-out', hasPeak: false, peakRatio: 0 },
    // Path 1: Zoom in drifting right
    { name: 'push-right', zoomScale: 1.10, panX: 1, panY: -0.3, easing: 'ease-out', hasPeak: false, peakRatio: 0 },
    // Path 2: Zoom in drifting left
    { name: 'push-left', zoomScale: 1.10, panX: -1, panY: 0.2, easing: 'ease-out', hasPeak: false, peakRatio: 0 },
    // Path 3: Punch-in then settle (aggressive mode only)
    { name: 'punch-settle', zoomScale: 1.15, panX: 0, panY: -0.4, easing: 'ease-out', hasPeak: true, peakRatio: 0.22 },
    // Path 4: Slow drift — very subtle horizontal pan
    { name: 'drift', zoomScale: 1.04, panX: 0.5, panY: 0, easing: 'ease-in-out', hasPeak: false, peakRatio: 0 },
  ];

  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    const baseTransform = item.transform ?? buildFallbackTransform(item).transform;
    const baseWidth = baseTransform?.width;
    const baseHeight = baseTransform?.height;
    const baseX = baseTransform?.x ?? 0;
    const baseY = baseTransform?.y ?? 0;

    if (!baseWidth || !baseHeight || item.durationInFrames < 16) {
      continue;
    }

    // Pick motion path: use smart camera when trajectories available, else rotate through fallback
    let path: MotionPath;
    if (faceTrajectories && index < faceTrajectories.length) {
      const smartPaths = generateSmartCameraPaths(faceTrajectories, { aggressive: aggressiveMotion });
      const smartPath = toMotionPathParams(smartPaths[index % smartPaths.length]!);
      path = {
        name: `smart-${faceTrajectories[index]?.pattern ?? 'fallback'}`,
        ...smartPath,
      };
    } else {
      let pathIndex = index % fallbackPaths.length;
      let candidate = fallbackPaths[pathIndex]!;
      if (!aggressiveMotion && candidate.name === 'punch-settle') {
        pathIndex = (pathIndex + 1) % fallbackPaths.length;
        candidate = fallbackPaths[pathIndex]!;
      }
      path = candidate;
    }

    // Scale zoom intensity based on clip duration (longer clips = more subtle)
    const durationFactor = item.durationInFrames >= 150 ? 1.0 : item.durationInFrames >= 60 ? 0.85 : 0.7;
    const aggrBoost = aggressiveMotion ? 1.12 : 1.0;
    const zoomScale = 1 + (path.zoomScale - 1) * durationFactor * aggrBoost;

    const peakWidth = Math.round(baseWidth * zoomScale);
    const peakHeight = Math.round(baseHeight * zoomScale);
    const maxShiftX = Math.max(0, (peakWidth - TIKTOK_WIDTH) / 2);
    const maxShiftY = Math.max(0, (peakHeight - TIKTOK_HEIGHT) / 2);

    // Pan amount scales with zoom — more zoom = more room to pan
    const panAmountX = Math.min(maxShiftX, Math.round(TIKTOK_WIDTH * 0.04 * Math.abs(path.panX)));
    const panAmountY = Math.min(maxShiftY, Math.round(TIKTOK_HEIGHT * 0.03 * Math.abs(path.panY)));
    const targetX = clamp(baseX + Math.sign(path.panX) * panAmountX, -maxShiftX, maxShiftX);
    const targetY = clamp(baseY + Math.sign(path.panY) * panAmountY, -maxShiftY, maxShiftY);

    const finalFrame = Math.max(1, item.durationInFrames - 1);
    const peakFrame = path.hasPeak && finalFrame > 8
      ? Math.min(finalFrame - 2, Math.max(4, Math.round(item.durationInFrames * path.peakRatio)))
      : null;

    // Start keyframes (always at frame 0)
    payloads.push(
      { itemId: item.id, property: 'width', frame: 0, value: baseWidth, easing: path.easing },
      { itemId: item.id, property: 'height', frame: 0, value: baseHeight, easing: path.easing },
      { itemId: item.id, property: 'x', frame: 0, value: baseX, easing: path.easing },
      { itemId: item.id, property: 'y', frame: 0, value: baseY, easing: path.easing },
    );

    if (peakFrame !== null) {
      // 3-keyframe path: start → peak → settle
      const settleScale = Math.max(1.02, zoomScale - 0.03);
      const settleWidth = Math.round(baseWidth * settleScale);
      const settleHeight = Math.round(baseHeight * settleScale);
      const settleMaxShiftX = Math.max(0, (settleWidth - TIKTOK_WIDTH) / 2);
      const settleMaxShiftY = Math.max(0, (settleHeight - TIKTOK_HEIGHT) / 2);
      const settleX = clamp(baseX + Math.sign(path.panX) * Math.min(settleMaxShiftX, panAmountX * 0.7), -settleMaxShiftX, settleMaxShiftX);
      const settleY = clamp(baseY + Math.sign(path.panY) * Math.min(settleMaxShiftY, panAmountY * 0.7), -settleMaxShiftY, settleMaxShiftY);

      payloads.push(
        { itemId: item.id, property: 'width', frame: peakFrame, value: peakWidth, easing: 'ease-out' },
        { itemId: item.id, property: 'height', frame: peakFrame, value: peakHeight, easing: 'ease-out' },
        { itemId: item.id, property: 'x', frame: peakFrame, value: targetX, easing: 'ease-out' },
        { itemId: item.id, property: 'y', frame: peakFrame, value: targetY, easing: 'ease-out' },
        { itemId: item.id, property: 'width', frame: finalFrame, value: settleWidth, easing: 'ease-in-out' },
        { itemId: item.id, property: 'height', frame: finalFrame, value: settleHeight, easing: 'ease-in-out' },
        { itemId: item.id, property: 'x', frame: finalFrame, value: settleX, easing: 'ease-in-out' },
        { itemId: item.id, property: 'y', frame: finalFrame, value: settleY, easing: 'ease-in-out' },
      );
      continue;
    }

    // 2-keyframe path: start → end (smooth continuous motion)
    payloads.push(
      { itemId: item.id, property: 'width', frame: finalFrame, value: peakWidth, easing: path.easing },
      { itemId: item.id, property: 'height', frame: finalFrame, value: peakHeight, easing: path.easing },
      { itemId: item.id, property: 'x', frame: finalFrame, value: targetX, easing: path.easing },
      { itemId: item.id, property: 'y', frame: finalFrame, value: targetY, easing: path.easing },
    );
  }

  return payloads;
}

export async function processTikTokAutoEdit(
  userOptions: TikTokAutoEditOptions = {},
  onProgress?: (progress: TikTokAutoEditProgress) => void,
): Promise<TikTokAutoEditResult> {
  const options = { ...DEFAULT_OPTIONS, ...userOptions };
  const warnings: string[] = [];
  const report = (progress: TikTokAutoEditProgress) => onProgress?.(progress);
  const currentProject = useProjectStore.getState().currentProject;

  if (!currentProject) {
    throw new Error('Aucun projet sélectionné');
  }

  report({
    percent: 4,
    phase: 'preparing',
    message: 'Préparation du traitement TikTok...',
  });

  const resolvedTargets = await resolveTargetSeeds(options);
  if (resolvedTargets.seeds.length === 0) {
    throw new Error('Importe une vidéo ou sélectionne d’abord un clip vidéo à traiter.');
  }

  if (options.convertToVertical) {
    report({
      percent: 10,
      phase: 'retargeting',
      message: 'Passage du projet au format vertical TikTok...',
    });
    await useProjectStore.getState().updateProject(currentProject.id, {
      width: TIKTOK_WIDTH,
      height: TIKTOK_HEIGHT,
      backgroundColor: currentProject.metadata.backgroundColor ?? DEFAULT_BACKGROUND,
    });
  }

  const activeProject = useProjectStore.getState().currentProject;
  const canvasWidth = activeProject?.metadata.width ?? TIKTOK_WIDTH;
  const canvasHeight = activeProject?.metadata.height ?? TIKTOK_HEIGHT;
  const timelineFps = useTimelineSettingsStore.getState().fps;

  const initialVideoClips = resolvedTargets.seeds
    .map((seed) => useItemsStore.getState().items.find((item) => item.id === seed.clipId))
    .filter((item): item is VideoItem => item?.type === 'video');

  const transformUpdates: Array<{ id: string; updates: Partial<TimelineItem> }> = [];
  if (options.convertToVertical) {
    for (let index = 0; index < initialVideoClips.length; index++) {
      const clip = initialVideoClips[index]!;
      const media = clip.mediaId ? await loadMediaMetadata(clip.mediaId) : null;
      const blobUrl = clip.mediaId ? await mediaLibraryService.getMediaBlobUrl(clip.mediaId) : null;
      const sourceWidth = media?.width ?? clip.sourceWidth ?? canvasWidth;
      const sourceHeight = media?.height ?? clip.sourceHeight ?? canvasHeight;
      let focusX = 0.5;
      let focusY = 0.45;

      report({
        percent: 14 + Math.round((index / Math.max(1, initialVideoClips.length)) * 16),
        phase: 'retargeting',
        message: `Recadrage ${index + 1}/${initialVideoClips.length} en 9:16...`,
      });

      if (blobUrl) {
        try {
          const facecamLayout = await detectGamingFacecamLayout({
            blobUrl,
            sourceWidth,
            sourceHeight,
            durationSeconds: media?.duration ?? 0,
          });

          if (facecamLayout) {
            const gamingFocus = computeGamingClipFocusPoint({
              facecam: facecamLayout,
            });
            focusX = gamingFocus.x;
            focusY = gamingFocus.y;
          } else {
            const focus = await detectPrimarySubjectFocus({
              blobUrl,
              sourceWidth,
              sourceHeight,
              durationSeconds: media?.duration ?? 0,
            });
            if (focus) {
              focusX = focus.x;
              focusY = focus.y;
            }
          }
        } catch (error) {
          if (!warnings.includes("La détection du sujet n'est pas disponible ; un recadrage centré a été utilisé.")) {
            warnings.push("La détection du sujet n'est pas disponible ; un recadrage centré a été utilisé.");
          }
          logger.warn('[TikTokAutoEdit] Subject detection failed:', error);
        }
      }

      transformUpdates.push({
        id: clip.id,
        updates: {
          transform: computeTikTokCropTransform({
            sourceWidth,
            sourceHeight,
            canvasWidth,
            canvasHeight,
            focusX,
            focusY,
          }),
        },
      });
    }
  }
  applyItemUpdates(transformUpdates, 'TIKTOK_APPLY_VERTICAL_CROP');

  let removedRegionCount = 0;
  if (options.cutSilence || options.trimLowActivity || options.cleanupAudio) {
    for (let index = 0; index < resolvedTargets.seeds.length; index++) {
      const seed = resolvedTargets.seeds[index]!;
      const clip = useItemsStore.getState().items.find((item) => item.id === seed.clipId);
      if (!clip || clip.type !== 'video' || !clip.mediaId) {
        continue;
      }

      const media = await loadMediaMetadata(clip.mediaId);
      if (!media) {
        continue;
      }

      report({
        percent: 30 + Math.round((index / Math.max(1, resolvedTargets.seeds.length)) * 28),
        phase: 'cutting',
        message: `Suppression des silences et temps morts (${index + 1}/${resolvedTargets.seeds.length})...`,
      });

      const deadRanges = await analyzeDeadRegionsForClip(clip, media, options, warnings);
      removedRegionCount += removeRangesFromClip(clip.id, deadRanges);
    }
  }

  // Beat detection runs first — viral scoring below consumes its result.
  let beatDetectionResult: BeatDetectionResult | null = null;
  if (options.useBeatSync || options.useSmartCuts) {
    report({
      percent: 60,
      phase: 'beating',
      message: 'Analyse du rythme musical...',
    });
    for (const seed of resolvedTargets.seeds) {
      if (beatDetectionResult) break;
      try {
        const blobUrl = await mediaLibraryService.getMediaBlobUrl(seed.mediaId);
        if (!blobUrl) continue;
        const waveform = await waveformCache.getWaveform(seed.mediaId, blobUrl);
        if (!waveform?.peaks?.length) continue;
        beatDetectionResult = await detectBeats(seed.mediaId, blobUrl, {
          windowMs: 10,
        });
      } catch (error) {
        logger.warn('[TikTokAutoEdit] Beat detection failed:', error);
      }
    }
  }

  // AI Director: Viral scoring of remaining segments
  let viralScoreResult: ViralScoreResult | null = null;
  {
    report({
      percent: 65,
      phase: 'cutting',
      message: 'Analyse du potentiel viral des segments...',
    });

    for (const seed of resolvedTargets.seeds) {
      if (viralScoreResult) break;
      try {
        const blobUrl = await mediaLibraryService.getMediaBlobUrl(seed.mediaId);
        if (!blobUrl) continue;
        const waveform = await waveformCache.getWaveform(seed.mediaId, blobUrl);
        if (!waveform?.peaks?.length) continue;

        const existingTranscript = await getTranscript(seed.mediaId);
        const segments = existingTranscript?.segments ?? [];

        const bounds = (() => {
          const clip = useItemsStore.getState().items.find((item) => item.id === seed.clipId);
          if (!clip || clip.type !== 'video') return null;
          return getClipSourceBounds(clip, timelineFps);
        })();
        if (!bounds) continue;

        viralScoreResult = scoreSegments({
          peaks: waveform.peaks,
          sampleRate: waveform.sampleRate,
          segments,
          beatInfo: beatDetectionResult ? {
            beats: beatDetectionResult.beats.map((b) => ({ time: b.time, strength: b.strength })),
            bpm: beatDetectionResult.bpm,
          } : null,
          sourceStartSeconds: bounds.sourceStart / bounds.sourceFps,
          sourceEndSeconds: bounds.sourceEnd / bounds.sourceFps,
        });

        const quality = assessOverallQuality(viralScoreResult);
        if (quality.rating === 'poor') {
          warnings.push(`Qualité du contenu: ${quality.suggestion}`);
        }
      } catch (error) {
        logger.warn('[TikTokAutoEdit] Viral scoring failed:', error);
      }
    }
  }

  let transitionsAdded = 0;
  const processedSegments = resolvedTargets.seeds.flatMap((seed) => collectSegmentsForSeed(seed, timelineFps));
  const processedSegmentIds = processedSegments.map((segment) => segment.id);

  if (options.addDynamicMotion) {
    report({
      percent: 72,
      phase: 'attention',
      message: 'Ajout des zooms, transitions et fondus dynamiques...',
    });

    const useSmart = options.useSmartCuts || options.boostVisuals;
    const transitionBaseSeconds = options.aggressiveMotion ? 0.20 : 0.28;

    for (const seed of resolvedTargets.seeds) {
      const segments = collectSegmentsForSeed(seed, timelineFps);
      if (segments.length < 2) continue;

      if (useSmart) {
        const segmentData = segments.map((seg) => ({
          startFrame: seg.from,
          endFrame: seg.from + seg.durationInFrames,
          motionIntensity: 0.5,
        }));

        const smartChoices = buildSmartTransitionSequence({
          segments: segmentData,
          beatInfo: beatDetectionResult ? {
            beats: beatDetectionResult.beats.map((b) => ({ time: b.time, strength: b.strength })),
            bpm: beatDetectionResult.bpm,
          } : null,
          aggressive: options.aggressiveMotion,
          fps: timelineFps,
        });

        for (let i = 0; i < segments.length - 1 && i < smartChoices.length; i++) {
          const left = segments[i]!;
          const right = segments[i + 1]!;
          const choice = smartChoices[i]?.choice;
          if (!choice) continue;

          const minDuration = Math.min(left.durationInFrames, right.durationInFrames);
          const transitionDuration = Math.max(4, Math.min(choice.durationFrames, minDuration - 2));
          if (transitionDuration < 4) continue;

          const added = addTransition(
            left.id,
            right.id,
            'crossfade',
            transitionDuration,
            choice.presentation as 'dissolve' | 'lightLeak' | 'chromatic' | 'glitch' | 'radialBlur',
            choice.direction as 'from-left' | 'from-right' | 'from-top' | 'from-bottom' | undefined,
          );
          if (added) transitionsAdded += 1;
        }
      } else {
        for (let index = 0; index < segments.length - 1; index++) {
          const left = segments[index]!;
          const right = segments[index + 1]!;
          const minDuration = Math.min(left.durationInFrames, right.durationInFrames);
          const transitionDuration = Math.max(4, Math.min(Math.round(timelineFps * transitionBaseSeconds), minDuration - 2));
          if (transitionDuration < 4) continue;

          const added = addTransition(
            left.id,
            right.id,
            'crossfade',
            transitionDuration,
            buildTransitionPresentation(index, options.aggressiveMotion),
          );
          if (added) transitionsAdded += 1;
        }
      }
    }

    const freshSegments = resolvedTargets.seeds.flatMap((seed) => collectSegmentsForSeed(seed, timelineFps));
    clearDynamicKeyframes(freshSegments.map((segment) => segment.id));

    // Collect face trajectories for smart camera when enabled
    let faceTrajectories: Array<FaceTrajectory | null> | undefined;
    if (options.useSmartCamera) {
      faceTrajectories = [];
      let detectedCount = 0;
      for (const segment of freshSegments) {
        const clip = useItemsStore.getState().items.find((item) => item.id === segment.id);
        if (clip?.type === 'video' && clip.mediaId) {
          try {
            const media = await loadMediaMetadata(clip.mediaId);
            const blobUrl = await mediaLibraryService.getMediaBlobUrl(clip.mediaId);
            if (blobUrl && media) {
              const detections = await sampleFaceObservationsForSmartCamera({
                blobUrl,
                sourceWidth: media.width,
                sourceHeight: media.height,
                durationSeconds: media.duration,
                sampleCount: 8,
              });
              const trajectory = analyzeFaceTrajectory(detections);
              faceTrajectories.push(trajectory);
              if (trajectory) detectedCount++;
            } else {
              faceTrajectories.push(null);
            }
          } catch (error) {
            logger.warn('[TikTokAutoEdit] Smart camera face detection failed for segment:', error);
            faceTrajectories.push(null);
          }
        } else {
          faceTrajectories.push(null);
        }
      }
      if (detectedCount === 0 && freshSegments.length > 0) {
        warnings.push("Aucun visage détecté — la caméra intelligente utilisera des zooms centrés par défaut.");
      }
    }

    addKeyframes(buildPunchInKeyframes(freshSegments, options.aggressiveMotion, faceTrajectories));

    const audioFadeUpdates: Array<{ id: string; updates: Partial<TimelineItem> }> = [];
    for (const seed of resolvedTargets.seeds) {
      const segments = collectSegmentsForSeed(seed, timelineFps);
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        const fadeIn = i > 0 ? Math.min(0.12, seg.durationInFrames / timelineFps / 3) : 0;
        const fadeOut = i < segments.length - 1 ? Math.min(0.12, seg.durationInFrames / timelineFps / 3) : 0;
        if (fadeIn > 0 || fadeOut > 0) {
          audioFadeUpdates.push({
            id: seg.id,
            updates: {
              audioFadeIn: fadeIn,
              audioFadeOut: fadeOut,
            } as Partial<TimelineItem>,
          });
        }
      }
    }
    if (audioFadeUpdates.length > 0) {
      applyItemUpdates(audioFadeUpdates, 'TIKTOK_APPLY_AUDIO_FADES');
    }
  }

  if (options.boostVisuals) {
    report({
      percent: 80,
      phase: 'attention',
      message: 'Boost visuel automatique pour un rendu plus fort...',
    });

    const freshSegments = resolvedTargets.seeds.flatMap((seed) => collectSegmentsForSeed(seed, timelineFps));
    applyItemUpdates(
      buildVisualBoostUpdates(freshSegments, options.aggressiveMotion, options.visualPreset),
      'TIKTOK_APPLY_VISUAL_BOOST',
    );
  }

  let captionItemCount = 0;
  if (options.addCaptions) {
    report({
      percent: 82,
      phase: 'captions',
      message: 'Génération des sous-titres style TikTok...',
    });

    const captionStyle = buildTikTokCaptionStyle(canvasWidth, canvasHeight, {
      punchier: options.punchierCaptions,
    });
    const captionGroups = new Map<string, string[]>();
    for (const seed of resolvedTargets.seeds) {
      const segmentIds = collectSegmentsForSeed(seed, timelineFps).map((segment) => segment.id);
      if (segmentIds.length === 0) {
        continue;
      }
      const existing = captionGroups.get(seed.mediaId) ?? [];
      captionGroups.set(seed.mediaId, [...existing, ...segmentIds]);
    }

    const mediaIds = [...captionGroups.keys()];
    for (let index = 0; index < mediaIds.length; index++) {
      const mediaId = mediaIds[index]!;
      const clipIds = [...new Set(captionGroups.get(mediaId) ?? [])];
      if (clipIds.length === 0) {
        continue;
      }

      report({
        percent: 82 + Math.round(((index + 1) / Math.max(1, mediaIds.length)) * 8),
        phase: 'captions',
        message: `Transcription et mise en forme des sous-titres (${index + 1}/${mediaIds.length})...`,
      });

      try {
        const mediaLibraryStore = useMediaLibraryStore.getState();

        mediaLibraryStore.setTranscriptStatus(mediaId, 'transcribing');
        const targetLang = (options.captionLanguage as TranslationLanguage) || 'fr';
        const transcript = await mediaTranscriptionService.transcribeMedia(mediaId, {
          model: 'whisper-small',
          quantization: 'hybrid',
          language: targetLang,
          onProgress: (event) => {
            report({
              percent: 84 + Math.round(((index + event.progress / 100) / Math.max(1, mediaIds.length)) * 4),
              phase: 'captions',
              message: `Sous-titres : ${event.stage} ${Math.round(event.progress)}%`,
            });
          },
        });
        mediaLibraryStore.setTranscriptStatus(mediaId, 'ready');
        mediaLibraryStore.clearTranscriptProgress(mediaId);

        const inferredLanguage =
          transcript.language === 'en' || transcript.language === 'fr'
            ? transcript.language
            : inferCaptionSourceLanguage(transcript.text);
        let captionSegments = transcript.segments;

        const isAlreadyInTargetLang = inferredLanguage === targetLang;
        const canTranslate = inferredLanguage !== 'unknown' && inferredLanguage !== targetLang;
        const hasTranslationModel = (
          (inferredLanguage === 'en' && ['fr', 'es', 'de', 'pt', 'it', 'nl'].includes(targetLang)) ||
          (inferredLanguage === 'fr' && targetLang !== 'fr') ||
          (['es', 'de', 'pt', 'it', 'nl'].includes(inferredLanguage) && targetLang === 'fr')
        );

        const shouldTranslate = canTranslate && hasTranslationModel && !isAlreadyInTargetLang;

        if (shouldTranslate) {
          report({
            percent: 86 + Math.round(((index + 0.5) / Math.max(1, mediaIds.length)) * 4),
            phase: 'captions',
            message: `Traduction des sous-titres en français (${index + 1}/${mediaIds.length})...`,
          });

          try {
            captionSegments = await translateCaptionSegments(
              transcript.segments,
              {
                sourceLang: inferredLanguage as TranslationLanguage,
                targetLang,
              },
              (progress) => {
                report({
                  percent: 86 + Math.round(((index + progress) / Math.max(1, mediaIds.length)) * 4),
                  phase: 'captions',
                  message: `Traduction des sous-titres ${Math.round(progress * 100)}%`,
                });
              },
            );
          } catch (translationError) {
            const translationWarning = 'La traduction automatique a échoué pour certains clips ; les sous-titres source ont été conservés.';
            if (!warnings.includes(translationWarning)) {
              warnings.push(translationWarning);
            }
            logger.warn('[TikTokAutoEdit] Caption translation failed:', translationError);
          }
        } else if (!isAlreadyInTargetLang && inferredLanguage !== 'unknown') {
          const noModelWarning = `Pas de modèle de traduction disponible pour ${inferredLanguage} → ${targetLang}. Les sous-titres restent en ${inferredLanguage}.`;
          if (!warnings.includes(noModelWarning)) {
            warnings.push(noModelWarning);
          }
        } else if (inferredLanguage === 'unknown') {
          const languageWarning = 'La langue du clip n\'a pas pu être identifiée ; les sous-titres ont été conservés dans la langue source.';
          if (!warnings.includes(languageWarning)) {
            warnings.push(languageWarning);
          }
        }

        const result = await mediaTranscriptionService.insertTranscriptAsCaptions(mediaId, {
          clipIds,
          replaceExisting: true,
          transcriptOverride: {
            segments: captionSegments,
          },
        });
        captionItemCount += result.insertedItemCount;

        const insertedCaptionIds = [...useSelectionStore.getState().selectedItemIds];
        applyItemUpdates(
          insertedCaptionIds.map((id) => ({
            id,
            updates: {
              ...captionStyle,
            } as Partial<TimelineItem>,
          })),
          'TIKTOK_STYLE_CAPTIONS',
        );

        if (options.captionAnimation && options.captionAnimation !== 'none') {
          const captionItems = insertedCaptionIds
            .map((id) => useItemsStore.getState().items.find((item) => item.id === id))
            .filter((item): item is TextItem => item?.type === 'text');
          const allCaptionKeyframes: KeyframeAddPayload[] = [];
          for (const captionItem of captionItems) {
            const parentSegment = resolvedTargets.seeds.flatMap((seed) =>
              collectSegmentsForSeed(seed, timelineFps)
            ).find((seg) => seg.mediaId === mediaId);
            if (!parentSegment) continue;
            const clipStartFrame = parentSegment.from;
            allCaptionKeyframes.push(
              ...generateCaptionAnimationKeyframes(captionSegments, captionItem, {
                style: options.captionAnimation as CaptionAnimationStyle,
                fps: timelineFps,
                canvasWidth,
                canvasHeight,
              }, clipStartFrame),
            );
          }
          if (allCaptionKeyframes.length > 0) {
            addKeyframes(allCaptionKeyframes);
          }
        }
      } catch (error) {
        if (!warnings.includes('Les sous-titres automatiques n’ont pas pu être générés pour tous les clips.')) {
          warnings.push('Les sous-titres automatiques n’ont pas pu être générés pour tous les clips.');
        }
        logger.warn('[TikTokAutoEdit] Caption generation failed:', error);
      }
    }
  }

  if (options.normalizeAudio) {
    report({
      percent: 93,
      phase: 'audio',
      message: 'Normalisation audio pour un mix plus propre...',
    });
    const normalizeTargets = resolvedTargets.seeds
      .flatMap((seed) => collectSegmentsForSeed(seed, timelineFps))
      .map((segment) => segment.id);
    await normalizeAudioItems([...new Set(normalizeTargets)], options.targetAudioDb);
  }

  report({
    percent: 96,
    phase: 'complete',
    message: 'Finalisation du montage...',
  });

  const allFinalSegments = resolvedTargets.seeds.flatMap((seed) => collectSegmentsForSeed(seed, timelineFps));
  if (allFinalSegments.length > 0) {
    if (options.addDynamicMotion) {
      const fadeKeyframes: KeyframeAddPayload[] = [];
      const firstClip = allFinalSegments[0]!;
      const lastClip = allFinalSegments[allFinalSegments.length - 1]!;
      const fadeInDuration = Math.min(12, Math.round(firstClip.durationInFrames * 0.15));
      const fadeOutDuration = Math.min(12, Math.round(lastClip.durationInFrames * 0.15));

      if (fadeInDuration >= 2) {
        fadeKeyframes.push(
          { itemId: firstClip.id, property: 'opacity', frame: 0, value: 0, easing: 'ease-out' },
          { itemId: firstClip.id, property: 'opacity', frame: fadeInDuration, value: 1, easing: 'ease-out' },
        );
      }
      if (fadeOutDuration >= 2) {
        const fadeOutStart = lastClip.durationInFrames - fadeOutDuration;
        fadeKeyframes.push(
          { itemId: lastClip.id, property: 'opacity', frame: fadeOutStart, value: 1, easing: 'ease-in-out' },
          { itemId: lastClip.id, property: 'opacity', frame: lastClip.durationInFrames - 1, value: 0, easing: 'ease-in-out' },
        );
      }
      if (fadeKeyframes.length > 0) {
        addKeyframes(fadeKeyframes);
      }
    }

    const trackIds = new Set(allFinalSegments.map((seg) => seg.trackId));
    for (const trackId of trackIds) {
      compactTrackInPlace(trackId);
    }
  }

  useSelectionStore.getState().selectItems(processedSegmentIds);

  report({
    percent: 100,
    phase: 'complete',
    message: 'Traitement TikTok terminé.',
  });

  toast.success('Le montage TikTok est prêt à être exporté.');

  return {
    processedClipIds: processedSegmentIds,
    placedClipIds: resolvedTargets.placedClipIds,
    captionItemCount,
    removedRegionCount,
    transitionsAdded,
    warnings,
    beatInfo: beatDetectionResult ? { bpm: beatDetectionResult.bpm, confidence: beatDetectionResult.confidence } : null,
  };
}
