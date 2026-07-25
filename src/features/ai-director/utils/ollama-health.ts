import { checkOllamaHealth, listOllamaModels, pullOllamaModel } from '../services/vlm-client';
import { createLogger } from '@/shared/logging/logger';

const log = createLogger('AiDirector:OllamaHealth');

export interface OllamaStatus {
  connected: boolean;
  availableModels: string[];
  modelInstalled: boolean;
  pulling: boolean;
  pullProgress: string;
}

export async function getOllamaStatus(
  baseUrl: string,
  model: string,
): Promise<OllamaStatus> {
  const connected = await checkOllamaHealth(baseUrl);
  if (!connected) {
    return {
      connected: false,
      availableModels: [],
      modelInstalled: false,
      pulling: false,
      pullProgress: '',
    };
  }

  const models = await listOllamaModels(baseUrl);
  const modelInstalled = models.some(
    (m) => m === model || m.startsWith(`${model}:`),
  );

  return {
    connected: true,
    availableModels: models,
    modelInstalled,
    pulling: false,
    pullProgress: '',
  };
}

export async function ensureModelAvailable(
  baseUrl: string,
  model: string,
  onProgress?: (status: string) => void,
): Promise<void> {
  const status = await getOllamaStatus(baseUrl, model);

  if (!status.connected) {
    throw new Error(
      'Ollama is not running. Please start Ollama first: https://ollama.com',
    );
  }

  if (status.modelInstalled) {
    log.info(`Model ${model} already installed`);
    return;
  }

  log.info(`Pulling model ${model}...`);
  onProgress?.(`Téléchargement du modèle ${model}...`);

  await pullOllamaModel(baseUrl, model, (status) => {
    onProgress?.(status);
  });

  log.info(`Model ${model} pulled successfully`);
}
