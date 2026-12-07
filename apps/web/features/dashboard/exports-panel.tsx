'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Download, Film, Trash2, TriangleAlert } from 'lucide-react';
import { formatBytes, formatDuration, type ExportRecord } from '@reelai/shared-types';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { queryKeys, useExports } from '@/hooks/queries';
import { downloadBlob } from '@/lib/download';
import { describeError } from '@/lib/import-pipeline';
import { getServices } from '@/lib/services';
import { relativeTime } from '@/lib/time';
import { toast } from '@/stores/toast-store';

async function download(record: ExportRecord) {
  try {
    const { repo } = await getServices();
    const file = await repo.getExportFile(record);
    if (!file) throw new Error('The kept copy is no longer in browser storage. Export the project again.');
    downloadBlob(file, record.fileName);
  } catch (error) {
    toast.error(describeError(error));
  }
}

export function ExportsPanel() {
  const qc = useQueryClient();
  const { data: exports = [], isLoading } = useExports();
  const remove = useMutation({
    mutationFn: async (record: ExportRecord) => (await getServices()).repo.deleteExport(record.id),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: queryKeys.exports }), qc.invalidateQueries({ queryKey: queryKeys.storage })]),
    onError: (e) => toast.error(describeError(e)),
  });
  return (
    <Section title="Recent exports" meta={<span className="font-mono text-2xs text-fg-subtle">{exports.length}</span>}>
      {isLoading ? (
        <div className="skeleton h-10 rounded-sm" />
      ) : exports.length === 0 ? (
        <div className="flex items-center gap-3 text-[13px] text-fg-muted">
          <Film className="size-5 shrink-0 text-fg-subtle" aria-hidden />
          <p>No exports yet. Videos you render appear here.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line" aria-label="Recent exports">
          {exports.map((record) => (
            <li key={record.id} className="flex items-center gap-2 py-2 text-xs">
              {record.verification?.ok ? (
                <CircleCheck className="size-3.5 shrink-0 text-success" aria-label="Verified" />
              ) : (
                <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-label="Not verified" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-fg">{record.projectName}</p>
                <p className="truncate font-mono text-2xs text-fg-subtle">
                  {record.settings.resolution} · {record.settings.videoCodec.toUpperCase()} · {formatDuration(record.durationSec)} · {formatBytes(record.sizeBytes)} · {relativeTime(record.createdAt)}
                </p>
              </div>
              {record.blobKey ? (
                <Button size="icon-sm" variant="ghost" aria-label={`Download ${record.fileName}`} onClick={() => void download(record)}>
                  <Download />
                </Button>
              ) : null}
              <Button size="icon-sm" variant="ghost" aria-label={`Delete export ${record.fileName}`} disabled={remove.isPending} onClick={() => remove.mutate(record)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
