import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Records a short WebM clip in the browser with canvas + MediaRecorder, so the
 * tests need no binary fixtures and no ffmpeg on the machine.
 */
export async function recordWebm(page: Page, { seconds = 1.5, width = 320, height = 240, cutAt = null as number | null, squareSpeed = 150 } = {}): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ seconds, width, height, cutAt, squareSpeed }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const stopped = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.start(100);
      const start = performance.now();
      await new Promise<void>((resolve) => {
        const draw = () => {
          const t = (performance.now() - start) / 1000;
          if (cutAt === null) {
            ctx.fillStyle = `hsl(${(t * 120) % 360} 70% 40%)`;
            ctx.fillRect(0, 0, width, height);
          } else {
            // Two clearly different scenes: cool stripes, then warm stripes.
            const second = t >= cutAt;
            for (let x = 0; x < width; x += 16) {
              ctx.fillStyle = second ? (x % 32 ? '#f59e0b' : '#7c2d12') : x % 32 ? '#1e3a8a' : '#22d3ee';
              ctx.fillRect(x, 0, 16, height);
            }
          }
          ctx.fillStyle = '#fff';
          ctx.fillRect((t * squareSpeed) % width, height / 2 - 20, 40, 40);
          if (t < seconds) requestAnimationFrame(draw);
          else resolve();
        };
        draw();
      });
      recorder.stop();
      await stopped;
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    },
    { seconds, width, height, cutAt, squareSpeed },
  );
  return Buffer.from(bytes);
}

/**
 * Records a kick-drum pulse as WebM/Opus in real time. Without WebCodecs, Opus
 * cannot be decoded in a worker, so this forces the Web Audio fallback.
 */
export async function recordOpusBeat(page: Page, { bpm = 120, seconds = 8 } = {}): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ bpm, seconds }) => {
      const ctx = new AudioContext();
      await ctx.resume();
      const dest = ctx.createMediaStreamDestination();
      const recorder = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const stopped = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.start(200);
      const start = ctx.currentTime + 0.1;
      for (let t = 0; t < seconds; t += 60 / bpm) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.setValueAtTime(140, start + t);
        osc.frequency.exponentialRampToValueAtTime(50, start + t + 0.12);
        gain.gain.setValueAtTime(0.9, start + t);
        gain.gain.exponentialRampToValueAtTime(0.001, start + t + 0.2);
        osc.connect(gain).connect(dest);
        osc.start(start + t);
        osc.stop(start + t + 0.22);
      }
      await new Promise((r) => setTimeout(r, (seconds + 0.4) * 1000));
      recorder.stop();
      await stopped;
      await ctx.close();
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    },
    { bpm, seconds },
  );
  return Buffer.from(bytes);
}

export type RGB = [number, number, number];

/** A pixel from the preview canvas, a quarter of the way down (away from the moving white square in the fixtures). */
export async function previewPixel(page: Page): Promise<RGB> {
  return page.evaluate(() => {
    const c = document.querySelector('[data-testid=edit-preview] canvas') as HTMLCanvasElement;
    const tmp = document.createElement('canvas');
    tmp.width = c.width;
    tmp.height = c.height;
    const ctx = tmp.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    // Average a small patch so a single stripe edge does not decide the colour.
    const d = ctx.getImageData(Math.floor(c.width / 2) - 8, Math.floor(c.height * 0.25), 16, 4).data;
    const sum: RGB = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      sum[0] += d[i]!;
      sum[1] += d[i + 1]!;
      sum[2] += d[i + 2]!;
    }
    const n = d.length / 4;
    return sum.map((v) => Math.round(v / n)) as RGB;
  });
}

export const isCool = ([r, , b]: RGB) => b > r + 40;
export const isWarm = ([r, , b]: RGB) => r > b + 40;
export const isGrey = ([r, g, b]: RGB) => Math.max(r, g, b) - Math.min(r, g, b) < 14 && r + g + b > 30;

