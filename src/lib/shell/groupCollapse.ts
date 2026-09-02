import type { Document } from '@/model/Document';

export type GroupCollapseMode = 'collapse' | 'expand';

export interface GroupCollapseActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

function groupLayers(document: Document) {
  return document.layers.filter((layer) => layer.type === 'group');
}

export function groupCollapseActionMeta(document: Document | null, mode: GroupCollapseMode): GroupCollapseActionMeta {
  const label = mode === 'collapse' ? 'Collapse All Groups' : 'Expand All Groups';

  if (!document) {
    return {
      disabled: true,
      disabledReason: 'Open or create a document first',
      label,
    };
  }

  const groups = groupLayers(document);

  if (groups.length === 0) {
    return {
      disabled: true,
      disabledReason: 'Add a group first',
      label,
    };
  }

  const hasChange = groups.some((group) => group.collapsed !== (mode === 'collapse'));

  if (!hasChange) {
    return {
      disabled: true,
      disabledReason: mode === 'collapse' ? 'All groups are already collapsed' : 'All groups are already expanded',
      label,
    };
  }

  return {
    disabled: false,
    label,
  };
}
