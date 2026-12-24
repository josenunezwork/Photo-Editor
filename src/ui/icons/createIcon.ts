import { createElement, forwardRef } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

type Attributes = Readonly<Record<string, string | number>>;
export type IconNode = readonly (readonly [tag: 'path' | 'circle' | 'rect', attributes: Attributes])[];

/** Solid ink: a fill in the icon's colour with no outline of its own. */
export const SOLID = { fill: 'currentColor', stroke: 'none' } as const;

/**
 * An icon drawn for this app on the 16-unit grid, for the places where the library drawing turns to mud at 14 and
 * 16 px or looks like its neighbour. It takes the library's props and carries its `lucide lucide-<name>` classes, so
 * the weight rule in `index.css` and every caller treat both kinds alike. It imports only types from the library:
 * a runtime import here would make `startupIconFiles` give up and preload every icon in the app. The mark on the
 * function lets the build drop a drawing nobody uses.
 */
export /*#__NO_SIDE_EFFECTS__*/ function createIcon(name: string, nodes: IconNode): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(function Icon(
    { size = 24, color = 'currentColor', className, strokeWidth: _, absoluteStrokeWidth: __, children, ...props }, ref,
  ) {
    return createElement('svg', {
      ref,
      xmlns: 'http://www.w3.org/2000/svg',
      width: size,
      height: size,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: color,
      strokeWidth: 1.5,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className: `lucide lucide-${name}${className ? ` ${className}` : ''}`,
      // The words beside an icon, or its button's name, carry the meaning.
      'aria-hidden': props['aria-label'] ? undefined : true,
      ...props,
    }, ...nodes.map(([tag, attributes]) => createElement(tag, attributes)), children);
  });
  Icon.displayName = name;
  return Icon;
}
