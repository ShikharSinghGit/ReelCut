import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createWav } from '../fixtures/wav';
import { createProject, isCool, isGrey, isWarm, mainTrack, type RGB } from './helpers';

/** Builds a 6 s edit: cool clip, then warm clip in black and white, with a tone under both. */
async function buildEdit(page: Page, name: string) {
  const tone = Buffer.from(createWav({ seconds: 8, sampleRate: 48_000, frequency: 330 }));
  await createProject(page, name, { music: tone });
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add tone.wav at the playhead' }).click();
  await mainTrack(page).getByRole('button').nth(1).click();
  await page.getByRole('tab', { name: 'Filters' }).click();
  await page.getByRole('button', { name: 'Filter Mono', exact: true }).click();
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page).toHaveURL(/\/export$/);
}

/** A pixel of the exported video at a time, a quarter of the way down. */
async function exportedPixel(page: Page, t: number): Promise<RGB> {
  return page.getByTestId('export-video').evaluate(async (el, time) => {
    const v = el as HTMLVideoElement;
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    await new Promise<void>((resolve) => {
      v.addEventListener('seeked', () => resolve(), { once: true });
      v.currentTime = time;
    });
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(v, 0, 0);
    const d = ctx.getImageData(Math.floor(c.width / 2) - 8, Math.floor(c.height * 0.25), 16, 4).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
    return sum.map((s) => Math.round(s / (d.length / 4))) as [number, number, number];
  }, t);
}

async function expectVerifiedExport(page: Page) {
  await expect(page.getByTestId('export-result')).toHaveText('Export ready and verified', { timeout: 150_000 });
  const checks = page.getByRole('list', { name: 'Verification' }).getByRole('listitem');
  await expect(checks.filter({ hasText: 'Plays in this browser' })).toBeVisible();
  await expect(checks.filter({ hasText: 'Audio' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Verification' }).getByLabel('failed')).toHaveCount(0);
  // The frames are the edit: the cool clip first, then the warm clip graded to black and white.
  expect(isCool(await exportedPixel(page, 1))).toBe(true);
  expect(isGrey(await exportedPixel(page, 4.5))).toBe(true);
  // Download gives the same file.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Download MP4/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.mp4$/);
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
  expect(bytes.length).toBeGreaterThan(10_000);
}

test('exports with WebCodecs: verified MP4 with the edit, filter and audio', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await buildEdit(page, 'WebCodecs export');

  // Only formats this browser can encode are offered; H.264 MP4 is the default.
  await expect(page.getByRole('radio', { name: /MP4 · H\.264/ })).toBeChecked();
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('radio', { name: /^Draft/ }).click();
  await expect(page.getByLabel('Export summary')).toContainText('720×1280');
  await page.getByRole('button', { name: 'Export video' }).click();
  await expect(page.getByText(/Rendering frames|Mixing audio|Preparing/).first()).toBeVisible();
  await expectVerifiedExport(page);
  await expect(page.getByText(/Rendered in .* with Fast \(WebCodecs\)/)).toBeVisible();

  // The export is listed on Studio Home and can be deleted.
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Recent exports' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByLabel('Verified')).toBeVisible();
  await list.getByRole('button', { name: /^Delete export/ }).click();
  await expect(page.getByText('No exports yet.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('exports with the FFmpeg.wasm compatibility engine', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await buildEdit(page, 'FFmpeg export');
  await page.getByRole('radio', { name: /Compatibility \(FFmpeg\.wasm\)/ }).click();
  // Software encoding is capped at 1080p, so 1440p and 2160p are not offered.
  await expect(page.getByRole('radio', { name: /^2160p/ })).toHaveCount(0);
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('radio', { name: /^Draft/ }).click();
  await page.getByRole('button', { name: 'Export video' }).click();
  await expectVerifiedExport(page);
  await expect(page.getByText(/with Compatibility \(FFmpeg\.wasm\)/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('cancels an export and can retry it', async ({ page }) => {
  test.setTimeout(180_000);
  await buildEdit(page, 'Cancel export');
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export video' }).click();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.getByText('Export cancelled.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('export-result')).toHaveText('Export ready and verified', { timeout: 150_000 });
  expect(isWarm(await exportedPixel(page, 3.5)) || isGrey(await exportedPixel(page, 3.5))).toBe(true);
});
