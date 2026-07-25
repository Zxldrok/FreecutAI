/**
 * Caption Animation Service
 *
 * Generates per-word caption animations for TikTok auto-edit.
 * Supports karaoke highlighting, pop-in, bounce, and highlight styles.
 */

import type { MediaTranscriptSegment } from '@/types/storage';
import type { TextItem } from '@/types/timeline';
import type { KeyframeAddPayload } from '../stores/keyframes-store';

export type CaptionAnimationStyle = 'karaoke' | 'pop-in' | 'highlight' | 'bounce' | 'none';

export interface WordTiming {
  word: string;
  startFrame: number;
  endFrame: number;
  index: number;
}

export interface CaptionAnimationConfig {
  style: CaptionAnimationStyle;
  fps: number;
  canvasWidth: number;
  canvasHeight: number;
  activeColor?: string;
  inactiveColor?: string;
  highlightColor?: string;
  bounceHeight?: number;
  popInScale?: number;
}

const DEFAULT_ANIMATION_CONFIG: Required<Omit<CaptionAnimationConfig, 'fps' | 'canvasWidth' | 'canvasHeight'>> = {
  style: 'karaoke',
  activeColor: '#FFD700',
  inactiveColor: '#FFFFFF',
  highlightColor: 'rgba(255, 215, 0, 0.3)',
  bounceHeight: 12,
  popInScale: 1.25,
};

function estimateWordTimings(
  segment: MediaTranscriptSegment,
  clipStartFrame: number,
  fps: number,
): WordTiming[] {
  const words = segment.text.trim().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];

  const segmentStartFrame = clipStartFrame + Math.round(segment.start * fps);
  const segmentEndFrame = clipStartFrame + Math.round(segment.end * fps);
  const segmentDuration = segmentEndFrame - segmentStartFrame;

  const totalChars = words.reduce((sum, w) => sum + w.length, 0);
  let currentFrame = segmentStartFrame;

  return words.map((word, index) => {
    const charWeight = word.length / totalChars;
    const wordDuration = Math.max(1, Math.round(segmentDuration * charWeight));
    const startFrame = currentFrame;
    const endFrame = Math.min(segmentEndFrame, currentFrame + wordDuration);
    currentFrame = endFrame;

    return {
      word,
      startFrame,
      endFrame: index === words.length - 1 ? segmentEndFrame : endFrame,
      index,
    };
  });
}

function buildKaraokeKeyframes(
  wordTiming: WordTiming,
  itemId: string,
): KeyframeAddPayload[] {
  return [
    {
      itemId,
      property: 'opacity',
      frame: wordTiming.startFrame,
      value: 1,
      easing: 'ease-out',
    },
  ];
}

function buildPopInKeyframes(
  wordTiming: WordTiming,
  itemId: string,
  _config: Required<Pick<CaptionAnimationConfig, 'popInScale' | 'bounceHeight'>>,
): KeyframeAddPayload[] {
  return [
    {
      itemId,
      property: 'opacity',
      frame: wordTiming.startFrame,
      value: 0,
      easing: 'ease-out',
    },
    {
      itemId,
      property: 'opacity',
      frame: wordTiming.startFrame + 2,
      value: 1,
      easing: 'ease-out',
    },
  ];
}

function buildBounceKeyframes(
  wordTiming: WordTiming,
  itemId: string,
  baseY: number,
  bounceHeight: number,
): KeyframeAddPayload[] {
  const peakFrame = Math.round((wordTiming.startFrame + wordTiming.endFrame) / 3);
  const settleFrame = Math.round(wordTiming.endFrame - 2);

  return [
    {
      itemId,
      property: 'y',
      frame: wordTiming.startFrame,
      value: baseY,
      easing: 'ease-out',
    },
    {
      itemId,
      property: 'y',
      frame: peakFrame,
      value: baseY - bounceHeight,
      easing: 'ease-out',
    },
    {
      itemId,
      property: 'y',
      frame: settleFrame,
      value: baseY,
      easing: 'ease-in-out',
    },
  ];
}

