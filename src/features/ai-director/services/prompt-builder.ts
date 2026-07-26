import type { VlmChatMessage } from './vlm-client';
import type { SampledFrame, MediaInfo } from './frame-sampler';
import type { AiDirectorConfig, AiDirectorInput, AiDirectorPreset } from '../types';
import { AI_DIRECTOR_PRESETS } from '../types';
import { useItemsStore } from '@/features/ai-director/deps/timeline-stores-contract';
import { createLogger } from '@/shared/logging/logger';

const log = createLogger('AiDirector:PromptBuilder');

const SYSTEM_PROMPT = `You are an expert video editor AI. Your task is to analyze video frames and create a complete editing plan.

You MUST respond with a valid JSON object (no markdown, no code fences, just raw JSON) with this exact structure:

{
  "summary": "Brief description of the editing plan in natural language",
  "targetPlatform": "tiktok|youtube|instagram|cinematic|custom",
  "tracks": [
    {
      "trackName": "Main Track",
      "items": [
        {
          "mediaIndex": 0,
          "startFrame": 0,
          "durationInFrames": 90,
          "sourceStart": 0,
          "sourceEnd": 90,
          "speed": 1.0,
          "volume": 0
        }
      ]
    }
  ],
  "transitions": [
    {
      "afterItemIndex": 0,
      "trackIndex": 0,
      "presentation": "fade|wipe|slide|flip|clockWipe|iris|dissolve",
      "durationInFrames": 15,
      "direction": "from-left|from-right|from-top|from-bottom"
    }
  ],
  "effects": [
    {
      "itemIndex": 0,
      "trackIndex": 0,
      "effectType": "gpu-brightness|gpu-contrast|gpu-saturation|gpu-sepia|gpu-grayscale|gpu-hue-shift|gpu-blur|gpu-invert",
      "params": { "amount": 1.0 }
    }
  ],
  "keyframes": [
    {
      "itemIndex": 0,
      "trackIndex": 0,
      "property": "x|y|width|height|rotation|opacity|volume",
      "keyframes": [
        { "frame": 0, "value": 1.0, "easing": "linear|ease-in|ease-out|ease-in-out" }
      ]
    }
  ],
  "textOverlays": [
    {
      "text": "<write a short caption based on what you actually see in the frames — never reuse this placeholder>",
      "startFrame": 0,
      "durationInFrames": 60,
      "fontSize": 48,
      "fontFamily": "Inter",
      "color": "#FFFFFF",
      "position": { "x": 0.5, "y": 0.5 }
    }
  ],
  "audio": {
    "normalize": true,
    "fadeInFrames": 15,
    "fadeOutFrames": 15
  }
}

IMPORTANT: The structure above is a SCHEMA, not sample data. Every value in it (numbers, strings, positions) is illustrative only — analyze the actual frames and the user's request, then substitute your own real values. Never output the literal placeholder text shown above (e.g. never write "Text to display" or the pipe-separated lists like "x|y|width|height|..." as an actual field value — those denote the allowed options, pick exactly one).

CRITICAL RULES for clip distribution:
- You MUST use ALL available media clips (each mediaIndex at least once)
- Items on the main track MUST be placed sequentially: item[0].startFrame=0, item[1].startFrame=item[0].startFrame+item[0].durationInFrames, etc.
- The total timeline should span the full duration of available media
- sourceStart and sourceEnd are in frames. Use sourceStart/sourceEnd to select portions of each clip. The total duration of all items on the main track should roughly equal the sum of the durations of all provided media clips.
- startFrame: the position on the timeline where this item starts (in frames, relative to timeline start). Items should be placed sequentially, one after another.
- sourceStart/sourceEnd: the portion of the source media to use (in frames). Distribute across the entire source clip.
- Each item MUST have sourceStart=0 and sourceEnd equal to the full media duration in frames, unless you want a specific portion.
- Do NOT put all clips at startFrame=0. Distribute them one after another across the timeline.
- Each clip's durationInFrames should use most of the source media's duration
- Transitions overlap between adjacent clips (the right clip's startFrame should account for the transition overlap).

Other rules:
- mediaIndex corresponds to the order of images provided (0 = first image, 1 = second, etc.)
- startFrame and durationInFrames are in frames (at the given FPS)
- speed: 1.0 = normal, 0.5 = half speed, 2.0 = double speed
- transform properties are optional (x, y from center in pixels, width/height in pixels, rotation in degrees, opacity 0-1)
- transitions go BETWEEN items on the same track
- effects apply visual filters to items
- keyframes animate properties over time (frame is relative to item start)
- textOverlays are independent text tracks
- Keep transitions proportional to clip duration (10-20% of clip length)
- Use variety in transitions (not all the same type)
- Add subtle motion via keyframes (slight zoom, pan, rotation)
- Audio normalize to -14 LUFS (standard for web)
- Respond ONLY with the JSON object, no other text`;

