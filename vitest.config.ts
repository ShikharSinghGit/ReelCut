import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;
const pkg = (name: string) => path.join(root, 'packages', name, 'src', 'index.ts');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@reelai/shared-types': pkg('shared-types'),
      '@reelai/storage-engine': pkg('storage-engine'),
      '@reelai/video-engine': pkg('video-engine'),
      '@reelai/audio-engine': pkg('audio-engine'),
      '@reelai/ai-engine': pkg('ai-engine'),
      '@reelai/animation-engine': pkg('animation-engine'),
      '@reelai/effects-library': pkg('effects-library'),
      '@reelai/timeline-engine': pkg('timeline-engine'),
      '@reelai/render-engine': pkg('render-engine'),
      '@reelai/export-engine': pkg('export-engine'),
      '@reelai/ml-engine': pkg('ml-engine'),
      '@': path.join(root, 'apps', 'web'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'engines',
          environment: 'node',
          include: ['tests/unit/engines/**/*.test.ts', 'tests/integration/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['tests/unit/web/**/*.test.{ts,tsx}'],
          setupFiles: ['tests/setup/web.ts'],
        },
      },
    ],
  },
});
