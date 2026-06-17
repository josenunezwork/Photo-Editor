import { useEditorStore } from '@/state/editorStore';
import { NumberInput } from '@/ui/primitives';

export function ColorPanel() {
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-[72px_1fr] gap-3">
        <div className="relative h-16 rounded border border-border bg-input">
          <div className="absolute bottom-2 right-2 h-8 w-8 rounded border border-strong" style={{ backgroundColor }} />
          <div className="absolute left-2 top-2 h-10 w-10 rounded border border-primary" style={{ backgroundColor: foregroundColor }} />
        </div>
        <div className="rounded border border-border bg-input p-2">
          <div className="h-10 rounded border border-strong bg-[linear-gradient(90deg,#f87171,#fbbf24,#34d399,#60a5fa,#c084fc,#f87171)]" />
          <div className="mt-2 h-3 rounded border border-strong bg-[linear-gradient(90deg,#000,#777,#fff)]" />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <NumberInput label="R" max={255} min={0} value={242} readOnly />
        <NumberInput label="G" max={255} min={0} value={242} readOnly />
        <NumberInput label="B" max={255} min={0} value={244} readOnly />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <NumberInput label="H" max={360} min={0} value={218} readOnly />
        <NumberInput label="S" max={100} min={0} value={4} readOnly />
        <NumberInput label="V" max={100} min={0} value={96} readOnly />
      </div>
    </div>
  );
}

