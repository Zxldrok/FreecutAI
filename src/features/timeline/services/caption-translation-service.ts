import type { MediaTranscriptSegment } from '@/types/storage';

const TRANSFORMERS_CDN_URL = 'https://esm.sh/@huggingface/transformers@3.8.1?bundle';
const WASM_CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';

const TRANSLATION_MODELS: Record<string, string> = {
  'en-fr': 'Xenova/opus-mt-en-fr',
  'fr-en': 'Xenova/opus-mt-fr-en',
  'es-fr': 'Xenova/opus-mt-es-fr',
  'de-fr': 'Xenova/opus-mt-de-fr',
  'pt-fr': 'Xenova/opus-mt-pt-fr',
  'it-fr': 'Xenova/opus-mt-it-fr',
  'nl-fr': 'Xenova/opus-mt-nl-fr',
  'en-es': 'Xenova/opus-mt-en-es',
  'en-de': 'Xenova/opus-mt-en-de',
  'en-pt': 'Xenova/opus-mt-en-pt',
  'en-it': 'Xenova/opus-mt-en-it',
  'en-nl': 'Xenova/opus-mt-en-nl',
};

export type TranslationLanguage = 'en' | 'fr' | 'es' | 'de' | 'pt' | 'it' | 'nl';

export interface TranslationConfig {
  sourceLang?: TranslationLanguage | 'auto';
  targetLang: TranslationLanguage;
}

interface ProgressInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
}

interface TranslationOutput {
  translation_text: string;
  generated_text?: string;
}

type TranslationPipelineResult =
  | TranslationOutput
  | TranslationOutput[]
  | TranslationOutput[][];

type TranslationPipelineLike = (
  input: string | string[],
  options?: Record<string, unknown>,
) => Promise<TranslationPipelineResult>;

interface TransformersModule {
  env: {
    useBrowserCache: boolean;
    allowLocalModels: boolean;
    backends: {
      onnx: {
        wasm: {
          wasmPaths?: string;
        };
      };
    };
  };
  pipeline: (
    task: string,
    model: string,
    options?: {
      progress_callback?: (progress: ProgressInfo) => void;
    },
  ) => Promise<TranslationPipelineLike>;
}

type CaptionSourceLanguage = TranslationLanguage | 'unknown';

