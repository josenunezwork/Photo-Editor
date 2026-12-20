import { createContext, useContext, useLayoutEffect } from 'react';

/**
 * Callback supplied by `ProjectHub` so lazy-loaded `ProjectsSection` publishes
 * the filtered/scoped count label shown beside "Projects" in the hub top bar
 * (`string` to display, `null` to hide, `undefined` on unmount so the hub can fall back).
 */
export type ReportHubProjectsCount = (label: string | null | undefined) => void;

export const HubProjectsCountContext = createContext<ReportHubProjectsCount | null>(null);

/** Publishes the active Projects list count to the enclosing `ProjectHub` top bar. */
export function useReportHubProjectsCount(label: string | null): void {
  const report = useContext(HubProjectsCountContext);
  useLayoutEffect(() => {
    if (!report) return;
    report(label);
  }, [report, label]);
  useLayoutEffect(() => {
    if (!report) return;
    return () => { report(undefined); };
  }, [report]);
}
