export const EXPORT_SCOPE_COPY = {
  unavailableLabel: 'What cannot be exported now',
  selectionLabel: 'Selection',
  selectionUnavailableReason: 'Make a selection first.',
  layerLabel: 'Layer',
  layerUnavailableReason: (activeLayerName: string | null) => activeLayerName
    ? 'Adjustment layers need a backdrop and cannot be exported alone.'
    : 'Select a layer first.',
} as const;
