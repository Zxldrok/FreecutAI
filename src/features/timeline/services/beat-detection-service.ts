/**
 * Beat Detection Service
 *
 * Analyzes audio waveform data to detect BPM, beat positions,
 * and beat strength. Used by TikTok auto-edit for music-synchronized cuts.
 *
 * Algorithm: Energy-based onset detection + autocorrelation for BPM.
 */

import { createLogger } from '@/shared/logging/logger';
import { waveformCache } from './waveform-cache';
import type { CachedWaveform } from './waveform-cache';

const logger = createLogger('BeatDetection');

export interface BeatInfo {
  time: number;
  strength: number;
  isDownbeat: boolean;
}

export interface BeatDetectionResult {
  bpm: number;
  confidence: number;
  beats: BeatInfo[];
  downbeats: number[];
  averageBeatStrength: number;
  duration: number;
}

interface OnsetPeak {
  index: number;
  energy: number;
}

const SAMPLES_PER_SECOND = 1000;
const MIN_BPM = 60;
const MAX_BPM = 200;
const ONSET_THRESHOLD_FACTOR = 1.4;
const MIN_ONSET_INTERVAL_MS = 200;
const BEAT_CLUSTER_TOLERANCE = 0.08;

function computeEnergyEnvelope(
  peaks: Float32Array,
  windowSize: number,
): Float32Array {
  const envelopeLength = Math.ceil(peaks.length / windowSize);
  const envelope = new Float32Array(envelopeLength);

  for (let i = 0; i < envelopeLength; i++) {
    const start = i * windowSize;
    const end = Math.min(peaks.length, start + windowSize);
    let sumSquares = 0;
    for (let j = start; j < end; j++) {
      const v = peaks[j] ?? 0;
      sumSquares += v * v;
    }
    envelope[i] = Math.sqrt(sumSquares / Math.max(1, end - start));
  }

  return envelope;
}

function computeSpectralFlux(
  peaks: Float32Array,
  windowSize: number,
): Float32Array {
  const envelope = computeEnergyEnvelope(peaks, windowSize);
  const flux = new Float32Array(envelope.length);

  for (let i = 1; i < envelope.length; i++) {
    const diff = (envelope[i] ?? 0) - (envelope[i - 1] ?? 0);
    flux[i] = diff > 0 ? diff : 0;
  }

  return flux;
}

function detectOnsetPeaks(
  flux: Float32Array,
  sampleRate: number,
  windowMs: number,
): OnsetPeak[] {
  const peaks: OnsetPeak[] = [];
  const samplesPerWindow = Math.max(1, Math.round((windowMs / 1000) * sampleRate));
  const minIntervalSamples = Math.max(1, Math.round((MIN_ONSET_INTERVAL_MS / 1000) * sampleRate / windowMs));

  for (let i = 2; i < flux.length - 1; i++) {
    const current = flux[i] ?? 0;
    const prev = flux[i - 1] ?? 0;
    const next = flux[i + 1] ?? 0;

    if (current > prev && current > next && current > 0) {
      const localWindowStart = Math.max(0, i - samplesPerWindow * 2);
      let localSum = 0;
      let localCount = 0;
      for (let j = localWindowStart; j < i; j++) {
        localSum += flux[j] ?? 0;
        localCount++;
      }
      const localMean = localCount > 0 ? localSum / localCount : 0;
      const threshold = localMean * ONSET_THRESHOLD_FACTOR;

      if (current > threshold) {
        const tooClose = peaks.some(
          (p) => Math.abs(p.index - i) < minIntervalSamples,
        );
        if (!tooClose) {
          peaks.push({ index: i, energy: current });
        }
      }
    }
  }

  return peaks;
}

function bpmFromIntervals(intervals: number[]): { bpm: number; confidence: number } {
  if (intervals.length < 2) {
    return { bpm: 0, confidence: 0 };
  }

  const histogram = new Map<number, number>();
  const binSize = 2;

  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      const diff = Math.abs(intervals[i]! - intervals[j]!);
      if (diff > 0) {
        const bpm = Math.round(60 / diff);
        if (bpm >= MIN_BPM && bpm <= MAX_BPM) {
          const bin = Math.round(bpm / binSize) * binSize;
          histogram.set(bin, (histogram.get(bin) ?? 0) + 1);
        }
      }
    }
  }

  let bestBpm = 0;
  let bestCount = 0;
  for (const [bpm, count] of histogram) {
    if (count > bestCount) {
      bestCount = count;
      bestBpm = bpm;
    }
  }

  if (bestBpm === 0) {
    return { bpm: 0, confidence: 0 };
  }

  const totalPairs = (intervals.length * (intervals.length - 1)) / 2;
  const confidence = totalPairs > 0 ? Math.min(1, bestCount / totalPairs) : 0;

  return { bpm: bestBpm, confidence };
}

