/**
 * The storage-full group's "Storage on this device" disclosure: read-only, and the report itself is its own chunk,
 * fetched and read only when a person opens it.
 */
import { lazy, Suspense, useState } from 'react';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as STORAGE_REPORT_COPY } from './projectMethodStorageReportModel';

const ProjectMethodStorageReport = lazy(() => import('./ProjectMethodStorageReport'));

export function ProjectMethodStorageReportDetails() {
  const [open, setOpen] = useState(false);
  return (
    <details className="pl-5" data-project-method-storage-details="true" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="focus-ring w-fit cursor-pointer rounded text-[12px] text-secondary">{STORAGE_REPORT_COPY.heading}</summary>
      {open ? (
        <div className="pt-1">
          <Suspense fallback={<p className="text-[12px] text-secondary" role="status">{STORAGE_REPORT_COPY.loading}</p>}>
            <ProjectMethodStorageReport />
          </Suspense>
        </div>
      ) : null}
    </details>
  );
}
