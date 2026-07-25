import { useCallback, useState } from 'react';
import { Loader2, Smartphone, Sparkles, Type, Volume2, Wand2, Zap, Globe, Palette, Film, Save, Download, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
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
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import {
  processTikTokAutoEdit,
  type TikTokAutoEditOptions,
  type TikTokAutoEditProgress,
} from '@/features/editor/deps/timeline-contract';
import {
  getAllPlatformPresets,
  type PlatformId,
  type PlatformPreset,
} from '@/features/timeline/services/platform-preset-service';
import {
  VISUAL_PRESETS,
  type VisualPresetId,
} from '@/features/timeline/services/tiktok-auto-edit-service';
import {
  getAllTemplates,
  saveTemplate,
  deleteTemplate,
  type AutoEditTemplate,
} from '@/features/timeline/services/auto-edit-template-service';
import type { CaptionAnimationStyle } from '@/features/timeline/services/caption-animation-service';
import type { TranslationLanguage } from '@/features/timeline/services/caption-translation-service';

interface TikTokAutoEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Scope = NonNullable<TikTokAutoEditOptions['scope']>;

const SCOPE_OPTIONS: Array<{ value: Scope; label: string; description: string }> = [
  {
    value: 'auto',
    label: 'Automatique',
    description: 'D\'abord les clips sélectionnés sur la timeline, puis les médias sélectionnés, sinon tous les clips de la timeline.',
  },
  {
    value: 'timeline-selection',
    label: 'Clips sélectionnés',
    description: 'Traite uniquement les clips vidéo sélectionnés sur la timeline.',
  },
  {
    value: 'media-selection',
    label: 'Médias sélectionnés',
    description: 'Utilise les vidéos sélectionnées dans la bibliothèque et les place sur la timeline si nécessaire.',
  },
  {
    value: 'all-video-clips',
    label: 'Tous les clips',
    description: 'Traite tous les clips vidéo déjà placés sur la timeline.',
  },
];

const CAPTION_ANIMATION_OPTIONS: Array<{ value: CaptionAnimationStyle; label: string; description: string }> = [
  { value: 'karaoke', label: 'Karaoke', description: 'Le mot actuel est en couleur, les précédents restent blancs.' },
  { value: 'pop-in', label: 'Pop-in', description: 'Chaque mot apparaît avec un effet d\'apparition.' },
  { value: 'highlight', label: 'Surlignage', description: 'Le mot actuel a un fond coloré.' },
  { value: 'bounce', label: 'Rebond', description: 'Le mot actuel "saute" légèrement.' },
  { value: 'none', label: 'Aucune', description: 'Pas d\'animation, texte statique.' },
];

const LANGUAGE_OPTIONS: Array<{ value: TranslationLanguage; label: string }> = [
  { value: 'fr', label: 'Français' },
  { value: 'en', label: 'Anglais' },
  { value: 'es', label: 'Espagnol' },
  { value: 'de', label: 'Allemand' },
  { value: 'pt', label: 'Portugais' },
  { value: 'it', label: 'Italien' },
  { value: 'nl', label: 'Néerlandais' },
];

function ScopeButton({
  active,
  description,
  label,
  onClick,
}: {
  active: boolean;
  description: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
        active
          ? 'border-primary bg-primary/10 text-foreground'
          : 'border-border bg-muted/20 text-muted-foreground hover:border-primary/40 hover:text-foreground'
      }`}
    >
      <div className="text-sm font-medium">{label}</div>
      <div className="mt-1 text-xs leading-relaxed">{description}</div>
    </button>
  );
}

function PlatformButton({
  active,
  preset,
  onClick,
}: {
  active: boolean;
  preset: PlatformPreset;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
        active
          ? 'border-primary bg-primary/10 text-foreground'
          : 'border-border bg-muted/20 text-muted-foreground hover:border-primary/40 hover:text-foreground'
      }`}
    >
      <div className="text-sm font-medium">{preset.name}</div>
      <div className="mt-1 text-xs leading-relaxed">{preset.description}</div>
    </button>
  );
}