function buildHighlightKeyframes(
  wordTiming: WordTiming,
  itemId: string,
): KeyframeAddPayload[] {
  return [
    {
      itemId,
      property: 'opacity',
      frame: wordTiming.startFrame,
      value: 1,
      easing: 'linear',
    },
  ];
}

export function generateCaptionWordTimings(
  segments: readonly MediaTranscriptSegment[],
  clipStartFrame: number,
  fps: number,
): WordTiming[] {
  const allTimings: WordTiming[] = [];
  for (const segment of segments) {
    allTimings.push(...estimateWordTimings(segment, clipStartFrame, fps));
  }
  return allTimings;
}

export function generateCaptionAnimationKeyframes(
  segments: readonly MediaTranscriptSegment[],
  captionItem: TextItem,
  config: CaptionAnimationConfig,
  clipStartFrame?: number,
): KeyframeAddPayload[] {
  const mergedConfig = { ...DEFAULT_ANIMATION_CONFIG, ...config };
  if (mergedConfig.style === 'none') return [];

  const fps = config.fps;
  const startFrame = clipStartFrame ?? 0;
  const allKeyframes: KeyframeAddPayload[] = [];

  const wordTimings = generateCaptionWordTimings(segments, startFrame, fps);

  for (const timing of wordTimings) {
    switch (mergedConfig.style) {
      case 'karaoke':
        allKeyframes.push(...buildKaraokeKeyframes(timing, captionItem.id));
        break;
      case 'pop-in':
        allKeyframes.push(...buildPopInKeyframes(timing, captionItem.id, mergedConfig));
        break;
      case 'bounce':
        allKeyframes.push(
          ...buildBounceKeyframes(
            timing,
            captionItem.id,
            captionItem.transform?.y ?? 0,
            mergedConfig.bounceHeight,
          ),
        );
        break;
      case 'highlight':
        allKeyframes.push(...buildHighlightKeyframes(timing, captionItem.id));
        break;
    }
  }

  return allKeyframes;
}

export function generateAnimatedCaptionText(
  segments: readonly MediaTranscriptSegment[],
  currentFrame: number,
  fps: number,
  config: { style: CaptionAnimationStyle; activeColor?: string; inactiveColor?: string },
): string {
  if (config.style === 'none') {
    return segments.map((s) => s.text).join(' ');
  }

  const mergedConfig = { ...DEFAULT_ANIMATION_CONFIG, ...config };
  const allTimings: WordTiming[] = [];
  let offset = 0;

  for (const segment of segments) {
    const segmentStart = Math.round(segment.start * fps);
    const segmentEnd = Math.round(segment.end * fps);
    const words = segment.text.trim().split(/\s+/).filter((w) => w.length > 0);
    const totalChars = words.reduce((sum, w) => sum + w.length, 0);
    let frameCursor = offset + segmentStart;

    for (const word of words) {
      const charWeight = word.length / totalChars;
      const wordDuration = Math.max(1, Math.round((segmentEnd - segmentStart) * charWeight));
      allTimings.push({
        word,
        startFrame: frameCursor,
        endFrame: frameCursor + wordDuration,
        index: allTimings.length,
      });
      frameCursor += wordDuration;
    }

    offset += segmentEnd;
  }

  const words = allTimings.map((timing) => {
    const isActive = currentFrame >= timing.startFrame && currentFrame < timing.endFrame;
    const color = isActive ? mergedConfig.activeColor : mergedConfig.inactiveColor;

    if (config.style === 'highlight' && isActive) {
      return `<span style="background:${mergedConfig.highlightColor};padding:2px 4px;border-radius:4px">${timing.word}</span>`;
    }
    if (config.style === 'karaoke') {
      return `<span style="color:${color}">${timing.word}</span>`;
    }
    return timing.word;
  });

  return words.join(' ');
}
