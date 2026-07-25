/**
 * Smart Cut Service
 *
 * Combines scene detection (WebGPU optical flow), beat detection,
 * and silence analysis to produce intelligent cut points for TikTok auto-edit.
 */

import { createLogger } from '@/shared/logging/logger';
import { detectBeats, type BeatDetectionResult } from './beat-detection-service';
import { findSilenceRegions, type SilenceRegion } from './auto-cut-service';
import { detectScenes, type SceneCut } from '@/lib/analysis/scene-detection';
import type { CachedWaveform } from './waveform-cache';

const logger = createLogger('SmartCut');

export interface SmartCutRegion {
  startSeconds: number;
  endSeconds: number;
  reason: 'silence' | 'scene-change' | 'low-activity' | 'combined';
  confidence: number;
}

export interface SmartCutOptions {
  silenceThresholdDb: number;
  minSilenceDurationMs: number;
  cutPaddingMs: number;
  useSceneDetection: boolean;
  useBeatSync: boolean;
  minCutGapSeconds: number;
  aggressiveMode: boolean;
}

export interface SmartCutResult {
  regionsToRemove: SmartCutRegion[];
  beatInfo: BeatDetectionResult | null;
  sceneCuts: SceneCut[];
  totalRemovedSeconds: number;
}

const DEFAULT_SMART_CUT_OPTIONS: SmartCutOptions = {
  silenceThresholdDb: -38,
  minSilenceDurationMs: 350,
  cutPaddingMs: 90,
  useSceneDetection: true,
  useBeatSync: true,
  minCutGapSeconds: 0.4,
  aggressiveMode: false,
};

