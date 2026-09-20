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

function collapsibleGroupLayers(document: Document) {
  const parentIds = new Set(document.layers.map((layer) => layer.parentId).filter((parentId): parentId is string => parentId !== null));

  return groupLayers(document).filter((layer) => parentIds.has(layer.id));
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

  const allGroups = groupLayers(document);

  if (allGroups.length === 0) {
    return {
      disabled: true,
      disabledReason: 'Add a group first',
      label,
    };
  }

  const groups = collapsibleGroupLayers(document);

  if (groups.length === 0) {
    return {
      disabled: true,
      disabledReason: 'Add layers to a group first',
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