export function buildAiDirectorMessages(
  _config: AiDirectorConfig,
  input: AiDirectorInput,
  frames: SampledFrame[],
  mediaInfos: MediaInfo[],
  timelineFps: number,
  timelineDurationFrames: number,
): VlmChatMessage[] {
  const preset = AI_DIRECTOR_PRESETS.find((p) => p.id === input.presetId);
  const systemPrompt = buildSystemPrompt(preset);
  const userPrompt = buildUserPrompt(input, mediaInfos, timelineFps, timelineDurationFrames);

  const messages: VlmChatMessage[] = [
    { role: 'system', content: systemPrompt },
  ];

  if (frames.length > 0) {
    const imageContent = frames
      .map(
        (f) =>
          `[Image ${f.mediaIndex}: frame at ${f.timestampSeconds.toFixed(1)}s from media ${f.mediaIndex}]`,
      )
      .join('\n');

    messages.push({
      role: 'user',
      content: `${userPrompt}\n\nHere are ${frames.length} sampled frames from the video materials:\n${imageContent}`,
      images: frames.map((f) => f.base64),
    });
  } else {
    messages.push({
      role: 'user',
      content: userPrompt,
    });
  }

  log.info(`Built prompt with ${messages.length} messages, ${frames.length} frames`);
  return messages;
}

function buildSystemPrompt(preset?: AiDirectorPreset): string {
  let prompt = SYSTEM_PROMPT;
  if (preset) {
    prompt += `\n\nAdditional style direction: ${preset.systemPromptSuffix}`;
  }
  return prompt;
}

function buildUserPrompt(
  input: AiDirectorInput,
  mediaInfos: MediaInfo[],
  timelineFps: number,
  timelineDurationFrames: number,
): string {
  const parts: string[] = [];

  parts.push(`Create a video editing plan for the following request:`);
  parts.push(`"${input.prompt}"`);

  parts.push(`\nTimeline context:`);
  parts.push(`- FPS: ${timelineFps}`);
  parts.push(`- Current timeline duration: ${timelineDurationFrames} frames (${(timelineDurationFrames / timelineFps).toFixed(1)}s)`);

  if (mediaInfos.length > 0) {
    const totalMediaDuration = mediaInfos.reduce((sum, m) => sum + m.durationSeconds, 0);
    parts.push(`\nAvailable media (${mediaInfos.length} clips, total ${totalMediaDuration.toFixed(1)}s):`);
    for (const m of mediaInfos) {
      const totalFrames = Math.round(m.durationSeconds * timelineFps);
      parts.push(`  - [Media ${m.mediaIndex}]: ${m.durationSeconds.toFixed(1)}s (${totalFrames} frames at ${timelineFps}fps), ${m.width}x${m.height}`);
    }
    parts.push(`\nIMPORTANT: You MUST distribute clips across the full available duration. Each mediaIndex above maps to the corresponding media. Use sourceStart/sourceEnd to select portions of each clip. The total duration of all items on the main track should roughly equal the sum of media durations (${totalMediaDuration.toFixed(1)}s).`);
    parts.push(`- startFrame: the position on the timeline where this item starts (in frames, relative to timeline start). Items should be placed sequentially, one after another.`);
    parts.push(`- sourceStart/sourceEnd: the portion of the source media to use (in frames). Distribute across the entire source clip.`);
    parts.push(`- Each item MUST have sourceStart=0 and sourceEnd equal to the full media duration in frames, unless you want a specific portion.`);
  } else {
    parts.push(`\nNo existing media found. Create a plan with placeholder items.`);
  }

  const items = useItemsStore.getState().items;
  if (items.length > 0) {
    parts.push(`\nExisting timeline items: ${items.length}`);
  }

  if (input.moodboardMediaIds && input.moodboardMediaIds.length > 0) {
    parts.push(`\nMoodboard reference images are provided above. Match the style and pacing of these references.`);
  }

  return parts.join('\n');
}