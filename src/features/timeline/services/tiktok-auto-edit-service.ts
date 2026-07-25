import type { TextItem } from '@/types/timeline';
import type { TransformProperties } from '@/types/transform';
import { ANALYSIS_HEIGHT, ANALYSIS_WIDTH, OpticalFlowAnalyzer } from '@/infrastructure/analysis';
import { detectFacesWithMediaPipe } from './face-detection-service';

export interface TimeRange {
  startSeconds: number;
  endSeconds: number;
}

export interface AudioActivityWindow extends TimeRange {
  rmsDb: number;
  peakDb: number;
}

export interface MotionActivityWindow extends TimeRange {
  motion: number;
}

export interface CombinedActivityWindow extends AudioActivityWindow {
  motion?: number;
}

export interface LowActivityDetectionOptions {
  minDurationMs: number;
  audioThresholdDb: number;
  motionThreshold: number;
}

export interface SubjectFocusPoint {
  x: number;
  y: number;
  confidence: number;
}

export interface NormalizedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FacecamCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface FacecamDetectionResult {
  region: NormalizedRegion;
  corner: FacecamCorner;
  confidence: number;
}

interface FaceDetection {
  boundingBox: Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>;
}

interface FaceDetectorLike {
  detect(source: ImageBitmapSource): Promise<FaceDetection[]>;
}

interface FaceDetectorConstructor {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): FaceDetectorLike;
}

interface FaceObservation extends NormalizedRegion {
  weight: number;
}

interface OverlayCandidateScore {
  corner: FacecamCorner;
  region: NormalizedRegion;
  score: number;
}

