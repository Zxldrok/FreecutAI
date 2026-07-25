import { z } from 'zod';
import { createLogger } from '@/shared/logging/logger';
import type { AiDirectorPlan } from '../types';

const log = createLogger('AiDirector:PlanParser');

const KeyframeSchema = z.object({
  frame: z.number().min(0),
  value: z.number(),
  easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'cubic-bezier', 'spring']).default('linear'),
});

const ItemPlanSchema = z.object({
  mediaIndex: z.number().min(0),
  startFrame: z.number().min(0),
  durationInFrames: z.number().min(1),
  sourceStart: z.number().min(0).optional(),
  sourceEnd: z.number().min(0).optional(),
  transform: z.object({
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().min(0).optional(),
    height: z.number().min(0).optional(),
    rotation: z.number().optional(),
    opacity: z.number().min(0).max(1).optional(),
    cornerRadius: z.number().min(0).optional(),
  }).partial().optional(),
  speed: z.number().min(0.1).max(10).optional(),
  volume: z.number().min(-60).max(12).optional(),
});

const TrackPlanSchema = z.object({
  trackName: z.string().min(1),
  items: z.array(ItemPlanSchema).min(1),
});

const TransitionPlanSchema = z.object({
  afterItemIndex: z.number().min(0),
  trackIndex: z.number().min(0),
  presentation: z.string().min(1),
  durationInFrames: z.number().min(1),
  direction: z.string().optional(),
});

const EffectPlanSchema = z.object({
  itemIndex: z.number().min(0),
  trackIndex: z.number().min(0),
  effectType: z.string().min(1),
  params: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])).default({}),
});

const VALID_KEYFRAME_PROPERTIES = ['x', 'y', 'width', 'height', 'rotation', 'opacity', 'cornerRadius', 'volume'] as const;

const KEYFRAME_PROPERTY_ALIASES: Record<string, string> = {
  posX: 'x', posY: 'y', pos_x: 'x', pos_y: 'y',
  position: 'x', translateX: 'x', translateY: 'y',
  scale: 'width', scaleX: 'width', scaleY: 'height',
  angle: 'rotation', rot: 'rotation', alpha: 'opacity',
  transparency: 'opacity', radius: 'cornerRadius', border: 'cornerRadius',
  vol: 'volume', audioVolume: 'volume', gain: 'volume',
};

function normalizeKeyframeProperty(raw: string): string {
  const lower = raw.toLowerCase().trim();
  if ((VALID_KEYFRAME_PROPERTIES as readonly string[]).includes(lower)) return lower;
  const mapped = KEYFRAME_PROPERTY_ALIASES[raw] ?? KEYFRAME_PROPERTY_ALIASES[lower];
  if (mapped) return mapped;
  log.warn(`Unknown keyframe property "${raw}", defaulting to "opacity"`);
  return 'opacity';
}

const KeyframePlanSchema = z.object({
  itemIndex: z.number().min(0),
  trackIndex: z.number().min(0),
  property: z.string().transform(normalizeKeyframeProperty).pipe(
    z.enum(VALID_KEYFRAME_PROPERTIES as unknown as [string, ...string[]]),
  ),
  keyframes: z.array(KeyframeSchema).min(1),
});

const TextPlanSchema = z.object({
  text: z.string().min(1),
  startFrame: z.number().min(0),
  durationInFrames: z.number().min(1),
  fontSize: z.number().min(8).max(200).optional(),
  fontFamily: z.string().optional(),
  color: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
});

const AudioPlanSchema = z.object({
  normalize: z.boolean().default(true),
  fadeInFrames: z.number().min(0).optional(),
  fadeOutFrames: z.number().min(0).optional(),
});

const AiDirectorPlanSchema = z.object({
  summary: z.string().min(1),
  targetPlatform: z.enum(['tiktok', 'youtube', 'instagram', 'cinematic', 'custom']).default('custom'),
  tracks: z.array(TrackPlanSchema).min(1),
  transitions: z.array(TransitionPlanSchema).default([]),
  effects: z.array(EffectPlanSchema).default([]),
  keyframes: z.array(KeyframePlanSchema).default([]),
  textOverlays: z.array(TextPlanSchema).default([]),
  audio: AudioPlanSchema.default({ normalize: true }),
});

function normalizePlanObject(parsed: unknown): Record<string, unknown> {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Parsed JSON is not an object');
  }
  let obj = parsed as Record<string, unknown>;

  const wrapperKeys = ['plan', 'editingPlan', 'editing_plan', 'videoPlan', 'video_plan', 'result', 'output', 'data'];
  for (const wk of wrapperKeys) {
    if (obj[wk] && typeof obj[wk] === 'object' && !Array.isArray(obj[wk])) {
      obj = obj[wk] as Record<string, unknown>;
      break;
    }
  }

  if (!obj.tracks && obj.clips) obj.tracks = obj.clips;
  if (!obj.tracks && obj.items && Array.isArray(obj.items)) {
    obj.tracks = [{ trackName: 'Main Track', items: obj.items }];
    delete obj.items;
  }

  if (!obj.summary && obj.description) obj.summary = obj.description;
  if (!obj.summary && obj.title) obj.summary = obj.title;
  if (!obj.summary) obj.summary = 'AI Director plan';

  if (Array.isArray(obj.tracks)) {
    for (const track of obj.tracks) {
      if (track && typeof track === 'object') {
        if (!track.trackName && track.name) track.trackName = track.name;
        if (!track.trackName) track.trackName = 'Main Track';
        if (!track.items && track.clips) track.items = track.clips;
        if (!track.items && track.regions) track.items = track.regions;
      }
    }
  }

  return obj;
}

