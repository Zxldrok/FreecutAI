import { useEffect, useState } from 'react';
import { CheckCircle, Loader2, XCircle } from 'lucide-react';
import { useAiDirectorStore } from '../stores/ai-director-store';
import { getOllamaStatus } from '../utils/ollama-health';

export function OllamaStatusIndicator() {
  const config = useAiDirectorStore((s) => s.config);
  const [status, setStatus] = useState<{
    connected: boolean;
    modelInstalled: boolean;
  } | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setChecking(true);

    getOllamaStatus(config.ollamaBaseUrl, config.model).then((s) => {
      if (!cancelled) {
        setStatus(s);
        setChecking(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [config.ollamaBaseUrl, config.model]);

  if (checking) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        Vérification d'Ollama...
      </div>
    );
  }

  if (!status?.connected) {
    return (
      <div className="flex items-center gap-2 text-xs text-destructive">
        <XCircle className="h-3 w-3" />
        Ollama non démarré —{' '}
        <a
          href="https://ollama.com"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          installer
        </a>
      </div>
    );
  }

  if (!status.modelInstalled) {
    return (
      <div className="flex items-center gap-2 text-xs text-amber-500">
        <XCircle className="h-3 w-3" />
        Modèle {config.model} non installé —{' '}
        <code className="rounded bg-muted px-1">ollama pull {config.model}</code>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-xs text-green-500">
      <CheckCircle className="h-3 w-3" />
      Ollama connecté — {config.model}
    </div>
  );
}
