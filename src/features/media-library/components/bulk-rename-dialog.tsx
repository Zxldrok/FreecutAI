import { useState, useCallback } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useMediaLibraryStore } from '../stores/media-library-store';
import { updateMedia } from '@/infrastructure/storage/indexeddb';
import { toast } from 'sonner';

interface BulkRenameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BulkRenameDialog({ open, onOpenChange }: BulkRenameDialogProps) {
  const [prefix, setPrefix] = useState('');
  const [startIndex, setStartIndex] = useState(1);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [mode, setMode] = useState<'sequence' | 'replace'>('sequence');

  const selectedMediaIds = useMediaLibraryStore((s) => s.selectedMediaIds);
  const mediaById = useMediaLibraryStore((s) => s.mediaById);

  const handleApply = useCallback(async () => {
    if (selectedMediaIds.length === 0) return;
    let renamed = 0;
    for (let i = 0; i < selectedMediaIds.length; i++) {
      const id = selectedMediaIds[i]!;
      const media = mediaById[id];
      if (!media) continue;
      const ext = media.fileName.includes('.') ? '.' + media.fileName.split('.').pop() : '';
      let newName: string;
      if (mode === 'sequence') {
        const pad = String(startIndex + i).padStart(2, '0');
        newName = `${prefix || 'clip'}_${pad}${ext}`;
      } else {
        newName = media.fileName.replaceAll(find, replace);
      }
      try {
        await updateMedia(id, { fileName: newName });
        renamed++;
      } catch { /* skip */ }
    }
    // Reload store
    if (renamed > 0) {
      await useMediaLibraryStore.getState().loadMediaItems();
      toast.success(`Renamed ${renamed} file${renamed > 1 ? 's' : ''}`);
    }
    onOpenChange(false);
  }, [selectedMediaIds, mediaById, mode, prefix, startIndex, find, replace, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="h-4 w-4" /> Bulk Rename ({selectedMediaIds.length} files)
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="flex gap-2">
            <Button size="sm" variant={mode === 'sequence' ? 'default' : 'outline'} onClick={() => setMode('sequence')} className="flex-1">Sequence</Button>
            <Button size="sm" variant={mode === 'replace' ? 'default' : 'outline'} onClick={() => setMode('replace')} className="flex-1">Find & Replace</Button>
          </div>
          {mode === 'sequence' ? (
            <>
              <div className="space-y-1">
                <Label>Prefix</Label>
                <Input placeholder="clip" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Start index</Label>
                <Input type="number" min={0} value={startIndex} onChange={(e) => setStartIndex(Number(e.target.value))} />
              </div>
              <p className="text-xs text-muted-foreground">Result: <code>{(prefix || 'clip')}_01.mp4</code>, <code>{(prefix || 'clip')}_02.mp4</code>…</p>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <Label>Find</Label>
                <Input placeholder="old text" value={find} onChange={(e) => setFind(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Replace with</Label>
                <Input placeholder="new text" value={replace} onChange={(e) => setReplace(e.target.value)} />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleApply} className="gap-1.5"><Pencil className="h-3.5 w-3.5" />Rename</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
