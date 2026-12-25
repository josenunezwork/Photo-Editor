import { SOLID, createIcon, type IconNode } from '@/ui/icons/createIcon';

const START: IconNode[number] = ['path', { d: 'M1 8L6 4.75V11.25Z', ...SOLID }];
const END: IconNode[number] = ['path', { d: 'M15 8L10 4.75V11.25Z', ...SOLID }];

/** A line from left to right, by which of its ends carry a head. */
export const LineNoHeads = createIcon('line-no-heads', [['path', { d: 'M2 8H14' }]]);
export const LineHeadAtStart = createIcon('line-head-start', [['path', { d: 'M5 8H14' }], START]);
export const LineHeadAtEnd = createIcon('line-head-end', [['path', { d: 'M2 8H11' }], END]);
export const LineHeadsAtBoth = createIcon('line-heads-both', [['path', { d: 'M5 8H11' }], START, END]);
