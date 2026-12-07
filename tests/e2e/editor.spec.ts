import { expect, test, type Page } from '@playwright/test';
import { createProject, isCool, isGrey, isWarm, mainTrack, previewPixel, seekTo } from './helpers';

interface StoredClip { id: string; start: number; duration: number; transitionIn: { transitionId: string } | null; effects: { effectId: string }[] }
async function storedTracks(page: Page): Promise<{ kind: string; magnetic?: boolean; clips: StoredClip[] }[]> {
  const id = page.url().split('/').at(-2)!;
  return page.evaluate(async (projectId) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('reelai-studio'); q.onsuccess = () => r(q.result); });
    const p: { timeline: { tracks: never[] } } = await new Promise((r) => { const q = db.transaction('projects').objectStore('projects').get(projectId); q.onsuccess = () => r(q.result); });
    db.close();
    return p.timeline.tracks;
  }, id);
}

test('edits a timeline: add, split, trim, filter, transition, effect, undo and autosave', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await createProject(page, 'Editor run');
  await expect(page.getByTestId('edit-preview')).toHaveAttribute('data-renderer', 'webgl2');
  await expect(page.getByText('The timeline is empty')).toBeVisible();

  // Add both clips to the main track.
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await expect(mainTrack(page).getByRole('button')).toHaveCount(2);

  // The first frame is the cool clip, rendered by the compositor.
  await expect.poll(() => previewPixel(page).then(isCool), { timeout: 10_000 }).toBe(true);
  // Seeking into the second clip shows it.
  await seekTo(page, 4);
  await expect.poll(() => previewPixel(page).then(isWarm), { timeout: 10_000 }).toBe(true);

  // Split at the playhead, then undo and redo it.
  await page.keyboard.press('s');
  await expect(mainTrack(page).getByRole('button')).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(mainTrack(page).getByRole('button')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(mainTrack(page).getByRole('button')).toHaveCount(3);

  // A black-and-white filter on the selected clip changes the rendered pixels; undo restores them.
  await page.getByRole('tab', { name: 'Filters' }).click();
  await page.getByRole('button', { name: 'Filter Mono', exact: true }).click();
  await expect.poll(() => previewPixel(page).then(isGrey), { timeout: 10_000 }).toBe(true);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(() => previewPixel(page).then(isWarm), { timeout: 10_000 }).toBe(true);

  // A transition into the second clip, and a flash effect on it.
  await mainTrack(page).getByRole('button').nth(1).click();
  await page.getByRole('tab', { name: 'Transitions' }).click();
  await page.getByRole('button', { name: /^Cross dissolve/ }).click();
  await page.getByRole('tab', { name: 'Effects' }).click();
  await page.getByRole('button', { name: 'Add Flash' }).click();
  await expect(page.getByRole('checkbox', { name: 'Enable Flash' })).toBeChecked();

  // Trim the last clip by dragging its right edge 1 s to the left. The main track stays packed.
  const last = mainTrack(page).getByRole('button').last();
  const handle = last.locator('[data-handle=end]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 30, hb.y + hb.height / 2, { steps: 4 });
  await page.mouse.move(hb.x + hb.width / 2 - 60, hb.y + hb.height / 2, { steps: 4 });
  await page.mouse.up();

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  const tracks = await storedTracks(page);
  const main = tracks.find((t) => t.magnetic)!;
  expect(main.clips).toHaveLength(3);
  for (let i = 1; i < main.clips.length; i++) expect(main.clips[i]!.start).toBeCloseTo(main.clips[i - 1]!.start + main.clips[i - 1]!.duration, 2);
  expect(main.clips[1]!.transitionIn?.transitionId).toBe('cross-dissolve');
  expect(main.clips[1]!.effects.map((e) => e.effectId)).toContain('flash');
  const total = main.clips.reduce((a, c) => a + c.duration, 0);
  expect(total).toBeGreaterThan(4.6);
  expect(total).toBeLessThan(5.4);

  // Plays: the clock moves and the canvas shows frames.
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Play preview' }).click();
  await expect(page.getByTestId('preview-time')).not.toHaveText('0:00.0', { timeout: 5_000 });
  await page.getByRole('button', { name: 'Pause preview' }).click();

  // Everything survives a reload.
  await page.reload();
  await expect(mainTrack(page).getByRole('button')).toHaveCount(3);
  await mainTrack(page).getByRole('button').nth(1).click();
  await expect(page.getByLabel('Transition into this clip')).toHaveValue('cross-dissolve');

  expect(errors).toEqual([]);
});

test('falls back to Canvas2D without WebGL2', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error -- narrowing the overloads is not needed for the stub
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      if (kind === 'webgl2') return null;
      return (original as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    };
  });
  await createProject(page, 'Canvas2D run');
  await expect(page.getByTestId('edit-preview')).toHaveAttribute('data-renderer', 'canvas2d');
  await expect(page.getByText('Canvas2D (simplified effects)')).toBeVisible();
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await expect.poll(() => previewPixel(page).then(isWarm), { timeout: 10_000 }).toBe(true);
  await page.getByRole('tab', { name: 'Filters' }).click();
  await page.getByRole('radio', { name: 'Whole video' }).click();
  await page.getByRole('button', { name: 'Filter Mono', exact: true }).click();
  await expect.poll(() => previewPixel(page).then(isGrey), { timeout: 10_000 }).toBe(true);
  // The whole-video filter lives on an adjustment track.
  await expect(page.getByRole('group', { name: /^Track FX/ }).getByRole('button')).toHaveCount(1);
});
