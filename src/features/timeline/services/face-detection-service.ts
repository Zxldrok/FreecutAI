/**
 * Face detection service — MediaPipe via @mediapipe/tasks-vision (CDN).
 *
 * Uses the official MediaPipe Tasks API which handles WASM loading properly.
 * Falls back to native FaceDetector API, then to skin-color heuristic.
 */

const VISION_CDN_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';

export interface DetectedFace {
  xCenter: number;
  yCenter: number;
  width: number;
  height: number;
  score: number;
}

interface VisionModule {
  FaceDetector: new (fileset: unknown, options: Record<string, unknown>) => VisionFaceDetector;
  FilesetResolver: {
    forVisionTasks: (wasmPath: string) => Promise<unknown>;
  };
}

interface VisionFaceDetector {
  detectForVideo: (video: HTMLVideoElement | HTMLCanvasElement, timestamp: number) => {
    detections: Array<{
      boundingBox: { originX: number; originY: number; width: number; height: number };
      categories: Array<{ score: number }>;
    }>;
  };
  close: () => void;
}

let cachedDetector: VisionFaceDetector | null = null;
let loadPromise: Promise<VisionFaceDetector | null> | null = null;

async function loadVisionDetector(): Promise<VisionFaceDetector | null> {
  if (cachedDetector) return cachedDetector;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const mod = await import(/* @vite-ignore */ VISION_CDN_URL) as VisionModule;
      const vision = await mod.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
      );
      const detector = new mod.FaceDetector(vision, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short/float16/latest/blaze_face_short.tflite',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      cachedDetector = detector;
      return detector;
    } catch (error) {
      console.warn('[FaceDetection] MediaPipe Tasks Vision failed to load:', error);
      loadPromise = null;
      return null;
    }
  })();

  return loadPromise;
}

/**
 * Detect faces using MediaPipe Tasks Vision.
 */
async function detectWithMediaPipe(
  video: HTMLVideoElement,
  timestamp: number,
): Promise<DetectedFace[]> {
  const detector = await loadVisionDetector();
  if (!detector) return [];

  try {
    const result = detector.detectForVideo(video, timestamp);
    return (result.detections ?? [])
      .filter((d) => d.categories?.[0]?.score ?? 0 > 0.5)
      .map((d) => ({
        xCenter: (d.boundingBox.originX + d.boundingBox.width / 2) / video.videoWidth,
        yCenter: (d.boundingBox.originY + d.boundingBox.height / 2) / video.videoHeight,
        width: d.boundingBox.width / video.videoWidth,
        height: d.boundingBox.height / video.videoHeight,
        score: d.categories[0]?.score ?? 0,
      }));
  } catch {
    return [];
  }
}

/**
 * Detect faces using the native FaceDetector API (Chrome/Edge only).
 */
async function detectWithNative(
  canvas: HTMLCanvasElement,
): Promise<DetectedFace[]> {
  const FaceDetectorCtor = (globalThis as unknown as { FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => { detect: (img: ImageBitmap | HTMLCanvasElement) => Promise<Array<{ boundingBox: { x: number; y: number; width: number; height: number } }>> } }).FaceDetector;
  if (!FaceDetectorCtor) return [];

  try {
    const detector = new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 2 });
    const bitmap = await createImageBitmap(canvas);
    try {
      const faces = await detector.detect(bitmap);
      return faces.map((f) => ({
        xCenter: (f.boundingBox.x + f.boundingBox.width / 2) / canvas.width,
        yCenter: (f.boundingBox.y + f.boundingBox.height / 2) / canvas.height,
        width: f.boundingBox.width / canvas.width,
        height: f.boundingBox.height / canvas.height,
        score: 0.8,
      }));
    } finally {
      bitmap.close();
    }
  } catch {
    return [];
  }
}

/**
 * Detect faces using a skin-color heuristic (fallback).
 * Analyzes the canvas for skin-colored regions.
 */
function detectWithSkinColor(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
): DetectedFace[] {
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  const w = canvas.width;
  const h = canvas.height;

  // Simple skin color detection in YCbCr space
  const skinMask = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    // Skin color heuristic (works for most skin tones)
    if (r > 95 && g > 40 && b > 20 &&
        r > g && r > b &&
        (r - g) > 15 &&
        Math.abs(r - g) > 15) {
      skinMask[i / 4] = 1;
    }
  }

  // Find the largest connected skin region (rough bounding box)
  let bestX = 0, bestY = 0, bestW = 0, bestH = 0, bestCount = 0;

  // Simple grid-based approach: divide into blocks, find skin-heavy blocks
  const blockSize = Math.max(8, Math.round(Math.min(w, h) / 12));
  for (let by = 0; by < h; by += blockSize) {
    for (let bx = 0; bx < w; bx += blockSize) {
      let count = 0;
      const endY = Math.min(by + blockSize, h);
      const endX = Math.min(bx + blockSize, w);
      for (let y = by; y < endY; y++) {
        for (let x = bx; x < endX; x++) {
          if (skinMask[y * w + x]) count++;
        }
      }
      const total = (endY - by) * (endX - bx);
      if (count > total * 0.4 && count > bestCount) {
        bestCount = count;
        bestX = bx;
        bestY = by;
        bestW = endX - bx;
        bestH = endY - by;
      }
    }
  }

  if (bestCount === 0) return [];

  // Expand the bounding box to be a reasonable face-size region
  const expand = 1.5;
  const cx = (bestX + bestW / 2) / w;
  const cy = (bestY + bestH / 2) / h;
  const faceW = Math.min(0.8, (bestW * expand) / w);
  const faceH = Math.min(0.9, (bestH * expand) / h);

  return [{
    xCenter: cx,
    yCenter: cy,
    width: faceW,
    height: faceH,
    score: 0.5,
  }];
}

/**
 * Detect faces in a video frame using the best available method.
 * Tries: MediaPipe Tasks Vision → Native FaceDetector → Skin-color heuristic.
 */
export async function detectFaces(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
): Promise<DetectedFace[]> {
  // 1. Try MediaPipe Tasks Vision (most reliable)
  const mpFaces = await detectWithMediaPipe(video, video.currentTime * 1000);
  if (mpFaces.length > 0) return mpFaces;

  // 2. Try native FaceDetector API
  const nativeFaces = await detectWithNative(canvas);
  if (nativeFaces.length > 0) return nativeFaces;

  // 3. Fallback: skin-color heuristic
  return detectWithSkinColor(canvas, ctx);
}

export async function isFaceDetectionAvailable(): Promise<boolean> {
  const detector = await loadVisionDetector();
  if (detector) return true;
  return 'FaceDetector' in globalThis;
}

/**
 * Detect faces using MediaPipe Tasks Vision from a canvas element.
 * Used by tiktok-auto-edit-service which samples frames onto offscreen canvases.
 */
export async function detectFacesWithMediaPipe(
  canvas: HTMLCanvasElement,
): Promise<DetectedFace[]> {
  const detector = await loadVisionDetector();
  if (!detector) return [];

  try {
    const result = detector.detectForVideo(canvas, performance.now());
    return (result.detections ?? []).map((d) => {
      const bb = d.boundingBox;
      return {
        xCenter: (bb.originX + bb.width / 2),
        yCenter: (bb.originY + bb.height / 2),
        width: bb.width,
        height: bb.height,
        score: d.categories?.[0]?.score ?? 0.5,
      };
    });
  } catch {
    return [];
  }
}

export function disposeFaceDetection(): void {
  if (cachedDetector) {
    cachedDetector.close();
    cachedDetector = null;
    loadPromise = null;
  }
}
