import { useEditorStore } from '@/state/editorStore';
import { NumberInput } from '@/ui/primitives';
import { hexToRgba, rgbToHsv } from '@/lib/color';

export function ColorPanel() {
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const fg = hexToRgba(foregroundColor);
  const hsv = rgbToHsv(fg.r, fg.g, fg.b);

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-[72px_1fr] gap-3">
        <div className="relative h-16 rounded border border-border bg-input">
          <label className="focus-ring absolute bottom-2 right-2 h-8 w-8 overflow-hidden rounded border border-strong" style={{ backgroundColor }}>
            <input
              aria-label="Background color"
              className="h-full w-full cursor-pointer opacity-0"
              onChange={(event) => setBackgroundColor(event.currentTarget.value)}
              type="color"
              value={backgroundColor}
            />
          </label>
          <label className="focus-ring absolute left-2 top-2 h-10 w-10 overflow-hidden rounded border border-primary" style={{ backgroundColor: foregroundColor }}>
            <input
              aria-label="Foreground color"
              className="h-full w-full cursor-pointer opacity-0"
              onChange={(event) => setForegroundColor(event.currentTarget.value)}
              type="color"
              value={foregroundColor}
            />
          </label>
        </div>
        <div className="rounded border border-border bg-input p-2">
          <div className="h-10 rounded border border-strong bg-[linear-gradient(90deg,#f87171,#fbbf24,#34d399,#60a5fa,#c084fc,#f87171)]" />
          <div className="mt-2 h-3 rounded border border-strong bg-[linear-gradient(90deg,#000,#777,#fff)]" />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <NumberInput label="R" max={255} min={0} value={Math.round(fg.r * 255)} readOnly />
        <NumberInput label="G" max={255} min={0} value={Math.round(fg.g * 255)} readOnly />
        <NumberInput label="B" max={255} min={0} value={Math.round(fg.b * 255)} readOnly />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <NumberInput label="H" max={360} min={0} value={Math.round(hsv.h)} readOnly />
        <NumberInput label="S" max={100} min={0} value={Math.round(hsv.s * 100)} readOnly />
        <NumberInput label="V" max={100} min={0} value={Math.round(hsv.v * 100)} readOnly />
      </div>
    </div>
  );
}
