import { Loader2 } from 'lucide-react';
import type { AiDirectorProgress as AiDirectorProgressType } from '../types';

const PHASE_LABELS: Record<string, string> = {
  connecting: 'Connexion',
  sampling: 'Échantillonnage',
  analyzing: 'Analyse IA',
  parsing: 'Parsing',
  validation: 'Validation',
  applying: 'Application',
  complete: 'Terminé',
  error: 'Erreur',
};

interface AiDirectorProgressProps {
  progress: AiDirectorProgressType;
}

export function AiDirectorProgress({ progress }: AiDirectorProgressProps) {
  const isComplete = progress.phase === 'complete';
  const isError = progress.phase === 'error';
  const isActive = !isComplete && !isError;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-2">
          {isActive && <Loader2 className="h-3 w-3 animate-spin" />}
          <span className="font-medium">
            {PHASE_LABELS[progress.phase] ?? progress.phase}
          </span>
        </span>
        <span className="text-muted-foreground">
          {Math.round(progress.percent)}%
        </span>
      </div>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className={`h-full w-full flex-1 transition-all ${
            isError ? 'bg-destructive' : isComplete ? 'bg-green-500' : 'bg-primary'
          }`}
          style={{ transform: `translateX(-${100 - progress.percent}%)` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{progress.message}</p>
      {progress.detail && (
        <p className="text-xs text-muted-foreground/70">{progress.detail}</p>
      )}
    </div>
  );
}
