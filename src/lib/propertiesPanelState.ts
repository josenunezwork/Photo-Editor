export type PropertiesPanelEmptyStateKind = 'open-document' | 'create-selection-target';

export interface PropertiesPanelEmptyAction {
  kind: 'open-file' | 'try-sample' | 'add-layer' | 'add-curves';
  label: string;
}

export interface PropertiesPanelEmptyState {
  actions: PropertiesPanelEmptyAction[];
  body: string;
  kind: PropertiesPanelEmptyStateKind;
  title: string;
}

export function propertiesPanelEmptyState(hasDocument: boolean): PropertiesPanelEmptyState {
  if (!hasDocument) {
    return {
      actions: [
        { kind: 'open-file', label: 'Open image' },
        { kind: 'try-sample', label: 'Try sample' },
      ],
      body: 'Open an image or sample project to inspect layers, effects, masks, and text.',
      kind: 'open-document',
      title: 'No editable target yet',
    };
  }

  return {
    actions: [
      { kind: 'add-layer', label: 'Add layer' },
      { kind: 'add-curves', label: 'Add Curves' },
    ],
    body: 'Select a layer, or create a new layer target to start editing properties.',
    kind: 'create-selection-target',
    title: 'Select a layer or adjustment',
  };
}
