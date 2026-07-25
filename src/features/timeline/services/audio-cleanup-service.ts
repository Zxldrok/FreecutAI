/**
 * Audio Cleanup Service
 *
 * Professional audio analysis for the AI Director.
 * Detects noise, breaths, and other audio artifacts
 * that should be cleaned up or removed.
 *
 * Features:
 * - Noise gate: detects extended low-energy regions
 * - Breath detection: finds breathing sounds between speech
 * - Audio quality assessment: clipping, saturation, volume
 */

import { createLogger } from '@/shared/logging/logger';
import type { MediaTranscriptSegment } from '@/types/storage';

const logger = createLogger('AudioCleanup');

export interface AudioCleanupOptions {
  /** Noise gate threshold in dB. Below this = noise. */
  noiseThresholdDb: number;
  /** Minimum duration (ms) for a region to count as noise. */
  minNoiseDurationMs: number;
  /** Breath detection threshold in dB. Below this = possible breath. */
  breathThresholdDb: number;
  /** Minimum breath duration (ms). */
  minBreathDurationMs: number;
  /** Maximum breath duration (ms). Anything longer is silence, not breath. */
  maxBreathDurationMs: number;
  /** Padding (ms) to keep around detected regions. */
  paddingMs: number;
}

export interface DetectedRegion {
  startSeconds: number;
  endSeconds: number;
  type: 'noise' | 'breath' | 'clipping';
  confidence: number;
}

export interface AudioCleanupResult {
  noiseRegions: DetectedRegion[];
  breathRegions: DetectedRegion[];
  clippingRegions: DetectedRegion[];
  overallQuality: {
    signalToNoiseRatio: number;
    dynamicRange: number;
    clippingPercentage: number;
    assessment: 'excellent' | 'good' | 'fair' | 'poor';
  };
}

const DEFAULT_OPTIONS: AudioCleanupOptions = {
  noiseThresholdDb: -42,
  minNoiseDurationMs: 400,
  breathThresholdDb: -35,
  minBreathDurationMs: 150,
  maxBreathDurationMs: 800,
  paddingMs: 50,
};

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Detect extended low-energy regions (noise).
 */
function detectNoise(
  peaks: Float32Array,
  sampleRate: number,
  options: AudioCleanupOptions,
): DetectedRegion[] {
  const threshold = dbToLinear(options.noiseThresholdDb);
  const minSamples = (options.minNoiseDurationMs / 1000) * sampleRate;
  const paddingSamples = (options.paddingMs / 1000) * sampleRate;

  const regions: DetectedRegion[] = [];
  let noiseStart: number | null = null;

  for (let i = 0; i <= peaks.length; i++) {
    const isNoise = i < peaks.length && (peaks[i] ?? 0) < threshold;

    if (isNoise && noiseStart === null) {
      noiseStart = i;
    } else if (!isNoise && noiseStart !== null) {
      const noiseEnd = i;
      const duration = noiseEnd - noiseStart;

      if (duration >= minSamples) {
        const paddedStart = (noiseStart + paddingSamples) / sampleRate;
        const paddedEnd = (noiseEnd - paddingSamples) / sampleRate;

        if (paddedEnd > paddedStart) {
          regions.push({
            startSeconds: paddedStart,
            endSeconds: paddedEnd,
            type: 'noise',
            confidence: 0.8,
          });
        }
      }
      noiseStart = null;
    }
  }

  return regions;
}

/**
 * Detect breath sounds: short low-energy segments between speech.
 */
function detectBreaths(
  peaks: Float32Array,
  sampleRate: number,
  transcriptSegments: readonly MediaTranscriptSegment[],
  options: AudioCleanupOptions,
): DetectedRegion[] {
  const threshold = dbToLinear(options.breathThresholdDb);
  const minSamples = (options.minBreathDurationMs / 1000) * sampleRate;
  const maxSamples = (options.maxBreathDurationMs / 1000) * sampleRate;
  const paddingSamples = (options.paddingMs / 1000) * sampleRate;

  const regions: DetectedRegion[] = [];
  let lowStart: number | null = null;

  for (let i = 0; i <= peaks.length; i++) {
    const isLow = i < peaks.length && (peaks[i] ?? 0) < threshold;

    if (isLow && lowStart === null) {
      lowStart = i;
    } else if (!isLow && lowStart !== null) {
      const lowEnd = i;
      const duration = lowEnd - lowStart;

      if (duration >= minSamples && duration <= maxSamples) {
        const startSec = lowStart / sampleRate;
        const endSec = lowEnd / sampleRate;

        // Check if this low-energy region is between speech segments
        const hasSpeechBefore = transcriptSegments.some(
          (s) => s.end > startSec - 1.0 && s.end <= startSec + 0.1,
        );
        const hasSpeechAfter = transcriptSegments.some(
          (s) => s.start >= endSec - 0.1 && s.start < endSec + 1.0,
        );

        if (hasSpeechBefore || hasSpeechAfter) {
          const paddedStart = (lowStart + paddingSamples) / sampleRate;
          const paddedEnd = (lowEnd - paddingSamples) / sampleRate;

          if (paddedEnd > paddedStart) {
            regions.push({
              startSeconds: paddedStart,
              endSeconds: paddedEnd,
              type: 'breath',
              confidence: hasSpeechBefore && hasSpeechAfter ? 0.9 : 0.6,
            });
          }
        }
      }
      lowStart = null;
    }
  }

  return regions;
}

/**
 * Detect clipping: consecutive samples at or near maximum amplitude.
 */
