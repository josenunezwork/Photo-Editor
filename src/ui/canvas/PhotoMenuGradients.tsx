import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';

import { chooseGradient, currentGradient, gradientChoices } from '@/lib/shell/gradientChoices';
import { useEditorStore } from '@/state/editorStore';
import { gradientModeStops, GradientStrip } from '@/ui/layout/GradientStrip';

/** The gradients where the pointer is, as a right-click with the Gradient tool gives in Photoshop: one press, and the menu is gone. */
export function PhotoMenuGradients() {
  const options = useEditorStore((state) => state.toolOptions);
  const update = useEditorStore((state) => state.updateToolOptions);
  const foreground = useEditorStore((state) => state.foregroundColor);
  const background = useEditorStore((state) => state.backgroundColor);
  const choices = gradientChoices(options);
  const current = currentGradient(choices, options);
  return (
    <DropdownMenu.RadioGroup aria-label="Gradient" className="grid grid-cols-4 gap-1 px-2 py-1" value={current}>
      {choices.map((choice) => (
        <DropdownMenu.RadioItem aria-label={choice.name} className={clsx('cursor-default rounded p-0.5 outline-none data-[highlighted]:bg-hover', choice.id === current && 'ring-1 ring-accent')}
          key={choice.id} onSelect={() => update(chooseGradient(choice))} textValue={choice.name} title={choice.name} value={choice.id}>
          <GradientStrip className="h-6 rounded-sm" reverse={options.gradientReverse} stops={gradientModeStops(choice.mode, choice.stops ?? [], foreground, background)} />
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}
