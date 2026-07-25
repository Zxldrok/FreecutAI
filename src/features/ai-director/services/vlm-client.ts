import { createLogger } from '@/shared/logging/logger';
import type { AiDirectorConfig } from '../types';

const log = createLogger('AiDirector:VlmClient');

export interface VlmChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

export interface VlmResponse {
  message: { content: string; thinking?: string };
  done: boolean;
  total_duration?: number;
  eval_count?: number;
}

export async function checkOllamaHealth(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models ?? []).map((m: { name: string }) => m.name);
  } catch {
    return [];
  }
}

export async function pullOllamaModel(
  baseUrl: string,
  model: string,
  onProgress?: (status: string) => void,
): Promise<void> {
  const res = await fetch(`${baseUrl}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: model, stream: true }),
  });

  if (!res.ok) {
    throw new Error(`Failed to pull model: ${res.status} ${res.statusText}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.status) {
          onProgress?.(parsed.status);
        }
      } catch {
        // ignore malformed lines
      }
    }
  }
}

export async function chatWithVlm(
  config: AiDirectorConfig,
  messages: VlmChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const url = `${config.ollamaBaseUrl}/api/chat`;

  log.info(`Sending request to ${config.model}`, {
    messageCount: messages.length,
    maxTokens: config.maxOutputTokens,
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      messages,
      stream: false,
      think: false,
      options: {
        num_predict: config.maxOutputTokens,
        num_ctx: 16384,
        temperature: 0.3,
        top_p: 0.9,
      },
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => 'unknown error');
    throw new Error(`Ollama API error ${res.status}: ${text}`);
  }

  const data: VlmResponse = await res.json();

  const raw = data.message.content || data.message.thinking || '';
  const content = raw.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>/g, '').replace(/<\/think>/g, '').trim();

  log.info('VLM response received', {
    evalCount: data.eval_count,
    totalDuration: data.total_duration,
    hasContent: !!data.message.content,
    hasThinking: !!data.message.thinking,
  });

  return content;
}