function detectClipping(
  peaks: Float32Array,
  sampleRate: number,
): DetectedRegion[] {
  const clipThreshold = 0.98;
  const minClipSamples = Math.round(0.01 * sampleRate); // 10ms minimum

  const regions: DetectedRegion[] = [];
  let clipStart: number | null = null;

  for (let i = 0; i <= peaks.length; i++) {
    const isClipped = i < peaks.length && (peaks[i] ?? 0) >= clipThreshold;

    if (isClipped && clipStart === null) {
      clipStart = i;
    } else if (!isClipped && clipStart !== null) {
      const clipEnd = i;
      if (clipEnd - clipStart >= minClipSamples) {
        regions.push({
          startSeconds: clipStart / sampleRate,
          endSeconds: clipEnd / sampleRate,
          type: 'clipping',
          confidence: 0.95,
        });
      }
      clipStart = null;
    }
  }

  return regions;
}

/**
 * Assess overall audio quality.
 */
function assessQuality(
  peaks: Float32Array,
  sampleRate: number,
  clippingRegions: DetectedRegion[],
): AudioCleanupResult['overallQuality'] {
  if (peaks.length === 0) {
    return {
      signalToNoiseRatio: 0,
      dynamicRange: 0,
      clippingPercentage: 0,
      assessment: 'poor',
    };
  }

  // Compute noise floor (average of lowest 10% of samples)
  const sorted = Array.from(peaks).sort((a, b) => a - b);
  const noiseFloorSamples = Math.max(1, Math.floor(sorted.length * 0.1));
  let noiseFloor = 0;
  for (let i = 0; i < noiseFloorSamples; i++) {
    noiseFloor += sorted[i] ?? 0;
  }
  noiseFloor /= noiseFloorSamples;

  // Compute peak level
  let peakLevel = 0;
  for (let i = 0; i < peaks.length; i++) {
    if ((peaks[i] ?? 0) > peakLevel) {
      peakLevel = peaks[i]!;
    }
  }

  // Signal-to-noise ratio
  const snr = noiseFloor > 0 ? 20 * Math.log10(peakLevel / noiseFloor) : 60;

  // Dynamic range
  const dynamicRange = peakLevel > 0 && noiseFloor > 0
    ? 20 * Math.log10(peakLevel / noiseFloor)
    : 0;

  // Clipping percentage
  const totalDuration = peaks.length / sampleRate;
  const clippedDuration = clippingRegions.reduce(
    (sum, r) => sum + (r.endSeconds - r.startSeconds), 0,
  );
  const clippingPercentage = totalDuration > 0
    ? (clippedDuration / totalDuration) * 100
    : 0;

  // Assessment
  let assessment: AudioCleanupResult['overallQuality']['assessment'];
  if (snr > 40 && clippingPercentage < 0.1) {
    assessment = 'excellent';
  } else if (snr > 30 && clippingPercentage < 1) {
    assessment = 'good';
  } else if (snr > 20 && clippingPercentage < 5) {
    assessment = 'fair';
  } else {
    assessment = 'poor';
  }

  return {
    signalToNoiseRatio: Math.round(snr * 10) / 10,
    dynamicRange: Math.round(dynamicRange * 10) / 10,
    clippingPercentage: Math.round(clippingPercentage * 100) / 100,
    assessment,
  };
}

/**
 * Main audio cleanup analysis. Detects noise, breaths, and clipping.
 */
export function analyzeAudioCleanup(
  peaks: Float32Array,
  sampleRate: number,
  transcriptSegments: readonly MediaTranscriptSegment[],
  options: Partial<AudioCleanupOptions> = {},
): AudioCleanupResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  logger.info('[AudioCleanup] Analyzing audio quality...');

  const noiseRegions = detectNoise(peaks, sampleRate, opts);
  const breathRegions = detectBreaths(peaks, sampleRate, transcriptSegments, opts);
  const clippingRegions = detectClipping(peaks, sampleRate);
  const overallQuality = assessQuality(peaks, sampleRate, clippingRegions);

  logger.info('[AudioCleanup] Results:', {
    noise: noiseRegions.length,
    breaths: breathRegions.length,
    clipping: clippingRegions.length,
    quality: overallQuality.assessment,
    snr: overallQuality.signalToNoiseRatio,
  });

  return {
    noiseRegions,
    breathRegions,
    clippingRegions,
    overallQuality,
  };
}

/**
 * Generate a combined list of regions to remove from the audio.
 * Merges noise regions and breath regions, avoids overlap.
 */
export function generateCleanupRegions(
  cleanupResult: AudioCleanupResult,
  includeBreaths: boolean = false,
): Array<{ startSeconds: number; endSeconds: number }> {
  const regions: Array<{ startSeconds: number; endSeconds: number }> = [];

  // Always include noise
  for (const noise of cleanupResult.noiseRegions) {
    regions.push({
      startSeconds: noise.startSeconds,
      endSeconds: noise.endSeconds,
    });
  }

  // Optionally include breaths
  if (includeBreaths) {
    for (const breath of cleanupResult.breathRegions) {
      // Only add if not overlapping existing regions
      const overlaps = regions.some(
        (r) => breath.startSeconds < r.endSeconds && breath.endSeconds > r.startSeconds,
      );
      if (!overlaps) {
        regions.push({
          startSeconds: breath.startSeconds,
          endSeconds: breath.endSeconds,
        });
      }
    }
  }

  // Sort by start time
  regions.sort((a, b) => a.startSeconds - b.startSeconds);

  // Merge overlapping
  const merged: Array<{ startSeconds: number; endSeconds: number }> = [];
  for (const region of regions) {
    const last = merged[merged.length - 1];
    if (last && region.startSeconds <= last.endSeconds + 0.05) {
      last.endSeconds = Math.max(last.endSeconds, region.endSeconds);
    } else {
      merged.push({ ...region });
    }
  }

  return merged;
}
