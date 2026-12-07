import { expect, test } from '@playwright/test';
import { createWav } from '../fixtures/wav';
import { recordWebm } from './helpers';

test.describe('project lifecycle', () => {
  let clip: Buffer;

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto('/');
    clip = await recordWebm(page);
    await page.close();
  });

  test('import clips and music, create, reload, and delete a project', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => msg.type() === 'error' && consoleErrors.push(msg.text()));
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Studio Home' })).toBeVisible();
    await expect(page.getByText('No projects yet')).toBeVisible();

    await page.getByRole('link', { name: /New project/ }).first().click();
    await expect(page).toHaveURL(/\/projects\/new/);

    const inputs = page.locator('input[type=file]');
    await inputs.first().setInputFiles([
      { name: 'beach.webm', mimeType: 'video/webm', buffer: clip },
      { name: 'city.webm', mimeType: 'video/webm', buffer: clip },
    ]);
    const clips = page.getByRole('list', { name: 'Video clips' });
    // Probed in a worker: resolution and duration come from the container, not the file name.
    await expect(clips.getByText('320×240')).toHaveCount(2);

    await page.locator('input[type=file][accept*="audio"]').setInputFiles({
      name: 'song.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(createWav({ seconds: 3, sampleRate: 48_000 })),
    });
    await expect(page.getByRole('list', { name: 'Music' }).getByText('48.0 kHz')).toBeVisible();

    // Probing must run off the main thread, not in the silent fallback.
    expect(workers.length).toBeGreaterThan(0);

    await page.getByRole('button', { name: /Next: Format/ }).click();
    await page.getByRole('radio', { name: /16:9/ }).click();
    await page.getByRole('button', { name: /Next: Style/ }).click();
    await page.getByRole('radio', { name: /Action/ }).click();

    await page.getByLabel('Project name').fill('E2E Trip');
    await page.getByRole('button', { name: 'Create project' }).click();

    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: /E2E Trip/ })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Video clips' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('song.wav')).toBeVisible();
    await expect(page.getByText('16:9', { exact: true })).toBeVisible();

    // Survives a reload: project JSON in IndexedDB, media in OPFS.
    await page.reload();
    await expect(page.getByRole('list', { name: 'Video clips' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText(/missing from browser storage/)).toHaveCount(0);

    // Media bytes are in OPFS (Chromium supports it), not the IndexedDB fallback.
    const opfsFiles = await page.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('media');
      const names: string[] = [];
      for await (const key of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(key);
      return names.length;
    });
    expect(opfsFiles).toBe(3);

    await page.getByRole('link', { name: 'ReelAI Studio home' }).first().click();
    const card = page.getByRole('article').filter({ hasText: 'E2E Trip' });
    await expect(card).toBeVisible();
    await expect(page.getByRole('link', { name: /Continue/ })).toBeVisible();

    await card.hover();
    await card.getByRole('button', { name: 'Delete E2E Trip' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete project' }).click();
    await expect(page.getByText('No projects yet')).toBeVisible();

    const remaining = await page.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('media');
      let count = 0;
      for await (const _ of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) count += 1;
      return count;
    });
    expect(remaining, 'deleting a project removes its stored media').toBe(0);
    expect(consoleErrors).toEqual([]);
  });

  test('rejects a disguised non-media file', async ({ page }) => {
    await page.goto('/projects/new');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'totally-a-video.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('<script>alert(1)</script> not a video'),
    });
    await expect(page.getByText(/is not a supported video or audio file/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create project' })).toBeEnabled();
  });

  test('templates prefill the wizard', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: /Portrait Story/ }).click();
    await expect(page.getByText('Template · Portrait Story')).toBeVisible();
    await page.getByRole('button', { name: /Next: Format/ }).click();
    await expect(page.getByRole('radio', { name: /4:5/ })).toBeChecked();
  });
});
