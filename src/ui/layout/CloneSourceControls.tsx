import { useEffect } from 'react';
import { clsx } from 'clsx';

import { clonePaintLayerIsEligible, cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { SetSource } from '@/ui/icons/glyphs/extra-slim-options';
import { Tooltip } from '@/ui/primitives';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

/**
 * The pointer route to a clone or healing source point.
 *
 * Arming makes the next canvas press set the source, so a pointer without an
 * Alt key can use the same sampling gesture. That press clears the toggle.
 *
 * `h-10` on a coarse pointer is this repository's shipped touch floor and the
 * tallest control `--optionsbar-h` (40 px) can hold without clipping.
 */
export function CloneSourceArmToggle({
  armed,
  descriptionId,
  disabled,
  onToggle,
  tool,
}: {
  armed: boolean;
  descriptionId?: string;
  disabled: boolean;
  onToggle: () => void;
  tool: 'clone' | 'heal';
}) {
  // Escape backs out of an armed Set source, unless something already handled
  // the key (a canvas gesture, a draft field) or focus is in an editable control.
  useEffect(() => {
    if (!armed) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || isEditableTarget(event.target)) {
        return;
      }
      event.preventDefault();
      onToggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [armed, onToggle]);
  const button = (
    <button
      aria-describedby={descriptionId}
      aria-pressed={armed}
      className={clsx(
        'btn btn-ghost focus-ring mo-press flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-[12px] font-medium [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:min-w-10 transition-colors duration-150 ease-pro',
        armed ? 'bg-accent-surface-strong text-primary hover:bg-accent-surface-strong' : 'text-secondary hover:bg-button-fill hover:text-primary',
      )}
      disabled={disabled}
      onClick={onToggle}
      type="button"
    >
      <SetSource aria-hidden="true" size={16} />
      {toolOptionsBarCopy.cloneSourceArm}
    </button>
  );
  return disabled ? button : (
    <Tooltip content={tool === 'heal' ? toolOptionsBarCopy.healSourceArmTooltip : toolOptionsBarCopy.cloneSourceArmTooltip}>
      {button}
    </Tooltip>
  );
}

export function CloneSourceStatus({
  armed,
  editingMask,
  id,
  sampleMerged,
  tool,
}: {
  armed: boolean;
  editingMask: boolean;
  id: string;
  sampleMerged: boolean;
  tool: 'clone' | 'heal';
}) {
  // Never shows effect values: holds the pre-drag document through a Properties slider drag.
  const document = useDocumentExceptEffectPreview();
  const source = useEditorStore((state) => state.cloneSource);
  const point = cloneSourcePoint(source, document?.id);
  const layer = activeLayerOf(document);
  let text: string = tool === 'heal' ? toolOptionsBarCopy.healSourceNeeded : toolOptionsBarCopy.cloneSourceNeeded;
  if (!clonePaintLayerIsEligible(layer, editingMask)) {
    text = editingMask ? toolOptionsBarCopy.cloneMaskTarget : toolOptionsBarCopy.cloneTargetNeeded;
  } else if (armed) {
    text = toolOptionsBarCopy.cloneSourcePicking;
  } else if (point && document) {
    text = cloneSourceBufferPoint(point, document, layer, sampleMerged)
      ? (tool === 'heal' ? toolOptionsBarCopy.healSourceReady : toolOptionsBarCopy.cloneSourceReady)
      : toolOptionsBarCopy.cloneSourceInvalid;
  }
  // Always as wide as the longest thing it says while a source is set, so the controls after it never move.
  const statusLine = (
    <span
      className="inline-grid shrink-0 whitespace-nowrap text-[11px] text-secondary after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]"
      data-reserve={toolOptionsBarCopy.cloneSourcePicking}
      id={id}
      role="status"
    >
      {text}
    </span>
  );
  // Healing's key hint rides the "needed" line as a tooltip; the line itself reads the same as Clone's.
  return tool === 'heal' && text === toolOptionsBarCopy.healSourceNeeded
    ? <Tooltip content={toolOptionsBarCopy.healSourceHint()} side="bottom">{statusLine}</Tooltip>
    : statusLine;
}
