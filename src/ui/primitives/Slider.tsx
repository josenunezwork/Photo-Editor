import * as SliderPrimitive from '@radix-ui/react-slider';

interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
}

export function Slider({ value, min = 0, max = 100, step = 1, label, onChange, onCommit }: SliderProps) {
  return (
    <SliderPrimitive.Root
      aria-label={label}
      className="relative flex h-5 w-full touch-none select-none items-center"
      max={max}
      min={min}
      onValueCommit={(next) => onCommit?.(next[0] ?? value)}
      onValueChange={(next) => onChange?.(next[0] ?? value)}
      step={step}
      value={[value]}
    >
      <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full border border-strong bg-input">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="focus-ring block h-3.5 w-3.5 rounded-full border border-border bg-primary shadow-sm transition-transform duration-150 ease-pro hover:scale-110" />
    </SliderPrimitive.Root>
  );
}