const FACECAM_CORNERS: FacecamCorner[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

const FACECAM_CORNER_SCAN_REGION_SIZE = 0.42;

const FACECAM_OVERLAY_REGION_PRESETS: ReadonlyArray<Pick<NormalizedRegion, 'width' | 'height'>> = [
  { width: 0.18, height: 0.18 },
  { width: 0.24, height: 0.18 },
  { width: 0.28, height: 0.21 },
  { width: 0.32, height: 0.24 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: keyof HTMLMediaElementEventMap): Promise<void> {
  return new Promise((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(video.error ?? new Error(`Video event failed: ${eventName}`));
    };
    const cleanup = () => {
      video.removeEventListener(eventName, onReady);
      video.removeEventListener('error', onError);
    };

    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

async function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  const clampedTime = clamp(time, 0, Math.max(0, video.duration - 0.05));
  if (Math.abs(video.currentTime - clampedTime) < 0.01) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(video.error ?? new Error('Failed to seek video'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = clampedTime;
  });
}

async function createReadyVideo(blobUrl: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.src = blobUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  await waitForVideoEvent(video, 'loadedmetadata');
  return video;
}

function destroyVideo(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
}

function createAnalysisCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function getCanvasContext(
  canvas: OffscreenCanvas | HTMLCanvasElement
): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  const context = canvas.getContext('2d') as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null;
  if (!context) {
    throw new Error('Failed to create analysis canvas context');
  }
  return context;
}

function linearToDb(linear: number): number {
  return linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

function getRegionCenter(region: NormalizedRegion): { x: number; y: number } {
  return {
    x: region.x + region.width / 2,
    y: region.y + region.height / 2,
  };
}

function getFacecamCorner(region: NormalizedRegion): FacecamCorner | null {
  const center = getRegionCenter(region);
  const horizontal = center.x <= 0.38 ? 'left' : center.x >= 0.62 ? 'right' : null;
  const vertical = center.y <= 0.38 ? 'top' : center.y >= 0.62 ? 'bottom' : null;

  if (!horizontal || !vertical) {
    return null;
  }

  return `${vertical}-${horizontal}` as FacecamCorner;
}

function buildCornerRegion(
  corner: FacecamCorner,
  width: number,
  height: number,
): NormalizedRegion {
  const clampedWidth = clamp(width, 0.08, 0.5);
  const clampedHeight = clamp(height, 0.08, 0.5);

  return {
    x: corner.endsWith('left') ? 0 : 1 - clampedWidth,
    y: corner.startsWith('top') ? 0 : 1 - clampedHeight,
    width: clampedWidth,
    height: clampedHeight,
  };
}

function buildCornerZoomRegions(): NormalizedRegion[] {
  return FACECAM_CORNERS.map((corner) =>
    buildCornerRegion(corner, FACECAM_CORNER_SCAN_REGION_SIZE, FACECAM_CORNER_SCAN_REGION_SIZE)
  );
}

function buildOverlayCandidates(): OverlayCandidateScore[] {
  return FACECAM_CORNERS.flatMap((corner) =>
    FACECAM_OVERLAY_REGION_PRESETS.map(({ width, height }) => ({
      corner,
      region: buildCornerRegion(corner, width, height),
      score: 0,
    }))
  );
}

function buildLumaPlane(imageData: ImageData): Float32Array {
  const luma = new Float32Array(imageData.width * imageData.height);
  for (let index = 0; index < luma.length; index++) {
    const pixelOffset = index * 4;
    const red = imageData.data[pixelOffset] ?? 0;
    const green = imageData.data[pixelOffset + 1] ?? 0;
    const blue = imageData.data[pixelOffset + 2] ?? 0;
    luma[index] = (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
  }
  return luma;
}

function getLuma(luma: Float32Array, width: number, x: number, y: number): number {
  return luma[y * width + x] ?? 0;
}

function scoreOverlayCandidate(
  luma: Float32Array,
  width: number,
  height: number,
  candidate: OverlayCandidateScore,
): number {
  const x0 = clamp(Math.round(candidate.region.x * width), 0, Math.max(0, width - 2));
  const y0 = clamp(Math.round(candidate.region.y * height), 0, Math.max(0, height - 2));
  const x1 = clamp(Math.round((candidate.region.x + candidate.region.width) * width), x0 + 1, width - 1);
  const y1 = clamp(Math.round((candidate.region.y + candidate.region.height) * height), y0 + 1, height - 1);

  const verticalInsideX = candidate.corner.endsWith('left') ? x1 - 1 : x0;
  const verticalOutsideX = candidate.corner.endsWith('left') ? Math.min(width - 1, x1 + 1) : Math.max(0, x0 - 1);
  const horizontalInsideY = candidate.corner.startsWith('top') ? y1 - 1 : y0;
  const horizontalOutsideY = candidate.corner.startsWith('top') ? Math.min(height - 1, y1 + 1) : Math.max(0, y0 - 1);

  const verticalMargin = Math.max(1, Math.round((y1 - y0) * 0.12));
  const horizontalMargin = Math.max(1, Math.round((x1 - x0) * 0.12));
  const verticalStep = Math.max(1, Math.round((y1 - y0) / 22));
  const horizontalStep = Math.max(1, Math.round((x1 - x0) / 22));

  let verticalScore = 0;
  let verticalSamples = 0;
  for (let y = y0 + verticalMargin; y <= y1 - verticalMargin; y += verticalStep) {
    verticalScore += Math.abs(getLuma(luma, width, verticalInsideX, y) - getLuma(luma, width, verticalOutsideX, y));
    verticalSamples += 1;
  }

  let horizontalScore = 0;
  let horizontalSamples = 0;
  for (let x = x0 + horizontalMargin; x <= x1 - horizontalMargin; x += horizontalStep) {
    horizontalScore += Math.abs(getLuma(luma, width, x, horizontalInsideY) - getLuma(luma, width, x, horizontalOutsideY));
    horizontalSamples += 1;
  }

  if (verticalSamples === 0 || horizontalSamples === 0) {
    return 0;
  }

  const verticalAverage = verticalScore / verticalSamples;
  const horizontalAverage = horizontalScore / horizontalSamples;
  return Math.min(verticalAverage, horizontalAverage) * 0.72 + ((verticalAverage + horizontalAverage) / 2) * 0.28;
}

export function detectGamingFacecamRegion(
  observations: readonly NormalizedRegion[],
): FacecamDetectionResult | null {
  if (observations.length < 3) {
    return null;
  }

  const validObservations = observations.filter((observation) => {
    const area = observation.width * observation.height;
    return area >= 0.0025 && area <= 0.16;
  });

  if (validObservations.length < 3) {
    return null;
  }

  const buckets = new Map<FacecamCorner, FaceObservation[]>();
  for (const observation of validObservations) {
    const corner = getFacecamCorner(observation);
    if (!corner) {
      continue;
    }

    const area = observation.width * observation.height;
    const bucket = buckets.get(corner) ?? [];
    bucket.push({
      ...observation,
      weight: Math.max(0.01, area),
    });
    buckets.set(corner, bucket);
  }

  const rankedBuckets = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length);
  const dominant = rankedBuckets[0];
  if (!dominant) {
    return null;
  }

  const [corner, cornerObservations] = dominant;
  const coverage = cornerObservations.length / validObservations.length;
  if (cornerObservations.length < 3 || coverage < 0.42) {
    return null;
  }

  const aggregate = cornerObservations.reduce(
    (accumulator, observation) => ({
      x: accumulator.x + observation.x * observation.weight,
      y: accumulator.y + observation.y * observation.weight,
      width: accumulator.width + observation.width * observation.weight,
      height: accumulator.height + observation.height * observation.weight,
      weight: accumulator.weight + observation.weight,
    }),
    { x: 0, y: 0, width: 0, height: 0, weight: 0 },
  );

  const averagedRegion: NormalizedRegion = {
    x: clamp(aggregate.x / aggregate.weight, 0, 1),
    y: clamp(aggregate.y / aggregate.weight, 0, 1),
    width: clamp(aggregate.width / aggregate.weight, 0.04, 0.5),
    height: clamp(aggregate.height / aggregate.weight, 0.04, 0.5),
  };

  const averagedCenter = getRegionCenter(averagedRegion);
  const avgCenterDrift = cornerObservations.reduce((accumulator, observation) => {
    const center = getRegionCenter(observation);
    return accumulator
      + Math.abs(center.x - averagedCenter.x)
      + Math.abs(center.y - averagedCenter.y);
  }, 0) / cornerObservations.length;

  if (avgCenterDrift > 0.16) {
    return null;
  }

  return {
    region: averagedRegion,
    corner,
    confidence: clamp(coverage * (1 - avgCenterDrift * 1.1), 0.35, 0.96),
  };
}

export function computeGamingClipFocusPoint(params: {
  facecam: FacecamDetectionResult;
  gameplayFocusX?: number;
  gameplayFocusY?: number;
}): SubjectFocusPoint {
  const { facecam, gameplayFocusX = 0.5, gameplayFocusY = 0.48 } = params;
  const { region, corner } = facecam;

  const facecamAnchorX =
    corner.endsWith('left')
      ? region.x + region.width
      : region.x;
  const facecamAnchorY =
    corner.startsWith('top')
      ? region.y + region.height
      : region.y;

  const gameplayAnchorX =
    corner.endsWith('left')
      ? Math.max(gameplayFocusX, 0.58)
      : Math.min(gameplayFocusX, 0.42);
  const gameplayAnchorY =
    corner.startsWith('top')
      ? Math.max(gameplayFocusY, 0.54)
      : Math.min(gameplayFocusY, 0.42);

  return {
    x: clamp(gameplayAnchorX * 0.76 + facecamAnchorX * 0.24, 0.18, 0.82),
    y: clamp(gameplayAnchorY * 0.82 + facecamAnchorY * 0.18, 0.18, 0.82),
    confidence: clamp(0.5 + facecam.confidence * 0.35, 0.5, 0.92),
  };
}

export function analyzeAudioActivityWindows(
  peaks: Float32Array,
  sampleRate: number,
  windowMs: number,
  range?: TimeRange,
): AudioActivityWindow[] {
  if (peaks.length === 0 || sampleRate <= 0) {
    return [];
  }

  const samplesPerWindow = Math.max(1, Math.round((windowMs / 1000) * sampleRate));
  const windows: AudioActivityWindow[] = [];

  for (let start = 0; start < peaks.length; start += samplesPerWindow) {
    const end = Math.min(peaks.length, start + samplesPerWindow);
    const startSeconds = start / sampleRate;
    const endSeconds = end / sampleRate;

    if (range && (endSeconds <= range.startSeconds || startSeconds >= range.endSeconds)) {
      continue;
    }

    let sumSquares = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const value = peaks[i] ?? 0;
      sumSquares += value * value;
      if (value > peak) {
        peak = value;
      }
    }

    const count = Math.max(1, end - start);
    const rms = Math.sqrt(sumSquares / count);
    windows.push({
      startSeconds,
      endSeconds,
      rmsDb: linearToDb(rms),
      peakDb: linearToDb(peak),
    });
  }

  return windows;
}

export function mergeTimeRanges(ranges: readonly TimeRange[], maxGapSeconds = 0.08): TimeRange[] {
  if (ranges.length === 0) {
    return [];
  }

  const ordered = [...ranges]
    .filter((range) => range.endSeconds > range.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);

  if (ordered.length === 0) {
    return [];
  }

  const merged: TimeRange[] = [{ ...ordered[0]! }];

  for (let index = 1; index < ordered.length; index++) {
    const current = ordered[index]!;
    const last = merged[merged.length - 1]!;
    if (current.startSeconds <= last.endSeconds + maxGapSeconds) {
      last.endSeconds = Math.max(last.endSeconds, current.endSeconds);
      continue;
    }
    merged.push({ ...current });
  }

  return merged;
}

export function combineActivityWindows(
  audioWindows: readonly AudioActivityWindow[],
  motionWindows: readonly MotionActivityWindow[],
): CombinedActivityWindow[] {
  if (audioWindows.length === 0) {
    return [];
  }

  return audioWindows.map((audioWindow, index) => ({
    ...audioWindow,
    motion: motionWindows[index]?.motion,
  }));
}

export function findLowActivityRegionsFromWindows(
  windows: readonly CombinedActivityWindow[],
  options: LowActivityDetectionOptions,
): TimeRange[] {
  if (windows.length === 0) {
    return [];
  }

  const minDurationSeconds = options.minDurationMs / 1000;
  const regions: TimeRange[] = [];
  let activeRegionStart: number | null = null;
  let activeRegionEnd = 0;

  for (const window of windows) {
    const isLowActivity =
      window.motion !== undefined
      && window.motion <= options.motionThreshold
      && window.rmsDb <= options.audioThresholdDb;

    if (isLowActivity) {
      if (activeRegionStart === null) {
        activeRegionStart = window.startSeconds;
      }
      activeRegionEnd = window.endSeconds;
      continue;
    }

    if (activeRegionStart !== null && activeRegionEnd - activeRegionStart >= minDurationSeconds) {
      regions.push({
        startSeconds: activeRegionStart,
        endSeconds: activeRegionEnd,
      });
    }

    activeRegionStart = null;
    activeRegionEnd = 0;
  }

  if (activeRegionStart !== null && activeRegionEnd - activeRegionStart >= minDurationSeconds) {
    regions.push({
      startSeconds: activeRegionStart,
      endSeconds: activeRegionEnd,
    });
  }

  return mergeTimeRanges(regions);
}

export function computeTikTokCropTransform(params: {
  sourceWidth: number;
  sourceHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  focusX?: number;
  focusY?: number;
  targetFocusY?: number;
}): TransformProperties {
  const {
    sourceWidth,
    sourceHeight,
    canvasWidth,
    canvasHeight,
    focusX = 0.5,
    focusY = 0.45,
    targetFocusY = 0.42,
  } = params;

  const safeSourceWidth = Math.max(1, sourceWidth);
  const safeSourceHeight = Math.max(1, sourceHeight);
  const scale = Math.max(canvasWidth / safeSourceWidth, canvasHeight / safeSourceHeight);
  const width = Math.round(safeSourceWidth * scale);
  const height = Math.round(safeSourceHeight * scale);

  const maxXShift = Math.max(0, (width - canvasWidth) / 2);
  const maxYShift = Math.max(0, (height - canvasHeight) / 2);
  const desiredX = (0.5 - clamp(focusX, 0, 1)) * width;
  const desiredY =
    canvasHeight * clamp(targetFocusY, 0, 1)
    - canvasHeight / 2
    + height / 2
    - clamp(focusY, 0, 1) * height;

  return {
    x: Math.round(clamp(desiredX, -maxXShift, maxXShift)),
    y: Math.round(clamp(desiredY, -maxYShift, maxYShift)),
    width,
    height,
    rotation: 0,
  };
}

export function buildTikTokCaptionStyle(
  canvasWidth: number,
  canvasHeight: number,
  options?: {
    punchier?: boolean;
  },
): Pick<
  TextItem,
  | 'fontSize'
  | 'fontFamily'
  | 'fontWeight'
  | 'fontStyle'
  | 'color'
  | 'backgroundColor'
  | 'textAlign'
  | 'verticalAlign'
  | 'lineHeight'
  | 'letterSpacing'
  | 'textShadow'
  | 'stroke'
  | 'transform'
> {
  const punchier = options?.punchier ?? false;

  return {
    fontSize: Math.max(48, Math.round(canvasHeight * (punchier ? 0.06 : 0.052))),
    fontFamily: 'Poppins',
    fontWeight: 'bold',
    fontStyle: 'normal',
    color: punchier ? '#FFD700' : '#FFFFFF',
    backgroundColor: 'transparent',
    textAlign: 'center',
    verticalAlign: 'middle',
    lineHeight: punchier ? 0.95 : 1.0,
    letterSpacing: punchier ? 1.2 : 0.6,
    textShadow: {
      offsetX: 0,
      offsetY: punchier ? 6 : 4,
      blur: punchier ? 20 : 16,
      color: punchier ? 'rgba(0, 0, 0, 0.9)' : 'rgba(0, 0, 0, 0.7)',
    },
    stroke: {
      width: Math.max(punchier ? 5 : 3, Math.round(canvasHeight * (punchier ? 0.004 : 0.003))),
      color: punchier ? 'rgba(0, 0, 0, 1)' : 'rgba(0, 0, 0, 0.98)',
    },
    transform: {
      x: 0,
      y: Math.round(canvasHeight * (punchier ? 0.38 : 0.35)),
      width: Math.round(canvasWidth * 0.88),
      height: Math.round(canvasHeight * (punchier ? 0.2 : 0.18)),
      rotation: 0,
      opacity: 1,
    },
  };
}

export async function sampleFaceObservations(params: {
  blobUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  durationSeconds: number;
  sampleCount?: number;
  maxDetectedFaces?: number;
  region?: NormalizedRegion;
}): Promise<FaceObservation[]> {
  const video = await createReadyVideo(params.blobUrl);
  const sampleCount = Math.max(1, params.sampleCount ?? 5);
  const sampleRegion = params.region ?? { x: 0, y: 0, width: 1, height: 1 };
  const regionSourceWidth = Math.max(1, Math.round(params.sourceWidth * sampleRegion.width));
  const regionSourceHeight = Math.max(1, Math.round(params.sourceHeight * sampleRegion.height));
  const canvasWidth = Math.min(640, Math.max(160, regionSourceWidth));
  const canvasHeight = Math.max(90, Math.round((canvasWidth / Math.max(1, regionSourceWidth)) * regionSourceHeight));
  const canvas = createAnalysisCanvas(canvasWidth, canvasHeight);
  const context = getCanvasContext(canvas);
  const detections: FaceObservation[] = [];

  try {
    for (let index = 0; index < sampleCount; index++) {
      const sampleTime =
        params.durationSeconds <= 0.2
          ? 0
          : (params.durationSeconds * (index + 1)) / (sampleCount + 1);
      await seekVideo(video, sampleTime);
      context.drawImage(
        video,
        sampleRegion.x * params.sourceWidth,
        sampleRegion.y * params.sourceHeight,
        regionSourceWidth,
        regionSourceHeight,
        0,
        0,
        canvasWidth,
        canvasHeight,
      );

      // Try MediaPipe first, then native FaceDetector
      const maxFaces = Math.max(1, params.maxDetectedFaces ?? 2);
      let facesFound = false;

      try {
        const mpFaces = await detectFacesWithMediaPipe(canvas as HTMLCanvasElement);
        const sorted = mpFaces
          .sort((a, b) => b.width * b.height - a.width * a.height)
          .slice(0, maxFaces);

        for (const face of sorted) {
          const normalizedWidth = face.width * sampleRegion.width;
          const normalizedHeight = face.height * sampleRegion.height;
          detections.push({
            x: sampleRegion.x + face.xCenter * sampleRegion.width,
            y: sampleRegion.y + face.yCenter * sampleRegion.height,
            width: normalizedWidth,
            height: normalizedHeight,
            weight: Math.max(0.01, normalizedWidth * normalizedHeight),
          });
          facesFound = true;
        }
      } catch {
        // MediaPipe not available, try native
      }

      if (!facesFound) {
        const FaceDetectorCtor = (globalThis as unknown as { FaceDetector?: FaceDetectorConstructor }).FaceDetector;
        if (FaceDetectorCtor) {
          try {
            const detector = new FaceDetectorCtor({
              fastMode: true,
              maxDetectedFaces: maxFaces,
            });
            const bitmap = await createImageBitmap(canvas as CanvasImageSource);
            try {
              const faces = await detector.detect(bitmap);
              for (const face of faces
                .map((entry) => entry.boundingBox)
                .sort((a, b) => b.width * b.height - a.width * a.height)
                .slice(0, maxFaces)) {
                const normalizedWidth = (face.width / canvasWidth) * sampleRegion.width;
                const normalizedHeight = (face.height / canvasHeight) * sampleRegion.height;
                detections.push({
                  x: sampleRegion.x + (face.x / canvasWidth) * sampleRegion.width,
                  y: sampleRegion.y + (face.y / canvasHeight) * sampleRegion.height,
                  width: normalizedWidth,
                  height: normalizedHeight,
                  weight: Math.max(0.01, normalizedWidth * normalizedHeight),
                });
              }
            } finally {
              bitmap.close();
            }
          } catch {
            // Native FaceDetector also failed
          }
        }
      }
    }
  } finally {
    destroyVideo(video);
  }

  return detections;
}

async function detectGamingOverlayCorner(params: {
  blobUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  durationSeconds: number;
  sampleCount?: number;
}): Promise<FacecamDetectionResult | null> {
  const video = await createReadyVideo(params.blobUrl);
  const sampleCount = Math.max(3, params.sampleCount ?? 5);
  const canvasWidth = Math.min(360, Math.max(180, params.sourceWidth));
  const canvasHeight = Math.max(120, Math.round((canvasWidth / Math.max(1, params.sourceWidth)) * params.sourceHeight));
  const canvas = createAnalysisCanvas(canvasWidth, canvasHeight);
  const context = getCanvasContext(canvas);
  const candidates = buildOverlayCandidates();

  try {
    for (let index = 0; index < sampleCount; index++) {
      const sampleTime =
        params.durationSeconds <= 0.2
          ? 0
          : (params.durationSeconds * (index + 1)) / (sampleCount + 1);
      await seekVideo(video, sampleTime);
      context.drawImage(video, 0, 0, canvasWidth, canvasHeight);
      const imageData = context.getImageData(0, 0, canvasWidth, canvasHeight);
      const luma = buildLumaPlane(imageData);

      for (const candidate of candidates) {
        candidate.score += scoreOverlayCandidate(luma, canvasWidth, canvasHeight, candidate);
      }
    }
  } finally {
    destroyVideo(video);
  }

  for (const candidate of candidates) {
    candidate.score /= sampleCount;
  }

  const ranked = [...candidates].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const second = ranked[1];

  if (!best) {
    return null;
  }

  const ambiguityGap = best.score - (second?.score ?? 0);
  if (best.score < 0.12 || ambiguityGap < 0.018) {
    return null;
  }

  return {
    region: best.region,
    corner: best.corner,
    confidence: clamp(best.score * 2.8 + ambiguityGap * 3.2, 0.35, 0.74),
  };
}

export async function detectPrimarySubjectFocus(params: {
  blobUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  durationSeconds: number;
  sampleCount?: number;
}): Promise<SubjectFocusPoint | null> {
  const sampleCount = Math.max(1, params.sampleCount ?? 5);
  const detections = await sampleFaceObservations({
    ...params,
    sampleCount,
    maxDetectedFaces: 1,
  });

  if (detections.length === 0) {
    return null;
  }

  const weighted = detections.reduce(
    (accumulator, detection) => ({
      x: accumulator.x + (detection.x + detection.width / 2) * detection.weight,
      y: accumulator.y + (detection.y + detection.height / 2) * detection.weight,
      weight: accumulator.weight + detection.weight,
    }),
    { x: 0, y: 0, weight: 0 },
  );

  return {
    x: weighted.x / weighted.weight,
    y: weighted.y / weighted.weight,
    confidence: clamp(detections.length / sampleCount, 0.2, 1),
  };
}

export async function detectGamingFacecamLayout(params: {
  blobUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  durationSeconds: number;
  sampleCount?: number;
}): Promise<FacecamDetectionResult | null> {
  if (params.sourceWidth <= params.sourceHeight) {
    return null;
  }

  const observations = await sampleFaceObservations({
    ...params,
    sampleCount: Math.max(5, params.sampleCount ?? 7),
    maxDetectedFaces: 2,
  });
  const detectedFromFullFrame = detectGamingFacecamRegion(observations);
  if (detectedFromFullFrame) {
    return detectedFromFullFrame;
  }

  const zoomedCornerObservations = await Promise.all(
    buildCornerZoomRegions().map((region) =>
      sampleFaceObservations({
        ...params,
        sampleCount: Math.max(4, Math.floor((params.sampleCount ?? 7) * 0.75)),
        maxDetectedFaces: 1,
        region,
      })
    )
  );
  const boostedDetection = detectGamingFacecamRegion([
    ...observations,
    ...zoomedCornerObservations.flat(),
  ]);
  if (boostedDetection) {
    return boostedDetection;
  }

  return detectGamingOverlayCorner({
    ...params,
    sampleCount: Math.max(4, Math.floor((params.sampleCount ?? 7) * 0.7)),
  });
}

export async function sampleMotionActivity(params: {
  blobUrl: string;
  durationSeconds: number;
  startSeconds?: number;
  endSeconds?: number;
  windowMs?: number;
  maxSamples?: number;
}): Promise<MotionActivityWindow[]> {
  if (!navigator.gpu) {
    return [];
  }

  const analysisStart = Math.max(0, params.startSeconds ?? 0);
  const analysisEnd = Math.max(analysisStart, Math.min(params.durationSeconds, params.endSeconds ?? params.durationSeconds));
  const analysisDuration = analysisEnd - analysisStart;
  if (analysisDuration <= 0.1) {
    return [];
  }

  const maxSamples = Math.max(12, params.maxSamples ?? 180);
  const baseWindowSeconds = Math.max(0.5, (params.windowMs ?? 800) / 1000);
  const windowSeconds = Math.max(baseWindowSeconds, analysisDuration / maxSamples);
  const sampleCount = Math.max(2, Math.ceil(analysisDuration / windowSeconds));

  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    return [];
  }
  const device = await adapter.requestDevice();
  const analyzer = new OpticalFlowAnalyzer(device);
  const video = await createReadyVideo(params.blobUrl);
  const canvas = createAnalysisCanvas(ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  const context = getCanvasContext(canvas);
  const windows: MotionActivityWindow[] = [];

  try {
    for (let index = 0; index < sampleCount; index++) {
      const startSeconds = Math.min(
        analysisEnd,
        analysisStart + index * windowSeconds,
      );
      const endSeconds = Math.min(analysisEnd, startSeconds + windowSeconds);
      await seekVideo(video, startSeconds);
      context.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
      const bitmap = await createImageBitmap(canvas as CanvasImageSource);

      try {
        const result = await analyzer.analyzeFrame(bitmap);
        if (index === 0) {
          continue;
        }
        windows.push({
          startSeconds,
          endSeconds,
          motion: Math.max(result.localMotion, result.totalMotion * 0.55),
        });
      } finally {
        bitmap.close();
      }
    }
  } finally {
    analyzer.destroy();
    device.destroy();
    destroyVideo(video);
  }

  return windows;
}

export type VisualPresetId = 'standard' | 'cinematic' | 'vibrant' | 'moody' | 'noir' | 'vintage';

export interface VisualPresetDefinition {
  id: VisualPresetId;
  name: string;
  description: string;
  effects: Array<{
    gpuEffectType: string;
    params: Record<string, number>;
  }>;
}

export const VISUAL_PRESETS: Record<VisualPresetId, VisualPresetDefinition> = {
  standard: {
    id: 'standard',
    name: 'Standard',
    description: 'Contraste, saturation et netteté légers pour un rendu naturel.',
    effects: [
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.12 } },
      { gpuEffectType: 'gpu-saturation', params: { amount: 1.14 } },
      { gpuEffectType: 'gpu-vibrance', params: { amount: 0.16 } },
      { gpuEffectType: 'gpu-sharpen', params: { amount: 0.65, radius: 1 } },
      { gpuEffectType: 'gpu-vignette', params: { amount: 0.16, size: 0.88, softness: 0.28, roundness: 1.55 } },
    ],
  },
  cinematic: {
    id: 'cinematic',
    name: 'Cinématique',
    description: 'Look film avec température froide, grain et vignette marquée.',
    effects: [
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.18 } },
      { gpuEffectType: 'gpu-saturation', params: { amount: 0.9 } },
      { gpuEffectType: 'gpu-temperature', params: { temperature: -0.1, tint: 0 } },
      { gpuEffectType: 'gpu-vignette', params: { amount: 0.3, size: 0.82, softness: 0.35, roundness: 1.4 } },
      { gpuEffectType: 'gpu-grain', params: { amount: 0.08, size: 0.6, speed: 1 } },
      { gpuEffectType: 'gpu-sharpen', params: { amount: 0.45, radius: 0.8 } },
    ],
  },
  vibrant: {
    id: 'vibrant',
    name: 'Vibrant',
    description: 'Couleurs éclatantes avec saturation et vibrance poussées.',
    effects: [
      { gpuEffectType: 'gpu-saturation', params: { amount: 1.4 } },
      { gpuEffectType: 'gpu-vibrance', params: { amount: 0.35 } },
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.08 } },
      { gpuEffectType: 'gpu-sharpen', params: { amount: 0.5, radius: 0.8 } },
      { gpuEffectType: 'gpu-exposure', params: { exposure: 0.15, offset: 0, gamma: 1.05 } },
    ],
  },
  moody: {
    id: 'moody',
    name: 'Mood',
    description: 'Ambiance sombre avec contraste fort, désaturation et grain.',
    effects: [
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.25 } },
      { gpuEffectType: 'gpu-saturation', params: { amount: 0.7 } },
      { gpuEffectType: 'gpu-temperature', params: { temperature: -0.2, tint: -0.05 } },
      { gpuEffectType: 'gpu-vignette', params: { amount: 0.35, size: 0.78, softness: 0.4, roundness: 1.3 } },
      { gpuEffectType: 'gpu-grain', params: { amount: 0.12, size: 0.7, speed: 1.2 } },
    ],
  },
  noir: {
    id: 'noir',
    name: 'Noir & Blanc',
    description: 'Noir et blanc dramatique avec grain et vignette.',
    effects: [
      { gpuEffectType: 'gpu-grayscale', params: { amount: 1 } },
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.4 } },
      { gpuEffectType: 'gpu-grain', params: { amount: 0.15, size: 0.8, speed: 1 } },
      { gpuEffectType: 'gpu-vignette', params: { amount: 0.4, size: 0.75, softness: 0.45, roundness: 1.2 } },
      { gpuEffectType: 'gpu-sharpen', params: { amount: 0.6, radius: 1 } },
    ],
  },
  vintage: {
    id: 'vintage',
    name: 'Vintage',
    description: 'Look rétro avec sépia, grain et contraste adouci.',
    effects: [
      { gpuEffectType: 'gpu-sepia', params: { amount: 0.3 } },
      { gpuEffectType: 'gpu-contrast', params: { amount: 1.1 } },
      { gpuEffectType: 'gpu-saturation', params: { amount: 0.85 } },
      { gpuEffectType: 'gpu-grain', params: { amount: 0.2, size: 0.9, speed: 0.8 } },
      { gpuEffectType: 'gpu-vignette', params: { amount: 0.25, size: 0.85, softness: 0.3, roundness: 1.5 } },
    ],
  },
};

