import { create } from 'zustand';
import type {
  AiDirectorConfig,
  AiDirectorInput,
  AiDirectorPhase,
  AiDirectorPlan,
  AiDirectorProgress,
} from '../types';
import type { MediaInfo } from '../services/frame-sampler';

interface AiDirectorState {
  isOpen: boolean;
  config: AiDirectorConfig;
  input: AiDirectorInput;
  progress: AiDirectorProgress | null;
  plan: AiDirectorPlan | null;
  error: string | null;
  isExecuting: boolean;
  mediaIds: string[];
  mediaInfos: MediaInfo[];

  openDialog: () => void;
  closeDialog: () => void;
  setConfig: (config: Partial<AiDirectorConfig>) => void;
  setInput: (input: Partial<AiDirectorInput>) => void;
  setProgress: (progress: AiDirectorProgress | null) => void;
  setPlan: (plan: AiDirectorPlan | null) => void;
  setError: (error: string | null) => void;
  setIsExecuting: (executing: boolean) => void;
  setPhase: (phase: AiDirectorPhase, message: string) => void;
  setMediaContext: (mediaIds: string[], mediaInfos: MediaInfo[]) => void;
  reset: () => void;
}

const initialConfig: AiDirectorConfig = {
  ollamaBaseUrl: 'http://localhost:11434',
  model: 'qwen2.5vl:7b',
  maxFrames: 12,
  maxOutputTokens: 4096,
};

const initialInput: AiDirectorInput = {
  prompt: '',
  presetId: 'tiktok-dynamic',
  moodboardMediaIds: [],
};

export const useAiDirectorStore = create<AiDirectorState>((set) => ({
  isOpen: false,
  config: { ...initialConfig },
  input: { ...initialInput },
  progress: null,
  plan: null,
  error: null,
  isExecuting: false,
  mediaIds: [],
  mediaInfos: [],

  openDialog: () => set({ isOpen: true }),
  closeDialog: () => set({ isOpen: false }),
  setConfig: (partial) => set((s) => ({ config: { ...s.config, ...partial } })),
  setInput: (partial) => set((s) => ({ input: { ...s.input, ...partial } })),
  setProgress: (progress) => set({ progress }),
  setPlan: (plan) => set({ plan }),
  setError: (error) => set({ error }),
  setIsExecuting: (executing) => set({ isExecuting: executing }),
  setPhase: (phase, message) =>
    set({ progress: { phase, percent: 0, message } }),
  setMediaContext: (mediaIds, mediaInfos) => set({ mediaIds, mediaInfos }),
  reset: () =>
    set({
      progress: null,
      plan: null,
      error: null,
      isExecuting: false,
    }),
}));
