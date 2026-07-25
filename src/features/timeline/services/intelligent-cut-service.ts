/**
 * Intelligent Cut Service
 *
 * 2-Pass approach inspired by Silence-Cutter/Smart-Cut:
 * 1. Find silence regions (energy-based VAD)
 * 2. Snap cut points to transcript segment boundaries (never cut mid-sentence)
 *
 * Additional features:
 * - Phrase/restart detection ("let me introduce, let me introduce...")
 * - Sentence-boundary splitting for long segments
 * - Audio energy refinement for frame-accurate cuts
 * - Pacing presets (aggressive/balanced/documentary)
 */

import { createLogger } from '@/shared/logging/logger';
import type { MediaTranscriptSegment } from '@/types/storage';
import { findSilenceRegions, type SilenceRegion } from './auto-cut-service';

const logger = createLogger('IntelligentCut');

export type PacingPreset = 'aggressive' | 'balanced' | 'documentary' | 'vlog';

export interface PacingProfile {
  name: string;
  silenceThresholdDb: number;
  minSilenceDurationMs: number;
  cutPaddingMs: number;
  maxSegmentDurationSeconds: number;
  removeFillers: boolean;
  preserveComedicPauses: boolean;
  aggressivelyCloseGaps: boolean;
}

const PACING_PRESETS: Record<PacingPreset, PacingProfile> = {
  aggressive: {
    name: 'Aggressif',
    silenceThresholdDb: -35,
    minSilenceDurationMs: 250,
    cutPaddingMs: 40,
    maxSegmentDurationSeconds: 6,
    removeFillers: true,
    preserveComedicPauses: false,
    aggressivelyCloseGaps: true,
  },
  balanced: {
    name: 'Équilibré',
    silenceThresholdDb: -28,
    minSilenceDurationMs: 700,
    cutPaddingMs: 250,
    maxSegmentDurationSeconds: 10,
    removeFillers: false,
    preserveComedicPauses: true,
    aggressivelyCloseGaps: false,
  },
  documentary: {
    name: 'Documentaire',
    silenceThresholdDb: -42,
    minSilenceDurationMs: 500,
    cutPaddingMs: 120,
    maxSegmentDurationSeconds: 12,
    removeFillers: false,
    preserveComedicPauses: true,
    aggressivelyCloseGaps: false,
  },
  vlog: {
    name: 'Vlog',
    silenceThresholdDb: -36,
    minSilenceDurationMs: 280,
    cutPaddingMs: 50,
    maxSegmentDurationSeconds: 5,
    removeFillers: true,
    preserveComedicPauses: false,
    aggressivelyCloseGaps: true,
  },
};

export interface IntelligentCutOptions {
  pacingPreset: PacingPreset;
  sourceStartSeconds: number;
  sourceEndSeconds: number;
  sourceFps: number;
  timelineFps: number;
}

export interface CutPoint {
  timeSeconds: number;
  type: 'silence-boundary' | 'sentence-end' | 'restart-detected' | 'segment-boundary';
  confidence: number;
}

export interface IntelligentCutResult {
  regionsToRemove: Array<{ startSeconds: number; endSeconds: number }>;
  cutPoints: CutPoint[];
  totalRemovedSeconds: number;
  segmentsSplit: number;
  restartsDetected: number;
}

function getPacingProfile(preset: PacingPreset): PacingProfile {
  return PACING_PRESETS[preset] ?? PACING_PRESETS.balanced;
}

/**
 * Detect sentence-ending punctuation in text.
 */
function isSentenceEnd(text: string): boolean {
  const trimmed = text.trim();
  return /[.!?…]$/.test(trimmed) ||
    /[.!?]\s*$/.test(trimmed) ||
    /。\s*$/.test(trimmed) ||
    /！\s*$/.test(trimmed) ||
    /？\s*$/.test(trimmed);
}

/**
 * Detect phrase restarts: "let me introduce, let me introduce..."
 * Returns true if segment text contains a repeated phrase pattern.
 */
