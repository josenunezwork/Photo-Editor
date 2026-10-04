import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectRecordedVersions, ProjectSavedSource, ProjectSnapshotStructure } from './projectSourceDiscoveryModel';

export const PROJECT_SOURCE_DISCOVERY_COPY = {
  group: 'Saved Sources', source: 'Source', structure: 'Snapshot Structure', versions: 'Saved Versions',
  inventory: 'Project Source Counts',
  inventoryHelp: 'Includes every document in this project.',
  structureHelp: 'Snapshot structure applies only to saved snapshots.',
  metadataHelp: 'Counts describe saved records. Open a document or version to check its availability.',
  selectionHelp: 'Filters keep hidden documents selected.',
  recoveryHelp: 'Recover Sources reviews the whole project.',
  editableInventory: 'Editable snapshots', flattenedInventory: 'Flattened snapshots', unspecifiedInventory: 'Legacy/unspecified snapshots',
} as const;

export const PROJECT_SAVED_SOURCE_LABELS: Record<ProjectSavedSource, string> = {
  any: 'Any source', snapshot: 'Saved snapshot', handle: 'Linked file',
  'remote-pending': 'Cloud-copy placeholder', 'remote-handle': 'File on another device',
};

export const PROJECT_SNAPSHOT_STRUCTURE_LABELS: Record<ProjectSnapshotStructure, string> = {
  any: 'Any structure', editable: 'Editable', flattened: 'Flattened', unspecified: 'Legacy/unspecified',
};

export const PROJECT_RECORDED_VERSION_LABELS: Record<ProjectRecordedVersions, string> = {
  any: 'Any saved-version state', recorded: 'Has recorded versions', none: 'No recorded versions',
};

export function projectSourceInventoryCount(count: number): string {
  return countNoun(count, 'document');
}