export function getVisualPreset(presetId: VisualPresetId): VisualPresetDefinition {
  return VISUAL_PRESETS[presetId] ?? VISUAL_PRESETS.standard;
}

export function getVisualPresetEffects(
  presetId: VisualPresetId,
  aggressive = false,
): Array<{ gpuEffectType: string; params: Record<string, number> }> {
  const preset = getVisualPreset(presetId);
  if (!aggressive) return preset.effects;

  return preset.effects.map((effect) => {
    const params = { ...effect.params };
    if ('amount' in params && typeof params.amount === 'number') {
      if (params.amount > 1) {
        params.amount = Math.min(2, params.amount * 1.15);
      } else if (params.amount > 0 && params.amount < 1) {
        params.amount = Math.min(1, params.amount * 1.3);
      }
    }
    return { ...effect, params };
  });
}

export type TransitionSelectionStrategy = 'random' | 'content-aware' | 'beat-synced';

export interface SmartTransitionChoice {
  presentation: string;
  durationFrames: number;
  startFrame: number;
  direction?: string;
}

const TRANSITION_CATEGORIES = {
  soft: ['dissolve', 'lightLeak'],
  medium: ['chromatic', 'radialBlur', 'pixelate'],
  aggressive: ['glitch', 'sparkles'],
};

