import { expect, test, type Page } from '@playwright/test';
import { synthesizeSpeech } from '../fixtures/speech';
import { cacheModelDownloads, createProject, mainTrack } from './helpers';

interface StoredClip { kind: string; text?: string; templateId?: string; words?: { text: string }[]; transform: { x: { value: number; keyframes: { time: number; value: number }[] } } }
async function storedTracks(page: Page): Promise<{ id: string; kind: string; clips: StoredClip[] }[]> {
  const id = page.url().split('/').at(-2)!;
  return page.evaluate(async (projectId) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('reelai-studio'); q.onsuccess = () => r(q.result); });
    const p: { timeline: { tracks: never[] } } = await new Promise((r) => { const q = db.transaction('projects').objectStore('projects').get(projectId); q.onsuccess = () => r(q.result); });
    db.close();
    return p.timeline.tracks;
  }, id);
}

test.beforeEach(async ({ context }) => {
  await cacheModelDownloads(context);
});

test('captions: consent, on-device Whisper, styling, export, model removal', async ({ page }) => {
  test.setTimeout(420_000);
  const speech = synthesizeSpeech('Welcome to the harbour. The sun is rising over the old city.');
  test.skip(!speech, 'No text-to-speech tool (say or espeak-ng) to make a speech fixture.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await createProject(page, 'Captions run', { music: speech!, musicName: 'voice.wav' });
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add voice.wav at the playhead' }).click();

  await page.getByRole('tab', { name: 'AI' }).click();
  await page.getByRole('button', { name: 'Generate captions' }).click();
  // Nothing is downloaded before the user agrees.
  const consent = page.getByRole('dialog', { name: /Download Whisper Tiny/ });
  await expect(consent).toBeVisible();
  await expect(consent).toContainText('huggingface.co/onnx-community/whisper-tiny.en_timestamped');
  await expect(consent).toContainText('never uploaded');
  await consent.getByRole('button', { name: /^Download about/ }).click();

  await expect(page.getByText(/^Added \d+ captions from \d+ words\./)).toBeVisible({ timeout: 360_000 });
  const list = page.getByRole('list', { name: 'Caption list' });
  const all = (await list.getByRole('textbox').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).join(' ').toLowerCase();
  expect(all).toMatch(/harbou?r/);
  expect(all).toMatch(/city/);

  // Captions are text clips with word timings on their own track.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  let tracks = await storedTracks(page);
  const captions = tracks.find((t) => t.id === 'track-captions')!;
  expect(captions.kind).toBe('text');
  expect(captions.clips.every((c) => c.kind === 'text' && (c.words?.length ?? 0) > 0)).toBe(true);

  // Restyle every caption from the Styles tab.
  await page.getByRole('tab', { name: 'Styles' }).click();
  await page.getByRole('button', { name: 'Caption style Karaoke' }).click();
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  tracks = await storedTracks(page);
  expect(tracks.find((t) => t.id === 'track-captions')!.clips.every((c) => c.templateId === 'karaoke')).toBe(true);

  // Captions render in the export too (text is drawn in the export worker).
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('radio', { name: /^720p/ }).click();
  await page.getByRole('radio', { name: /^Draft/ }).click();
  await page.getByRole('button', { name: 'Export video' }).click();
  await expect(page.getByTestId('export-result')).toHaveText('Export ready and verified', { timeout: 150_000 });
  // Captions are drawn over the video, not over black: the top of the frame still shows the warm clip.
  const top = await page.getByTestId('export-video').evaluate(async (el) => {
    const v = el as HTMLVideoElement;
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    await new Promise<void>((resolve) => {
      v.addEventListener('seeked', () => resolve(), { once: true });
      v.currentTime = 1.5;
    });
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(v, 0, 0);
    const d = ctx.getImageData(Math.floor(c.width / 2) - 8, Math.floor(c.height * 0.15), 16, 4).data;
    let r = 0;
    let b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i]!;
      b += d[i + 2]!;
    }
    return { r: r / (d.length / 4), b: b / (d.length / 4) };
  });
  expect(top.r).toBeGreaterThan(top.b + 40);

  // The model is listed on Studio Home and can be removed.
  await page.goto('/');
  const models = page.getByRole('list', { name: 'AI models' });
  await expect(models.getByRole('listitem').filter({ hasText: 'Whisper Tiny' })).toContainText(/MB|downloaded/);
  await models.getByRole('button', { name: 'Delete Whisper Tiny (English)' }).click();
  await expect(models.getByRole('listitem').filter({ hasText: 'Whisper Tiny' })).toContainText('not downloaded');
  expect(errors).toEqual([]);
});

test('auto reframe follows the moving subject into a vertical crop', async ({ page }) => {
  test.setTimeout(300_000);
  // A 6 s clip whose white square crosses the frame once, left to right.
  await createProject(page, 'Reframe run', { seconds: 6, squareSpeed: 45 });
  // Basic mode uses the clip analysis: analyse first, on the project page.
  await page.getByRole('link', { name: 'Back to project' }).click();
  await page.getByRole('button', { name: 'Analyse clips' }).click();
  await expect(page.getByText(/scenes?$/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('link', { name: /Open editor/ }).first().click();
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await mainTrack(page).getByRole('button').first().click();

  await page.getByRole('tab', { name: 'AI' }).click();
  await page.getByRole('radio', { name: 'Basic (motion analysis)' }).click();
  await page.getByRole('button', { name: 'Selected clip' }).click();
  await expect(page.getByText(/^Reframed: used motion analysis in 1/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  const x = (await storedTracks(page)).find((t) => t.kind === 'video')!.clips[0]!.transform.x;
  // The fixture's white square moves left to right, so the crop slides with it: offsets go from positive to negative.
  expect(x.keyframes.length).toBeGreaterThanOrEqual(2);
  expect(x.keyframes[0]!.value).toBeGreaterThan(x.keyframes.at(-1)!.value);

  // AI mode asks for consent, runs the detector on this device, and reports what it followed.
  await page.getByRole('button', { name: /^Undo/ }).click();
  // Let the first run's message go, so the next one is this run's.
  await expect(page.getByText(/^Reframed: /)).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole('radio', { name: 'AI subject detection' }).click();
  await page.getByRole('button', { name: 'Selected clip' }).click();
  const consent = page.getByRole('dialog', { name: /Download YOLOS Tiny/ });
  await expect(consent).toBeVisible();
  await consent.getByRole('button', { name: /^Download about/ }).click();
  await expect(page.getByText(/^Reframed: /)).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText(/could not be downloaded|stopped unexpectedly/)).toHaveCount(0);
  // The synthetic square is not one of the detector's 80 classes, so the run falls back to motion,
  // but only after the detector has loaded and run on every frame.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  const after = (await storedTracks(page)).find((t) => t.kind === 'video')!.clips[0]!.transform.x;
  expect(after.keyframes.length).toBeGreaterThanOrEqual(2);
});
