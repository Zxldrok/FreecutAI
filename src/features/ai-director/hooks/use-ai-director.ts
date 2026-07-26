import { useCallback, useRef } from 'react';
import { useAiDirectorStore } from '../stores/ai-director-store';
import { checkOllamaHealth, chatWithVlm } from '../services/vlm-client';
import { sampleFramesFromMedia } from '../services/frame-sampler';
import { buildAiDirectorMessages } from '../services/prompt-builder';
import { parseAiDirectorPlan, validatePlan } from '../services/plan-parser';
import { executeAiDirectorPlan } from '../services/plan-executor';
import { useItemsStore } from '@/features/ai-director/deps/timeline-stores-contract';
import { useTimelineSettingsStore } from '@/features/ai-director/deps/timeline-stores-contract';
import { createLogger } from '@/shared/logging/logger';
import { toast } from 'sonner';

const log = createLogger('AiDirector:Hook');

export function useAiDirector() {
  const store = useAiDirectorStore();
  const abortRef = useRef<AbortController | null>(null);

  const generatePlan = useCallback(async () => {
    const { config, input } = useAiDirectorStore.getState();

    if (!input.prompt.trim()) {
      toast.error('Veuillez décrire le montage souhaité');
      return;
    }

    abortRef.current = new AbortController();
    store.reset();
    store.setIsExecuting(true);

    try {
      store.setProgress({
        phase: 'connecting',
        percent: 5,
        message: 'Vérification de la connexion Ollama...',
      });

      const connected = await checkOllamaHealth(config.ollamaBaseUrl);
      if (!connected) {
        throw new Error(
          'Ollama n\'est pas démarré. Veuillez lancer Ollama: https://ollama.com',
        );
      }

      store.setProgress({
        phase: 'sampling',
        percent: 15,
        message: 'Échantillonnage des frames...',
      });

      const items = useItemsStore.getState().items;
      const videoItems = items.filter(
        (i) => i.type === 'video' || i.type === 'audio',
      );
      const mediaIds = [
        ...new Set(
          videoItems
            .map((i) => i.mediaId)
            .filter((id): id is string => !!id),
        ),
      ];

      if (mediaIds.length === 0 && (!input.moodboardMediaIds || input.moodboardMediaIds.length === 0)) {
        throw new Error(
          'Aucun média disponible. Importez des vidéos ou ajoutez un moodboard.',
        );
      }

      const allMediaIds = [
        ...mediaIds,
        ...(input.moodboardMediaIds ?? []),
      ];

      const frames = await sampleFramesFromMedia(
        allMediaIds,
        config.maxFrames,
        (current, total) => {
          store.setProgress({
            phase: 'sampling',
            percent: 15 + (current / total) * 15,
            message: `Échantillonnage: ${current}/${total} médias`,
          });
        },
      );

      store.setProgress({
        phase: 'analyzing',
        percent: 35,
        message: 'Analyse par le modèle IA...',
        detail: `Modèle: ${config.model}`,
      });

      const timelineSettings = useTimelineSettingsStore.getState();
      const fps = timelineSettings.fps ?? 30;
      const duration = items.reduce(
        (max, i) => Math.max(max, i.from + i.durationInFrames),
        0,
      );

      const messages = buildAiDirectorMessages(
        config,
        input,
        frames.frames,
        frames.mediaInfos,
        fps,
        duration,
      );

      const response = await chatWithVlm(config, messages, abortRef.current.signal);

      store.setProgress({
        phase: 'parsing',
        percent: 70,
        message: 'Parsing du plan...',
      });

      const plan = parseAiDirectorPlan(response);

      store.setProgress({
        phase: 'validating',
        percent: 80,
        message: 'Validation du plan...',
      });

      const validationWarnings = validatePlan(plan, fps);
      if (validationWarnings.length > 0) {
        log.warn('Plan validation warnings:', validationWarnings);
      }

      store.setPlan(plan);
      store.setMediaContext(allMediaIds, frames.mediaInfos);
      store.setProgress({
        phase: 'complete',
        percent: 100,
        message: 'Plan généré avec succès',
        detail: plan.summary,
      });

      toast.success('Plan de montage généré !');
    } catch (err: unknown) {
      const error = err as { name?: string; message?: string };
      if (error.name === 'AbortError') {
        store.setProgress({
          phase: 'error',
          percent: 0,
          message: 'Annulé',
        });
        return;
      }

      log.error('Failed to generate plan:', err);
      store.setError(error.message ?? 'Erreur inconnue');
      store.setProgress({
        phase: 'error',
        percent: 0,
        message: `Erreur: ${error.message}`,
      });
      toast.error(`Erreur: ${error.message}`);
    } finally {
      store.setIsExecuting(false);
    }
  }, [store]);

  const applyPlan = useCallback(async () => {
    const { plan, mediaIds, mediaInfos } = useAiDirectorStore.getState();
    if (!plan) {
      toast.error('Aucun plan à appliquer');
      return;
    }

    store.setIsExecuting(true);

    try {
      const timelineSettings = useTimelineSettingsStore.getState();
      const fps = timelineSettings.fps ?? 30;

      const result = await executeAiDirectorPlan({
        plan,
        mediaIds,
        mediaInfos,
        fps,
        canvasWidth: 1920,
        canvasHeight: 1080,
        onProgress: (progress) => store.setProgress(progress),
      });

      if (result.success) {
        store.setProgress({
          phase: 'complete',
          percent: 100,
          message: 'Montage appliqué avec succès !',
        });
        toast.success('Montage appliqué !');
        store.closeDialog();
      }

      if (result.warnings.length > 0) {
        for (const w of result.warnings) {
          toast.warning(w);
        }
      }
    } catch (err: unknown) {
      const error = err as { message?: string };
      log.error('Failed to apply plan:', err);
      toast.error(`Erreur lors de l'application: ${error.message}`);
    } finally {
      store.setIsExecuting(false);
    }
  }, [store]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    store.reset();
  }, [store]);

  return {
    ...store,
    generatePlan,
    applyPlan,
    cancel,
  };
}