const LANGUAGE_HINTS: Record<string, Set<string>> = {
  en: new Set([
    'the', 'and', 'you', 'your', 'for', 'with', 'that', 'this', 'have', 'just',
    'what', 'from', 'they', 'like', 'game', 'clip', 'kill', 'got', 'was', 'are',
    'not', 'but', 'one', 'out', 'all', 'can', 'let', 'lets', 'going', 'gonna',
    'dont', 'cant', 'look', 'watch', 'here', 'there', 'then', 'right', 'really',
    'yeah', 'okay', 'bro', 'dude', 'nice', 'good', 'come', 'back', 'need',
  ]),
  fr: new Set([
    'le', 'la', 'les', 'des', 'une', 'un', 'pour', 'avec', 'dans', 'est',
    'pas', 'que', 'qui', 'sur', 'mais', 'tout', 'comme', 'vous', 'nous', 'ils',
    'elles', 'cest', 'fait', 'plus', 'bien', 'avoir', 'etre', 'bonjour',
    'quoi', 'oui', 'non', 'alors', 'genre', 'tres', 'merci', 'viens', 'regarde',
    'ici', 'encore', 'aller', 'fais', 'faites',
  ]),
  es: new Set([
    'el', 'la', 'los', 'las', 'una', 'un', 'por', 'con', 'para', 'que',
    'est', 'mas', 'pero', 'todo', 'como', 'hay', 'si', 'no', 'bien', 'muy',
    'tambien', 'puedo', 'fue', 'tiene', 'hace', 'desde', 'donde', 'cuando',
    'porque', 'siempre', 'nada', 'aquí', 'ahi', 'mirar', 'ver', 'oye', 'vale',
  ]),
  de: new Set([
    'der', 'die', 'das', 'ein', 'eine', 'und', 'ist', 'ich', 'nicht', 'sie',
    'wir', 'auf', 'mit', 'auch', 'aber', 'noch', 'ja', 'nein', 'gut', 'sehr',
    'kann', 'hat', 'macht', 'was', 'wie', 'wo', 'hier', 'dort', 'dann', 'schon',
    'mal', 'nur', 'oder', 'alle', 'alles', 'mehr', 'so', 'wenn', 'nach',
  ]),
  pt: new Set([
    'o', 'a', 'os', 'as', 'uma', 'um', 'para', 'com', 'por', 'que',
    'está', 'mais', 'mas', 'todo', 'como', 'sim', 'não', 'bem', 'muito',
    'também', 'pode', 'foi', 'tem', 'faz', 'desde', 'onde', 'quando',
    'porque', 'sempre', 'nada', 'aqui', 'olha', 'veja', 'ei', 'legal',
  ]),
  it: new Set([
    'il', 'la', 'lo', 'gli', 'le', 'un', 'una', 'per', 'con', 'che',
    'è', 'ma', 'anche', 'io', 'tu', 'lui', 'lei', 'noi', 'voi', 'loro',
    'non', 'ho', 'hai', 'fatto', 'bene', 'molto', 'cosa', 'come', 'dove',
    'quando', 'perché', 'sempre', 'niente', 'qui', 'guarda', 'vedi', 'ciao',
  ]),
  nl: new Set([
    'de', 'het', 'een', 'en', 'is', 'dat', 'van', 'op', 'te', 'voor',
    'met', 'niet', 'ook', 'maar', 'dan', 'nog', 'wel', 'ja', 'nee', 'goed',
    'kan', 'heeft', 'maakt', 'wat', 'hoe', 'waar', 'hier', 'daar', 'dan',
    'altijd', 'niets', 'kijk', 'zie', 'hoi', 'leuk', 'mooi', 'erg',
  ]),
};

const translatorPromises = new Map<string, Promise<TranslationPipelineLike>>();

function extractWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}']+/gu) ?? [])
    .map((word) => word.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    .filter((word) => word.length > 1);
}

export function inferCaptionSourceLanguage(text: string): CaptionSourceLanguage {
  const words = extractWords(text);
  if (words.length === 0) {
    return 'unknown';
  }

  const scores: Record<string, number> = {};
  for (const [lang, hints] of Object.entries(LANGUAGE_HINTS)) {
    scores[lang] = 0;
    for (const word of words) {
      if (hints.has(word)) {
        scores[lang]! += 1;
      }
    }
  }

  const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestLang, bestScore] = sorted[0]!;
  const secondScore = sorted[1]?.[1] ?? 0;

  if (bestScore >= 2 && bestScore > secondScore) {
    return bestLang as CaptionSourceLanguage;
  }

  if (bestScore >= 3 && secondScore === 0) {
    return bestLang as CaptionSourceLanguage;
  }

  return 'unknown';
}

function extractTranslationText(
  result: TranslationOutput | TranslationOutput[] | undefined,
  fallback: string,
): string {
  if (!result) {
    return fallback;
  }

  if (Array.isArray(result)) {
    return extractTranslationText(result[0], fallback);
  }

  return result.translation_text?.trim() || result.generated_text?.trim() || fallback;
}

function getModelKey(sourceLang: TranslationLanguage, targetLang: TranslationLanguage): string {
  return `${sourceLang}-${targetLang}`;
}

