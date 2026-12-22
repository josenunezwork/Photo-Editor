import * as SeparatorPrimitive from '@radix-ui/react-separator';

interface SeparatorProps {
  orientation?: 'horizontal' | 'vertical';
}

export function Separator({ orientation = 'horizontal' }: SeparatorProps) {
  return (
    <SeparatorPrimitive.Root
      className={orientation === 'horizontal' ? 'h-px w-full bg-hairline' : 'h-full w-px bg-hairline'}
      orientation={orientation}
    />
  );
}