function detectRestart(text: string): { hasRestart: boolean; restartPoint: number } {
  const trimmed = text.trim();
  const words = trimmed.split(/\s+/);

  if (words.length < 4) {
    return { hasRestart: false, restartPoint: -1 };
  }

  // Check for repeated word sequences (2-4 words)
  for (let phraseLen = Math.min(4, Math.floor(words.length / 2)); phraseLen >= 2; phraseLen--) {
    for (let i = 0; i <= words.length - phraseLen * 2; i++) {
      const phrase1 = words.slice(i, i + phraseLen).join(' ').toLowerCase();
      const phrase2 = words.slice(i + phraseLen, i + phraseLen * 2).join(' ').toLowerCase();

      if (phrase1 === phrase2 || levenshteinSimilarity(phrase1, phrase2) > 0.7) {
        // Found a restart — the cut point should be at the restart boundary
        return {
          hasRestart: true,
          restartPoint: i + phraseLen,
        };
      }
    }
  }

  // Check for comma-separated repetitions
  const commaParts = trimmed.split(/[,;]\s*/);
  if (commaParts.length >= 2) {
    const firstPart = commaParts[0]!.trim().toLowerCase();
    const secondPart = commaParts[1]!.trim().toLowerCase();
    if (firstPart.length > 3 && levenshteinSimilarity(firstPart, secondPart) > 0.6) {
      return { hasRestart: true, restartPoint: -1 };
    }
  }

  return { hasRestart: false, restartPoint: -1 };
}

/**
 * Simple Levenshtein similarity (0-1).
 */
function levenshteinSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const matrix: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= b.length; j++) {
    matrix[0]![j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i]![j] = Math.min(
        matrix[i - 1]![j]! + 1,
        matrix[i]![j - 1]! + 1,
        matrix[i - 1]![j - 1]! + cost,
      );
    }
  }
  const maxLen = Math.max(a.length, b.length);
  return 1 - matrix[a.length]![b.length]! / maxLen;
}

/**
 * Snap a time value to the nearest transcript segment boundary.
 * This ensures cuts never happen mid-sentence.
 */
function snapToSegmentBoundary(
  time: number,
  segments: readonly MediaTranscriptSegment[],
  toleranceSeconds = 0.5,
): { snappedTime: number; isSnapped: boolean } {
  if (segments.length === 0) {
    return { snappedTime: time, isSnapped: false };
  }

  let bestTime = time;
  let bestDistance = Infinity;
  let isSnapped = false;

  for (const segment of segments) {
    // Check start boundary
    const distToStart = Math.abs(time - segment.start);
    if (distToStart < bestDistance && distToStart < toleranceSeconds) {
      bestDistance = distToStart;
      bestTime = segment.start;
      isSnapped = true;
    }

    // Check end boundary
    const distToEnd = Math.abs(time - segment.end);
    if (distToEnd < bestDistance && distToEnd < toleranceSeconds) {
      bestDistance = distToEnd;
      bestTime = segment.end;
      isSnapped = true;
    }
  }

  // Also check sentence-ending positions within segments
  for (const segment of segments) {
    if (!isSentenceEnd(segment.text)) continue;

    const distToEnd = Math.abs(time - segment.end);
    if (distToEnd < bestDistance && distToEnd < toleranceSeconds * 1.5) {
      bestDistance = distToEnd;
      bestTime = segment.end;
      isSnapped = true;
    }
  }

  return { snappedTime: bestTime, isSnapped };
}

/**
 * Refine cut point using audio energy analysis.
 * After VAD finds a silence boundary, look for the exact frame where speech ends/begins.
 */
