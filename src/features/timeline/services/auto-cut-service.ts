/**
 * Auto Cut Service
 * Analyzes audio peaks from the waveform cache to detect silence regions.
 * Reuses the existing waveform infrastructure (mediabunny-based) instead of
 * trying to decode audio directly — which fails for video files (MP4/MOV).
 */

export interface SilenceRegion {
  startSeconds: number;
  endSeconds: number;
}

export interface AutoCutOptions {
  /** Silence threshold in dB (e.g. -40). Below this = silence. */
  thresholdDb: number;
  /** Minimum silence duration in milliseconds to consider a cut. */
  minSilenceDurationMs: number;
  /** Padding in milliseconds to keep at edges of each cut. */
  paddingMs: number;
}

/** Convert dB to linear amplitude (0..1) */
function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Detect silence regions from waveform peak data.
 * Peaks are already mono amplitude values (0..1) at a known sample rate.
 */
export function findSilenceRegions(
  peaks: Float32Array,
  sampleRate: number,
  options: AutoCutOptions
): SilenceRegion[] {
  const threshold = dbToLinear(options.thresholdDb);
  const minSilenceSamples = (options.minSilenceDurationMs / 1000) * sampleRate;
  const paddingSamples = (options.paddingMs / 1000) * sampleRate;

  const regions: SilenceRegion[] = [];
  let silenceStart: number | null = null;

  for (let i = 0; i <= peaks.length; i++) {
    const isSilent = i < peaks.length && (peaks[i] ?? 0) < threshold;

    if (isSilent && silenceStart === null) {
      silenceStart = i;
    } else if (!isSilent && silenceStart !== null) {
      const silenceEnd = i;
      const duration = silenceEnd - silenceStart;

      if (duration >= minSilenceSamples) {
        const paddedStart = silenceStart + paddingSamples;
        const paddedEnd = silenceEnd - paddingSamples;

        if (paddedEnd > paddedStart) {
          regions.push({
            startSeconds: paddedStart / sampleRate,
            endSeconds: paddedEnd / sampleRate,
          });
        }
      }
      silenceStart = null;
    }
  }

  return regions;
}
