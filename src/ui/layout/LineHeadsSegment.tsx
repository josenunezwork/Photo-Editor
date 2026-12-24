import type { ShapeLineHeads } from '@/model/EditorValueTypes';
import type { VectorPath } from '@/model/VectorContent';
import { LineHeadAtEnd, LineHeadAtStart, LineHeadsAtBoth, LineNoHeads } from '@/ui/icons/glyphs/lineHeads';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

const CHOICES = [
  { value: 'none', label: 'No arrowheads', glyph: LineNoHeads },
  { value: 'end', label: 'Arrowhead at the end', glyph: LineHeadAtEnd },
  { value: 'start', label: 'Arrowhead at the start', glyph: LineHeadAtStart },
  { value: 'both', label: 'Arrowheads at both ends', glyph: LineHeadsAtBoth },
] as const satisfies readonly { value: ShapeLineHeads; label: string; glyph: unknown }[];

const isChoice = (value: string): value is ShapeLineHeads => CHOICES.some((choice) => choice.value === value);

/** Only an open path has ends to put a head on. */
export function pathTakesHeads({ subpaths }: VectorPath): boolean {
  return subpaths.length > 0 && subpaths.every(({ closed }) => !closed) && subpaths.some(({ anchors }) => anchors.length > 1);
}

/** How the line runs on the photo, in radians, from its first point to its last. */
export function pathDirection({ subpaths }: VectorPath, layerRotation: number): number {
  const anchors = subpaths[0]?.anchors ?? [];
  const first = anchors[0], last = anchors.at(-1);
  return first && last ? Math.atan2(last.y - first.y, last.x - first.x) + layerRotation : 0;
}

/** Which ends of a line carry a head, chosen on small drawings that run the way the chosen line does. */
export function LineHeadsSegment({ direction = 0, disabled = false, onChange, value }: {
  direction?: number; disabled?: boolean; onChange: (heads: ShapeLineHeads) => void; value: ShapeLineHeads;
}) {
  // Steps of 45 degrees keep a drawing this small crisp.
  const turn = Math.round((direction * 180) / Math.PI / 45) * 45;
  return (
    <ToggleGroup
      items={CHOICES.map(({ glyph: Glyph, ...choice }) => ({
        ...choice, disabled, icon: <Glyph size={16} style={turn === 0 ? undefined : { transform: `rotate(${turn.toString()}deg)` }} />, iconOnly: true,
      }))}
      label="Arrowheads"
      onValueChange={(next) => { if (isChoice(next)) onChange(next); }}
      value={value}
    />
  );
}
