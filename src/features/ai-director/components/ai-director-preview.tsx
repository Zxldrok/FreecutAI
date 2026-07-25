import {
  Film,
  Layers,
  Music,
  Sparkles,
  Type,
  Wand2,
} from 'lucide-react';
import type { AiDirectorPlan } from '../types';

interface AiDirectorPreviewProps {
  plan: AiDirectorPlan;
}

export function AiDirectorPreview({ plan }: AiDirectorPreviewProps) {
  const totalItems = plan.tracks.reduce((sum, t) => sum + t.items.length, 0);

  return (
    <div className="space-y-3 rounded-md border border-border bg-card p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Sparkles className="h-4 w-4 text-primary" />
        Plan de montage
      </div>

      <p className="text-xs text-muted-foreground">{plan.summary}</p>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <Film className="h-3 w-3 text-muted-foreground" />
          <span>{totalItems} clips</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Layers className="h-3 w-3 text-muted-foreground" />
          <span>{plan.tracks.length} pistes</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Wand2 className="h-3 w-3 text-muted-foreground" />
          <span>{plan.transitions.length} transitions</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-muted-foreground" />
          <span>{plan.effects.length} effets</span>
        </div>
        {plan.keyframes.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Music className="h-3 w-3 text-muted-foreground" />
            <span>{plan.keyframes.length} keyframes</span>
          </div>
        )}
        {plan.textOverlays.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Type className="h-3 w-3 text-muted-foreground" />
            <span>{plan.textOverlays.length} textes</span>
          </div>
        )}
      </div>

      {plan.tracks.map((track, tIdx) => (
        <div key={tIdx} className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">
            {track.trackName}
          </div>
          <div className="flex gap-1">
            {track.items.map((item, iIdx) => (
              <div
                key={iIdx}
                className="h-6 flex-1 rounded bg-primary/20 text-[10px] flex items-center justify-center text-primary/70"
                title={`Clip ${item.mediaIndex}: ${item.durationInFrames} frames`}
              >
                {item.mediaIndex}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
