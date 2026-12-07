import type { NextConfig } from 'next';

/**
 * Cross-origin isolation (COOP/COEP) is deliberately NOT enabled yet. It is only
 * needed for multithreaded FFmpeg.wasm (SharedArrayBuffer) in Phase 5, and it
 * blocks cross-origin resources that lack CORP headers. See docs/performance.md.
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Microphone: voiceover recording in the editor, from this origin only. The audio stays on the device.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // Next.js inlines its runtime bootstrap. 'wasm-unsafe-eval' is for WebAssembly in later phases.
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
      // Model files for on-device AI, fetched only after the user agrees (docs/architecture.md, Privacy).
      // No other origin is reachable, so media cannot be sent anywhere.
      "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@reelai/shared-types', '@reelai/storage-engine', '@reelai/video-engine', '@reelai/audio-engine', '@reelai/ai-engine', '@reelai/animation-engine', '@reelai/effects-library', '@reelai/timeline-engine', '@reelai/render-engine', '@reelai/export-engine', '@reelai/ml-engine'],
  poweredByHeader: false,
  experimental: {
    // Turbopack's scope hoisting merged mediabunny with modules that workers
    // load, and ran it twice in one worker ("Mediabunny was loaded twice").
    // Each module gets its own factory without it.
    turbopackScopeHoisting: false,
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