function mergeOverlappingRegions(
  regions: SmartCutRegion[],
  minGapSeconds: number,
): SmartCutRegion[] {
  if (regions.length === 0) return [];

  const sorted = [...regions].sort((a, b) => a.startSeconds - b.startSeconds);
  const merged: SmartCutRegion[] = [{ ...sorted[0]! }];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;

    if (current.startSeconds <= last.endSeconds + minGapSeconds) {
      last.endSeconds = Math.max(last.endSeconds, current.endSeconds);
      last.confidence = Math.max(last.confidence, current.confidence);
      if (current.reason === 'combined' || last.reason !== 'combined') {
        last.reason = current.reason === 'silence' && last.reason === 'scene-change'
          ? 'combined'
          : current.confidence > last.confidence ? current.reason : last.reason;
      }
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

function sceneCutsToRegions(
  sceneCuts: SceneCut[],
  clipStartSeconds: number,
  clipEndSeconds: number,
): SmartCutRegion[] {
  const regions: SmartCutRegion[] = [];

  for (const cut of sceneCuts) {
    if (cut.time < clipStartSeconds || cut.time > clipEndSeconds) continue;

    const motionMagnitude = cut.motion.totalMotion;
    const confidence = Math.min(1, motionMagnitude / 20);

    if (motionMagnitude > 4) {
      const paddingSec = 0.15;
      regions.push({
        startSeconds: Math.max(clipStartSeconds, cut.time - paddingSec),
        endSeconds: Math.min(clipEndSeconds, cut.time + paddingSec),
        reason: 'scene-change',
        confidence,
      });
    }
  }

  return regions;
}

function beatSyncPadding(
  beatInfo: BeatDetectionResult | null,
  time: number,
  paddingMs: number,
): number {
  if (!beatInfo || !beatInfo.beats.length) return paddingMs / 1000;

  const beatInterval = 60 / beatInfo.bpm;
  const nearestBeat = beatInfo.beats.reduce((closest, beat) => {
    const dist = Math.abs(beat.time - time);
    const closestDist = Math.abs(closest.time - time);
    return dist < closestDist ? beat : closest;
  });

  const distToBeat = Math.abs(nearestBeat.time - time);
  if (distToBeat < beatInterval * 0.3) {
    return Math.max(paddingMs / 1000, distToBeat * 0.5);
  }

  return paddingMs / 1000;
}

export async function analyzeSmartCuts(
  blobUrl: string,
  clipStartSeconds: number,
  clipEndSeconds: number,
  waveform: CachedWaveform,
  options?: Partial<SmartCutOptions>,
  onProgress?: (progress: number) => void,
): Promise<SmartCutResult> {
  const opts = { ...DEFAULT_SMART_CUT_OPTIONS, ...options };
  const report = (p: number) => onProgress?.(p);

  report(0.05);

  let beatInfo: BeatDetectionResult | null = null;
  if (opts.useBeatSync) {
    try {
      report(0.1);
      beatInfo = await detectBeats('', blobUrl, {
        windowMs: 10,
        onProgress: (p) => report(0.1 + p * 0.3),
      });
    } catch (error) {
      logger.warn('[SmartCut] Beat detection failed:', error);
    }
  }

  report(0.4);

  const silenceRegions: SmartCutRegion[] = [];
  if (waveform?.peaks?.length) {
    const sampleRate = waveform.sampleRate;
    const silenceRanges: SilenceRegion[] = findSilenceRegions(
      waveform.peaks,
      sampleRate,
      {
        thresholdDb: opts.silenceThresholdDb,
        minSilenceDurationMs: opts.aggressiveMode
          ? opts.minSilenceDurationMs * 0.6
          : opts.minSilenceDurationMs,
        paddingMs: opts.cutPaddingMs,
      },
    );

    for (const range of silenceRanges) {
      const clampedStart = Math.max(clipStartSeconds, range.startSeconds);
      const clampedEnd = Math.min(clipEndSeconds, range.endSeconds);
      if (clampedEnd > clampedStart) {
        silenceRegions.push({
          startSeconds: clampedStart,
          endSeconds: clampedEnd,
          reason: 'silence',
          confidence: 0.9,
        });
      }
    }
  }

  report(0.55);

  let sceneCuts: SceneCut[] = [];
  let sceneRegions: SmartCutRegion[] = [];
  if (opts.useSceneDetection) {
    try {
      report(0.6);
      const video = document.createElement('video');
      video.src = blobUrl;
      video.muted = true;
      await video.play();
      sceneCuts = await detectScenes(video, 30, 3, (progress) => {
        report(0.6 + progress.percent * 0.25);
      });
      video.pause();
      video.src = '';
      sceneRegions = sceneCutsToRegions(sceneCuts, clipStartSeconds, clipEndSeconds);
    } catch (error) {
      logger.warn('[SmartCut] Scene detection failed (WebGPU may be unavailable):', error);
    }
  }

  report(0.85);

  let allRegions = [...silenceRegions, ...sceneRegions];

  if (beatInfo && opts.useBeatSync) {
    allRegions = allRegions.map((region) => {
      const beatPadding = beatSyncPadding(beatInfo, region.startSeconds, opts.cutPaddingMs);
      return {
        ...region,
        startSeconds: Math.max(clipStartSeconds, region.startSeconds - beatPadding),
        endSeconds: Math.min(clipEndSeconds, region.endSeconds + beatPadding),
      };
    });
  }

  const merged = mergeOverlappingRegions(allRegions, opts.minCutGapSeconds);

  const totalRemovedSeconds = merged.reduce(
    (sum, r) => sum + (r.endSeconds - r.startSeconds),
    0,
  );

  report(1);

  return {
    regionsToRemove: merged,
    beatInfo,
    sceneCuts,
    totalRemovedSeconds,
  };
}

export function shouldCutOnBeat(
  beatInfo: BeatDetectionResult | null,
  targetTime: number,
  aggressiveness: number,
): boolean {
  if (!beatInfo || !beatInfo.beats.length) return false;

  const nearest = beatInfo.beats.reduce((closest, beat) => {
    const dist = Math.abs(beat.time - targetTime);
    const closestDist = Math.abs(closest.time - targetTime);
    return dist < closestDist ? beat : closest;
  });

  const beatInterval = 60 / beatInfo.bpm;
  const distToBeat = Math.abs(nearest.time - targetTime);
  const threshold = beatInterval * (0.3 - aggressiveness * 0.15);

  return distToBeat < threshold;
}

export function getBeatAlignedDuration(
  beatInfo: BeatDetectionResult | null,
  desiredDurationSeconds: number,
): number {
  if (!beatInfo || beatInfo.bpm <= 0) return desiredDurationSeconds;

  const beatInterval = 60 / beatInfo.bpm;
  const measures = Math.round(desiredDurationSeconds / (beatInterval * 4));
  return Math.max(beatInterval, measures * beatInterval * 4);
}