function clusterBeats(
  onsetTimes: number[],
  bpm: number,
  duration: number,
): BeatInfo[] {
  if (bpm <= 0 || onsetTimes.length === 0) {
    return [];
  }

  const beatInterval = 60 / bpm;
  const firstBeat = onsetTimes[0]!;
  const gridBeats: BeatInfo[] = [];

  for (let t = firstBeat; t < duration; t += beatInterval) {
    let bestMatch: OnsetPeak | null = null;
    let bestDist = Infinity;

    for (const time of onsetTimes) {
      const dist = Math.abs(time - t);
      if (dist < bestDist && dist < beatInterval * BEAT_CLUSTER_TOLERANCE) {
        bestDist = dist;
        bestMatch = { index: Math.round(time * SAMPLES_PER_SECOND), energy: 1 };
      }
    }

    gridBeats.push({
      time: t,
      strength: bestMatch ? 1 - bestDist / (beatInterval * 0.5) : 0.3,
      isDownbeat: false,
    });
  }

  const measureLength = Math.round(bpm / 60 * 4);
  for (let i = 0; i < gridBeats.length; i++) {
    if (i % measureLength === 0) {
      gridBeats[i]!.isDownbeat = true;
    }
  }

  return gridBeats;
}

function findBestBeatOffset(
  beats: BeatInfo[],
  bpm: number,
): number {
  if (beats.length < 2 || bpm <= 0) {
    return 0;
  }

  const beatInterval = 60 / bpm;
  let bestOffset = 0;
  let bestScore = -Infinity;

  for (let offset = 0; offset < beatInterval; offset += beatInterval / 20) {
    let score = 0;
    for (const beat of beats) {
      const phase = ((beat.time + offset) % beatInterval) / beatInterval;
      const distFromGrid = Math.min(phase, 1 - phase);
      score += beat.strength * (1 - distFromGrid * 2);
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = offset;
    }
  }

  return bestOffset;
}

export async function detectBeats(
  mediaId: string,
  blobUrl: string,
  options?: {
    windowMs?: number;
    onProgress?: (progress: number) => void;
  },
): Promise<BeatDetectionResult | null> {
  const windowMs = options?.windowMs ?? 10;

  try {
    options?.onProgress?.(0.05);

    const waveform: CachedWaveform | null = await waveformCache.getWaveform(mediaId, blobUrl);
    if (!waveform?.peaks?.length) {
      logger.warn('[BeatDetection] No waveform data available');
      return null;
    }

    options?.onProgress?.(0.2);

    const windowSize = Math.max(1, Math.round((windowMs / 1000) * SAMPLES_PER_SECOND));
    const flux = computeSpectralFlux(waveform.peaks, windowSize);
    const onsetPeaks = detectOnsetPeaks(flux, SAMPLES_PER_SECOND, windowMs);

    options?.onProgress?.(0.4);

    if (onsetPeaks.length < 4) {
      logger.warn('[BeatDetection] Not enough onsets detected');
      return null;
    }

    const onsetTimes = onsetPeaks.map((p) => p.index / SAMPLES_PER_SECOND);
    const intervals: number[] = [];

    for (let i = 0; i < onsetTimes.length; i++) {
      for (let j = i + 1; j < Math.min(i + 8, onsetTimes.length); j++) {
        const interval = onsetTimes[j]! - onsetTimes[i]!;
        if (interval > 0.1 && interval < 1.5) {
          intervals.push(interval);
        }
      }
    }

    options?.onProgress?.(0.6);

    const { bpm, confidence } = bpmFromIntervals(intervals);

    if (bpm <= 0 || confidence < 0.1) {
      logger.warn('[BeatDetection] Could not determine BPM');
      return null;
    }

    const beatOffset = findBestBeatOffset(
      onsetTimes.map((t, i) => ({
        time: t,
        strength: onsetPeaks[i]?.energy ?? 0.5,
        isDownbeat: false,
      })),
      bpm,
    );

    const beats = clusterBeats(onsetTimes, bpm, waveform.duration);
    for (const beat of beats) {
      beat.time += beatOffset;
    }

    options?.onProgress?.(0.8);

    const downbeats = beats.filter((b) => b.isDownbeat).map((b) => b.time);
    const averageBeatStrength = beats.length > 0
      ? beats.reduce((sum, b) => sum + b.strength, 0) / beats.length
      : 0;

    options?.onProgress?.(1);

    return {
      bpm,
      confidence,
      beats,
      downbeats,
      averageBeatStrength,
      duration: waveform.duration,
    };
  } catch (error) {
    logger.error('[BeatDetection] Failed:', error);
    return null;
  }
}

export function getBeatsInRange(
  result: BeatDetectionResult,
  startTime: number,
  endTime: number,
): BeatInfo[] {
  return result.beats.filter(
    (beat) => beat.time >= startTime && beat.time <= endTime,
  );
}

export function getStrongestBeatNear(
  result: BeatDetectionResult,
  targetTime: number,
  toleranceSeconds = 0.15,
): BeatInfo | null {
  let best: BeatInfo | null = null;
  let bestDist = Infinity;

  for (const beat of result.beats) {
    const dist = Math.abs(beat.time - targetTime);
    if (dist < toleranceSeconds && dist < bestDist) {
      bestDist = dist;
      best = beat;
    }
  }

  return best;
}

export function getNextBeat(
  result: BeatDetectionResult,
  afterTime: number,
): BeatInfo | null {
  for (const beat of result.beats) {
    if (beat.time > afterTime + 0.001) {
      return beat;
    }
  }
  return null;
}

export function getPreviousBeat(
  result: BeatDetectionResult,
  beforeTime: number,
): BeatInfo | null {
  for (let i = result.beats.length - 1; i >= 0; i--) {
    const beat = result.beats[i]!;
    if (beat.time < beforeTime - 0.001) {
      return beat;
    }
  }
  return null;
}
