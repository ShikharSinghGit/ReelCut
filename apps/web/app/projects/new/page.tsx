import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ProjectWizard } from '@/features/project-wizard/project-wizard';

export const metadata: Metadata = { title: 'New project' };

export default function NewProjectPage() {
  // The wizard reads ?template= from the URL, which needs a Suspense boundary.
  return (
    <Suspense>
      <ProjectWizard />
    </Suspense>
  );
}
