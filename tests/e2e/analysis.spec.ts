import { expect, test } from '@playwright/test';
import { drumLoop, encodeWav } from '../fixtures/audio';
import { recordWebm } from './helpers';

test('analyses music and clips in background workers', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));

  await page.goto('/');
  const clip = await recordWebm(page, { seconds: 4, cutAt: 2 });
  const song = Buffer.from(encodeWav(drumLoop({ sampleRate: 44_100, seconds: 16 }, 120), 44_100));

  await page.goto('/projects/new');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'two-scenes.webm', mimeType: 'video/webm', buffer: clip });
  await page.locator('input[type=file][accept*="audio"]').setInputFiles({ name: 'loop-120.wav', mimeType: 'audio/wav', buffer: song });
  await expect(page.getByRole('list', { name: 'Music' }).getByText('0:16')).toBeVisible();
  await page.getByLabel('Project name').fill('Analysis run');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);

  // Music: tempo, beats and sections from the audio worker.
  const workersBeforeMusic = workers.length;
  await page.getByRole('button', { name: 'Analyse music' }).click();
  await expect(page.getByText(/^1(19|20)(\.\d)? BPM$/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('steady tempo')).toBeVisible();
  await expect(page.getByRole('slider', { name: /Playback position/ })).toBeVisible();
  const beats = Number(await page.getByText('Beats', { exact: true }).locator('..').locator('div').nth(1).textContent());
  // 16 s at 120 BPM is 32 beats. The tracker trims a beat or two at the edges.
  expect(beats).toBeGreaterThanOrEqual(28);
  expect(beats).toBeLessThanOrEqual(33);

  expect(workers.length, 'music analysis runs in its own worker').toBeGreaterThan(workersBeforeMusic);

  // Clips: the hard cut at 2 s splits the clip into two scenes.
  const workersBeforeClips = workers.length;
  await page.getByRole('button', { name: 'Analyse clips' }).click();
  await expect(page.getByText('2 scenes')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Analysis details for two-scenes.webm/ }).click();
  const dialog = page.getByRole('dialog');
  expect(workers.length, 'clip analysis runs in its own worker').toBeGreaterThan(workersBeforeClips);
  await expect(dialog.getByText(/1 cut,/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: /scene 2/ }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  // Results persist across a reload, with no recomputation.
  await page.reload();
  await expect(page.getByText(/^1(19|20)(\.\d)? BPM$/)).toBeVisible();
  await expect(page.getByText('2 scenes')).toBeVisible();

  expect(errors).toEqual([]);
});
