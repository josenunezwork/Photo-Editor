import type { HandStroke } from './contract';

export interface HandIgnoredField {
  readonly field: string;
  readonly why: string;
}

/**
 * Reports fields the caller explicitly passed on a stroke that had no effect for that tool or shape,
 * so a program never burns a round wondering why an adjustment changed nothing.
 */
export function ignoredStrokeFields(
  stroke: HandStroke,
  context: { readonly spotFound?: boolean; readonly lineFound?: boolean } = {},
): readonly HandIgnoredField[] {
  const given = stroke.given;
  if (!given?.length) return [];
  const has = (name: string) => given.includes(name as never);
  const { tool, area, path, even, drawn } = stroke;
  const light = tool === 'lighten' || tool === 'darken';
  const ignored: HandIgnoredField[] = [];

  if (has('size')) {
    if (area && !stroke.thing.length && tool !== 'push' && tool !== 'level') ignored.push({ field: 'size', why: 'not used on an area outline' });
    else if (tool === 'heal' && path.length === 1 && context.spotFound) {
      ignored.push({ field: 'size', why: 'spot size was found automatically' });
    } else if (tool === 'heal' && !area && path.length > 1 && context.lineFound) {
      ignored.push({ field: 'size', why: 'line width was found automatically' });
    }
  }
  if (has('corners') && stroke.corners && !drawn && path.length < 3) {
    ignored.push({ field: 'corners', why: 'needs at least 3 points' });
  }
  if (has('taper') && (stroke.taper[0] > 0 || stroke.taper[1] > 0)) {
    if (area) ignored.push({ field: 'taper', why: 'not used on an area outline' });
    else if (drawn) ignored.push({ field: 'taper', why: 'not used with write or sign' });
    else if (path.length < 2) ignored.push({ field: 'taper', why: 'needs at least 2 points' });
    else if (tool === 'heal' || tool === 'push') ignored.push({ field: 'taper', why: `not used on ${tool}` });
  }
  if (has('hold') && stroke.hold !== 'none') {
    if (drawn) ignored.push({ field: 'hold', why: 'not used with write or sign' });
    else if (path.length < 2) ignored.push({ field: 'hold', why: 'needs at least 2 points' });
    else if (tool === 'heal' && !area && stroke.hold === 'edge') {
      ignored.push({ field: 'hold', why: 'heal lines follow thin lines, not edges' });
    }
  }
  if (has('even') && even && ((!light && tool !== 'tint') || drawn)) {
    ignored.push({ field: 'even', why: 'only used on lighten, darken and tint' });
  }
  if (has('from') && stroke.from !== null && tool !== 'clone') {
    ignored.push({ field: 'from', why: 'only used on clone' });
  }
  if (has('color') && tool !== 'paint' && tool !== 'tint') {
    ignored.push({ field: 'color', why: 'only used on paint and tint' });
  }
  if (has('amount') && (tool === 'heal' || tool === 'push')) {
    ignored.push({ field: 'amount', why: `not used on ${tool}` });
  }
  if (has('hold') && stroke.hold !== 'none' && stroke.keep === 'white' && area) ignored.push({ field: 'hold', why: 'burned-in light has no edge to hold to' });
  if (stroke.lightFrom) for (const field of ['size', 'soft', 'taper']) if (has(field)) ignored.push({ field, why: 'a shadow sets its own' });
  if (has('soft') && tool === 'heal' && !area) {
    ignored.push({ field: 'soft', why: 'heal spots and lines set their own fade' });
  }
  if (has('hand') && drawn !== 'write') {
    ignored.push({ field: 'hand', why: 'only used with write' });
  }
  if (has('hair') && stroke.hair > 0 && tool === 'level' && !stroke.thing.length && !stroke.not.length) {
    ignored.push({ field: 'hair', why: 'not used on level without thing or not' });
  }
  return ignored;
}

export function formatIgnoredFieldsNote(ignored: readonly HandIgnoredField[]): string {
  if (!ignored.length) return '';
  return ` Ignored: ${ignored.map((item) => `"${item.field}" (${item.why})`).join('; ')}.`;
}
