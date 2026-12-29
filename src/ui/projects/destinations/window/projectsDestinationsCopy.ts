import { countNoun } from '@/lib/shell/copyFormat';
import type { DeliveryVia } from '@/lib/library/deliverables/deliveryState';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';

const projects = (count: number) => countNoun(count, 'project');
const files = (count: number) => countNoun(count, 'file');

export const PROJECTS_DESTINATIONS_COPY = Object.freeze({
  title: 'Export to Destinations',
  subtitle: (count: number) => `${projects(count)} selected`,
  loading: 'Checking destinations for your selected projects…',
  table: {
    project: 'Project',
    waiting: 'To export',
    current: 'Up to date',
    leftOut: 'Left out',
  },
  noneWithDestinations: 'None of the selected projects has a destination yet. Open a project and set one up under Destinations… first.',
  leftOutHeading: 'Left out',
  leftOutReasons: Object.freeze({
    'no-destinations': 'No destinations set up',
    busy: 'Busy right now',
    unreadable: 'Photos cannot be read',
    'read-failed': 'Destinations could not be read',
  }),
  again: (count: number) => `Export the ${files(count)} that ${count === 1 ? 'is' : 'are'} up to date too`,
  folderEach: 'Each project gets its own folder.',
  zipEach: 'Each project is saved as its own ZIP.',
  exportAction: (fileCount: number, projectCount: number) =>
    `Export ${countNoun(fileCount, 'File', 'Files')} (${countNoun(projectCount, 'Project', 'Projects')})`,
  nothing: 'Nothing to Export',
  running: (index: number, total: number, projectName: string, done: number, projectTotal: number) =>
    projectTotal > 0
      ? `Exporting ${index.toString()} of ${total.toString()}: ${projectName} (${done.toString()} of ${projectTotal.toString()})`
      : `Exporting ${index.toString()} of ${total.toString()}: ${projectName}`,
  stopping: 'Stopping after this photo…',
  stop: 'Stop Export',
  projectStatus: Object.freeze({
    waiting: 'Waiting',
    running: 'Exporting…',
    done: (exported: number) => `Exported ${files(exported)}`,
    upToDate: 'Up to date',
    stopped: 'Stopped',
    failed: 'Could not export',
  }),
  reportTitle: 'Export Report',
  reportSummary: (exported: number, projectCount: number, via: DeliveryVia, folderName?: string) =>
    exported === 0
      ? 'No files exported.'
      : `${PROJECT_BATCH_EXPORT_COPY.requestedPhotos(exported, via === 'downloads' ? undefined : via, folderName)} across ${projects(projectCount)}.`,
  reportSection: (projectName: string, destinationName: string) => `${projectName} — ${destinationName}`,
  reportFileName: (extension: string) => `Projects export report.${extension}`,
  reportProjectFolder: (folderName: string) => `Folder: ${folderName}`,
  reportStoppedNotice: 'Export stopped before every project finished.',
  folderExistsAsFile: (folderName: string) => `Could not create folder “${folderName}” because a file already has that name.`,
  folderUnavailable: 'Could not open the chosen folder for this project.',
});
