import { type KeyboardEvent, useEffect } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';

import { rememberBrushTip, ROUND_TIP_ID } from '@/lib/recent/recentBrushTips';
import { decodeStoredBrushTip } from '@/lib/shell/brushTipImages';
import { HEAL_HARDNESS_MAX, healEffectiveDiameter, healEffectiveHardness, healMaxDiameter } from '@/lib/shell/healReadout';
import { toolSliderMeta } from '@/lib/shell/toolOptionControls';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, brushHasHardness, ownBrushSize } from '@/lib/shell/toolSizeLimits';
import { toolHasFamily, type ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import { getStarterBrushTips, type BrushTip } from '@/tools/paint/brushTip';
import { BrushDabPreview } from '@/ui/layout/BrushStrokePreview';
import { ScrubValue } from '@/ui/primitives/ScrubValue';
import { Slider } from '@/ui/primitives/Slider';
import type { SliderKind } from '@/ui/primitives/sliderArt';

/** The tools whose right-click menu begins with the brush itself. */
export function menuHasBrush(tool: ToolId): boolean {
  return ownBrushSize(tool) !== null || toolHasFamily(tool, 'brush-cursor');
}

const nothing = () => {};

/** The menu reads arrows and letters as a move between its rows; on a slider they are the slider's. Escape and Tab stay the menu's. */
const keepFromMenu = (event: KeyboardEvent) => { if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation(); };

function BrushRow({ ariaLabel, defaultValue, eased = false, kind, label, max, min, onChange, unit, value }: {
  ariaLabel: string; defaultValue?: number; eased?: boolean; kind: SliderKind; label: string; max: number; min: number;
  onChange: (value: number) => void; unit: string; value: number;
}) {
  return (
    <div className="flex h-8 items-center gap-2 px-2">
      <span className="w-14 shrink-0 text-[12px] text-secondary">{label}</span>
      <div className="w-[140px] shrink-0">
        <Slider ariaLabel={ariaLabel} defaultValue={defaultValue} eased={eased} fineDrag={eased} kind={kind} label={label} max={max} min={min}
          onChange={onChange} value={value} valueText={Math.round(value).toString() + unit} />
      </div>
      <ScrubValue begin={nothing} className="ml-auto w-[52px] shrink-0 whitespace-nowrap text-right text-[11px]" commit={nothing} defaultValue={defaultValue}
        format={(next) => Math.round(next).toString() + unit} label={ariaLabel} max={max} min={min} pointerOnly preview={onChange} step={1} value={value} />
    </div>
  );
}

interface TipChoice { readonly id: string; readonly name: string; readonly tip?: BrushTip; readonly hardness?: number }

/** The round brush at its two ends, then the shaped tips: one press at the pointer, and the menu is gone. */
function TipRow({ tool }: { tool: 'brush' | 'eraser' }) {
  const options = useEditorStore((state) => state.toolOptions);
  const update = useEditorStore((state) => state.updateToolOptions);
  const imported = useEditorStore((state) => state.decodedBrushTips);
  const stored = useEditorStore((state) => state.customBrushTips);
  // An imported tip is read from storage at its first use; the menu shows them all, so it reads the rest as it opens.
  useEffect(() => {
    const { cacheDecodedBrushTip, decodedBrushTips } = useEditorStore.getState();
    for (const tip of stored) if (!decodedBrushTips[tip.id]) void decodeStoredBrushTip(tip).then(cacheDecodedBrushTip, () => { /* the options row says so when it is picked there */ });
  }, [stored]);
  const tipId = tool === 'eraser' ? options.eraserTipId : options.brushTipId;
  const choices: TipChoice[] = [
    { id: 'soft', name: 'Soft Round', hardness: 0 },
    { id: 'hard', name: 'Hard Round', hardness: 100 },
    ...[...getStarterBrushTips(), ...stored.flatMap(({ id }) => imported[id] ?? [])].map((tip) => ({ id: tip.id, name: tip.name, tip })),
  ];
  const current = tipId ?? choices.find((choice) => choice.hardness === options.brushHardness)?.id ?? '';
  return (
    <DropdownMenu.RadioGroup aria-label="Brush tip" className="flex flex-wrap gap-1 px-2 py-1" value={current}>
      {choices.map(({ hardness, id, name, tip }) => (
        <DropdownMenu.RadioItem aria-label={name} className={clsx('cursor-default rounded p-0.5 outline-none data-[highlighted]:bg-hover', id === current && 'ring-1 ring-accent')} key={id}
          onSelect={() => {
            const next = tip ? tip.id : null;
            rememberBrushTip(next ?? ROUND_TIP_ID);
            update({ ...(tool === 'eraser' ? { eraserTipId: next } : { brushTipId: next }), ...(hardness === undefined ? {} : { brushHardness: hardness }) });
          }} textValue={name} title={name} value={id}>
          <BrushDabPreview angle={0} color={null} diameter={24} edge={30} followsStroke={false} hardness={hardness ?? 100} spacing={10} {...(tip ? { tip } : {})} />
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

/** Size and hardness where the pointer is, as a right-click with a brush gives in Photoshop. The photo's own rows follow below. */
export function PhotoMenuBrush({ tool }: { tool: ToolId }) {
  const options = useEditorStore((state) => state.toolOptions);
  const update = useEditorStore((state) => state.updateToolOptions);
  const own = ownBrushSize(tool);
  const automatic = options.healAutomatic === true;
  const heals = tool === 'heal';
  const size = own ? { min: own.min, max: own.max, value: options[own.option] }
    : heals ? { min: BRUSH_SIZE_MIN, max: healMaxDiameter(automatic), value: healEffectiveDiameter(options.brushSize, automatic) }
      : { min: BRUSH_SIZE_MIN, max: BRUSH_SIZE_MAX, value: options.brushSize };
  const { ariaLabel: sizeName, defaultValue: sizeDefault, label: sizeLabel } = toolSliderMeta('brush-size');
  const { ariaLabel: hardnessName, defaultValue: hardnessDefault, label: hardnessLabel } = toolSliderMeta('brush-hardness');
  // Automatic healing keeps its own soft edge, and the options row shows no slider for it either.
  const hasHardness = brushHasHardness(tool, options) && !(heals && automatic);
  return (<>
    <div onKeyDown={keepFromMenu}>
      <BrushRow ariaLabel={sizeName} eased kind="size" label={sizeLabel} {...size} {...(own ? {} : { defaultValue: sizeDefault })} unit=" px"
        onChange={(value) => update(own ? { [own.option]: value } : { brushSize: value })} />
      {hasHardness ? (
        <BrushRow ariaLabel={hardnessName} defaultValue={hardnessDefault} kind="hardness" label={hardnessLabel} max={heals ? HEAL_HARDNESS_MAX : 100} min={0} unit="%"
          onChange={(value) => update(heals ? { healHardness: value } : { brushHardness: value })}
          value={heals ? healEffectiveHardness(options.healHardness) : options.brushHardness} />
      ) : null}
    </div>
    {tool === 'brush' || tool === 'eraser' ? <TipRow tool={tool} /> : null}
  </>);
}
