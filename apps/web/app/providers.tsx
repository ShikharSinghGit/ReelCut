'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { Toaster } from '@/components/shell/toaster';
import { queryKeys } from '@/hooks/queries';
import { runAnalysis } from '@/lib/analysis-runner';
import { browserImportDeps } from '@/lib/media-deps';
import { configureAnalysisDeps } from '@/stores/analysis-store';
import { configureImportDeps } from '@/stores/import-store';

configureImportDeps(browserImportDeps);

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const queryClient = new QueryClient({
      defaultOptions: {
        // Data is local, so there is nothing to refetch on focus or reconnect.
        queries: { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: 1 },
      },
    });
    configureAnalysisDeps({
      run: runAnalysis,
      onDone: (kind, mediaId) => {
        void queryClient.invalidateQueries({ queryKey: kind === 'audio' ? queryKeys.audioAnalysis(mediaId) : queryKeys.videoAnalysis(mediaId) });
        void queryClient.invalidateQueries({ queryKey: ['ai-readiness'] });
      },
    });
    return queryClient;
  });
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        {children}
        <Toaster />
      </MotionConfig>
    </QueryClientProvider>
  );
}
