/**
 * Viral Scoring Service
 *
 * The "brain" of the AI Director. Scores each video segment
 * based on multiple signals to determine viral potential.
 *
 * Signals analyzed:
 * - Audio energy (higher = more engaging)
 * - Energy variance (varied = more interesting)
 * - Speech density (more speech = more content)
 * - Beat alignment (on-beat = more rhythmic)
 * - Duration fitness (optimal length range)
 *
 * Each segment gets a score 0-100.
 */

import { createLogger } from '@/shared/logging/logger';
import type { MediaTranscriptSegment } from '@/types/storage';

const logger = createLogger('ViralScoring');

export interface ViralScoreInput {
  peaks: Float32Array;
  sampleRate: number;
  segments: readonly MediaTranscriptSegment[];
  beatInfo: { beats: Array<{ time: number; strength: number }>; bpm: number } | null;
  windowMs?: number;
  sourceStartSeconds: number;
  sourceEndSeconds: number;
}

export interface SegmentScore {
  startSeconds: number;
  endSeconds: number;
  score: number;
  breakdown: {
    energy: number;
    variance: number;
    speech: number;
    beatSync: number;
    duration: number;
  };
}

export interface ViralScoreResult {
  segmentScores: SegmentScore[];
  averageScore: number;
  highScoreCount: number;
  lowScoreCount: number;
  totalSegments: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute average energy in a window of peaks.
 */
function windowEnergy(
  peaks: Float32Array,
  startSample: number,
  endSample: number,
): number {
  const clampedStart = Math.max(0, Math.min(startSample, peaks.length));
  const clampedEnd = Math.max(0, Math.min(endSample, peaks.length));
  if (clampedEnd <= clampedStart) return 0;

  let sum = 0;
  for (let i = clampedStart; i < clampedEnd; i++) {
    const v = peaks[i] ?? 0;
    sum += v * v;
  }
  return Math.sqrt(sum / (clampedEnd - clampedStart));
}

/**
 * Check if a transcript segment overlaps a time range.
 */
function speechOverlap(
  transcriptSegments: readonly MediaTranscriptSegment[],
  startSec: number,
  endSec: number,
): number {
  let overlap = 0;
  for (const seg of transcriptSegments) {
    const segStart = seg.start;
    const segEnd = seg.end;
    const overlapStart = Math.max(segStart, startSec);
    const overlapEnd = Math.min(segEnd, endSec);
    if (overlapEnd > overlapStart) {
      overlap += overlapEnd - overlapStart;
    }
  }
  return overlap;
}

/**
 * Check if any beat falls within a time range.
 */
function beatAlignment(
  beats: Array<{ time: number; strength: number }>,
  startSec: number,
  endSec: number,
): number {
  let alignedStrength = 0;
  for (const beat of beats) {
    if (beat.time >= startSec && beat.time <= endSec) {
      alignedStrength += beat.strength;
    }
  }
  return clamp(alignedStrength, 0, 1);
}

/**
 * Score a single audio window.
 */
function scoreWindow(
  peaks: Float32Array,
  sampleRate: number,
  transcriptSegments: readonly MediaTranscriptSegment[],
  beats: Array<{ time: number; strength: number }> | null,
  startSec: number,
  endSec: number,
  allEnergies: number[],
): SegmentScore['breakdown'] {
  const duration = endSec - startSec;
  if (duration <= 0) {
    return { energy: 0, variance: 0, speech: 0, beatSync: 0, duration: 0 };
  }

  // 1. Audio energy (0-1)
  const startSample = Math.round(startSec * sampleRate);
  const endSample = Math.round(endSec * sampleRate);
  const avgEnergy = windowEnergy(peaks, startSample, endSample);
  const energyScore = clamp(avgEnergy * 4, 0, 1);

  // 2. Energy variance — how much this window differs from neighbors
  const windowIndex = allEnergies.indexOf(avgEnergy);
  let variance = 0;
  if (windowIndex >= 0 && allEnergies.length > 2) {
    const neighbors = allEnergies
      .slice(Math.max(0, windowIndex - 3), windowIndex)
      .concat(allEnergies.slice(windowIndex + 1, windowIndex + 4));
    if (neighbors.length > 0) {
      const avgNeighbor = neighbors.reduce((a, b) => a + b, 0) / neighbors.length;
      variance = avgNeighbor > 0 ? Math.abs(avgEnergy - avgNeighbor) / avgNeighbor : 0;
    }
  }
  const varianceScore = clamp(variance * 3, 0, 1);

  // 3. Speech density (0-1)
  const speechDuration = speechOverlap(transcriptSegments, startSec, endSec);
  const speechScore = clamp(speechDuration / duration, 0, 1);

  // 4. Beat alignment (0-1)
  const beatScore = beats ? beatAlignment(beats, startSec, endSec) : 0.5;

  // 5. Duration fitness — prefer 1-5 second segments
  const idealMin = 1.0;
  const idealMax = 5.0;
  let durationScore: number;
  if (duration >= idealMin && duration <= idealMax) {
    durationScore = 1.0;
  } else if (duration < idealMin) {
    durationScore = duration / idealMin;
  } else {
    durationScore = clamp(1 - (duration - idealMax) / idealMax, 0.3, 1);
  }

  return {
    energy: energyScore,
    variance: varianceScore,
    speech: speechScore,
    beatSync: beatScore,
    duration: durationScore,
  };
}

/**
 * Main scoring function. Analyzes audio + transcript + beats
 * and assigns a viral score to each time window.
 */
export function scoreSegments(input: ViralScoreInput): ViralScoreResult {
  const {
    peaks,
    sampleRate,
    segments,
    beatInfo,
    sourceStartSeconds,
    sourceEndSeconds,
  } = input;

  const windowMs = input.windowMs ?? 500;
  const totalDuration = sourceEndSeconds - sourceStartSeconds;

  if (totalDuration <= 0 || peaks.length === 0) {
    return {
      segmentScores: [],
      averageScore: 0,
      highScoreCount: 0,
      lowScoreCount: 0,
      totalSegments: 0,
    };
  }

  const windowSec = windowMs / 1000;
  const windowCount = Math.max(1, Math.ceil(totalDuration / windowSec));

  // Pass 1: compute all window energies for variance calculation
  const allEnergies: number[] = [];
  for (let i = 0; i < windowCount; i++) {
    const startSec = sourceStartSeconds + i * windowSec;
    const endSec = Math.min(startSec + windowSec, sourceEndSeconds);
    const startSample = Math.round(startSec * sampleRate);
    const endSample = Math.round(endSec * sampleRate);
    allEnergies.push(windowEnergy(peaks, startSample, endSample));
  }

  // Pass 2: score each window
  const segmentScores: SegmentScore[] = [];
  for (let i = 0; i < windowCount; i++) {
    const startSec = sourceStartSeconds + i * windowSec;
    const endSec = Math.min(startSec + windowSec, sourceEndSeconds);

    const breakdown = scoreWindow(
      peaks,
      sampleRate,
      segments,
      beatInfo?.beats ?? null,
      startSec,
      endSec,
      allEnergies,
    );

    // Weighted combination
    const score = Math.round(
      breakdown.energy * 30 +
      breakdown.variance * 20 +
      breakdown.speech * 25 +
      breakdown.beatSync * 15 +
      breakdown.duration * 10,
    );

    segmentScores.push({
      startSeconds: startSec,
      endSeconds: endSec,
      score: clamp(score, 0, 100),
      breakdown,
    });
  }

  // Merge adjacent windows into larger segments
  const merged = mergeScoredSegments(segmentScores);

  const avgScore = merged.length > 0
    ? merged.reduce((sum, s) => sum + s.score, 0) / merged.length
    : 0;

  const highScoreCount = merged.filter((s) => s.score >= 70).length;
  const lowScoreCount = merged.filter((s) => s.score < 30).length;

  logger.info('[ViralScoring] Results:', {
    totalSegments: merged.length,
    avgScore: Math.round(avgScore),
    highScore: highScoreCount,
    lowScore: lowScoreCount,
  });

  return {
    segmentScores: merged,
    averageScore: Math.round(avgScore),
    highScoreCount,
    lowScoreCount,
    totalSegments: merged.length,
  };
}

/**
 * Merge adjacent scored segments with similar scores into larger segments.
 * Segments within 15 points of each other get merged.
 */
function mergeScoredSegments(scores: SegmentScore[]): SegmentScore[] {
  if (scores.length === 0) return [];

  const merged: SegmentScore[] = [];
  let current = { ...scores[0]! };

  for (let i = 1; i < scores.length; i++) {
    const next = scores[i]!;
    const scoreDiff = Math.abs(current.score - next.score);

    if (scoreDiff <= 15) {
      // Merge
      current = {
        startSeconds: current.startSeconds,
        endSeconds: next.endSeconds,
        score: Math.round((current.score + next.score) / 2),
        breakdown: {
          energy: (current.breakdown.energy + next.breakdown.energy) / 2,
          variance: (current.breakdown.variance + next.breakdown.variance) / 2,
          speech: (current.breakdown.speech + next.breakdown.speech) / 2,
          beatSync: (current.breakdown.beatSync + next.breakdown.beatSync) / 2,
          duration: (current.breakdown.duration + next.breakdown.duration) / 2,
        },
      };
    } else {
      merged.push(current);
      current = { ...next };
    }
  }
  merged.push(current);

  return merged;
}

/**
 * Get the best segment in a time range (highest score).
 */
export function getBestSegmentInRange(
  scores: SegmentScore[],
  startSec: number,
  endSec: number,
): SegmentScore | null {
  let best: SegmentScore | null = null;
  for (const seg of scores) {
    if (seg.endSeconds > startSec && seg.startSeconds < endSec) {
      if (!best || seg.score > best.score) {
        best = seg;
      }
    }
  }
  return best;
}

/**
 * Get overall quality assessment from scores.
 */
export function assessOverallQuality(result: ViralScoreResult): {
  rating: 'excellent' | 'good' | 'average' | 'poor';
  suggestion: string;
} {
  const avg = result.averageScore;
  const highRatio = result.totalSegments > 0 ? result.highScoreCount / result.totalSegments : 0;
  const lowRatio = result.totalSegments > 0 ? result.lowScoreCount / result.totalSegments : 0;

  if (avg >= 70 && highRatio > 0.5) {
    return { rating: 'excellent', suggestion: 'Contenu de haute qualité, montage léger recommandé.' };
  }
  if (avg >= 55 && lowRatio < 0.3) {
    return { rating: 'good', suggestion: 'Bon potentiel, cibler les segments à forte énergie.' };
  }
  if (avg >= 35) {
    return { rating: 'average', suggestion: 'Montage sélectif recommandé, couper les temps morts bas score.' };
  }
  return { rating: 'poor', suggestion: 'Contenu faible, montage agressif nécessaire pour garder l\'attention.' };
}
