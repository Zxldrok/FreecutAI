import { memo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowLeft, Brain, ChevronDown, Download, FolderArchive,
  Gauge, Github, Keyboard, Save, Scissors,
  Settings, Smartphone, TrendingUp, Video, Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { LocalInferenceStatusPill } from './local-inference-status-pill';
import { SettingsDialog } from './settings-dialog';
import { ShortcutsDialog } from './shortcuts-dialog';
import { UnsavedChangesDialog } from './unsaved-changes-dialog';
import { AutoCutDialog } from './auto-cut-dialog';
import { SpeedRampDialog } from './speed-ramp-dialog';
import { TikTokAutoEditDialog } from './tiktok-auto-edit-dialog';
import { AiDirectorDialog } from '@/features/ai-director/components/ai-director-dialog';
import { EDITOR_LAYOUT_CSS_VALUES } from '@/shared/ui/editor-layout';
import {
  normalizeAudioItems,
  useTimelineStore,
} from '@/features/editor/deps/timeline-contract';
import { useProjectStore } from '@/features/editor/deps/projects';
import { useSelectionStore } from '@/shared/state/selection';
import { toast } from 'sonner';

interface ToolbarProps {
  projectId: string;
  project: { id: string; name: string; width: number; height: number; fps: number };
  isDirty?: boolean;
  onSave?: () => Promise<void>;
  onExport?: () => void;
  onExportBundle?: () => void;
}

export const Toolbar = memo(function Toolbar({
  project, isDirty = false, onSave, onExport, onExportBundle,
}: ToolbarProps) {
  const navigate = useNavigate();
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [showShortcutsDialog, setShowShortcutsDialog] = useState(false);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);
  const [showAutoCutDialog, setShowAutoCutDialog] = useState(false);
  const [showSpeedRampDialog, setShowSpeedRampDialog] = useState(false);
  const [showTikTokAutoEditDialog, setShowTikTokAutoEditDialog] = useState(false);
  const [showAiDirectorDialog, setShowAiDirectorDialog] = useState(false);
  const [normalizing, setNormalizing] = useState(false);
  const currentProject = useProjectStore((state) => state.currentProject);
  const projectName = currentProject?.name ?? project?.name ?? 'Untitled Project';
  const projectWidth = currentProject?.metadata.width ?? project.width;
  const projectHeight = currentProject?.metadata.height ?? project.height;
  const projectFps = currentProject?.metadata.fps ?? project.fps;

  const handleBackClick = () => isDirty ? setShowUnsavedDialog(true) : navigate({ to: '/projects' });
  const handleSave = async () => { if (onSave) await onSave(); };

  const handleNormalize = async () => {
    const selectedIds = [...useSelectionStore.getState().selectedItemIds];
    const allItems = useTimelineStore.getState().items;
    const targets = selectedIds.length > 0
      ? selectedIds
      : allItems.filter((i) => i.type === 'video' || i.type === 'audio').map((i) => i.id);
    if (targets.length === 0) { toast.info('No audio clips found'); return; }
    setNormalizing(true);
    try {
      await normalizeAudioItems(targets);
    } finally {
      setNormalizing(false);
    }
  };

  return (
    <div
      className="panel-header flex flex-shrink-0 items-center gap-2.5 border-b border-border px-3"
      style={{ height: EDITOR_LAYOUT_CSS_VALUES.toolbarHeight }}
    >
      <div className="flex items-center gap-2.5">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleBackClick}
          data-tooltip="Back to Projects" data-tooltip-side="right" aria-label="Back to projects">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <UnsavedChangesDialog open={showUnsavedDialog} onOpenChange={setShowUnsavedDialog} onSave={handleSave} projectName={projectName} />
        <Separator orientation="vertical" className="h-5" />
        <div className="flex flex-col -space-y-0.5">
          <h1 className="text-sm font-medium leading-none">{projectName}</h1>
          <span className="font-mono text-[11px] text-muted-foreground">{projectWidth}x{projectHeight} | {projectFps}fps</span>
        </div>
      </div>

      <div className="flex-1" />
      <LocalInferenceStatusPill />

      <ShortcutsDialog open={showShortcutsDialog} onOpenChange={setShowShortcutsDialog} />
      <SettingsDialog open={showSettingsDialog} onOpenChange={setShowSettingsDialog} />
      <AutoCutDialog open={showAutoCutDialog} onOpenChange={setShowAutoCutDialog} />
      <SpeedRampDialog open={showSpeedRampDialog} onOpenChange={setShowSpeedRampDialog} />
      <TikTokAutoEditDialog open={showTikTokAutoEditDialog} onOpenChange={setShowTikTokAutoEditDialog} />
      <AiDirectorDialog open={showAiDirectorDialog} onOpenChange={setShowAiDirectorDialog} />

      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setShowSettingsDialog(true)}
          data-tooltip="Settings" data-tooltip-side="left" aria-label="Settings">
          <Settings className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setShowShortcutsDialog(true)}
          data-tooltip="Keyboard Shortcuts" data-tooltip-side="left" aria-label="Keyboard shortcuts">
          <Keyboard className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" className="h-7 w-7" asChild>
          <a href="https://github.com/walterlow/freecut" target="_blank" rel="noopener noreferrer"
            data-tooltip="View on GitHub" data-tooltip-side="left" aria-label="View on GitHub">
            <Github className="h-4 w-4" />
          </a>
        </Button>

        <Separator orientation="vertical" className="h-5" />

        {/* Tools dropdown: Auto Cut, Speed Ramp, Normalize */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="gap-1.5" data-tooltip="Audio & Video Tools" data-tooltip-side="left">
              <TrendingUp className="h-4 w-4" />
              Tools
              <ChevronDown className="h-3 w-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setShowAiDirectorDialog(true)} className="gap-2">
              <Brain className="h-4 w-4" />
              AI Director
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setShowTikTokAutoEditDialog(true)} className="gap-2">
              <Smartphone className="h-4 w-4" />
              Montage auto TikTok
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setShowAutoCutDialog(true)} className="gap-2">
              <Scissors className="h-4 w-4" />
              Auto Cut (silence)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowSpeedRampDialog(true)} className="gap-2">
              <Gauge className="h-4 w-4" />
              Speed Ramp
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleNormalize} disabled={normalizing} className="gap-2">
              <Volume2 className="h-4 w-4" />
              {normalizing ? 'Normalizing…' : 'Normalize Audio'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button variant="outline" size="sm" className="gap-1.5" onClick={handleSave} aria-label="Save project">
          <div className="relative">
            <Save className="h-4 w-4" />
            {isDirty && <span className="absolute -right-1 -top-1 h-2 w-2 animate-pulse rounded-full bg-orange-500" />}
          </div>
          Save
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" className="gap-1.5 glow-primary-sm">
              <Download className="h-4 w-4" />
              Export
              <ChevronDown className="h-3 w-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onExport} className="gap-2">
              <Video className="h-4 w-4" /> Export Video
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onExportBundle} className="gap-2">
              <FolderArchive className="h-4 w-4" /> Download Project (.zip)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
});
