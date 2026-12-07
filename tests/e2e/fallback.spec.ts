import { expect, test } from '@playwright/test';
import { createProject, recordOpusBeat, recordWebm } from './helpers';

/**
 * Chromium always ships WebCodecs, and no launch flag removes it. To simulate a
 * browser without it, an init script deletes the WebCodecs globals from the
 * page. The worker bootstrap scripts are rewritten in flight, so workers delete
 * them in their own scope before any app code runs.
 */
const REMOVE = ['VideoDecoder', 'AudioDecoder', 'VideoEncoder', 'AudioEncoder', 'EncodedVideoChunk', 'EncodedAudioChunk', 'VideoFrame', 'AudioData'];
const STRIP = `for (const n of ${JSON.stringify(REMOVE)}) delete self[n];\n`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((names: string[]) => {
    for (const name of names) delete (window as unknown as Record<string, unknown>)[name];
  }, REMOVE);
  await page.context().route(/\/_next\/static\/chunks\/turbopack-worker-[^/]+\.js/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: STRIP + (await response.text()) });
  });
});

test('analyses media in a browser without WebCodecs', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  expect(await page.evaluate(() => typeof VideoDecoder)).toBe('undefined');
  await expect(page.getByText('Software fallback')).toBeVisible();

  const clip = await recordWebm(page, { seconds: 4, cutAt: 2 });
  const song = await recordOpusBeat(page, { bpm: 120, seconds: 8 });

  await page.goto('/projects/new');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'no-codecs.webm', mimeType: 'video/webm', buffer: clip });
  await page.locator('input[type=file][accept*="audio"]').setInputFiles({ name: 'pulse.webm', mimeType: 'audio/webm', buffer: song });
  await expect(page.getByRole('list', { name: 'Music' }).getByText('OPUS')).toBeVisible();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);

  // Opus without WebCodecs: the worker reports no decoder, the page decodes with Web Audio, and the worker analyses the PCM.
  await page.getByRole('button', { name: 'Analyse music' }).click();
  const bpmText = await page.getByText(/^\d+(\.\d)? BPM$/).textContent({ timeout: 45_000 });
  expect(Math.abs(Number.parseFloat(bpmText!) - 120)).toBeLessThan(3);

  // VP8 without WebCodecs: frames are read by seeking a <video> element.
  await page.getByRole('button', { name: 'Analyse clips' }).click();
  await expect(page.getByText('2 scenes')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: /Analysis details for no-codecs.webm/ }).click();
  await expect(page.getByRole('dialog').getByText(/compatibility mode/)).toBeVisible();

  expect(errors).toEqual([]);
});

test('exports without WebCodecs through FFmpeg.wasm only', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await createProject(page, 'No WebCodecs export');
  expect(await page.evaluate(() => typeof VideoEncoder)).toBe('undefined');
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();

  // Capability gating: no WebCodecs encoder, so only H.264 MP4 through FFmpeg.wasm is offered.
  await expect(page.getByRole('radio', { name: /MP4 · H\.264/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /HEVC|VP9|AV1/ })).toHaveCount(0);
  await expect(page.getByText(/Encoder: Compatibility \(FFmpeg\.wasm\)/)).toBeVisible();
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('radio', { name: /^Draft/ }).click();
  await page.getByRole('button', { name: 'Export video' }).click();
  await expect(page.getByTestId('export-result')).toHaveText('Export ready and verified', { timeout: 180_000 });
  await expect(page.getByRole('list', { name: 'Verification' }).getByLabel('failed')).toHaveCount(0);
  expect(errors).toEqual([]);
});
