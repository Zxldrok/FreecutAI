/**
 * Auto-Edit Template Service
 *
 * Save/load TikTok auto-edit configurations as reusable templates.
 * Uses localStorage for persistence (avoids modifying the IndexedDB schema).
 */

import { createLogger } from '@/shared/logging/logger';
import type { TikTokAutoEditOptions } from '../stores/actions/tiktok-auto-edit-actions';
import type { VisualPresetId } from './tiktok-auto-edit-service';
import type { CaptionAnimationStyle } from './caption-animation-service';
import type { TranslationLanguage } from './caption-translation-service';
import type { PlatformId } from './platform-preset-service';

const logger = createLogger('AutoEditTemplates');

const STORAGE_KEY = 'freecut:auto-edit-templates';

export interface AutoEditTemplate {
  id: string;
  name: string;
  description: string;
  platformId: PlatformId;
  options: TikTokAutoEditOptions;
  visualPreset: VisualPresetId;
  captionStyle: CaptionAnimationStyle;
  captionLanguage: TranslationLanguage;
  createdAt: number;
  updatedAt: number;
}

interface TemplateStore {
  templates: AutoEditTemplate[];
}

function generateId(): string {
  return `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadStore(): TemplateStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { templates: [] };
    const parsed = JSON.parse(raw) as TemplateStore;
    if (!Array.isArray(parsed.templates)) return { templates: [] };
    return parsed;
  } catch {
    return { templates: [] };
  }
}

function saveStore(store: TemplateStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch (error) {
    logger.error('[TemplateService] Failed to save:', error);
  }
}

export function getAllTemplates(): AutoEditTemplate[] {
  return loadStore().templates;
}

export function getTemplate(id: string): AutoEditTemplate | null {
  const store = loadStore();
  return store.templates.find((t) => t.id === id) ?? null;
}

export function saveTemplate(
  template: Omit<AutoEditTemplate, 'id' | 'createdAt' | 'updatedAt'>,
): AutoEditTemplate {
  const store = loadStore();
  const now = Date.now();

  const existing = store.templates.find((t) => t.name === template.name);
  if (existing) {
    const updated: AutoEditTemplate = {
      ...existing,
      ...template,
      updatedAt: now,
    };
    const index = store.templates.findIndex((t) => t.id === existing.id);
    store.templates[index] = updated;
    saveStore(store);
    return updated;
  }

  const newTemplate: AutoEditTemplate = {
    ...template,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };

  store.templates.push(newTemplate);
  saveStore(store);
  return newTemplate;
}

export function deleteTemplate(id: string): boolean {
  const store = loadStore();
  const index = store.templates.findIndex((t) => t.id === id);
  if (index === -1) return false;

  store.templates.splice(index, 1);
  saveStore(store);
  return true;
}

export function renameTemplate(id: string, newName: string): boolean {
  const store = loadStore();
  const template = store.templates.find((t) => t.id === id);
  if (!template) return false;

  template.name = newName;
  template.updatedAt = Date.now();
  saveStore(store);
  return true;
}

export function duplicateTemplate(id: string, newName?: string): AutoEditTemplate | null {
  const source = getTemplate(id);
  if (!source) return null;

  return saveTemplate({
    name: newName ?? `${source.name} (copie)`,
    description: source.description,
    platformId: source.platformId,
    options: { ...source.options },
    visualPreset: source.visualPreset,
    captionStyle: source.captionStyle,
    captionLanguage: source.captionLanguage,
  });
}

export function exportTemplate(id: string): string | null {
  const template = getTemplate(id);
  if (!template) return null;
  return JSON.stringify(template, null, 2);
}

export function importTemplate(jsonString: string): AutoEditTemplate | null {
  try {
    const data = JSON.parse(jsonString) as Omit<AutoEditTemplate, 'id' | 'createdAt' | 'updatedAt'>;
    if (!data.name || !data.options) {
      logger.warn('[TemplateService] Invalid template format');
      return null;
    }
    return saveTemplate(data);
  } catch (error) {
    logger.error('[TemplateService] Import failed:', error);
    return null;
  }
}

export function getBuiltinTemplates(): AutoEditTemplate[] {
  return [
    {
      id: 'builtin-tiktok-gaming',
      name: 'TikTok Gaming',
      description: 'Optimisé pour les highlights gaming avec facecam.',
      platformId: 'tiktok',
      options: {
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
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: 'builtin-tiktok-vlog',
      name: 'TikTok Vlog',
      description: 'Montage clean pour vlogs et contenus lifestyle.',
      platformId: 'tiktok',
      options: {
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
      captionStyle: 'karaoke',
      captionLanguage: 'fr',
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: 'builtin-shorts-tutorial',
      name: 'YouTube Shorts Tutorial',
      description: 'Pour les tutoriels et contenus éducatifs.',
      platformId: 'youtube-shorts',
      options: {
        convertToVertical: true,
        cutSilence: true,
        trimLowActivity: false,
        addCaptions: true,
        addDynamicMotion: false,
        aggressiveMotion: false,
        punchierCaptions: false,
        boostVisuals: true,
        normalizeAudio: true,
      },
      visualPreset: 'standard',
      captionStyle: 'highlight',
      captionLanguage: 'fr',
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: 'builtin-reels-aesthetic',
      name: 'Reels Aesthetic',
      description: 'Look soigné pour Instagram avec couleurs vibrantes.',
      platformId: 'instagram-reels',
      options: {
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
      visualPreset: 'vintage',
      captionStyle: 'pop-in',
      captionLanguage: 'fr',
      createdAt: 0,
      updatedAt: 0,
    },
  ];
}
