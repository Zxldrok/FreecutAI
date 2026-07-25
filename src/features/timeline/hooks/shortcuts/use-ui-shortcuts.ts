/**
 * UI shortcuts: S (snap toggle), Z (zoom to fit), Shift+Z (zoom to 100%),
 * Alt+Z (zoom to selection), Ctrl+Alt+C/V (copy/paste effects), Undo/Redo.
 */

import { useHotkeys } from 'react-hotkeys-hook';
import { useTimelineStore } from '../../stores/timeline-store';
import { useZoomStore, getZoomTo100Handler } from '../../stores/zoom-store';
import { usePlaybackStore } from '@/shared/state/playback';
import { useSelectionStore } from '@/shared/state/selection';
import { HOTKEYS, HOTKEY_OPTIONS } from '@/config/hotkeys';
import { copyEffectsFromItem, pasteEffectsToItems } from '../../stores/actions/effect-actions';
import { toast } from 'sonner';
import type { TimelineShortcutCallbacks } from '../use-timeline-shortcuts';

export function useUIShortcuts(callbacks: TimelineShortcutCallbacks) {
  const toggleSnap = useTimelineStore((s) => s.toggleSnap);

  useHotkeys(HOTKEYS.UNDO, (e) => {
    e.preventDefault();
    useTimelineStore.temporal.getState().undo();
    callbacks.onUndo?.();
  }, { ...HOTKEY_OPTIONS, enableOnFormTags: true }, [callbacks]);

  useHotkeys(HOTKEYS.REDO, (e) => {
    e.preventDefault();
    useTimelineStore.temporal.getState().redo();
    callbacks.onRedo?.();
  }, { ...HOTKEY_OPTIONS, enableOnFormTags: true }, [callbacks]);

  useHotkeys(HOTKEYS.TOGGLE_SNAP, (e) => {
    e.preventDefault();
    toggleSnap();
  }, HOTKEY_OPTIONS, [toggleSnap]);


  // Z — Zoom to fit all content
  useHotkeys(HOTKEYS.ZOOM_TO_FIT, (e) => {
    e.preventDefault();
    if (callbacks.onZoomToFit) { callbacks.onZoomToFit(); return; }
    const container = document.querySelector('.timeline-container') as HTMLElement | null;
    if (!container) return;
    const fps = useTimelineStore.getState().fps;
    const items = useTimelineStore.getState().items;
    const contentDuration = Math.max(10, items.reduce((max, item) => {
      return Math.max(max, (item.from + item.durationInFrames) / fps);
    }, 0));
    useZoomStore.getState().zoomToFit(container.clientWidth, contentDuration);
    container.scrollLeft = 0;
  }, HOTKEY_OPTIONS, [callbacks]);

  // Shift+Z — Zoom to 100% at playhead
  useHotkeys(HOTKEYS.ZOOM_TO_100, (e) => {
    e.preventDefault();
    const { currentFrame, previewFrame } = usePlaybackStore.getState();
    const handler = getZoomTo100Handler();
    handler?.(previewFrame ?? currentFrame);
  }, HOTKEY_OPTIONS, []);

  // Alt+Z — Zoom to selection
  useHotkeys(HOTKEYS.ZOOM_TO_SELECTION, (e) => {
    e.preventDefault();
    const selectedIds = useSelectionStore.getState().selectedItemIds;
    if (selectedIds.length === 0) return;
    const items = useTimelineStore.getState().items;
    const fps = useTimelineStore.getState().fps;
    const sel = items.filter((i) => selectedIds.includes(i.id));
    if (sel.length === 0) return;
    const minFrame = Math.min(...sel.map((i) => i.from));
    const maxFrame = Math.max(...sel.map((i) => i.from + i.durationInFrames));
    const durationSec = Math.max(1, (maxFrame - minFrame) / fps);
    const container = document.querySelector('.timeline-container') as HTMLElement | null;
    if (!container) return;
    useZoomStore.getState().zoomToFit(container.clientWidth * 0.8, durationSec);
    const pps = useZoomStore.getState().pixelsPerSecond;
    container.scrollLeft = Math.max(0, (minFrame / fps) * pps - 40);
  }, HOTKEY_OPTIONS, []);


  // Ctrl+Alt+C — Copy effects from first selected clip
  useHotkeys(HOTKEYS.COPY_EFFECTS, (e) => {
    e.preventDefault();
    const selectedIds = useSelectionStore.getState().selectedItemIds;
    if (selectedIds.length === 0) return;
    const ok = copyEffectsFromItem(selectedIds[0]!);
    if (ok) toast.success('Effects copied');
    else toast.info('No effects on selected clip');
  }, HOTKEY_OPTIONS, []);

  // Ctrl+Alt+V — Paste effects to all selected clips
  useHotkeys(HOTKEYS.PASTE_EFFECTS, (e) => {
    e.preventDefault();
    const selectedIds = useSelectionStore.getState().selectedItemIds;
    if (selectedIds.length === 0) return;
    pasteEffectsToItems([...selectedIds]);
    toast.success(`Effects pasted to ${selectedIds.length} clip${selectedIds.length > 1 ? 's' : ''}`);
  }, HOTKEY_OPTIONS, []);
}
