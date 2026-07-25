/**
 * Editing shortcuts: Delete, Ripple Delete, Join, Split, Keyframes, Snap to Playhead.
 */

import { useCallback } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { usePlaybackStore } from '@/shared/state/playback';
import { useTimelineStore } from '../../stores/timeline-store';
import { useSelectionStore } from '@/shared/state/selection';
import { HOTKEYS, HOTKEY_OPTIONS } from '@/config/hotkeys';
import { canJoinMultipleItems } from '@/features/timeline/utils/clip-utils';
import { insertFreezeFrame, snapSelectedToPlayhead } from '../../stores/actions/item-actions';
import type { TransformProperties } from '@/types/transform';
import type { TimelineShortcutCallbacks } from '../use-timeline-shortcuts';
import { useClearKeyframesDialogStore } from '@/shared/state/clear-keyframes-dialog';

export function useEditingShortcuts(callbacks: TimelineShortcutCallbacks) {
  const selectedItemIds = useSelectionStore((s) => s.selectedItemIds);
  const selectedMarkerId = useSelectionStore((s) => s.selectedMarkerId);
  const selectedTransitionId = useSelectionStore((s) => s.selectedTransitionId);
  const clearSelection = useSelectionStore((s) => s.clearSelection);
  const removeItems = useTimelineStore((s) => s.removeItems);
  const removeMarker = useTimelineStore((s) => s.removeMarker);
  const removeTransition = useTimelineStore((s) => s.removeTransition);
  const rippleDeleteItems = useTimelineStore((s) => s.rippleDeleteItems);
  const updateItemsTransformMap = useTimelineStore((s) => s.updateItemsTransformMap);
  const joinItems = useTimelineStore((s) => s.joinItems);
  const splitItem = useTimelineStore((s) => s.splitItem);
  const items = useTimelineStore((s) => s.items);

  const nudgeSelectedVisualItems = useCallback((deltaX: number, deltaY: number) => {
    if (selectedItemIds.length === 0 || (deltaX === 0 && deltaY === 0)) return;
    const transforms = new Map<string, Partial<TransformProperties>>();
    for (const itemId of selectedItemIds) {
      const item = items.find((e) => e.id === itemId);
      if (!item || item.type === 'audio') continue;
      const t = item.transform ?? { x: 0, y: 0 };
      transforms.set(itemId, { ...t, x: Math.round((t.x ?? 0) + deltaX), y: Math.round((t.y ?? 0) + deltaY) });
    }
    if (transforms.size > 0) updateItemsTransformMap(transforms, { operation: 'move' });
  }, [selectedItemIds, items, updateItemsTransformMap]);

  const deleteHandler = useCallback((event: KeyboardEvent) => {
    if (selectedTransitionId) { event.preventDefault(); removeTransition(selectedTransitionId); clearSelection(); return; }
    if (selectedMarkerId) { event.preventDefault(); removeMarker(selectedMarkerId); clearSelection(); return; }
    if (selectedItemIds.length > 0) { event.preventDefault(); removeItems(selectedItemIds); callbacks.onDelete?.(); }
  }, [selectedItemIds, selectedMarkerId, selectedTransitionId, removeItems, removeMarker, removeTransition, clearSelection, callbacks]);

  useHotkeys(HOTKEYS.DELETE_SELECTED, deleteHandler, HOTKEY_OPTIONS, [deleteHandler]);
  useHotkeys(HOTKEYS.DELETE_SELECTED_ALT, deleteHandler, HOTKEY_OPTIONS, [deleteHandler]);

  useHotkeys(HOTKEYS.RIPPLE_DELETE, (e) => {
    if (selectedItemIds.length > 0) { e.preventDefault(); rippleDeleteItems(selectedItemIds); clearSelection(); callbacks.onDelete?.(); }
  }, HOTKEY_OPTIONS, [selectedItemIds, rippleDeleteItems, clearSelection, callbacks]);

  useHotkeys(HOTKEYS.RIPPLE_DELETE_ALT, (e) => {
    if (selectedItemIds.length > 0) { e.preventDefault(); rippleDeleteItems(selectedItemIds); clearSelection(); callbacks.onDelete?.(); }
  }, HOTKEY_OPTIONS, [selectedItemIds, rippleDeleteItems, clearSelection, callbacks]);

  useHotkeys(HOTKEYS.NUDGE_LEFT,       (e) => { e.preventDefault(); nudgeSelectedVisualItems(-1, 0);  }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_RIGHT,      (e) => { e.preventDefault(); nudgeSelectedVisualItems(1, 0);   }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_UP,         (e) => { e.preventDefault(); nudgeSelectedVisualItems(0, -1);  }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_DOWN,       (e) => { e.preventDefault(); nudgeSelectedVisualItems(0, 1);   }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_LEFT_LARGE, (e) => { e.preventDefault(); nudgeSelectedVisualItems(-10, 0); }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_RIGHT_LARGE,(e) => { e.preventDefault(); nudgeSelectedVisualItems(10, 0);  }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_UP_LARGE,   (e) => { e.preventDefault(); nudgeSelectedVisualItems(0, -10); }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);
  useHotkeys(HOTKEYS.NUDGE_DOWN_LARGE, (e) => { e.preventDefault(); nudgeSelectedVisualItems(0, 10);  }, HOTKEY_OPTIONS, [nudgeSelectedVisualItems]);

  useHotkeys(HOTKEYS.JOIN_ITEMS, (e) => {
    if (selectedItemIds.length < 2) return;
    const sel = selectedItemIds.map((id) => items.find((i) => i.id === id)).filter(Boolean) as typeof items;
    if (canJoinMultipleItems(sel)) { e.preventDefault(); joinItems(selectedItemIds); }
  }, HOTKEY_OPTIONS, [selectedItemIds, items, joinItems]);

  useHotkeys(HOTKEYS.SPLIT_AT_PLAYHEAD, (e) => {
    e.preventDefault();
    const { previewFrame, currentFrame } = usePlaybackStore.getState();
    const splitFrame = previewFrame ?? currentFrame;
    items.filter((i) => i.type !== 'composition' && splitFrame > i.from && splitFrame < i.from + i.durationInFrames)
         .forEach((i) => splitItem(i.id, splitFrame));
  }, HOTKEY_OPTIONS, [items, splitItem]);

  useHotkeys(HOTKEYS.FREEZE_FRAME, (e) => {
    if (selectedItemIds.length !== 1) return;
    const currentFrame = usePlaybackStore.getState().currentFrame;
    const item = items.find((i) => i.id === selectedItemIds[0]);
    if (!item || item.type !== 'video') return;
    if (currentFrame <= item.from || currentFrame >= item.from + item.durationInFrames) return;
    e.preventDefault();
    void insertFreezeFrame(item.id, currentFrame);
  }, HOTKEY_OPTIONS, [selectedItemIds, items]);

  useHotkeys(HOTKEYS.CLEAR_KEYFRAMES, (e) => {
    if (selectedItemIds.length === 0) return;
    e.preventDefault();
    const kf = useTimelineStore.getState().keyframes;
    const withKf = selectedItemIds.filter((id) => kf.find((k) => k.itemId === id)?.properties.some((p) => p.keyframes.length > 0));
    if (withKf.length > 0) useClearKeyframesDialogStore.getState().openClearAll(withKf);
  }, HOTKEY_OPTIONS, [selectedItemIds]);

  // Shift+P — Snap selected clips' start to playhead
  useHotkeys(HOTKEYS.SNAP_TO_PLAYHEAD, (e) => {
    if (selectedItemIds.length === 0) return;
    e.preventDefault();
    snapSelectedToPlayhead([...selectedItemIds], usePlaybackStore.getState().currentFrame);
  }, HOTKEY_OPTIONS, [selectedItemIds]);
}
