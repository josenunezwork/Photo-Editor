import { arrowText, countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const LAYER_UNGROUP_COPY = {
  title: 'Review Ungroup Impact',
  meaning: 'Ungroup removes this one group and moves its direct children to its parent. Other selected groups stay grouped. Group settings are removed; the rendered appearance may change.',
  source: 'Group', destination: 'Destination', root: 'Document Root', children: 'Direct Children, Top to Bottom',
  noChildren: 'This group has no direct children.', settings: 'Group Settings Removed', outside: 'Clipping and Scope Changes Outside This Group',
  inside: 'Clipping and Scope Changes Within This Group', clippingBase: 'Clipping Base', noClippingBase: 'None',
  plain: 'This group has no mask, effects, styles or modified appearance settings.',
  noneOutside: 'No clipping or adjustment scope changes outside this group.',
  mask: 'Mask', enabled: 'Enabled', disabled: 'Disabled', opacity: 'Opacity', blend: 'Blend Mode', visibility: 'Visibility',
  hidden: 'Hidden', transform: 'Transform', blendIf: 'Blend If', clipping: 'Clipping', on: 'On', off: 'Off',
  cancel: 'Cancel', close: 'Close', menuDone: 'Done', confirm: 'Ungroup', done: 'Return to Layers', inspect: 'Inspect Layers', reviewAgain: 'Review Again',
  refused: 'Ungroup was not applied. The review no longer matches the editor. Review the current group again before continuing.',
  notApplied: 'Ungroup was not applied. The document and History are unchanged.',
  unavailable: 'This group is no longer available. Close this review and choose a group in Layers.',
  applied: 'Ungroup was confirmed in the document and History.',
  appliedFailure: 'Ungroup was confirmed, but an additional update failed. Inspect Layers and History before continuing.',
  uncertain: 'The editor changed, but Ungroup could not be confirmed. Inspect Layers and History before taking another action.',
  departed: 'The editor has changed since this Ungroup result. Inspect Layers and History before taking another action.',
  descendantCount: (count: number) => countNoun(count, 'descendant') + (count === 1 ? ' remains' : ' remain') + ' in the document.',
  effect: (name: string, enabled: boolean) => name + ' — ' + (enabled ? 'Enabled' : 'Disabled'),
  transformValue: (x: number, y: number, width: number, height: number, rotation: number) =>
    'Transform: offset ' + x.toString() + ', ' + y.toString() + ' px; size ' + dimensionText(width, height) + '; rotation ' + rotation.toString() + '°',
  scope: (value: string) => value === 'group' ? 'Parent group' : value === 'clipping-base' ? 'Clipping base' : 'Backdrop',
  pathPart: (name: string, ordinal: number) => ordinal.toString() + '. ' + name,
  path: (parts: readonly string[]) => parts.reduce((path, part) => path ? arrowText(path, part) : part, ''),
  change: (path: string, before: string, after: string) => path + ': ' + arrowText(before, after),
} as const;
