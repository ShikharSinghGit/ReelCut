'use client';

import {
  ASPECT_RATIOS,
  AUTOMATION_LEVELS,
  EDITING_STYLES,
  FRAME_RATES,
  outputDimensions,
  RESOLUTION_PRESETS,
  type AspectRatio,
  type ProjectSettings,
  type ResolutionPreset,
} from '@reelai/shared-types';
import type { ReactNode } from 'react';
import { Segmented } from '@/components/ui/segmented';
import { Slider } from '@/components/ui/slider';
import { ASPECT_LABELS, AUTOMATION_LABELS, intensityLabel, RESOLUTION_LABELS, STYLE_LABELS } from '@/lib/labels';
import { cn } from '@/lib/cn';

type Update = <K extends keyof ProjectSettings>(key: K, value: ProjectSettings[K]) => void;

function Field({ label, id, children, aside }: { label: string; id: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div role="group" aria-labelledby={id} className="space-y-2">
      <div className="flex items-center justify-between">
        <span id={id} className="text-2xs font-medium uppercase tracking-[0.08em] text-fg-muted">{label}</span>
        {aside}
      </div>
      {children}
    </div>
  );
}

function AspectGlyph({ aspect }: { aspect: AspectRatio }) {
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  const scale = 22 / Math.max(w, h);
  return (
    <span
      aria-hidden
      className="mb-1 block rounded-[2px] border border-current opacity-80"
      style={{ width: w * scale, height: h * scale }}
    />
  );
}

export const DURATION_PRESETS = [15, 30, 60, 90];

export function FormatStep({
  settings,
  update,
  maxResolution,
}: {
  settings: ProjectSettings;
  update: Update;
  /** Highest resolution this device can export. Higher presets are shown but disabled. */
  maxResolution: ResolutionPreset | null;
}) {
  const maxIndex = maxResolution ? RESOLUTION_PRESETS.indexOf(maxResolution) : RESOLUTION_PRESETS.length - 1;
  return (
    <div className="space-y-6">
      <Field label="Aspect ratio" id="f-aspect">
        <Segmented
          label="Aspect ratio"
          value={settings.aspectRatio}
          onChange={(v) => update('aspectRatio', v)}
          className="grid-cols-2 sm:grid-cols-5"
          itemClassName="items-center text-center"
          options={ASPECT_RATIOS.map((a) => ({
            value: a,
            label: (
              <span className="flex flex-col items-center">
                <span className="flex h-6 items-end text-accent-soft"><AspectGlyph aspect={a} /></span>
                {a}
              </span>
            ),
            hint: ASPECT_LABELS[a],
          }))}
        />
      </Field>

      <Field label="Output resolution" id="f-res">
        <Segmented
          label="Output resolution"
          value={settings.resolution}
          onChange={(v) => update('resolution', v)}
          className="grid-cols-2 sm:grid-cols-4"
          options={RESOLUTION_PRESETS.map((r, index) => {
            const { width, height } = outputDimensions(settings.aspectRatio, r);
            const disabled = index > maxIndex;
            return {
              value: r,
              label: `${r} ${RESOLUTION_LABELS[r]}`,
              hint: disabled ? 'Not supported on this device' : `${width}×${height}`,
              disabled,
              disabledReason: disabled ? `This device can export up to ${maxResolution}.` : undefined,
            };
          })}
        />
      </Field>

      <Field label="Frame rate" id="f-fps">
        <Segmented
          label="Frame rate"
          value={String(settings.fps)}
          onChange={(v) => update('fps', Number(v) as ProjectSettings['fps'])}
          className="grid-cols-5"
          itemClassName="items-center"
          options={FRAME_RATES.map((f) => ({ value: String(f), label: `${f}`, hint: 'fps' }))}
        />
      </Field>

      <Field
        label="Target duration"
        id="f-duration"
        aside={<span className="font-mono text-xs text-fg">{settings.targetDurationSec}s</span>}
      >
        <Slider
          label="Target duration in seconds"
          value={settings.targetDurationSec}
          min={5}
          max={180}
          step={1}
          valueText={`${settings.targetDurationSec} seconds`}
          onChange={(v) => update('targetDurationSec', v)}
        />
        <div className="flex gap-1.5">
          {DURATION_PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => update('targetDurationSec', d)}
              aria-pressed={settings.targetDurationSec === d}
              className={cn(
                'rounded-xs border px-2 py-1 font-mono text-2xs transition-colors',
                settings.targetDurationSec === d ? 'border-accent bg-accent/15 text-accent-soft' : 'border-line text-fg-subtle hover:text-fg',
              )}
            >
              {d}s
            </button>
          ))}
        </div>
      </Field>
    </div>
  );
}

export function StyleStep({ settings, update }: { settings: ProjectSettings; update: Update }) {
  return (
    <div className="space-y-6">
      <Field label="Editing style" id="f-style">
        <Segmented
          label="Editing style"
          value={settings.editingStyle}
          onChange={(v) => update('editingStyle', v)}
          className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
          options={EDITING_STYLES.map((s) => ({ value: s, label: STYLE_LABELS[s].label, hint: STYLE_LABELS[s].hint }))}
        />
      </Field>

      <Field
        label="AI intensity"
        id="f-intensity"
        aside={<span className="font-mono text-xs text-fg">{Math.round(settings.aiIntensity * 100)}% · {intensityLabel(settings.aiIntensity)}</span>}
      >
        <Slider
          label="AI intensity"
          value={settings.aiIntensity}
          min={0}
          max={1}
          step={0.05}
          valueText={`${Math.round(settings.aiIntensity * 100)} percent, ${intensityLabel(settings.aiIntensity)}`}
          onChange={(v) => update('aiIntensity', v)}
        />
        <p className="text-xs text-fg-subtle">How many effects, zooms and fast cuts the AI uses when it edits to the music.</p>
      </Field>

      <Field label="Automation" id="f-automation">
        <Segmented
          label="Automation level"
          value={settings.automationLevel}
          onChange={(v) => update('automationLevel', v)}
          className="grid-cols-1 sm:grid-cols-3"
          options={AUTOMATION_LEVELS.map((a) => ({ value: a, label: AUTOMATION_LABELS[a].label, hint: AUTOMATION_LABELS[a].hint }))}
        />
      </Field>
    </div>
  );
}
