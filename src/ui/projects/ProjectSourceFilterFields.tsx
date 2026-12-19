import { Select } from '@/ui/primitives';
import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import {
  PROJECT_SOURCE_DISCOVERY_COPY as COPY, PROJECT_SAVED_SOURCE_LABELS,
  PROJECT_SNAPSHOT_STRUCTURE_LABELS, PROJECT_RECORDED_VERSION_LABELS, projectSourceInventoryCount,
} from './projectSourceDiscoveryCopy';
import type { ProjectSourceInventory } from './projectSourceDiscoveryModel';

const SOURCE_OPTIONS = Object.entries(PROJECT_SAVED_SOURCE_LABELS).map(([value, label]) => ({ value, label }));
const STRUCTURE_OPTIONS = Object.entries(PROJECT_SNAPSHOT_STRUCTURE_LABELS).map(([value, label]) => ({ value, label }));
const VERSION_OPTIONS = Object.entries(PROJECT_RECORDED_VERSION_LABELS).map(([value, label]) => ({ value, label }));
const INVENTORY_FIELDS: { key: keyof ProjectSourceInventory; label: string }[] = [
  { key: 'snapshots', label: PROJECT_SAVED_SOURCE_LABELS.snapshot },
  { key: 'linkedFiles', label: PROJECT_SAVED_SOURCE_LABELS.handle },
  { key: 'cloudPlaceholders', label: PROJECT_SAVED_SOURCE_LABELS['remote-pending'] },
  { key: 'otherDeviceFiles', label: PROJECT_SAVED_SOURCE_LABELS['remote-handle'] },
  { key: 'editableSnapshots', label: COPY.editableInventory },
  { key: 'flattenedSnapshots', label: COPY.flattenedInventory },
  { key: 'unspecifiedSnapshots', label: COPY.unspecifiedInventory },
  { key: 'withVersions', label: PROJECT_RECORDED_VERSION_LABELS.recorded },
  { key: 'withoutVersions', label: PROJECT_RECORDED_VERSION_LABELS.none },
];

interface ProjectSourceFilterFieldsProps {
  query: ProjectPhotoQuery;
  inventory: ProjectSourceInventory;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
}

export function ProjectSourceFilterFields({ query, inventory, onChange }: ProjectSourceFilterFieldsProps) {
  return (
    <fieldset className="mt-3 min-w-0 rounded-floating bg-control-fill p-3" data-project-source-filters="true">
      <legend className="px-1 text-[12px] font-medium text-primary">{COPY.group}</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.source}:</span>
          <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.source} options={SOURCE_OPTIONS}
            onChange={value => onChange({ source: value as ProjectPhotoQuery['source'] })} value={query.source} /></div>
        <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.structure}:</span>
          <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.structure} options={STRUCTURE_OPTIONS}
            onChange={value => onChange({ structure: value as ProjectPhotoQuery['structure'] })} value={query.structure} /></div>
        <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.versions}:</span>
          <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.versions} options={VERSION_OPTIONS}
            onChange={value => onChange({ versions: value as ProjectPhotoQuery['versions'] })} value={query.versions} /></div>
      </div>
      {query.structure !== 'any' ? <p className="mt-2 text-[11px] leading-4 text-secondary">{COPY.structureHelp}</p> : null}
      <p className="mt-2 text-[11px] leading-4 text-secondary">{COPY.selectionHelp}</p>
      <details className="mt-3 border-t border-border pt-2" data-project-source-inventory="true">
        <summary className="cursor-pointer rounded text-[11px] font-medium text-primary hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent [@media(pointer:coarse)]:min-h-11">{COPY.inventory}</summary>
        <p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.inventoryHelp}</p>
        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {INVENTORY_FIELDS.map(field => (
            <div className="min-w-0 text-[11px]" key={field.key}>
              <dt className="break-words text-secondary">{field.label}</dt>
              <dd className="numeric text-primary">{projectSourceInventoryCount(inventory[field.key])}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[11px] leading-4 text-secondary">{COPY.metadataHelp}</p>
        <p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.recoveryHelp}</p>
      </details>
    </fieldset>
  );
}