const DIRECTIONAL_TRANSITIONS = new Set(['lightLeak', 'chromatic']);

const DIRECTIONS = ['from-left', 'from-right', 'from-top', 'from-bottom'];

export function selectTransitionForContext(params: {
  motionIntensity: number;
  beatStrength: number;
  index: number;
  aggressive: boolean;
  fps: number;
}): SmartTransitionChoice {
  const { motionIntensity, beatStrength, index, aggressive, fps } = params;

  let pool: string[];
  if (aggressive) {
    pool = motionIntensity > 0.7
      ? TRANSITION_CATEGORIES.aggressive
      : motionIntensity > 0.3
        ? TRANSITION_CATEGORIES.medium
        : TRANSITION_CATEGORIES.soft;
  } else {
    pool = motionIntensity > 0.5
      ? TRANSITION_CATEGORIES.medium
      : TRANSITION_CATEGORIES.soft;
  }

  if (beatStrength > 0.7) {
    pool = [...pool, ...TRANSITION_CATEGORIES.aggressive];
  }

  const presentation = pool[index % pool.length]!;
  const isDirectional = DIRECTIONAL_TRANSITIONS.has(presentation);
  const direction = isDirectional ? DIRECTIONS[index % DIRECTIONS.length] : undefined;

  const baseDuration = aggressive ? 0.12 : 0.16;
  const beatBoost = beatStrength > 0.5 ? 0.04 : 0;
  const durationFrames = Math.max(4, Math.round((baseDuration + beatBoost) * fps));

  return {
    presentation: presentation as string,
    durationFrames,
    startFrame: 0,
    direction,
  };
}

