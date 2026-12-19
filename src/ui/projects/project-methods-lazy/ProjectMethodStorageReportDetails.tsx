/**
 * Read-only "Storage on this device" disclosure: the report itself is its own chunk,
 * fetched and read only when a person opens it.
 */
import { Suspense, useState } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as STORAGE_REPORT_COPY } from './projectMethodStorageReportModel';

const ProjectMethodStorageReport = retryableSurface(
  () => import('./ProjectMethodStorageReport'),
  STORAGE_REPORT_COPY.heading,
  'inline',
);

export function ProjectMethodStorageReportDetails({
  className = 'pl-5',
  refreshKey,
}: {
  readonly className?: string;
  readonly refreshKey?: string | number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={className} data-project-method-storage-details="true" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="focus-ring w-fit cursor-pointer rounded text-[12px] text-secondary">{STORAGE_REPORT_COPY.heading}</summary>
      {open ? (
        <div className="min-w-0 pt-1">
          <Suspense fallback={<p className="text-[12px] text-secondary" role="status">{STORAGE_REPORT_COPY.loading}</p>}>
            <ProjectMethodStorageReport refreshKey={refreshKey} />
          </Suspense>
        </div>
      ) : null}
    </details>
  );
}
