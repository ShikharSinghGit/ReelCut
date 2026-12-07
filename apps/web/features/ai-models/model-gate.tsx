'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { modelInfo, type ModelInfo } from '@reelai/ml-engine';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { giveConsent, hasConsent, modelStatuses } from '@/lib/ml/models';

/**
 * Asks before a model is downloaded for the first time: what it is, its size,
 * licence and source, and that only the model files are fetched. A model that
 * is already in the browser's cache needs no new consent.
 */
export function useModelGate(): { request: (modelId: string) => Promise<boolean>; dialog: ReactNode } {
  const [model, setModel] = useState<ModelInfo | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const request = useCallback(async (modelId: string) => {
    if (hasConsent(modelId)) return true;
    const status = (await modelStatuses()).find((s) => s.id === modelId);
    if (status?.downloaded) {
      giveConsent(modelId);
      return true;
    }
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setModel(modelInfo(modelId));
    });
  }, []);

  const answer = (ok: boolean) => {
    if (ok && model) giveConsent(model.id);
    resolver.current?.(ok);
    resolver.current = null;
    setModel(null);
  };

  const dialog = (
    <Dialog
      open={model !== null}
      onOpenChange={(open) => !open && answer(false)}
      title={model ? `Download ${model.label}?` : ''}
      description="This runs on your device. Your videos and audio are never uploaded."
      footer={
        <>
          <Button variant="ghost" onClick={() => answer(false)}>Not now</Button>
          <Button variant="primary" onClick={() => answer(true)}>Download about {model?.approxMB} MB</Button>
        </>
      }
    >
      {model ? (
        <div className="space-y-3 text-xs">
          <p className="text-fg-muted">{model.description}</p>
          <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-fg-subtle">Size</dt>
            <dd className="text-fg">about {model.approxMB} MB, downloaded once and kept in this browser</dd>
            <dt className="text-fg-subtle">Licence</dt>
            <dd className="text-fg">{model.licence}</dd>
            <dt className="text-fg-subtle">From</dt>
            <dd className="break-all font-mono text-fg">huggingface.co/{model.repo}</dd>
          </dl>
          <p className="flex gap-2 rounded-sm border border-success/30 bg-success/5 p-2 text-fg-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            Only the model files are downloaded from Hugging Face, which sees your IP address as with any download. Processing happens in this browser, and you can delete the model from Studio Home at any time.
          </p>
        </div>
      ) : null}
    </Dialog>
  );
  return { request, dialog };
}
