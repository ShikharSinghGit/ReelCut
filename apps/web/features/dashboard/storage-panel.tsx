'use client';

import { useQueryClient } from '@tanstack/react-query';
import { HardDrive, ShieldCheck, TriangleAlert } from 'lucide-react';
import { formatBytes } from '@reelai/shared-types';
import { requestPersistentStorage, STORAGE_WARNING_THRESHOLD } from '@reelai/storage-engine';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Section } from '@/components/ui/section';
import { queryKeys, useStorageUsage } from '@/hooks/queries';
import { toast } from '@/stores/toast-store';

export function StoragePanel() {
  const { data, isLoading } = useStorageUsage();
  const qc = useQueryClient();

  const askPersist = async () => {
    const granted = await requestPersistentStorage();
    await qc.invalidateQueries({ queryKey: queryKeys.storage });
    if (granted) toast.success('The browser will keep your projects when storage runs low.');
    else toast.info('The browser declined for now. It may allow this after you use the app more. Keep backups of important projects.');
  };

  const fraction = data && data.quotaBytes > 0 ? data.usageBytes / data.quotaBytes : 0;
  const nearlyFull = fraction >= STORAGE_WARNING_THRESHOLD;

  return (
    <Section id="storage" title="Storage" meta={<HardDrive className="size-3.5 text-fg-subtle" aria-hidden />}>
      {isLoading ? (
        <div className="skeleton h-14 rounded-sm" />
      ) : !data?.supported ? (
        <p className="text-[13px] text-fg-muted">This browser does not report storage usage.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between font-mono text-xs">
            <span className="text-fg">{formatBytes(data.usageBytes)}</span>
            <span className="text-fg-subtle">of {formatBytes(data.quotaBytes)} available to this site</span>
          </div>
          <Progress value={fraction} label="Browser storage used" tone={nearlyFull ? 'warning' : 'accent'} />
          {nearlyFull ? (
            <p className="flex gap-2 text-xs text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Storage is nearly full. New imports may fail. Delete projects you no longer need.
            </p>
          ) : null}
          {data.persisted ? (
            <p className="flex items-center gap-2 text-xs text-success">
              <ShieldCheck className="size-3.5" aria-hidden /> Persistent storage granted
            </p>
          ) : (
            <div className="space-y-2 rounded-sm border border-line bg-bg-raised p-2.5">
              <p className="text-xs leading-relaxed text-fg-muted">
                Media is stored only in this browser. The browser may clear it when the disk is low. Keep your original files.
              </p>
              <Button size="sm" variant="outline" onClick={askPersist}>
                Ask to keep my data
              </Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
