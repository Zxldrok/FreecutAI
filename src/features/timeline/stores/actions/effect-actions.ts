import type { VisualEffect } from '@/types/effects';
import { useItemsStore } from '../items-store';
import { useTimelineSettingsStore } from '../timeline-settings-store';
import { execute } from './shared';

export function addEffect(itemId: string, effect: VisualEffect): void {
  execute('ADD_EFFECT', () => {
    useItemsStore.getState()._addEffect(itemId, effect);
    useTimelineSettingsStore.getState().markDirty();
  }, { itemId, effectType: effect.type });
}

export function addEffects(updates: Array<{ itemId: string; effects: VisualEffect[] }>): void {
  execute('ADD_EFFECTS', () => {
    useItemsStore.getState()._addEffects(updates);
    useTimelineSettingsStore.getState().markDirty();
  }, { count: updates.length });
}

export function updateEffect(
  itemId: string,
  effectId: string,
  updates: Partial<{ effect: VisualEffect; enabled: boolean }>
): void {
  execute('UPDATE_EFFECT', () => {
    useItemsStore.getState()._updateEffect(itemId, effectId, updates);
    useTimelineSettingsStore.getState().markDirty();
  }, { itemId, effectId });
}

export function removeEffect(itemId: string, effectId: string): void {
  execute('REMOVE_EFFECT', () => {
    useItemsStore.getState()._removeEffect(itemId, effectId);
    useTimelineSettingsStore.getState().markDirty();
  }, { itemId, effectId });
}

export function toggleEffect(itemId: string, effectId: string): void {
  execute('TOGGLE_EFFECT', () => {
    useItemsStore.getState()._toggleEffect(itemId, effectId);
    useTimelineSettingsStore.getState().markDirty();
  }, { itemId, effectId });
}

// ── Effects clipboard (module-level, no store needed) ──────────────────────
let _effectsClipboard: VisualEffect[] | null = null;

export function copyEffectsFromItem(itemId: string): boolean {
  const item = useItemsStore.getState().items.find((i) => i.id === itemId);
  if (!item || !item.effects || item.effects.length === 0) return false;
  // Deep-clone so future edits don't mutate the clipboard
  _effectsClipboard = JSON.parse(JSON.stringify(item.effects)) as VisualEffect[];
  return true;
}

export function hasEffectsInClipboard(): boolean {
  return _effectsClipboard !== null && _effectsClipboard.length > 0;
}

export function pasteEffectsToItems(itemIds: string[]): void {
  if (!_effectsClipboard || _effectsClipboard.length === 0) return;
  const clipboard = _effectsClipboard;
  execute('PASTE_EFFECTS', () => {
    const updates = itemIds.map((itemId) => ({
      itemId,
      // Give each pasted effect a fresh id to avoid collisions
      effects: clipboard.map((e) => ({ ...e, id: crypto.randomUUID() })),
    }));
    useItemsStore.getState()._addEffects(updates);
    useTimelineSettingsStore.getState().markDirty();
  }, { itemIds, count: clipboard.length });
}
