import {
  Brain,
  ChevronDown,
  Play,
  Sparkles,
  StopCircle,
  Wand2,
  Zap,
  Video,
  Film,
  BookOpen,
  Smartphone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAiDirector } from '../hooks/use-ai-director';
import { useAiDirectorStore } from '../stores/ai-director-store';
import {
  AI_DIRECTOR_PRESETS,
  type AiDirectorPreset,
} from '../types';
import { AiDirectorProgress } from './ai-director-progress';
import { AiDirectorPreview } from './ai-director-preview';
import { OllamaStatusIndicator } from './ollama-status';

const PRESET_ICONS: Record<string, React.ReactNode> = {
  smartphone: <Smartphone className="h-4 w-4" />,
  video: <Video className="h-4 w-4" />,
  film: <Film className="h-4 w-4" />,
  'book-open': <BookOpen className="h-4 w-4" />,
  zap: <Zap className="h-4 w-4" />,
};

interface AiDirectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AiDirectorDialog({ open, onOpenChange }: AiDirectorDialogProps) {
  const {
    input,
    setInput,
    progress,
    plan,
    error,
    isExecuting,
    generatePlan,
    applyPlan,
    cancel,
  } = useAiDirector();

  const selectedPreset = AI_DIRECTOR_PRESETS.find(
    (p) => p.id === input.presetId,
  );

  const handlePresetSelect = (preset: AiDirectorPreset) => {
    setInput({ presetId: preset.id });
  };

  const isComplete = progress?.phase === 'complete' && plan;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Brain className="h-5 w-5 text-primary" />
            AI Director
          </DialogTitle>
          <DialogDescription>
            Décris le montage que tu veux, et l'IA s'occupe du reste.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Preset Selector */}
          <div className="space-y-2">
            <Label>Style de montage</Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full justify-between"
                  disabled={isExecuting}
                >
                  <span className="flex items-center gap-2">
                    {selectedPreset
                      ? PRESET_ICONS[selectedPreset.icon] ?? <Sparkles className="h-4 w-4" />
                      : <Sparkles className="h-4 w-4" />}
                    {selectedPreset?.name ?? 'Sélectionner un preset'}
                  </span>
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-full">
                {AI_DIRECTOR_PRESETS.map((preset) => (
                  <DropdownMenuItem
                    key={preset.id}
                    onClick={() => handlePresetSelect(preset)}
                    className="flex items-center gap-2"
                  >
                    {PRESET_ICONS[preset.icon] ?? <Sparkles className="h-4 w-4" />}
                    <div className="flex flex-col">
                      <span>{preset.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {preset.description}
                      </span>
                    </div>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Prompt Input */}
          <div className="space-y-2">
            <Label>Décris ton montage</Label>
            <textarea
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring min-h-[100px] resize-none"
              placeholder="Ex: Monte ces clips en vidéo TikTok dynamique avec des transitions rapides au beat..."
              value={input.prompt}
              onChange={(e) => setInput({ prompt: e.target.value })}
              disabled={isExecuting}
            />
          </div>

          {/* Ollama Status */}
          <OllamaStatusIndicator />

          {/* Progress */}
          {progress && (
            <AiDirectorProgress progress={progress} />
          )}

          {/* Preview */}
          {isComplete && plan && (
            <AiDirectorPreview plan={plan} />
          )}

          {/* Error */}
          {error && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          {isExecuting ? (
            <Button variant="outline" onClick={cancel} className="gap-2">
              <StopCircle className="h-4 w-4" />
              Annuler
            </Button>
          ) : isComplete ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => { useAiDirectorStore.getState().reset(); }}>
                Nouveau plan
              </Button>
              <Button onClick={applyPlan} className="gap-2 glow-primary-sm">
                <Play className="h-4 w-4" />
                Appliquer le montage
              </Button>
            </div>
          ) : (
            <Button
              onClick={generatePlan}
              disabled={!input.prompt.trim() || isExecuting}
              className="gap-2 glow-primary-sm"
            >
              <Wand2 className="h-4 w-4" />
              Générer le montage
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
