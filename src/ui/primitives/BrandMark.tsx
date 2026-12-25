import { forwardRef, useId } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

import { BRAND_DRAWING } from '@/lib/brandDrawing';

/**
 * The app's logo, wherever an icon fits. Not a `lucide` icon by class: `index.css` would set one stroke weight on a drawing
 * that has its own. The ids of its gradients are made its own, because a copy in a hidden place would blank the others.
 */
export const BrandMark: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function BrandMark({ size = 24, className }, ref) {
  const scope = useId().replace(/\W/gu, '');
  return (
    <svg
      aria-hidden="true" className={className} height={size} ref={ref} viewBox="0 0 100 100" width={size} xmlns="http://www.w3.org/2000/svg"
      dangerouslySetInnerHTML={{ __html: BRAND_DRAWING.replace(/(\bid="|url\(#|href="#)/gu, `$1${scope}`) }}
    />
  );
});