export function TikTokAutoEditDialog({ open, onOpenChange }: TikTokAutoEditDialogProps) {
  const [scope, setScope] = useState<Scope>('auto');
  const [platformId, setPlatformId] = useState<PlatformId>('tiktok');
  const [convertToVertical, setConvertToVertical] = useState(false);
  const [cutSilence, setCutSilence] = useState(false);
  const [trimLowActivity, setTrimLowActivity] = useState(false);
  const [addCaptions, setAddCaptions] = useState(true);
  const [addDynamicMotion, setAddDynamicMotion] = useState(false);
  const [aggressiveMotion, setAggressiveMotion] = useState(false);
  const [punchierCaptions, setPunchierCaptions] = useState(false);
  const [boostVisuals, setBoostVisuals] = useState(false);
  const [normalizeAudio, setNormalizeAudio] = useState(false);
  const [cleanupAudio, setCleanupAudio] = useState(false);
  const [useBeatSync, setUseBeatSync] = useState(false);
  const [useSmartCuts, setUseSmartCuts] = useState(false);
  const [useSmartCamera, setUseSmartCamera] = useState(false);
  const [visualPreset, setVisualPreset] = useState<VisualPresetId>('standard');
  const [captionAnimation, setCaptionAnimation] = useState<CaptionAnimationStyle>('karaoke');
  const [captionLanguage, setCaptionLanguage] = useState<TranslationLanguage>('fr');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<TikTokAutoEditProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateName, setTemplateName] = useState('');

  const platformPresets = getAllPlatformPresets();
  const visualPresetEntries = Object.entries(VISUAL_PRESETS);
  const templates = getAllTemplates();

  const resetState = useCallback(() => {
    setRunning(false);
    setProgress(null);
    setErrorMessage(null);
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (running) {
      return;
    }

    if (!nextOpen) {
      resetState();
    }

    onOpenChange(nextOpen);
  }, [onOpenChange, resetState, running]);

  const handlePlatformChange = useCallback((id: PlatformId) => {
    setPlatformId(id);
    const preset = platformPresets.find((p) => p.id === id);
    if (preset) {
      setConvertToVertical(preset.defaultOptions?.convertToVertical ?? false);
      setAggressiveMotion(preset.aggressiveMotion);
      setPunchierCaptions(preset.punchierCaptions);
      setVisualPreset(preset.visualPreset);
      setCaptionAnimation(preset.captionStyle);
      setCaptionLanguage(preset.captionLanguage);
    }
  }, [platformPresets]);

  const handleApplyTemplate = useCallback((template: AutoEditTemplate) => {
    setPlatformId(template.platformId);
    setConvertToVertical(template.options?.convertToVertical ?? false);
    setCutSilence(template.options?.cutSilence ?? false);
    setTrimLowActivity(template.options.trimLowActivity ?? false);
    setAddCaptions(template.options.addCaptions ?? true);
    setAddDynamicMotion(template.options.addDynamicMotion ?? false);
    setAggressiveMotion(template.options.aggressiveMotion ?? false);
    setPunchierCaptions(template.options.punchierCaptions ?? false);
    setBoostVisuals(template.options.boostVisuals ?? false);
    setNormalizeAudio(template.options.normalizeAudio ?? false);
    setCleanupAudio(template.options?.cleanupAudio ?? false);
    setUseSmartCamera(template.options?.useSmartCamera ?? false);
    setVisualPreset(template.visualPreset);
    setCaptionAnimation(template.captionStyle);
    setCaptionLanguage(template.captionLanguage);
    setShowTemplates(false);
    toast.success(`Template "${template.name}" appliqué`);
  }, []);

  const handleSaveTemplate = useCallback(() => {
    if (!templateName.trim()) {
      toast.error('Entre un nom pour le template');
      return;
    }

    saveTemplate({
      name: templateName.trim(),
      description: `Template ${platformId}`,
      platformId,
      options: {
        scope,
        convertToVertical,
        cutSilence,
        trimLowActivity,
        addCaptions,
        addDynamicMotion,
        aggressiveMotion,
        punchierCaptions,
        boostVisuals,
        normalizeAudio,
        cleanupAudio,
        useBeatSync,
        useSmartCuts,
        useSmartCamera,
      },
      visualPreset,
      captionStyle: captionAnimation,
      captionLanguage,
    });

    setTemplateName('');
    toast.success('Template sauvegardé');
  }, [templateName, platformId, scope, convertToVertical, cutSilence, trimLowActivity, addCaptions, addDynamicMotion, aggressiveMotion, punchierCaptions, boostVisuals, normalizeAudio, cleanupAudio, useBeatSync, useSmartCuts, useSmartCamera, visualPreset, captionAnimation, captionLanguage]);

  const handleDeleteTemplate = useCallback((id: string) => {
    deleteTemplate(id);
    toast.success('Template supprimé');
  }, []);

  const handleProcess = useCallback(async () => {
    setRunning(true);
    setErrorMessage(null);
    setProgress({
      percent: 0,
      phase: 'preparing',
      message: 'Préparation du traitement...',
    });

    try {
      const result = await processTikTokAutoEdit(
        {
          scope,
          convertToVertical,
          cutSilence,
          trimLowActivity,
          addCaptions,
          addDynamicMotion,
          aggressiveMotion,
          punchierCaptions,
          boostVisuals,
          normalizeAudio,
          cleanupAudio,
          platformId,
          visualPreset,
          captionAnimation,
          captionLanguage,
          useBeatSync,
          useSmartCuts,
          useSmartCamera,
        },
        (nextProgress) => setProgress(nextProgress),
      );

      if (result.warnings.length > 0) {
        toast.warning(result.warnings[0]);
      }

      resetState();
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Le traitement a échoué.',
      );
      setRunning(false);
    }
  }, [
    addCaptions,
    addDynamicMotion,
    aggressiveMotion,
    boostVisuals,
    captionAnimation,
    captionLanguage,
    convertToVertical,
    cutSilence,
    cleanupAudio,
    normalizeAudio,
    onOpenChange,
    platformId,
    punchierCaptions,
    resetState,
    scope,
    trimLowActivity,
    useBeatSync,
    useSmartCuts,
    useSmartCamera,
    visualPreset,
  ]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 px-6 pb-3 pt-6">
          <DialogTitle className="flex items-center gap-2">
            <Smartphone className="h-4 w-4" />
            Montage auto vidéo
          </DialogTitle>
          <DialogDescription>
            Configure le montage automatique pour ta plateforme. FreeCut prépare
            une version optimale avec coupes, sous-titres, mouvement et audio propre.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-2">
          <div className="space-y-2">
            <Label className="flex items-center gap-2">
              <Film className="h-4 w-4" />
              Plateforme
            </Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {platformPresets.filter((p) => p.id !== 'custom').map((preset) => (
                <PlatformButton
                  key={preset.id}
                  active={platformId === preset.id}
                  preset={preset}
                  onClick={() => handlePlatformChange(preset.id)}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Portée</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {SCOPE_OPTIONS.map((option) => (
                <ScopeButton
                  key={option.value}
                  active={scope === option.value}
                  label={option.label}
                  description={option.description}
                  onClick={() => setScope(option.value)}
                />
              ))}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Recadrage vertical 9:16</div>
                <div className="text-xs text-muted-foreground">
                  Passe le projet en 1080x1920 et recentre l'image autour du sujet détecté.
                </div>
              </div>
              <Switch checked={convertToVertical} onCheckedChange={setConvertToVertical} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Suppression des silences</div>
                <div className="text-xs text-muted-foreground">
                  Supprime les pauses trop calmes et coupe les blancs.
                </div>
              </div>
              <Switch checked={cutSilence} onCheckedChange={setCutSilence} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Coupe intelligente</div>
                <div className="text-xs text-muted-foreground">
                  Détecte les changements de scène pour des coupes plus précises.
                </div>
              </div>
              <Switch checked={useSmartCuts} onCheckedChange={setUseSmartCuts} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Synchronisation musique</div>
                <div className="text-xs text-muted-foreground">
                  Analyse le BPM et synchronise les transitions sur les beats.
                </div>
              </div>
              <Switch checked={useBeatSync} onCheckedChange={setUseBeatSync} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Type className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Sous-titres automatiques</div>
                  <div className="text-xs text-muted-foreground">
                    Transcrit la voix et ajoute des sous-titres stylés.
                  </div>
                </div>
              </div>
              <Switch checked={addCaptions} onCheckedChange={setAddCaptions} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Wand2 className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Mouvement dynamique</div>
                  <div className="text-xs text-muted-foreground">
                    Ajoute des zooms rapides et des transitions légères.
                  </div>
                </div>
              </div>
              <Switch checked={addDynamicMotion} onCheckedChange={setAddDynamicMotion} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Wand2 className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Caméra intelligente</div>
                  <div className="text-xs text-muted-foreground">
                    Suit le visage du sujet avec des zooms directionnels.
                  </div>
                </div>
              </div>
              <Switch checked={useSmartCamera} onCheckedChange={(checked) => {
                setUseSmartCamera(checked);
                if (checked) setAddDynamicMotion(true);
              }} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Volume2 className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Normalisation audio</div>
                  <div className="text-xs text-muted-foreground">
                    Équilibre le volume des clips pour un rendu constant.
                  </div>
                </div>
              </div>
              <Switch checked={normalizeAudio} onCheckedChange={setNormalizeAudio} disabled={running} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Volume2 className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Nettoyage audio</div>
                  <div className="text-xs text-muted-foreground">
                    Détecte et supprime bruits parasites et respirations.
                  </div>
                </div>
              </div>
              <Switch checked={cleanupAudio} onCheckedChange={setCleanupAudio} disabled={running} />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
            <div className="text-sm font-medium flex items-center gap-2">
              <Palette className="h-4 w-4" />
              Options avancées
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Boost visuel</div>
                  <div className="text-xs text-muted-foreground">
                    Renforce contraste, saturation et netteté.
                  </div>
                </div>
              </div>
              <Switch checked={boostVisuals} onCheckedChange={setBoostVisuals} disabled={running} />
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Preset visuel</Label>
              <div className="grid grid-cols-3 gap-1">
                {visualPresetEntries.map(([id, preset]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setVisualPreset(id as VisualPresetId)}
                    className={`rounded-md px-2 py-1 text-xs transition-colors ${
                      visualPreset === id
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Type className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Sous-titres punchy</div>
                  <div className="text-xs text-muted-foreground">
                    Rend les sous-titres plus gros et plus lisibles.
                  </div>
                </div>
              </div>
              <Switch
                checked={punchierCaptions}
                onCheckedChange={setPunchierCaptions}
                disabled={running || !addCaptions}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Zap className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <div className="text-sm font-medium">Mode agressif</div>
                  <div className="text-xs text-muted-foreground">
                    Zooms plus nerveux et transitions plus marquées.
                  </div>
                </div>
              </div>
              <Switch
                checked={aggressiveMotion}
                onCheckedChange={setAggressiveMotion}
                disabled={running || !addDynamicMotion}
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
            <div className="text-sm font-medium flex items-center gap-2">
              <Globe className="h-4 w-4" />
              Sous-titres
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Langue cible</Label>
              <div className="grid grid-cols-4 gap-1">
                {LANGUAGE_OPTIONS.map((lang) => (
                  <button
                    key={lang.value}
                    type="button"
                    onClick={() => setCaptionLanguage(lang.value)}
                    className={`rounded-md px-2 py-1 text-xs transition-colors ${
                      captionLanguage === lang.value
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Animation</Label>
              <div className="grid grid-cols-2 gap-1">
                {CAPTION_ANIMATION_OPTIONS.map((anim) => (
                  <button
                    key={anim.value}
                    type="button"
                    onClick={() => setCaptionAnimation(anim.value)}
                    className={`rounded-md px-2 py-1 text-xs transition-colors ${
                      captionAnimation === anim.value
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {anim.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium flex items-center gap-2">
                <Save className="h-4 w-4" />
                Templates
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setShowTemplates(!showTemplates)}
              >
                {showTemplates ? 'Fermer' : 'Gérer'}
              </Button>
            </div>

            {showTemplates && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="Nom du template..."
                    className="flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={handleSaveTemplate}
                  >
                    <Download className="h-3 w-3" />
                  </Button>
                </div>

                {templates.length > 0 && (
                  <div className="space-y-1">
                    {templates.map((template) => (
                      <div
                        key={template.id}
                        className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-2 py-1"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyTemplate(template)}
                          className="text-xs text-foreground hover:text-primary"
                        >
                          {template.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(template.id)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {progress && (
            <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate">{progress.message}</span>
                <span className="font-medium tabular-nums">{progress.percent}%</span>
              </div>
              <Progress value={progress.percent} className="h-2" />
            </div>
          )}

          {errorMessage && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t border-border bg-background px-6 py-4">
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={running}>
            Annuler
          </Button>
          <Button onClick={handleProcess} disabled={running} className="gap-1.5">
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />}
            {running ? 'Traitement...' : 'Traiter'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
