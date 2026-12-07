import { expect, test, type Page } from '@playwright/test';
import { createProject, isCool, isGrey, mainTrack, previewPixel, seekTo, type RGB } from './helpers';

interface StoredClip { id: string; kind: string; start: number; duration: number; stickerId?: string; text?: string; transitionIn: { transitionId: string; durationSec: number; params: { holdSec?: number } } | null }
interface StoredProject { timeline: { tracks: { kind: string; name: string; clips: StoredClip[] }[] }; cover?: { thumbnailKey: string; title: string | null } | null }

async function stored(page: Page): Promise<StoredProject> {
  const id = page.url().split('/').at(-2)!;
  return page.evaluate(async (projectId) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('reelai-studio'); q.onsuccess = () => r(q.result); });
    const p: StoredProject = await new Promise((r) => { const q = db.transaction('projects').objectStore('projects').get(projectId); q.onsuccess = () => r(q.result); });
    db.close();
    return p;
  }, id);
}

/** A pixel at a fraction of the preview's width and height. */
async function pixelAt(page: Page, fx: number, fy: number): Promise<RGB> {
  return page.evaluate(([x, y]) => {
    const c = document.querySelector('[data-testid=edit-preview] canvas') as HTMLCanvasElement;
    const tmp = document.createElement('canvas');
    tmp.width = c.width;
    tmp.height = c.height;
    const ctx = tmp.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(Math.floor(c.width * x!) - 2, Math.floor(c.height * y!) - 2, 4, 4).data;
    const s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k]! += d[i + k]!;
    return s.map((v) => Math.round(v / (d.length / 4))) as RGB;
  }, [fx, fy]);
}

test('templates, active-look feedback, compare, transition pause, stickers, text and a cover', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await createProject(page, 'Creative run');

  // A template builds the main track from both clips, with titles and effects.
  await page.getByRole('tab', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'Use template Before / After' }).click();
  await expect(mainTrack(page).getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('group', { name: 'Track Titles' }).getByRole('button')).toHaveCount(2);

  // The first shot is black and white, and the preview says so.
  await seekTo(page, 1.2);
  await expect.poll(() => previewPixel(page).then(isGrey), { timeout: 10_000 }).toBe(true);
  await expect(page.getByTestId('active-looks')).toContainText('Black & white');

  // Holding \ shows the original colours; releasing brings the look back.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.down('\\');
  await expect(page.getByTestId('compare-badge')).toBeVisible();
  await expect.poll(() => previewPixel(page).then(isCool), { timeout: 10_000 }).toBe(true);
  await page.keyboard.up('\\');
  await expect(page.getByTestId('compare-badge')).toBeHidden();
  await expect.poll(() => previewPixel(page).then(isGrey), { timeout: 10_000 }).toBe(true);

  // The second shot's flash transition gets a pause between the clips.
  await mainTrack(page).getByRole('button').nth(1).click();
  await page.getByRole('tab', { name: 'Transitions' }).click();
  await expect(page.getByTestId('transition-status')).toContainText('Flash');
  await page.getByRole('button', { name: /^Dip to black/ }).click();
  await expect(page.getByTestId('transition-status')).toContainText('Dip to black');
  const pause = page.getByRole('slider', { name: 'Pause between clips' }).first();
  await pause.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('transition-status')).toContainText('pause');
  // Mid-pause, the frame is black.
  const second = async () => (await stored(page)).timeline.tracks.find((t) => t.kind === 'video')?.clips[1];
  await expect.poll(async () => (await second())?.transitionIn?.params.holdSec ?? 0, { timeout: 10_000 }).toBeCloseTo(0.3, 2);
  const tr = (await second())!;
  await seekTo(page, tr.start + tr.transitionIn!.durationSec / 2);
  await expect.poll(() => pixelAt(page, 0.3, 0.7).then(([r, g, b]) => r + g + b < 30), { timeout: 10_000 }).toBe(true);

  // A heart sticker is drawn over the video.
  await seekTo(page, 0.6);
  await page.getByRole('tab', { name: 'Stickers' }).click();
  await page.getByRole('button', { name: 'Add sticker Heart' }).click();
  await expect(page.getByRole('heading', { name: 'Sticker: Heart' })).toBeVisible();
  await expect.poll(() => pixelAt(page, 0.5, 0.5).then(([r, g]) => r > g + 80), { timeout: 10_000 }).toBe(true);

  // An animated title from the Text tab.
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByPlaceholder('Type, then pick a style').fill('Hello reels');
  await page.getByRole('button', { name: 'Add text style Neon sign' }).click();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByRole('heading', { level: 2, name: 'Text', exact: true })).toBeVisible();

  // Everything is saved.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  const saved = await stored(page);
  const clips = saved.timeline.tracks.flatMap((t) => t.clips);
  expect(clips.find((c) => c.kind === 'sticker')?.stickerId).toBe('heart');
  expect(clips.some((c) => c.kind === 'text' && c.text === 'Hello reels')).toBe(true);

  // A cover with a title, shown on the project card.
  await page.getByRole('button', { name: /Cover/ }).first().click();
  await page.getByPlaceholder('e.g. 3 days in Lisbon').fill('My reel');
  await page.getByRole('button', { name: 'Save cover' }).click();
  await expect(page.getByText(/Cover saved/)).toBeVisible();
  await expect.poll(async () => (await stored(page)).cover?.title ?? null).toBe('My reel');
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  // The export renders stickers, animated text, the paused transition and template effects in its worker.
  const exportUrl = page.url().replace(/\/edit$/, '/export');
  await page.goto(exportUrl);
  await expect(page.getByRole('button', { name: 'Cover JPG' })).toBeEnabled();
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('radio', { name: /^Draft/ }).click();
  await page.getByRole('button', { name: 'Export video' }).click();
  await expect(page.getByTestId('export-result')).toHaveText('Export ready and verified', { timeout: 150_000 });

  await page.goto('/');
  await expect(page.locator('article', { hasText: 'Creative run' }).locator('img')).toBeVisible();

  expect(errors.filter((e) => !/favicon|DevTools/.test(e))).toEqual([]);
});
