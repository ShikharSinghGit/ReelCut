'use client';

import { Check, Cpu, Minus } from 'lucide-react';
import { RESOLUTION_LABELS } from '@/lib/labels';
import { Section } from '@/components/ui/section';
import { useCapabilities } from '@/hooks/queries';

function Row({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1.5 text-xs">
      <span className="flex items-center gap-2 text-fg-muted">
        {ok ? <Check className="size-3.5 text-success" aria-hidden /> : <Minus className="size-3.5 text-fg-subtle" aria-hidden />}
        {label}
      </span>
      <span className={ok ? 'text-fg' : 'text-fg-subtle'}>{detail}</span>
    </li>
  );
}

/** Shows what this device supports, so users know why some export options are unavailable. */
export function CapabilitiesPanel() {
  const { data: caps, isLoading } = useCapabilities();
  return (
    <Section title="This device" meta={<Cpu className="size-3.5 text-fg-subtle" aria-hidden />}>
      {isLoading || !caps ? (
        <div className="skeleton h-24 rounded-sm" />
      ) : (
        <ul className="divide-y divide-line/60">
          <Row label="Max export" ok detail={`${caps.maxExportResolution} ${RESOLUTION_LABELS[caps.maxExportResolution]}`} />
          <Row label="Hardware decode / encode" ok={caps.webCodecs} detail={caps.webCodecs ? 'WebCodecs' : 'Software fallback'} />
          <Row label="H.265 / HEVC encode" ok={caps.hevcEncode} detail={caps.hevcEncode ? 'Available' : 'Not available'} />
          <Row label="Large file storage" ok={caps.opfs} detail={caps.opfs ? 'OPFS' : 'IndexedDB'} />
          <Row label="CPU threads" ok detail={String(caps.hardwareConcurrency)} />
          <Row label="Memory" ok={caps.deviceMemoryGb !== null} detail={caps.deviceMemoryGb !== null ? `${caps.deviceMemoryGb} GB or more` : 'Not reported'} />
        </ul>
      )}
    </Section>
  );
}