function refineCutPointWithEnergy(
  peaks: Float32Array,
  sampleRate: number,
  approximateTime: number,
  direction: 'find-speech-end' | 'find-speech-start',
  lookbackFrames = 30,
): number {
  const sampleIndex = Math.round(approximateTime * sampleRate);
  const windowSize = Math.max(1, Math.round(sampleRate * 0.01)); // 10ms windows

  if (direction === 'find-speech-end') {
    // Look backward from the approximate point to find where speech actually ends
    for (let offset = 0; offset < lookbackFrames; offset++) {
      const checkIndex = sampleIndex - offset * windowSize;
      if (checkIndex < 0) break;

      const windowEnd = Math.min(peaks.length, checkIndex + windowSize);
      let energy = 0;
      for (let i = checkIndex; i < windowEnd; i++) {
        energy += (peaks[i] ?? 0) * (peaks[i] ?? 0);
      }
      energy = Math.sqrt(energy / Math.max(1, windowSize - checkIndex));

      // If energy is significant, this is still speech — cut just after this point
      if (energy > 0.02) {
        return (checkIndex + windowSize) / sampleRate;
      }
    }
  } else {
    // Look forward to find where speech actually starts
    for (let offset = 0; offset < lookbackFrames; offset++) {
      const checkIndex = sampleIndex + offset * windowSize;
      if (checkIndex >= peaks.length) break;

      const windowEnd = Math.min(peaks.length, checkIndex + windowSize);
      let energy = 0;
      for (let i = checkIndex; i < windowEnd; i++) {
        energy += (peaks[i] ?? 0) * (peaks[i] ?? 0);
      }
      energy = Math.sqrt(energy / Math.max(1, windowSize - checkIndex));

      if (energy > 0.02) {
        return Math.max(0, (checkIndex - windowSize) / sampleRate);
      }
    }
  }

  return approximateTime;
}

/**
 * Main intelligent cut analysis.
 * Combines silence detection, transcript boundary snapping, restart detection,
 * and energy refinement for frame-accurate, sentence-aware cuts.
 */
