import { useState, useCallback } from 'react';
import { Gauge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { useSelectionStore } from '@/shared/state/selection';
import {
  rateStretchItem,
  splitItem,
  useTimelineStore,
} from '@/features/editor/deps/timeline-contract';
import { toast } from 'sonner';

interface SpeedRampDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Apply a speed ramp by splitting the clip into N segments with linearly interpolated speeds. */
function applySpeedRamp(itemId: string, startSpeed: number, endSpeed: number, steps: number) {
  const items = useTimelineStore.getState().items;
  const item = items.find((i) => i.id === itemId);
  if (!item || (item.type !== 'video' && item.type !== 'audio')) return false;
  if (Math.abs(startSpeed - endSpeed) < 0.01) {
    rateStretchItem(item.id, item.from, item.durationInFrames, startSpeed);
    return true;
  }
  const segmentDuration = Math.floor(item.durationInFrames / steps);
  if (segmentDuration < 2) return false;

  let currentId = itemId;
  let splitFrom = item.from;

  for (let s = 0; s < steps; s++) {
    const t = s / (steps - 1 || 1);
    const speed = startSpeed + t * (endSpeed - startSpeed);
    const freshItem = useTimelineStore.getState().items.find((i) => i.id === currentId);
    if (!freshItem) break;
    if (s < steps - 1) {
      const splitFrame = freshItem.from + segmentDuration;
      if (splitFrame >= freshItem.from + freshItem.durationInFrames) break;
      const result = splitItem(currentId, splitFrame);
      if (!result) break;
      rateStretchItem(result.leftItem.id, result.leftItem.from, result.leftItem.durationInFrames, Math.max(0.1, speed));
      currentId = result.rightItem.id;
      splitFrom = result.rightItem.from;
    } else {
      rateStretchItem(currentId, splitFrom, freshItem.durationInFrames, Math.max(0.1, speed));
    }
  }
  return true;
}

export function SpeedRampDialog({ open, onOpenChange }: SpeedRampDialogProps) {
  const [startSpeed, setStartSpeed] = useState(0.5);
  const [endSpeed, setEndSpeed] = useState(2.0);
  const [steps, setSteps] = useState(5);

  const handleApply = useCallback(() => {
    const selectedIds = [...useSelectionStore.getState().selectedItemIds];
    let applied = 0;
    for (const id of selectedIds) {
      if (applySpeedRamp(id, startSpeed, endSpeed, steps)) applied++;
    }
    if (applied > 0) {
      toast.success(`Speed ramp applied to ${applied} clip${applied > 1 ? 's' : ''}`);
    } else {
      toast.error('Speed ramp: select a video or audio clip first');
    }
    onOpenChange(false);
  }, [startSpeed, endSpeed, steps, onOpenChange]);

  const fmt = (v: number) => `${v.toFixed(2)}x`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gauge className="h-4 w-4" /> Speed Ramp
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <div className="flex justify-between"><Label>Start speed</Label><span className="text-sm font-mono text-muted-foreground">{fmt(startSpeed)}</span></div>
            <Slider min={0.1} max={4} step={0.05} value={[startSpeed]} onValueChange={([v]) => setStartSpeed(v!)} />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between"><Label>End speed</Label><span className="text-sm font-mono text-muted-foreground">{fmt(endSpeed)}</span></div>
            <Slider min={0.1} max={4} step={0.05} value={[endSpeed]} onValueChange={([v]) => setEndSpeed(v!)} />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between"><Label>Steps (segments)</Label><span className="text-sm font-mono text-muted-foreground">{steps}</span></div>
            <Slider min={2} max={12} step={1} value={[steps]} onValueChange={([v]) => setSteps(v!)} />
            <p className="text-xs text-muted-foreground">More steps = smoother ramp, more clips on the timeline.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleApply} className="gap-1.5"><Gauge className="h-3.5 w-3.5" />Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
