import { useState, useCallback } from 'react';
import { Scissors } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  autoCutItems,
  type AutoCutOptions,
  useTimelineStore,
} from '@/features/editor/deps/timeline-contract';
import { useSelectionStore } from '@/shared/state/selection';

interface AutoCutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AutoCutDialog({ open, onOpenChange }: AutoCutDialogProps) {
  const [thresholdDb, setThresholdDb] = useState(-40);
  const [minSilenceMs, setMinSilenceMs] = useState(500);
  const [paddingMs, setPaddingMs] = useState(50);
  const [scope, setScope] = useState<'selected' | 'all'>('all');
  const [addMarkers, setAddMarkers] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');

  const handleApply = useCallback(async () => {
    const allItems = useTimelineStore.getState().items;
    const selectedIds = useSelectionStore.getState().selectedItemIds;
    let targets = allItems.filter((i) => i.type === 'video' || i.type === 'audio');
    if (scope === 'selected' && selectedIds.length > 0) {
      targets = targets.filter((i) => selectedIds.includes(i.id));
    }
    if (targets.length === 0) return;
    const options: AutoCutOptions = { thresholdDb, minSilenceDurationMs: minSilenceMs, paddingMs };
    setRunning(true);
    setProgress(0);
    try {
      await autoCutItems(
        targets.map((i) => i.id),
        options,
        (idx, total, p) => {
          setProgress(Math.round(((idx + p) / total) * 100));
          setProgressLabel(`Analyse ${idx + 1}/${total}...`);
        },
        addMarkers
      );
    } finally {
      setRunning(false); setProgress(0); setProgressLabel('');
      onOpenChange(false);
    }
  }, [thresholdDb, minSilenceMs, paddingMs, scope, addMarkers, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={running ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="h-4 w-4" /> Auto Cut — Silence Detection
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <div className="flex justify-between"><Label>Silence threshold</Label><span className="text-sm font-mono text-muted-foreground">{thresholdDb} dB</span></div>
            <Slider min={-70} max={-10} step={1} value={[thresholdDb]} onValueChange={([v]) => setThresholdDb(v!)} disabled={running} />
            <p className="text-xs text-muted-foreground">Audio below this level is considered silence. Lower = stricter.</p>
          </div>
          <div className="space-y-2">
            <div className="flex justify-between"><Label>Minimum silence duration</Label><span className="text-sm font-mono text-muted-foreground">{minSilenceMs} ms</span></div>
            <Slider min={100} max={3000} step={50} value={[minSilenceMs]} onValueChange={([v]) => setMinSilenceMs(v!)} disabled={running} />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between"><Label>Padding around cuts</Label><span className="text-sm font-mono text-muted-foreground">{paddingMs} ms</span></div>
            <Slider min={0} max={500} step={10} value={[paddingMs]} onValueChange={([v]) => setPaddingMs(v!)} disabled={running} />
          </div>
          <div className="space-y-2">
            <Label>Apply to</Label>
            <div className="flex gap-2">
              <Button size="sm" variant={scope === 'all' ? 'default' : 'outline'} onClick={() => setScope('all')} disabled={running} className="flex-1">All clips</Button>
              <Button size="sm" variant={scope === 'selected' ? 'default' : 'outline'} onClick={() => setScope('selected')} disabled={running} className="flex-1">Selected only</Button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="add-markers" checked={addMarkers} onChange={(e) => setAddMarkers(e.target.checked)} disabled={running} className="h-4 w-4 rounded border border-input" />
            <Label htmlFor="add-markers" className="cursor-pointer">Add markers at cut points</Label>
          </div>
          {running && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-muted-foreground"><span>{progressLabel}</span><span>{progress}%</span></div>
              <Progress value={progress} className="h-2" />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={running}>Cancel</Button>
          <Button onClick={handleApply} disabled={running} className="gap-1.5">
            <Scissors className="h-3.5 w-3.5" />{running ? 'Cutting...' : 'Apply Auto Cut'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
