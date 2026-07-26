import { createLogger } from '@/shared/logging/logger';
import { mediaLibraryService } from '@/features/ai-director/deps/timeline-media-library-contract';
import { useMediaLibraryStore } from '@/features/ai-director/deps/media-library-stores-contract';
import type { MediaMetadata } from '@/types/storage';

const log = createLogger('AiDirector:FrameSampler');

export interface SampledFrame {
  mediaId: string;
  mediaIndex: number;
  frameIndex: number;
  timestampSeconds: number;
  base64: string;
}

export interface MediaInfo {
  mediaId: string;
  mediaIndex: number;
  durationSeconds: number;
  width: number;
  height: number;
}

async function imageToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function extractFrameFromVideo(
  blobUrl: string,
  timeSeconds: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.crossOrigin = 'anonymous';

    const timeout = setTimeout(() => {
      video.src = '';
      resolve(null);
    }, 10000);

    video.onloadeddata = () => {
      video.currentTime = timeSeconds;
    };

    video.onseeked = () => {
      clearTimeout(timeout);
      const rawW = video.videoWidth || 640;
      const rawH = video.videoHeight || 360;
      const MAX_DIM = 512;
      const scale = Math.min(1, MAX_DIM / Math.max(rawW, rawH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(rawW * scale);
      canvas.height = Math.round(rawH * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        video.src = '';
        resolve(null);
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          video.src = '';
          resolve(blob);
        },
        'image/jpeg',
        0.5,
      );
    };

    video.onerror = () => {
      clearTimeout(timeout);
      video.src = '';
      resolve(null);
    };

    video.src = blobUrl;
  });
}

export async function sampleFramesFromMedia(
  mediaIds: string[],
  maxFrames: number,
  onProgress?: (current: number, total: number) => void,
): Promise<{ frames: SampledFrame[]; mediaInfos: MediaInfo[] }> {
  const frames: SampledFrame[] = [];
  const mediaInfos: MediaInfo[] = [];

  for (let mediaIdx = 0; mediaIdx < mediaIds.length; mediaIdx++) {
    const mediaId = mediaIds[mediaIdx]!;
    onProgress?.(mediaIdx, mediaIds.length);

    try {
      const blobUrl = await mediaLibraryService.getMediaBlobUrl(mediaId);
      if (!blobUrl) {
        log.warn(`No blob URL for media ${mediaId}`);
        continue;
      }

      const metadata = await getMediaMetadata(mediaId);
      const duration = metadata?.duration ?? 10;

      mediaInfos.push({
        mediaId,
        mediaIndex: mediaIdx,
        durationSeconds: duration,
        width: metadata?.width ?? 1920,
        height: metadata?.height ?? 1080,
      });

      const framesPerMedia = Math.max(
        1,
        Math.ceil(maxFrames / mediaIds.length),
      );

      for (let f = 0; f < framesPerMedia; f++) {
        const timeSeconds =
          (duration / (framesPerMedia + 1)) * (f + 1);
        const blob = await extractFrameFromVideo(blobUrl, timeSeconds);
        if (blob) {
          const base64 = await imageToBase64(blob);
          frames.push({
            mediaId,
            mediaIndex: mediaIdx,
            frameIndex: f,
            timestampSeconds: timeSeconds,
            base64,
          });
        }
      }

      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      log.error(`Failed to sample frames from ${mediaId}`, err);
    }
  }

  log.info(`Sampled ${frames.length} frames from ${mediaIds.length} media`);
  return { frames, mediaInfos };
}

export async function sampleFrameForMoodboard(
  mediaId: string,
): Promise<SampledFrame | null> {
  try {
    const blobUrl = await mediaLibraryService.getMediaBlobUrl(mediaId);
    if (!blobUrl) return null;

    const blob = await extractFrameFromVideo(blobUrl, 1);
    URL.revokeObjectURL(blobUrl);

    if (!blob) return null;

    const base64 = await imageToBase64(blob);
    return {
      mediaId,
      mediaIndex: 0,
      frameIndex: 0,
      timestampSeconds: 1,
      base64,
    };
  } catch {
    return null;
  }
}

async function getMediaMetadata(
  mediaId: string,
): Promise<MediaMetadata | null> {
  try {
    const store = useMediaLibraryStore.getState();
    const meta = store.mediaById[mediaId];
    if (meta) return meta;

    const item = await mediaLibraryService.getMediaFile(mediaId);
    if (!item) return null;
    return null;
  } catch {
    return null;
  }
}