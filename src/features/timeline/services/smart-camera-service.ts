import type { SubjectFocusPoint } from './tiktok-auto-edit-service';

/**
 * Smart Camera Service — Face-Following Zooms
 *
 * Analyzes face positions across a clip's duration to generate intelligent
 * camera paths that follow the subject, replacing random Ken Burns rotation.
 */

export interface FaceTrajectory {
  /** Average face center position (normalized 0-1) */
  avgX: number;
  avgY: number;
  /** Face movement range */
  rangeX: number;
  rangeY: number;
  /** Whether the face is mostly stationary */
  isStationary: boolean;
  /** Detected trajectory pattern */
  pattern: 'stationary' | 'drift-left' | 'drift-right' | 'drift-up' | 'drift-down' | 'dynamic';
  /** Confidence in the trajectory (0-1) */
  confidence: number;
}

export interface SmartCameraPath {
  name: string;
  zoomScale: number;
  panX: number;
  panY: number;
  easing: 'ease-out' | 'ease-in-out';
  hasPeak: boolean;
  peakRatio: number;
}

export interface SmartCameraOptions {
  /** Whether to use aggressive zoom intensities */
  aggressive?: boolean;
  /** Canvas width for coordinate calculations */
  canvasWidth?: number;
  /** Canvas height for coordinate calculations */
  canvasHeight?: number;
}

/**
 * Analyzes face positions sampled across a clip to determine movement trajectory.
 * Uses the existing SubjectFocusPoint data from face detection.
 */
export function analyzeFaceTrajectory(
  faceSamples: SubjectFocusPoint[],
): FaceTrajectory | null {
  if (faceSamples.length < 2) {
    return null;
  }

  const xs = faceSamples.map((s) => s.x);
  const ys = faceSamples.map((s) => s.y);

  const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;

  const rangeX = Math.max(...xs) - Math.min(...xs);
  const rangeY = Math.max(...ys) - Math.min(...ys);

  // Classify pattern based on movement range
  const MOVEMENT_THRESHOLD = 0.08; // 8% of frame
  const isStationary = rangeX < MOVEMENT_THRESHOLD && rangeY < MOVEMENT_THRESHOLD;

  let pattern: FaceTrajectory['pattern'] = 'stationary';
  if (!isStationary) {
    if (rangeX > rangeY * 1.5) {
      // Predominantly horizontal
      const trendX = xs[xs.length - 1]! - xs[0]!;
      pattern = trendX > 0 ? 'drift-right' : 'drift-left';
    } else if (rangeY > rangeX * 1.5) {
      // Predominantly vertical
      const trendY = ys[ys.length - 1]! - ys[0]!;
      pattern = trendY > 0 ? 'drift-down' : 'drift-up';
    } else {
      pattern = 'dynamic';
    }
  }

  const confidence = Math.min(
    1,
    faceSamples.reduce((sum, s) => sum + s.confidence, 0) / faceSamples.length,
  );

  return {
    avgX,
    avgY,
    rangeX,
    rangeY,
    isStationary,
    pattern,
    confidence,
  };
}

/**
 * Generates a smart camera path based on face trajectory analysis.
 * Returns a path that guides the zoom toward the subject's position.
 */
export function generateSmartCameraPath(
  trajectory: FaceTrajectory,
  index: number,
  options: SmartCameraOptions = {},
): SmartCameraPath {
  const { aggressive = false } = options;

  // Base zoom intensity (subtle for stationary, more dynamic for moving subjects)
  const baseZoom = trajectory.isStationary ? 1.06 : 1.10;
  const aggrBoost = aggressive ? 1.12 : 1.0;
  const zoomScale = baseZoom * aggrBoost;

  // Calculate pan direction toward the face's average position
  // Face at center (0.5, 0.5) = no pan; face at edge = pan toward it
  const panBiasX = (trajectory.avgX - 0.5) * 2; // -1 to 1
  const panBiasY = (trajectory.avgY - 0.5) * 2; // -1 to 1

  // Combine trajectory pattern with face position for the final pan
  let panX = 0;
  let panY = 0;

  switch (trajectory.pattern) {
    case 'stationary':
      // Slow push toward the face position
      panX = panBiasX * 0.6;
      panY = panBiasY * 0.4;
      break;
    case 'drift-left':
      // Follow the drift direction
      panX = -0.7;
      panY = panBiasY * 0.3;
      break;
    case 'drift-right':
      panX = 0.7;
      panY = panBiasY * 0.3;
      break;
    case 'drift-up':
      panX = panBiasX * 0.3;
      panY = -0.6;
      break;
    case 'drift-down':
      panX = panBiasX * 0.3;
      panY = 0.6;
      break;
    case 'dynamic':
      // Subtle zoom with minimal pan for unpredictable movement
      panX = panBiasX * 0.3;
      panY = panBiasY * 0.2;
      break;
  }

  // Rotate through path styles: push, follow, settle
  const pathStyles = [
    { name: 'smart-push', easing: 'ease-in-out' as const, hasPeak: false, peakRatio: 0 },
    { name: 'smart-follow', easing: 'ease-out' as const, hasPeak: false, peakRatio: 0 },
    { name: 'smart-settle', easing: 'ease-out' as const, hasPeak: true, peakRatio: 0.25 },
  ];
  const style = pathStyles[index % pathStyles.length]!;

  return {
    name: style.name,
    zoomScale,
    panX,
    panY,
    easing: style.easing,
    hasPeak: style.hasPeak,
    peakRatio: style.peakRatio,
  };
}

/**
 * Generates smart camera paths for a sequence of clips based on their face trajectories.
 * Ensures no two consecutive clips use the same path style.
 */
export function generateSmartCameraPaths(
  trajectories: Array<FaceTrajectory | null>,
  options: SmartCameraOptions = {},
): SmartCameraPath[] {
  return trajectories.map((trajectory, index) => {
    if (!trajectory) {
      // Fallback: neutral push when no face detected
      return {
        name: 'smart-fallback',
        zoomScale: 1.05 * (options.aggressive ? 1.12 : 1.0),
        panX: 0,
        panY: 0,
        easing: 'ease-in-out' as const,
        hasPeak: false,
        peakRatio: 0,
      };
    }

    return generateSmartCameraPath(trajectory, index, options);
  });
}

/**
 * Converts a SmartCameraPath to the motion path format used by the pipeline.
 * This allows seamless integration with the existing zoom keyframe system.
 */
export function toMotionPathParams(
  smartPath: SmartCameraPath,
): {
  zoomScale: number;
  panX: number;
  panY: number;
  easing: 'ease-out' | 'ease-in-out';
  hasPeak: boolean;
  peakRatio: number;
} {
  return {
    zoomScale: smartPath.zoomScale,
    panX: smartPath.panX,
    panY: smartPath.panY,
    easing: smartPath.easing,
    hasPeak: smartPath.hasPeak,
    peakRatio: smartPath.peakRatio,
  };
}
