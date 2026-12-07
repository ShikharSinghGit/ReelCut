'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Music2, Plus, Square, Volume2, X } from 'lucide-react';
import { formatDuration, formatPrecise, type MediaAsset, type MediaClip, type Track } from '@reelai/shared-types';
import { createMediaClip, createTrack, duckUnder, insertClip, setVolumeFades, volumeFades } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { cn } from '@/lib/cn';
import { browserImportDeps } from '@/lib/media-deps';
import { describeError, processMediaFile } from '@/lib/import-pipeline';
import { canRecordVoiceover, startVoiceRecording, type VoiceRecording } from '@/lib/voiceover';
import { toast } from '@/stores/toast-store';
import { addAudio } from './editor-actions';
import { useEditor, useEditorContext } from './editor-context';

const VOICE_TRACK_NAME = 'Voiceover';

function isVoiceTrack(track: Track): boolean {
  return track.kind === 'audio' && track.name.startsWith(VOICE_TRACK_NAME);
}

type RecState = { phase: 'idle' } | { phase: 'countdown'; n: number } | { phase: 'recording'; startAt: number } | { phase: 'saving' };

/** Records a voiceover at the playhead, with the preview playing so you can talk over the video. */
function VoiceoverRecorder() {
  const { store, clock, player, session, addMedia, media } = useEditorContext();
  const [state, setState] = useState<RecState>({ phase: 'idle' });
  const [playAlong, setPlayAlong] = useState(true);
  const [duck, setDuck] = useState(true);
  const [countdown, setCountdown] = useState(true);
  const recording = useRef<VoiceRecording | null>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const timer = useRef<HTMLSpanElement>(null);
  const supported = canRecordVoiceover();

  useEffect(() => {
    if (state.phase !== 'recording') return;
    let raf = 0;
    const loop = () => {
      const r = recording.current;
      if (r) {
        if (meter.current) meter.current.style.transform = `scaleX(${Math.max(0.02, r.level())})`;
        if (timer.current) timer.current.textContent = formatPrecise(r.elapsed());
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [state.phase]);

  useEffect(() => () => recording.current?.cancel(), []);

  const begin = async () => {
    const startAt = clock.time;
    try {
      if (countdown) {
        for (const n of [3, 2, 1]) {
          setState({ phase: 'countdown', n });
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      const count = media.filter((m) => m.name.startsWith('Voiceover')).length + 1;
      recording.current = await startVoiceRecording(`Voiceover ${count}`);
      setState({ phase: 'recording', startAt });
      if (playAlong && player) {
        clock.seek(startAt);
        player.play();
      }
    } catch (error) {
      setState({ phase: 'idle' });
      toast.error(describeError(error));
    }
  };

  const finish = async () => {
    if (state.phase !== 'recording' || !recording.current) return;
    const { startAt } = state;
    player?.pause();
    setState({ phase: 'saving' });
    try {
      const file = await recording.current.stop();
      recording.current = null;
      const abort = new AbortController();
      const processed = await processMediaFile(file, 'audio', browserImportDeps, abort.signal);
      await store.getState().flush();
      const asset = await session.addMedia({ role: 'audio', file, metadata: processed.metadata, mimeType: processed.mimeType, thumbnail: null });
      addMedia(asset);
      store.getState().apply('Record voiceover', (tl, ctx) => {
        let out = tl;
        const clip = createMediaClip(asset.id, { kind: 'audio', durationSec: asset.metadata.durationSec }, ctx, { start: startAt });
        let track = out.tracks.find((t) => isVoiceTrack(t) && !t.locked && t.clips.every((c) => c.start + c.duration <= startAt + 1e-6 || c.start >= startAt + clip.duration - 1e-6));
        if (!track) {
          const created = createTrack(out, 'audio', ctx, { name: VOICE_TRACK_NAME });
          out = created.timeline;
          track = out.tracks.find((t) => t.id === created.trackId)!;
        }
        out = insertClip(out, track.id, clip, startAt, ctx);
        return duck ? duckUnder(out, track.id, 0.3) : out;
      });
      toast.success(`Voiceover added at ${formatPrecise(startAt)}${duck ? '. Music is lowered under it.' : '.'}`);
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      setState({ phase: 'idle' });
    }
  };

  const cancel = () => {
    recording.current?.cancel();
    recording.current = null;
    player?.pause();
    setState({ phase: 'idle' });
  };

  if (!supported) return <p className="text-2xs text-fg-subtle">This browser cannot record audio. Import a recorded voiceover as music on the project page instead.</p>;

  return (
    <div className="space-y-2 rounded-sm border border-line bg-bg-raised p-2.5" data-testid="voiceover">
      {state.phase === 'recording' ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="size-2.5 animate-pulse rounded-full bg-danger" aria-hidden />
            <span className="text-xs font-medium text-fg">Recording</span>
            <span ref={timer} className="ml-auto font-mono text-xs text-fg">0:00.0</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-panel-3" aria-hidden>
            <span ref={meter} className="block h-full origin-left rounded-full bg-gradient-to-r from-success to-warning" style={{ transform: 'scaleX(0.02)' }} />
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" variant="danger" className="flex-1" onClick={() => void finish()}><Square /> Stop and add</Button>
            <Button size="sm" variant="ghost" onClick={cancel}><X /> Discard</Button>
          </div>
        </div>
      ) : (
        <>
          <Button size="sm" variant="primary" className="w-full" disabled={state.phase !== 'idle'} onClick={() => void begin()}>
            <Mic />
            {state.phase === 'countdown' ? `Recording in ${state.n}…` : state.phase === 'saving' ? 'Adding voiceover…' : 'Record voiceover at playhead'}
          </Button>
          <div className="space-y-1 text-2xs text-fg-muted">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={playAlong} onChange={(e) => setPlayAlong(e.target.checked)} /> Play the video while I talk</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={countdown} onChange={(e) => setCountdown(e.target.checked)} /> 3-second countdown</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={duck} onChange={(e) => setDuck(e.target.checked)} /> Lower the music under my voice</label>
          </div>
          <p className="text-2xs text-fg-subtle">Recorded on this device and never uploaded. Use headphones to keep the video’s sound out of the recording.</p>
        </>
      )}
    </div>
  );
}

/** Fade sliders for one audio-carrying clip. */
function FadeRow({ clip, label }: { clip: MediaClip; label: string }) {
  const { store } = useEditorContext();
  const fades = volumeFades(clip);
  const max = Math.min(5, clip.duration / 2);
  const set = (fadeIn: number, fadeOut: number, key: string) => store.getState().apply('Change audio fade', (tl) => setVolumeFades(tl, clip.id, fadeIn, fadeOut), key);
  return (
    <li className="space-y-1.5 rounded-sm border border-line bg-bg-raised p-2">
      <div className="flex items-center gap-1.5">
        <button type="button" className="min-w-0 flex-1 truncate text-left text-xs text-fg hover:underline" onClick={() => store.getState().select(clip.id)} title="Select on the timeline">{label}</button>
        <span className="font-mono text-2xs text-fg-subtle">{formatPrecise(clip.start)}</span>
      </div>
      {(
        [
          ['Fade in', fades.fadeIn, (v: number) => set(v, fades.fadeOut, `${clip.id}:fade-in`)],
          ['Fade out', fades.fadeOut, (v: number) => set(fades.fadeIn, v, `${clip.id}:fade-out`)],
        ] as const
      ).map(([name, value, onChange]) => (
        <div key={name} className="grid grid-cols-[52px_minmax(0,1fr)_34px] items-center gap-2">
          <span className="text-2xs text-fg-muted">{name}</span>
          <Slider label={`${name} for ${label}`} value={Math.min(max, value)} min={0} max={max} step={0.1} valueText={`${value.toFixed(1)} seconds`} onChange={onChange} />
          <span className="text-right font-mono text-2xs">{value.toFixed(1)}s</span>
        </div>
      ))}
    </li>
  );
}

/** Voiceover, music, ducking and fades. */
export function AudioPanel() {
  const { store, clock, media, mediaById } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const audioMedia = media.filter((m) => m.kind === 'audio');
  const voiceTracks = timeline.tracks.filter(isVoiceTrack);
  const audioClips = useMemo(
    () =>
      timeline.tracks
        .filter((t) => t.kind === 'audio')
        .flatMap((t) => t.clips.filter((c): c is MediaClip => c.kind === 'media').map((c) => ({ clip: c, voice: isVoiceTrack(t) }))),
    [timeline],
  );
  const [duckLevel, setDuckLevel] = useState(30);

  return (
    <div className="space-y-4 p-3">
      <section aria-label="Voiceover" className="space-y-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Voiceover</h3>
        <VoiceoverRecorder />
      </section>

      {voiceTracks.length ? (
        <section aria-label="Ducking" className="space-y-2">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Music under voice</h3>
          <div className="grid grid-cols-[64px_minmax(0,1fr)_36px] items-center gap-2">
            <span className="text-2xs text-fg-muted">Music level</span>
            <Slider label="Music level under the voiceover" value={duckLevel} min={0} max={100} step={5} valueText={`${duckLevel} percent`} onChange={setDuckLevel} />
            <span className="text-right font-mono text-2xs">{duckLevel}%</span>
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" variant="secondary" className="flex-1" onClick={() => store.getState().apply('Lower music under voiceover', (tl) => voiceTracks.reduce((acc, t) => duckUnder(acc, t.id, duckLevel / 100), tl))}>
              <Volume2 /> Apply
            </Button>
            <Button size="sm" variant="ghost" onClick={() => store.getState().apply('Restore music volume', (tl) => voiceTracks.reduce((acc, t) => duckUnder(acc, t.id, 1), tl))}>Reset</Button>
          </div>
        </section>
      ) : null}

      {audioClips.length ? (
        <section aria-label="Fades" className="space-y-2">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Fades</h3>
          <ul className="space-y-1.5">
            {audioClips.map(({ clip, voice }) => (
              <FadeRow key={clip.id} clip={clip} label={`${voice ? '🎙 ' : ''}${mediaById.get(clip.mediaId)?.name ?? 'Audio'}`} />
            ))}
          </ul>
          <p className="text-2xs text-fg-subtle">Fades rewrite the clip’s volume keyframes. Select a video clip to fade its own sound in the inspector.</p>
        </section>
      ) : null}

      <section aria-label="Audio files" className="space-y-1.5">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Audio files</h3>
        {audioMedia.length === 0 ? <p className="text-2xs text-fg-subtle">No music yet. Add a track on the project page, or record a voiceover.</p> : null}
        <ul className="space-y-1.5">
          {audioMedia.map((m: MediaAsset) => (
            <li key={m.id} className={cn('flex items-center gap-2 rounded-sm border border-line bg-bg-raised px-2 py-1.5')}>
              {m.name.startsWith('Voiceover') ? <Mic className="size-3.5 text-warning" aria-hidden /> : <Music2 className="size-3.5 text-cyan" aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-xs text-fg" title={m.name}>{m.name}</span>
              <span className="font-mono text-2xs text-fg-subtle">{formatDuration(m.metadata.durationSec)}</span>
              <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Add ${m.name} at the playhead`} onClick={() => addAudio(store, m, clock.time)}><Plus /></Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
