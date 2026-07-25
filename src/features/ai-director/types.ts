import type { AnimatableProperty, EasingType } from '@/types/keyframe';
import type { TransformProperties } from '@/types/transform';

export interface AiDirectorConfig {
  ollamaBaseUrl: string;
  model: string;
  maxFrames: number;
  maxOutputTokens: number;
}

export const DEFAULT_AI_DIRECTOR_CONFIG: AiDirectorConfig = {
  ollamaBaseUrl: 'http://localhost:11434',
  model: 'qwen2.5vl:7b',
  maxFrames: 12,
  maxOutputTokens: 4096,
};

export interface AiDirectorInput {
  prompt: string;
  presetId?: string;
  moodboardMediaIds?: string[];
}

export interface AiDirectorPreset {
  id: string;
  name: string;
  description: string;
  icon: string;
  systemPromptSuffix: string;
  defaultConfig: Partial<AiDirectorConfig>;
}

export const AI_DIRECTOR_PRESETS: AiDirectorPreset[] = [
  {
    id: 'tiktok-dynamic',
    name: 'TikTok Dynamic',
    description: 'Montage rythmé avec cuts rapides et transitions beat-sync',
    icon: 'smartphone',
    systemPromptSuffix:
      'Style TikTok dynamique : cuts rapides synchronisés sur le beat, transitions variées (slide, wipe), captions percutantes, mouvements dynamiques. Le résultat doit être accrocheur et addictif.',
    defaultConfig: { model: 'qwen2.5vl:7b' },
  },
  {
    id: 'youtube-vlog',
    name: 'YouTube Vlog',
    description: 'Vlog naturel avec transitions douces et rythme posé',
    icon: 'video',
    systemPromptSuffix:
      'Style vlog YouTube naturel : transitions fluides et discrètes, rythme posé mais engageant, mise en avant des moments clés. Le montage doit sembler naturel et professionnel.',
    defaultConfig: { model: 'qwen2.5vl:7b' },
  },
  {
    id: 'cinematic',
    name: 'Cinématique',
    description: 'Look ciné avec transitions longues et effets subtils',
    icon: 'film',
    systemPromptSuffix:
      'Style cinématique : transitions longues et élégantes, effets visuels subtils (léger contraste, vignettage), timing précis respectant le rythme narratif. Le résultat doit avoir un look professionnel et filmique.',
    defaultConfig: { model: 'qwen2.5vl:7b' },
  },
  {
    id: 'tutorial',
    name: 'Tutorial',
    description: 'Éducatif avec passages clairs et transitions discrètes',
    icon: 'book-open',
    systemPromptSuffix:
      'Style tutoriel éducatif : montrer les étapes clairement, transitions discrètes, tempo permettant de suivre les explications. Pas de transitions distractrices.',
    defaultConfig: { model: 'qwen2.5vl:7b' },
  },
  {
    id: 'showreel',
    name: 'Showreel',
    description: 'Portfolio rapide avec cuts dynamiques et energy haute',
    icon: 'zap',
    systemPromptSuffix:
      'Style showreel/portfolio : cuts rapides et dynamiques, transitions variées et creatives, energy haute, mise en valeur des meilleurs moments. Le rythme doit être soutenu.',
    defaultConfig: { model: 'qwen2.5vl:7b' },
  },
];

export interface AiDirectorPlan {
  summary: string;
  targetPlatform: 'tiktok' | 'youtube' | 'instagram' | 'cinematic' | 'custom';
  tracks: AiDirectorTrackPlan[];
  transitions: AiDirectorTransitionPlan[];
  effects: AiDirectorEffectPlan[];
  keyframes: AiDirectorKeyframePlan[];
  textOverlays: AiDirectorTextPlan[];
  audio: AiDirectorAudioPlan;
}

export interface AiDirectorTrackPlan {
  trackName: string;
  items: AiDirectorItemPlan[];
}

export interface AiDirectorItemPlan {
  mediaIndex: number;
  startFrame: number;
  durationInFrames: number;
  sourceStart?: number;
  sourceEnd?: number;
  transform?: Partial<TransformProperties>;
  speed?: number;
  volume?: number;
}

export interface AiDirectorTransitionPlan {
  afterItemIndex: number;
  trackIndex: number;
  presentation: string;
  durationInFrames: number;
  direction?: string;
}

export interface AiDirectorEffectPlan {
  itemIndex: number;
  trackIndex: number;
  effectType: string;
  params: Record<string, number | boolean | string>;
}

export interface AiDirectorKeyframePlan {
  itemIndex: number;
  trackIndex: number;
  property: AnimatableProperty;
  keyframes: Array<{
    frame: number;
    value: number;
    easing: EasingType;
  }>;
}

export interface AiDirectorTextPlan {
  text: string;
  startFrame: number;
  durationInFrames: number;
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  position?: { x: number; y: number };
}

export interface AiDirectorAudioPlan {
  normalize: boolean;
  fadeInFrames?: number;
  fadeOutFrames?: number;
}

export type AiDirectorPhase =
  | 'connecting'
  | 'sampling'
  | 'analyzing'
  | 'parsing'
  | 'validating'
  | 'applying'
  | 'complete'
  | 'error';

export interface AiDirectorProgress {
  phase: AiDirectorPhase;
  percent: number;
  message: string;
  detail?: string;
}

export interface AiDirectorResult {
  plan: AiDirectorPlan;
  applied: boolean;
  warnings: string[];
}