const VALID_EFFECT_TYPES = [
  'gpu-brightness', 'gpu-contrast', 'gpu-saturation', 'gpu-sepia',
  'gpu-grayscale', 'gpu-hue-shift', 'gpu-blur', 'gpu-invert',
] as const;

// The VLM sometimes echoes the schema example verbatim instead of generating
// real content (a known failure mode for smaller/less capable models).
// These are the exact placeholder strings from the system prompt example —
// if they show up untouched in the output, treat them as "no real value".
const PLACEHOLDER_TEXT_VALUES = new Set([
  'text to display',
  '<write a short caption based on what you actually see in the frames — never reuse this placeholder>',
]);

function isPlaceholderEcho(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (PLACEHOLDER_TEXT_VALUES.has(normalized)) return true;
  // Echoed enum lists look like "x|y|width|height|..." — never a real caption.
  if (raw.includes('|') && !raw.includes(' ')) return true;
  return false;
}

export function parseAiDirectorPlan(rawJson: string): AiDirectorPlan {
  log.info('Parsing VLM response as JSON');
  log.warn('RAW VLM response (first 1000 chars):', rawJson.substring(0, 1000));

  let cleaned = rawJson.trim();

  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>/g, '').replace(/<\/think>/g, '').trim();

  const fenceMatch = cleaned.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fenceMatch?.[1]) {
    cleaned = fenceMatch[1].trim();
  }

  cleaned = cleaned.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');
  if (/^\s*\{[\s\S]*'\s*:/.test(cleaned)) {
    cleaned = cleaned.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
      cleaned = cleaned.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');
      if (/^\s*\{[\s\S]*'\s*:/.test(cleaned)) {
        cleaned = cleaned.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');
      }
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        cleaned = cleaned.replace(/:\s*([\w][\w\-\.\/]*)\s*([,\}])/g, (match, val, end) => {
          if (val === 'true' || val === 'false' || val === 'null' || /^-?\d+(\.\d+)?$/.test(val)) return match;
          return `: "${val}"${end}`;
        });
        cleaned = cleaned.replace(/,\s*([\]}])/g, '$1')
          .replace(/([{,]\s*)(\w+)\s*:/g, '$1"$2":');
        parsed = JSON.parse(cleaned);
      }
    } else {
      throw new Error(`No valid JSON found in response: ${cleaned.substring(0, 200)}`);
    }
  }

  const result = AiDirectorPlanSchema.safeParse(normalizePlanObject(parsed));

  if (!result.success) {
    const errors = result.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid plan structure: ${errors}`);
  }

  log.info('Plan parsed successfully', {
    tracks: result.data.tracks.length,
    transitions: result.data.transitions.length,
    effects: result.data.effects.length,
    keyframes: result.data.keyframes.length,
    textOverlays: result.data.textOverlays.length,
  });

  log.warn('PARSED PLAN:', JSON.stringify(result.data, null, 2).substring(0, 3000));

  const sanitizedTextOverlays = result.data.textOverlays.filter((overlay) => {
    if (isPlaceholderEcho(overlay.text)) {
      log.warn(`Dropping placeholder text overlay echoed from the schema example: "${overlay.text}"`);
      return false;
    }
    return true;
  });

  const sanitizedEffects = result.data.effects.filter((effect) => {
    if (!(VALID_EFFECT_TYPES as readonly string[]).includes(effect.effectType)) {
      log.warn(`Dropping effect with unrecognized effectType: "${effect.effectType}"`);
      return false;
    }
    return true;
  });

  return {
    ...result.data,
    textOverlays: sanitizedTextOverlays,
    effects: sanitizedEffects,
  } as AiDirectorPlan;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function validatePlan(plan: AiDirectorPlan, _fps?: number): string[] {
  const warnings: string[] = [];

  for (const track of plan.tracks) {
    for (let i = 0; i < track.items.length; i++) {
      const item = track.items[i];
      if (!item) continue;

      if (item.sourceEnd !== undefined && item.sourceStart !== undefined) {
        if (item.sourceEnd <= item.sourceStart) {
          warnings.push(
            `Track "${track.trackName}": item ${i} has sourceEnd <= sourceStart`,
          );
        }
      }

      if (item.speed !== undefined && item.speed <= 0) {
        warnings.push(`Track "${track.trackName}": item ${i} has invalid speed ${item.speed}`);
      }
    }
  }

  for (const trans of plan.transitions) {
    if (trans.trackIndex >= plan.tracks.length) {
      warnings.push(`Transition references invalid track index ${trans.trackIndex}`);
      continue;
    }
    const track = plan.tracks[trans.trackIndex];
    if (track && trans.afterItemIndex >= track.items.length - 1) {
      warnings.push(
        `Transition references invalid item index ${trans.afterItemIndex} on track ${trans.trackIndex}`,
      );
    }
  }

  for (const effect of plan.effects) {
    if (effect.trackIndex >= plan.tracks.length) {
      warnings.push(`Effect references invalid track index ${effect.trackIndex}`);
    }
  }

  for (const kf of plan.keyframes) {
    if (kf.trackIndex >= plan.tracks.length) {
      warnings.push(`Keyframe references invalid track index ${kf.trackIndex}`);
    }
  }

  return warnings;
}
