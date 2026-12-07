'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BrainCircuit, Trash2 } from 'lucide-react';
import { MODELS } from '@reelai/ml-engine';
import { formatBytes } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { describeError } from '@/lib/import-pipeline';
import { deleteModel, modelStatuses } from '@/lib/ml/models';
import { toast } from '@/stores/toast-store';

/** On-device AI models: what is downloaded, its size and licence, and a way to remove it. */
export function ModelsPanel() {
  const qc = useQueryClient();
  const { data: statuses = [] } = useQuery({ queryKey: ['ml-models'], queryFn: modelStatuses });
  const remove = useMutation({
    mutationFn: deleteModel,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['ml-models'] });
      toast.success('Model deleted from this browser.');
    },
    onError: (e) => toast.error(describeError(e)),
  });
  return (
    <Section title="On-device AI models" meta={<BrainCircuit className="size-3.5 text-fg-subtle" aria-hidden />}>
      <p className="mb-2 text-2xs text-fg-subtle">Downloaded only when you first use a feature, after you agree. They run in this browser; your media is never uploaded.</p>
      <ul className="divide-y divide-line" aria-label="AI models">
        {MODELS.map((m) => {
          const s = statuses.find((x) => x.id === m.id);
          return (
            <li key={m.id} className="flex items-center gap-2 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <p className="truncate text-fg">{m.label}</p>
                <p className="truncate text-2xs text-fg-subtle">{m.licence} · about {m.approxMB} MB</p>
              </div>
              {s?.downloaded ? (
                <>
                  <Badge tone="success">{s.bytes ? formatBytes(s.bytes) : 'downloaded'}</Badge>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${m.label}`} disabled={remove.isPending} onClick={() => remove.mutate(m.id)}>
                    <Trash2 />
                  </Button>
                </>
              ) : (
                <Badge>not downloaded</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
