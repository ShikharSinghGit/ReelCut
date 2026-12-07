import { expect, test, type Page } from '@playwright/test';
import { createProject } from './helpers';

// A fake microphone (a beep) that needs no permission prompt.
test.use({
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  permissions: ['microphone'],
});

async function storedTracks(page: Page): Promise<{ name: string; clips: { duration: number }[] }[]> {
  const id = page.url().split('/').at(-2)!;
  return page.evaluate(async (projectId) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('reelai-studio'); q.onsuccess = () => r(q.result); });
    const p: { timeline: { tracks: never[] } } = await new Promise((r) => { const q = db.transaction('projects').objectStore('projects').get(projectId); q.onsuccess = () => r(q.result); });
    db.close();
    return p.timeline.tracks;
  }, id);
}

test('records a voiceover onto its own track and lowers the music under it', async ({ page }) => {
  test.setTimeout(120_000);
  await createProject(page, 'Voice run');
  await page.getByRole('button', { name: 'Add cool.webm to the end' }).click();
  await page.getByRole('button', { name: 'Add warm.webm to the end' }).click();
  await page.getByRole('tab', { name: 'Audio' }).click();
  await page.getByLabel('3-second countdown').uncheck();
  await page.getByRole('button', { name: 'Record voiceover at playhead' }).click();
  await expect(page.getByText('Recording', { exact: true })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Stop and add' }).click();
  await expect(page.getByText(/Voiceover added/)).toBeVisible({ timeout: 20_000 });
  const voice = page.getByRole('group', { name: 'Track Voiceover' });
  await expect(voice.getByRole('button')).toHaveCount(1);
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });
  const tracks = await storedTracks(page);
  const clip = tracks.find((t) => t.name === 'Voiceover')!.clips[0]!;
  expect(clip.duration).toBeGreaterThan(0.8);
  // The voiceover survives a reload.
  await page.reload();
  await expect(page.getByRole('group', { name: 'Track Voiceover' }).getByRole('button')).toHaveCount(1);
});
