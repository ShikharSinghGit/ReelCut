import { expect, test, type Page } from '@playwright/test';
import { encodeWav, quietThenDrop } from '../fixtures/audio';
import { recordWebm } from './helpers';

interface StoredDecision { id: string; start: number; end: number; status: string; mediaId: string }
interface StoredProject {
  settings: { aiIntensity: number };
  aiEdit: { musicStart: number; durationSec: number; decisions: StoredDecision[]; excludedSegments: unknown[] } | null;
  timeline: { tracks: { kind: string; clips: { start: number; duration: number }[] }[]; markers: { time: number; kind: string }[] };
}

async function storedProject(page: Page): Promise<StoredProject> {
  const id = page.url().split('/').pop()!;
  return page.evaluate(async (projectId) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('reelai-studio'); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('projects').objectStore('projects').get(projectId); q.onsuccess = () => r(q.result); });
  }, id);
}

test('generates, previews and reviews an AI edit', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto('/');
  const clips = [await recordWebm(page, { seconds: 6, cutAt: 3 }), await recordWebm(page, { seconds: 6, cutAt: null }), await recordWebm(page, { seconds: 6, cutAt: 2 })];
  const song = Buffer.from(encodeWav(quietThenDrop({ sampleRate: 44_100, seconds: 30 }, 120, 8), 44_100));

  await page.goto('/projects/new');
  await page.locator('input[type=file]').first().setInputFiles(clips.map((buffer, i) => ({ name: `shot-${i + 1}.webm`, mimeType: 'video/webm', buffer })));
  await page.locator('input[type=file][accept*="audio"]').setInputFiles({ name: 'drop.wav', mimeType: 'audio/wav', buffer: song });
  await page.getByRole('button', { name: /Next: Format/ }).click();
  await page.getByRole('button', { name: '15s' }).click();
  await page.getByRole('button', { name: /Next: Style/ }).click();
  await page.getByRole('radio', { name: /Travel/ }).click();
  await page.getByLabel('Project name').fill('AI edit run');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);

  // Readiness: nothing analysed yet, so generation is disabled until analysis runs.
  const generate = page.getByRole('button', { name: 'Generate reel' });
  await expect(generate).toBeDisabled();
  await page.getByRole('button', { name: /Analyse everything \(4\)/ }).click();
  await expect(generate).toBeEnabled({ timeout: 60_000 });
  await generate.click();

  const decisions = page.getByRole('list', { name: 'AI decisions' }).getByRole('listitem');
  await expect(decisions.first()).toBeVisible({ timeout: 30_000 });

  // The stored edit is a gap-free, beat-synced timeline with a cut on the drop.
  const stored = await storedProject(page);
  const ai = stored.aiEdit!;
  const sorted = [...ai.decisions].sort((a, b) => a.start - b.start);
  expect(sorted.length).toBeGreaterThanOrEqual(3);
  expect(sorted[0]!.start).toBe(0);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.start).toBeCloseTo(sorted[i - 1]!.end, 3);
  expect(sorted.at(-1)!.end).toBeCloseTo(ai.durationSec, 2);
  const beatTimes = stored.timeline.markers.filter((m) => m.kind.includes('beat') || m.kind === 'section' || m.kind === 'bass-drop').map((m) => m.time);
  for (const d of sorted.slice(1)) expect(beatTimes.some((t) => Math.abs(t - d.start) < 0.01)).toBe(true);
  const drop = stored.timeline.markers.find((m) => m.kind === 'bass-drop');
  if (drop) expect(sorted.some((d) => Math.abs(d.start - drop.time) < 0.01)).toBe(true);
  await expect(decisions).toHaveCount(sorted.length);

  // The preview plays: the clock advances and the visible video is playing.
  await page.getByRole('button', { name: 'Play preview' }).click();
  await expect(page.getByTestId('preview-time')).not.toHaveText('0:00', { timeout: 5_000 });
  const playing = await page.locator('[data-testid=edit-preview] video').evaluateAll((vs) => vs.some((v) => !(v as HTMLVideoElement).paused && (v as HTMLVideoElement).currentTime > 0));
  expect(playing).toBe(true);
  await page.getByRole('button', { name: 'Pause preview' }).click();

  // Accept, replace and reject.
  await page.getByRole('button', { name: 'Accept shot 1', exact: true }).click();
  await expect(decisions.first().getByText('accepted')).toBeVisible();
  const replaceable = page.getByRole('button', { name: /Replace shot \d+/ }).and(page.locator(':enabled')).first();
  await replaceable.click();
  await page.getByRole('menuitem').first().click();
  await expect(page.getByText('Chosen by you.').first()).toBeVisible();

  const before = await storedProject(page);
  const victim = [...before.aiEdit!.decisions].sort((a, b) => a.start - b.start).find((d) => d.status !== 'accepted')!;
  const victimIndex = [...before.aiEdit!.decisions].sort((a, b) => a.start - b.start).indexOf(victim);
  await page.getByRole('button', { name: `Reject shot ${victimIndex + 1}`, exact: true }).click();
  await expect.poll(async () => (await storedProject(page)).aiEdit!.excludedSegments.length).toBe(1);
  const afterReject = await storedProject(page);
  expect(afterReject.aiEdit!.decisions.some((d) => d.id === victim.id)).toBe(false);
  // Accepted shots survive the reject untouched.
  for (const d of before.aiEdit!.decisions.filter((x) => x.status === 'accepted')) {
    expect(afterReject.aiEdit!.decisions.find((x) => x.id === d.id)).toMatchObject({ start: d.start, mediaId: d.mediaId });
  }

  // Edit-wide command changes the settings and is recorded as a version.
  await page.getByRole('button', { name: /More energetic/ }).click();
  await expect.poll(async () => (await storedProject(page)).settings.aiIntensity).toBeCloseTo(0.8, 5);
  await expect(page.getByText('AI: more energetic')).toBeVisible();

  // Persisted across reload, and any AI step can be undone from the versions list.
  await page.reload();
  await expect(decisions.first()).toBeVisible();
  await page.getByRole('button', { name: 'Restore AI: generated edit' }).click();
  await expect.poll(async () => (await storedProject(page)).aiEdit!.decisions.every((d) => d.status === 'proposed')).toBe(true);

  // The preview is drawn by the compositor, not by a <video> on screen.
  await expect(page.getByTestId('edit-preview')).toHaveAttribute('data-renderer', 'webgl2');

  // Hand edits in the editor survive an AI operation: the user's own track is
  // kept, a filter on a surviving shot stays, and a restore point is saved first.
  const projectUrl = page.url();
  await page.getByRole('link', { name: 'Open in editor' }).click();
  await expect(page).toHaveURL(/\/edit$/);
  const aiTrack = page.getByRole('group', { name: /^Track V1 · AI edit/ });
  await expect(aiTrack.getByRole('button').first()).toBeVisible();
  await aiTrack.getByRole('button').first().click();
  await page.getByRole('tab', { name: 'Filters' }).click();
  await page.getByRole('button', { name: 'Filter Mono', exact: true }).click();
  await page.getByRole('tab', { name: 'Media' }).click();
  await page.getByRole('button', { name: 'Add shot-2.webm as an overlay at the playhead' }).click();
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  await page.goto(projectUrl);
  await expect(page.getByText('You have edited this reel in the editor.')).toBeVisible();
  // Accept the first shot so it is guaranteed to survive, then make the edit more cinematic.
  await page.getByRole('button', { name: 'Accept shot 1', exact: true }).click();
  await expect(decisions.first().getByText('accepted')).toBeVisible();
  await page.getByRole('button', { name: /More cinematic/ }).click();
  await expect(page.getByText('AI: more cinematic')).toBeVisible();
  await expect(page.getByText('Editor: before AI change')).toBeVisible();
  const merged = await storedProject(page);
  expect(merged.timeline.tracks.map((t) => t.kind).sort()).toEqual(['audio', 'video', 'video']);
  const firstShot = (merged.timeline.tracks[0]!.clips as unknown as { start: number; effects: { effectId: string }[] }[]).find((c) => c.start === 0)!;
  expect(firstShot.effects.map((e) => e.effectId)).toContain('filter');
  await expect(page.getByText('You have edited this reel in the editor.')).toHaveCount(0);

  expect(errors).toEqual([]);
});