export async function createProject(page: Page, name: string, extra: { music?: Buffer; musicName?: string; seconds?: number; squareSpeed?: number } = {}) {
  await page.goto('/');
  const cool = await recordWebm(page, { seconds: extra.seconds ?? 3, cutAt: 99, squareSpeed: extra.squareSpeed });
  const warm = await recordWebm(page, { seconds: extra.seconds ?? 3, cutAt: 0, squareSpeed: extra.squareSpeed });
  await page.goto('/projects/new');
  await page.locator('input[type=file]').first().setInputFiles([
    { name: 'cool.webm', mimeType: 'video/webm', buffer: cool },
    { name: 'warm.webm', mimeType: 'video/webm', buffer: warm },
  ]);
  await expect(page.getByRole('list', { name: 'Video clips' }).getByText('320×240')).toHaveCount(2);
  if (extra.music) await page.locator('input[type=file][accept*="audio"]').setInputFiles({ name: extra.musicName ?? 'tone.wav', mimeType: 'audio/wav', buffer: extra.music });
  await page.getByRole('button', { name: /Next: Format/ }).click();
  await page.getByRole('button', { name: /Next: Style/ }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: /Open editor/ }).first().click();
  await expect(page).toHaveURL(/\/edit$/);
}

export const mainTrack = (page: Page) => page.getByRole('group', { name: /^Track V1/ });

export async function seekTo(page: Page, seconds: number) {
  const ruler = page.getByTestId('timeline-ruler');
  const box = (await ruler.boundingBox())!;
  // Zoom 100% is 60 px per second.
  await page.mouse.click(box.x + seconds * 60, box.y + box.height / 2);
}


// Tests run from the repository root.
const MODEL_CACHE = path.join(process.cwd(), 'tests', '.cache', 'huggingface');

/**
 * Serves Hugging Face model files from a disk cache (tests/.cache, not
 * committed), so model tests download each file once and then run offline.
 * Only huggingface.co requests are intercepted; redirects to its CDN are
 * followed by Playwright.
 */
export async function cacheModelDownloads(context: BrowserContext): Promise<void> {
  await mkdir(MODEL_CACHE, { recursive: true });
  await context.route(/^https:\/\/huggingface\.co\//, async (route) => {
    const request = route.request();
    const url = request.url();
    const file = path.join(MODEL_CACHE, createHash('sha1').update(url).digest('hex'));
    const range = (await request.allHeaders())['range'];
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-length, content-range' };
    let cached: { body: Buffer; contentType: string } | null = null;
    try {
      const meta = JSON.parse(await readFile(`${file}.json`, 'utf8')) as { contentType: string };
      cached = { body: await readFile(file), contentType: meta.contentType };
    } catch {
      cached = null;
    }
    if (cached) {
      // Transformers.js probes sizes with Range requests; answer them from the full file.
      const m = range?.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), cached.body.length - 1) : cached.body.length - 1;
        const part = cached.body.subarray(start, end + 1);
        return route.fulfill({ status: 206, body: part, headers: { ...cors, 'content-type': cached.contentType, 'content-length': String(part.length), 'content-range': `bytes ${start}-${end}/${cached.body.length}` } });
      }
      return route.fulfill({ status: 200, body: cached.body, headers: { ...cors, 'content-type': cached.contentType, 'content-length': String(cached.body.length) } });
    }
    // Fetch the whole file (never a range), keep it, and answer this request from it.
    const response = await route.fetch({ maxRedirects: 10, headers: Object.fromEntries(Object.entries(await request.allHeaders()).filter(([k]) => k !== 'range')) });
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.body();
    const contentType = response.headers()['content-type'] ?? 'application/octet-stream';
    await writeFile(file, body);
    await writeFile(`${file}.json`, JSON.stringify({ contentType }));
    const m = range?.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
      const part = body.subarray(start, end + 1);
      return route.fulfill({ status: 206, body: part, headers: { ...cors, 'content-type': contentType, 'content-length': String(part.length), 'content-range': `bytes ${start}-${end}/${body.length}` } });
    }
    return route.fulfill({ status: 200, body, headers: { ...cors, 'content-type': contentType, 'content-length': String(body.length) } });
  });
}