export function analyzeIntelligentCuts(
  peaks: Float32Array,
  sampleRate: number,
  segments: readonly MediaTranscriptSegment[],
  options: IntelligentCutOptions,
): IntelligentCutResult {
  const profile = getPacingProfile(options.pacingPreset);
  const { sourceStartSeconds, sourceEndSeconds } = options;

  logger.info('[IntelligentCut] Analyzing with preset:', profile.name);

  // Pass 1: Find silence regions using the pacing profile
  const silenceRegions: SilenceRegion[] = findSilenceRegions(peaks, sampleRate, {
    thresholdDb: profile.silenceThresholdDb,
    minSilenceDurationMs: profile.minSilenceDurationMs,
    paddingMs: profile.cutPaddingMs,
  });

  // Filter to only regions within our clip window
  const clippedSilence = silenceRegions
    .filter((r) => r.endSeconds > sourceStartSeconds && r.startSeconds < sourceEndSeconds)
    .map((r) => ({
      startSeconds: Math.max(r.startSeconds, sourceStartSeconds),
      endSeconds: Math.min(r.endSeconds, sourceEndSeconds),
    }));

  // Pass 2: Snap silence boundaries to transcript segment boundaries
  const snappedRegions: Array<{ startSeconds: number; endSeconds: number }> = [];
  const cutPoints: CutPoint[] = [];
  let segmentsSplit = 0;
  let restartsDetected = 0;

  for (const region of clippedSilence) {
    const snapStart = snapToSegmentBoundary(region.startSeconds, segments, 0.8);
    const snapEnd = snapToSegmentBoundary(region.endSeconds, segments, 0.8);

    // Refine with energy analysis
    const refinedStart = refineCutPointWithEnergy(peaks, sampleRate, snapStart.snappedTime, 'find-speech-end');
    const refinedEnd = refineCutPointWithEnergy(peaks, sampleRate, snapEnd.snappedTime, 'find-speech-start');

    if (refinedEnd <= refinedStart) continue;

    snappedRegions.push({
      startSeconds: refinedStart,
      endSeconds: refinedEnd,
    });

    if (snapStart.isSnapped) {
      cutPoints.push({
        timeSeconds: refinedStart,
        type: 'segment-boundary',
        confidence: 0.9,
      });
    } else {
      cutPoints.push({
        timeSeconds: refinedStart,
        type: 'silence-boundary',
        confidence: 0.7,
      });
    }

    if (snapEnd.isSnapped) {
      cutPoints.push({
        timeSeconds: refinedEnd,
        type: 'segment-boundary',
        confidence: 0.9,
      });
    } else {
      cutPoints.push({
        timeSeconds: refinedEnd,
        type: 'silence-boundary',
        confidence: 0.7,
      });
    }
  }

  // Detect restarts in transcript segments
  for (const segment of segments) {
    if (segment.start < sourceStartSeconds || segment.end > sourceEndSeconds) continue;

    const restart = detectRestart(segment.text);
    if (restart.hasRestart) {
      restartsDetected++;

      // If the segment is long and has a restart, split it
      const segmentDuration = segment.end - segment.start;
      if (segmentDuration > profile.maxSegmentDurationSeconds * 0.6) {
        // Find a good split point — prefer sentence ends, then the restart point
        const words = segment.text.trim().split(/\s+/);
        let splitIndex = -1;

        // Look for sentence-ending punctuation first
        for (let i = 0; i < words.length; i++) {
          if (/[.!?…。！？]$/.test(words[i]!)) {
            splitIndex = i + 1;
            break;
          }
        }

        // If no sentence end, use the restart point
        if (splitIndex === -1 && restart.restartPoint > 0) {
          splitIndex = restart.restartPoint;
        }

        if (splitIndex > 0 && splitIndex < words.length) {
          // Snap the split to a word boundary (approximate from character ratio)
          const charRatio = words.slice(0, splitIndex).join(' ').length / segment.text.length;
          const snappedSplitTime = segment.start + (segment.end - segment.start) * charRatio;

          cutPoints.push({
            timeSeconds: snappedSplitTime,
            type: 'restart-detected',
            confidence: 0.85,
          });
          segmentsSplit++;
        }
      }
    }
  }

  // For very long segments without sentence ends, add split points
  for (const segment of segments) {
    if (segment.start < sourceStartSeconds || segment.end > sourceEndSeconds) continue;

    const duration = segment.end - segment.start;
    if (duration <= profile.maxSegmentDurationSeconds) continue;
    if (!isSentenceEnd(segment.text)) {
      // Long segment without sentence end — add a cut point at 70% of the segment
      // (prefer cutting at natural pause points within the segment)
      const words = segment.text.trim().split(/\s+/);
      let bestSplitIndex = Math.floor(words.length * 0.7);

      // Try to find a comma or natural pause
      for (let i = bestSplitIndex; i < Math.min(bestSplitIndex + 5, words.length); i++) {
        if (/[,;:—]$/.test(words[i]!)) {
          bestSplitIndex = i + 1;
          break;
        }
      }

      const charRatio = words.slice(0, bestSplitIndex).join(' ').length / segment.text.length;
      const splitTime = segment.start + (segment.end - segment.start) * charRatio;

      cutPoints.push({
        timeSeconds: splitTime,
        type: 'sentence-end',
        confidence: 0.6,
      });
      segmentsSplit++;
    }
  }

  // Merge overlapping regions
  const mergedRegions = mergeOverlappingTimeRegions(snappedRegions);

  // Calculate total removed time
  const totalRemovedSeconds = mergedRegions.reduce(
    (sum, r) => sum + (r.endSeconds - r.startSeconds),
    0,
  );

  logger.info('[IntelligentCut] Results:', {
    silenceRegions: clippedSilence.length,
    snappedRegions: mergedRegions.length,
    cutPoints: cutPoints.length,
    segmentsSplit,
    restartsDetected,
    totalRemovedSeconds: totalRemovedSeconds.toFixed(2),
  });

  return {
    regionsToRemove: mergedRegions,
    cutPoints,
    totalRemovedSeconds,
    segmentsSplit,
    restartsDetected,
  };
}

function mergeOverlappingTimeRegions(
  regions: Array<{ startSeconds: number; endSeconds: number }>,
): Array<{ startSeconds: number; endSeconds: number }> {
  if (regions.length === 0) return [];

  const sorted = [...regions].sort((a, b) => a.startSeconds - b.startSeconds);
  const merged = [sorted[0]!];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;

    if (current.startSeconds <= last.endSeconds + 0.05) {
      last.endSeconds = Math.max(last.endSeconds, current.endSeconds);
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

export function getPacingPresets(): Record<PacingPreset, PacingProfile> {
  return { ...PACING_PRESETS };
}