export function buildSmartTransitionSequence(params: {
  segments: Array<{ startFrame: number; endFrame: number; motionIntensity: number }>;
  beatInfo: { beats: Array<{ time: number; strength: number }>; bpm: number } | null;
  aggressive: boolean;
  fps: number;
}): Array<{ leftIndex: number; rightIndex: number; choice: SmartTransitionChoice }> {
  const { segments, beatInfo, aggressive, fps } = params;
  const transitions: Array<{ leftIndex: number; rightIndex: number; choice: SmartTransitionChoice }> = [];

  for (let i = 0; i < segments.length - 1; i++) {
    const left = segments[i]!;
    const right = segments[i + 1]!;
    const cutPointSeconds = left.endFrame / fps;

    let beatStrength = 0;
    if (beatInfo && beatInfo.beats.length > 0) {
      const nearestBeat = beatInfo.beats.reduce((closest, beat) => {
        const dist = Math.abs(beat.time - cutPointSeconds);
        const closestDist = Math.abs(closest.time - cutPointSeconds);
        return dist < closestDist ? beat : closest;
      });
      beatStrength = nearestBeat.strength;
    }

    const avgMotion = (left.motionIntensity + right.motionIntensity) / 2;

    const choice = selectTransitionForContext({
      motionIntensity: avgMotion,
      beatStrength,
      index: i,
      aggressive,
      fps,
    });

    transitions.push({ leftIndex: i, rightIndex: i + 1, choice });
  }

  return transitions;
}
