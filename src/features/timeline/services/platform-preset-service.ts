/**
 * Platform Preset Service
 *
 * Pre-configured settings for different short-form video platforms.
 * Each preset optimizes dimensions, editing style, and effects for the target platform.
 */

import type { TikTokAutoEditOptions } from '../stores/actions/tiktok-auto-edit-actions';
import type { VisualPresetId } from './tiktok-auto-edit-service';
import type { CaptionAnimationStyle } from './caption-animation-service';
import type { TranslationLanguage } from './caption-translation-service';

export type PlatformId = 'tiktok' | 'youtube-shorts' | 'instagram-reels' | 'kwai' | 'custom';

export interface PlatformPreset {
  id: PlatformId;
  name: string;
  description: string;
  icon: string;
  width: number;
  height: number;
  maxDurationSeconds?: number;
  defaultOptions: TikTokAutoEditOptions;
  visualPreset: VisualPresetId;
  captionStyle: CaptionAnimationStyle;
  captionLanguage: TranslationLanguage;
  aggressiveMotion: boolean;
  punchierCaptions: boolean;
}

export const PLATFORM_PRESETS: Record<PlatformId, PlatformPreset> = {
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    description: 'Montage punchy avec mouvement fort et sous-titres percutants.',
    icon: 'Music',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 180,
    defaultOptions: {
      convertToVertical: true,
      cutSilence: true,
      trimLowActivity: true,
      addCaptions: true,
      addDynamicMotion: true,
      aggressiveMotion: false,
      punchierCaptions: true,
      boostVisuals: true,
      normalizeAudio: true,
    },
    visualPreset: 'standard',
    captionStyle: 'karaoke',
    captionLanguage: 'fr',
    aggressiveMotion: false,
    punchierCaptions: true,
  },
  'youtube-shorts': {
    id: 'youtube-shorts',
    name: 'YouTube Shorts',
    description: 'Contenu propre et lisible, sous-titres nets, transitions légères.',
    icon: 'Play',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 60,
    defaultOptions: {
      convertToVertical: true,
      cutSilence: true,
      trimLowActivity: true,
      addCaptions: true,
      addDynamicMotion: true,
      aggressiveMotion: false,
      punchierCaptions: false,
      boostVisuals: true,
      normalizeAudio: true,
    },
    visualPreset: 'cinematic',
    captionStyle: 'highlight',
    captionLanguage: 'fr',
    aggressiveMotion: false,
    punchierCaptions: false,
  },
  'instagram-reels': {
    id: 'instagram-reels',
    name: 'Instagram Reels',
    description: 'Esthétique soignée avec transitions douces et effets visuels.',
    icon: 'Camera',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 90,
    defaultOptions: {
      convertToVertical: true,
      cutSilence: true,
      trimLowActivity: true,
      addCaptions: true,
      addDynamicMotion: true,
      aggressiveMotion: false,
      punchierCaptions: false,
      boostVisuals: true,
      normalizeAudio: true,
    },
    visualPreset: 'vibrant',
    captionStyle: 'pop-in',
    captionLanguage: 'fr',
    aggressiveMotion: false,
    punchierCaptions: false,
  },
  kwai: {
    id: 'kwai',
    name: 'Kwai',
    description: 'Très punchy avec effets marqués et mouvement nerveux.',
    icon: 'Zap',
    width: 1080,
    height: 1920,
    maxDurationSeconds: 60,
    defaultOptions: {
      convertToVertical: true,
      cutSilence: true,
      trimLowActivity: true,
      addCaptions: true,
      addDynamicMotion: true,
      aggressiveMotion: true,
      punchierCaptions: true,
      boostVisuals: true,
      normalizeAudio: true,
    },
    visualPreset: 'vibrant',
    captionStyle: 'bounce',
    captionLanguage: 'fr',
    aggressiveMotion: true,
    punchierCaptions: true,
  },
  custom: {
    id: 'custom',
    name: 'Personnalisé',
    description: 'Configuration entièrement manuelle.',
    icon: 'Settings',
    width: 1080,
    height: 1920,
    defaultOptions: {
      convertToVertical: true,
      cutSilence: true,
      trimLowActivity: true,
      addCaptions: true,
      addDynamicMotion: true,
      aggressiveMotion: false,
      punchierCaptions: false,
      boostVisuals: false,
      normalizeAudio: true,
    },
    visualPreset: 'standard',
    captionStyle: 'none',
    captionLanguage: 'fr',
    aggressiveMotion: false,
    punchierCaptions: false,
  },
};

export function getPlatformPreset(platformId: PlatformId): PlatformPreset {
  return PLATFORM_PRESETS[platformId] ?? PLATFORM_PRESETS.custom;
}

export function getAllPlatformPresets(): PlatformPreset[] {
  return Object.values(PLATFORM_PRESETS);
}

export function applyPlatformPresetToOptions(
  platformId: PlatformId,
  overrides?: Partial<TikTokAutoEditOptions>,
): TikTokAutoEditOptions {
  const preset = getPlatformPreset(platformId);
  return {
    ...preset.defaultOptions,
    ...overrides,
  };
}