async function loadTranslator(
  modelKey: string,
  onProgress?: (progress: number) => void,
): Promise<TranslationPipelineLike> {
  const modelId = TRANSLATION_MODELS[modelKey];
  if (!modelId) {
    throw new Error(`No translation model found for: ${modelKey}`);
  }

  const { env, pipeline } = await import(
    /* @vite-ignore */ TRANSFORMERS_CDN_URL
  ) as TransformersModule;

  env.useBrowserCache = true;
  env.allowLocalModels = false;
  env.backends.onnx.wasm.wasmPaths = WASM_CDN_URL;

  return pipeline('translation', modelId, {
    progress_callback: (progress) => {
      if (!onProgress || progress.status !== 'download' || !progress.total) {
        return;
      }
      onProgress(Math.min(1, (progress.loaded ?? 0) / progress.total));
    },
  });
}

async function getTranslator(
  modelKey: string,
  onLoadProgress?: (progress: number) => void,
): Promise<TranslationPipelineLike> {
  let promise = translatorPromises.get(modelKey);
  if (!promise) {
    promise = loadTranslator(modelKey, onLoadProgress);
    translatorPromises.set(modelKey, promise);
  }
  return promise;
}

export async function translateCaptionSegmentsToFrench(
  segments: readonly MediaTranscriptSegment[],
  onProgress?: (progress: number) => void,
): Promise<MediaTranscriptSegment[]> {
  if (segments.length === 0) {
    return [];
  }

  const translator = await getTranslator('en-fr', (progress) => onProgress?.(progress * 0.35));
  const translated: MediaTranscriptSegment[] = [];
  const batchSize = 8;

  for (let index = 0; index < segments.length; index += batchSize) {
    const batch = segments.slice(index, index + batchSize);
    const texts = batch.map((segment) => segment.text.trim());
    const output = await translator(texts);
    const results = Array.isArray(output) ? output : [output];

    for (let offset = 0; offset < batch.length; offset++) {
      const sourceSegment = batch[offset]!;
      const translatedText = extractTranslationText(results[offset], sourceSegment.text);
      translated.push({
        ...sourceSegment,
        text: translatedText,
      });
    }

    const completed = (index + batch.length) / segments.length;
    onProgress?.(0.35 + completed * 0.65);
  }

  return translated;
}

export async function translateCaptionSegments(
  segments: readonly MediaTranscriptSegment[],
  config: TranslationConfig,
  onProgress?: (progress: number) => void,
): Promise<MediaTranscriptSegment[]> {
  if (segments.length === 0) {
    return [];
  }

  const sourceLang = config.sourceLang === 'auto'
    ? inferCaptionSourceLanguage(segments.map((s) => s.text).join(' '))
    : config.sourceLang;

  if (!sourceLang || sourceLang === 'unknown' || sourceLang === config.targetLang) {
    return [...segments];
  }

  const modelKey = getModelKey(sourceLang, config.targetLang);
  if (!TRANSLATION_MODELS[modelKey]) {
    return [...segments];
  }

  const translator = await getTranslator(modelKey, (progress) => onProgress?.(progress * 0.35));
  const translated: MediaTranscriptSegment[] = [];
  const batchSize = 8;

  for (let index = 0; index < segments.length; index += batchSize) {
    const batch = segments.slice(index, index + batchSize);
    const texts = batch.map((segment) => segment.text.trim());
    const output = await translator(texts);
    const results = Array.isArray(output) ? output : [output];

    for (let offset = 0; offset < batch.length; offset++) {
      const sourceSegment = batch[offset]!;
      const translatedText = extractTranslationText(results[offset], sourceSegment.text);
      translated.push({
        ...sourceSegment,
        text: translatedText,
      });
    }

    const completed = (index + batch.length) / segments.length;
    onProgress?.(0.35 + completed * 0.65);
  }

  return translated;
}

export function getAvailableTranslationModels(): Array<{ source: TranslationLanguage; target: TranslationLanguage; modelId: string }> {
  return Object.entries(TRANSLATION_MODELS).map(([key, modelId]) => {
    const [source, target] = key.split('-') as [TranslationLanguage, TranslationLanguage];
    return { source, target, modelId };
  });
}

export function isTranslationAvailable(source: TranslationLanguage, target: TranslationLanguage): boolean {
  return getModelKey(source, target) in TRANSLATION_MODELS;
}
