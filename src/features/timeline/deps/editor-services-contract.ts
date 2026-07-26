export {
  processTikTokAutoEdit,
  type TikTokAutoEditOptions,
  type TikTokAutoEditProgress,
} from '@/features/timeline/stores/actions/tiktok-auto-edit-actions';

export {
  getAllPlatformPresets,
  type PlatformId,
  type PlatformPreset,
} from '@/features/timeline/services/platform-preset-service';

export {
  VISUAL_PRESETS,
  type VisualPresetId,
} from '@/features/timeline/services/tiktok-auto-edit-service';

export {
  getAllTemplates,
  saveTemplate,
  deleteTemplate,
  type AutoEditTemplate,
} from '@/features/timeline/services/auto-edit-template-service';

export type { CaptionAnimationStyle } from '@/features/timeline/services/caption-animation-service';
export type { TranslationLanguage } from '@/features/timeline/services/caption-translation-service';