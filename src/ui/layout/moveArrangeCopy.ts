import type { LayerArrangeKind, LayerArrangeReference, LayerArrangeRefusal } from '@/lib/layer/layerArrange';

const NAMES: Record<LayerArrangeKind, string> = {
  left: 'Align left',
  'horizontal-center': 'Align horizontal center',
  right: 'Align right',
  top: 'Align top',
  'vertical-center': 'Align vertical center',
  bottom: 'Align bottom',
  'distribute-horizontal': 'Distribute horizontally',
  'distribute-vertical': 'Distribute vertically',
};
const REFERENCE_WORDS: Record<LayerArrangeReference, string> = { canvas: 'canvas', selection: 'selection', layers: 'each other' };

export const moveArrangeCopy = {
  caption: 'Align to',
  each: 'Each',
  eachSides: {
    w: { name: 'Width of each layer', tooltip: 'One width for all of them, each in its own shape' },
    h: { name: 'Height of each layer', tooltip: 'One height for all of them, each in its own shape' },
  },
  menu: 'Align',
  menuLabel: 'Align and distribute',
  names: NAMES,
  references: { canvas: 'Canvas', selection: 'Selection', layers: 'Each other' } satisfies Record<LayerArrangeReference, string>,
  tooltip: (kind: LayerArrangeKind, reference: LayerArrangeReference) => (
    kind === 'distribute-horizontal' || kind === 'distribute-vertical'
      ? `${NAMES[kind]}: equal gaps${reference === 'layers' ? '' : ` across the ${REFERENCE_WORDS[reference]}`}`
      : `${NAMES[kind]} to ${REFERENCE_WORDS[reference]}`
  ),
  refusals: {
    'no-layer': 'Select a layer first',
    locked: 'Unlock the selected layers first',
    'needs-two': 'Select two or more layers',
    'needs-three': 'Select three or more layers',
    'no-selection': 'Make a selection first',
  } satisfies Record<LayerArrangeRefusal, string>,
} as const;
