import { useRef, useState } from 'react';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';
import { FillBar } from '@/ui/panels/adjust/custom/FillBar';
import { RadiusGlyph, type RadiusGlyphVariant } from '@/ui/panels/adjust/custom/RadiusGlyph';
import type { EffectGestureFactory } from '@/ui/panels/adjust/useEffectDraftGesture';
import { AskStatusGlyph, type AskStatusState } from '@/ui/primitives/askStatusGlyphs';
import { PointGlyph } from '@/ui/primitives/askAreaGlyphs';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  listSteerableControls,
  type AssetPlacementMap,
  type AssetSteerEdit,
  type ProgramSteerEdit,
} from '@/lib/automation/generalImage/layerProgramSteering';
import type { Doubt, LayerProgram, NormRect, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { useSteadyControls } from './useSteadyControls';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import { GENERAL_IMAGE_CHECK_BUDGET_COPY as CHECK_COPY, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT } from './generalImagePlainNotes';

export interface GeneralImageLayerProgramPanelProps {
  readonly program: LayerProgram | null | undefined;
  readonly verdict: Verdict | null | undefined;
  readonly checking?: boolean;
  readonly hasDraft?: boolean;
  /** Why the draft's own measurement fell short of the request, in plain words. */
  readonly missed?: string | null;
  readonly focusedDoubtBox?: NormRect | null;
  readonly onFocusDoubtBox?: (box: NormRect, doubt: Doubt) => void;
  readonly onRepairDoubt?: (doubt: Doubt) => void;
  /** How many things to check this panel may show before the rest waits behind More; the result notes above it spend the same budget first. */
  readonly checkBudget?: number;
  readonly repairDisabled?: boolean;
  /** Resolves `false` when the steer was refused (for a placed graphic: it does not fit where it was moved). */
  readonly onSteer?: (edit: ProgramSteerEdit) => void | Promise<boolean | void>;
  readonly steeringDisabled?: boolean;
  /** Placement each placed graphic used in the selected draft, so a box-less mark shows where it is. */
  readonly assetPlacements?: AssetPlacementMap | null;
}

function sameNormRect(a: NormRect | null | undefined, b: NormRect | null | undefined): boolean {
  return !!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}

/** A unit-interval value as whole percent (0.08 reads 8%). */
const percentText = (value: number): string => `${String(Math.round(value * 100))}%`;

/** Radius-like parameters get the glyph that grows with the value; every other amount gets the fill bar. */
const GLYPH_PARAMS: Readonly<Record<string, RadiusGlyphVariant>> = { radius: 'radius', stdDev: 'radius', feather: 'blur', blur: 'blur', size: 'size' };

/**
 * One steer per tick, as the kit slider sent it. A drag or key step previews through `send`; Escape mid-drag sends the
 * value the gesture began from, so cancelling puts the draft back.
 */
function steerGesture(send: (value: number) => void, restore: number): EffectGestureFactory<number> {
  return () => ({
    preview: value => { if (!Number.isFinite(value)) return false; send(value); return true; },
    commit: () => true,
    cancel: () => { send(restore); return true; },
  });
}

function verdictBanner(verdict: Verdict | null | undefined, checking: boolean | undefined, hasDraft: boolean, missed: boolean) {
  // Before the first draft exists there is nothing to check yet; the canvas pill and stage line say what is running.
  if (checking && !verdict && !hasDraft) {
    return { label: COPY.verdictDrafting, tone: 'text-secondary', glyph: 'pending' as AskStatusState, orbit: true, state: 'drafting' };
  }
  if (checking && !verdict) {
    return { label: COPY.verdictChecking, tone: 'text-secondary', glyph: 'pending' as AskStatusState, orbit: true, state: 'checking' };
  }
  if (missed && !verdict && hasDraft) {
    return { label: FAILURE_COPY.partlyDone, tone: 'text-warn', glyph: 'look' as AskStatusState, state: 'missed' };
  }
  const unchecked = hasDraft
    ? { label: `${COPY.intentDone} · ${FAILURE_COPY.notChecked.toLowerCase()}`, tone: 'text-secondary', glyph: 'review' as AskStatusState, state: 'unchecked' }
    : { label: null, tone: 'text-muted', glyph: 'open' as AskStatusState, state: 'pending' };
  switch (verdict?.state) {
    case 'clean':
      // Check measured productConcerns before reviewIncomplete so an incomplete review never hides a product warning.
      if (verdict.productConcerns?.length) {
        return { label: COPY.verdictLook, tone: 'text-warn', glyph: 'look' as AskStatusState, state: 'clean' };
      }
      if (verdict.reviewIncomplete === true) return unchecked;
      return { label: COPY.verdictClean, tone: 'text-success', glyph: 'met' as AskStatusState, state: 'clean' };
    case 'look':
      return { label: COPY.verdictLook, tone: 'text-warn', glyph: 'look' as AskStatusState, state: 'look' };
    case 'partial':
      return { label: hasDraft ? COPY.verdictPartial : COPY.verdictNoDraft, tone: 'text-ai-error-raised', glyph: 'cannot' as AskStatusState, state: 'partial' };
    default:
      // Never claim "Checking…" once nothing is running; an unchecked draft reads "Done · not checked", and with no draft drop the badge.
      return unchecked;
  }
}

function intentRowStatus(
  layerId: string,
  verdict: Verdict | null | undefined,
  doubtsByLayer: ReadonlyMap<string, readonly Doubt[]>,
  checking: boolean | undefined,
  hasDraft: boolean,
) {
  const layerDoubts = doubtsByLayer.get(layerId) ?? [];
  if (layerDoubts.length > 0) {
    const hasGating = layerDoubts.some(d => d.gating);
    if (verdict?.state === 'partial' && hasGating) {
      return { label: COPY.intentCannotMeet, tone: 'text-danger', glyph: 'cannot' as AskStatusState, key: 'cannot-meet' };
    }
    return { label: COPY.intentNeedsLook, tone: 'text-warn', glyph: 'look' as AskStatusState, key: 'look' };
  }
  // A review that ended without a verdict on any step (failed, held, timed out) never reads as done.
  if (verdict) {
    return verdict.reviewIncomplete === true || verdict.state === 'partial'
      ? { label: FAILURE_COPY.notChecked, tone: 'text-muted', glyph: 'review' as AskStatusState, key: 'unchecked' }
      : { label: COPY.intentDone, tone: 'text-success', glyph: 'met' as AskStatusState, key: 'done' };
  }
  if (hasDraft) {
    // The draft is made; only its review is still out. While it runs the step is done with a quiet line.
    return checking
      ? { label: `${COPY.intentDone} · ${FAILURE_COPY.checkingResult}`, tone: 'text-success', glyph: 'met' as AskStatusState, key: 'done-checking' }
      : { label: FAILURE_COPY.notChecked, tone: 'text-muted', glyph: 'review' as AskStatusState, key: 'unchecked' };
  }
  if (checking) return { label: COPY.intentDrafting, tone: 'text-secondary', glyph: 'pending' as AskStatusState, orbit: true, key: 'drafting' };
  return { label: COPY.intentPending, tone: 'text-muted', glyph: 'open' as AskStatusState, key: 'pending' };
}

/**
 * Displays the active edit's plain-language intent list, verdict banner, and pinned doubts
 * inside the Ask panel without exposing internal engine nouns.
 */
export function GeneralImageLayerProgramPanel({
  program,
  verdict,
  checking,
  hasDraft = true,
  missed = null,
  focusedDoubtBox,
  onFocusDoubtBox,
  onRepairDoubt,
  checkBudget = GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT,
  repairDisabled,
  onSteer,
  steeringDisabled,
  assetPlacements,
}: GeneralImageLayerProgramPanelProps) {
  // Placed-graphic sliders send one steer at a time and keep only the newest pending value, so a drag
  // re-renders the draft locally at the pace the device can manage and always lands on where it stopped.
  const assetInFlight = useRef(false);
  const assetPending = useRef<AssetSteerEdit | null>(null);
  const [assetDragValues, setAssetDragValues] = useState<Readonly<Record<string, number>>>({});
  const [assetRefused, setAssetRefused] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const steerRef = useRef<HTMLDivElement>(null);
  const holdSteady = useSteadyControls(sectionRef, steerRef);
  const productConcerns = verdict?.productConcerns ?? [];
  if (!program || (program.intent.length === 0 && !verdict?.doubts.length && productConcerns.length === 0)) return null;

  const pumpAssetSteer = () => {
    const next = assetPending.current;
    if (!next || assetInFlight.current || !onSteer) return;
    assetPending.current = null;
    assetInFlight.current = true;
    const settle = (refused: boolean) => {
      assetInFlight.current = false;
      if (assetPending.current) {
        pumpAssetSteer();
        return;
      }
      setAssetDragValues({});
      setAssetRefused(refused);
    };
    Promise.resolve(onSteer(next)).then(result => settle(result === false), () => settle(true));
  };
  const sendAssetSteer = (key: string, edit: AssetSteerEdit, shownValue?: number) => {
    if (shownValue !== undefined) setAssetDragValues(prev => ({ ...prev, [key]: shownValue }));
    setAssetRefused(false);
    assetPending.current = edit;
    pumpAssetSteer();
  };

  const steerableControls = onSteer && hasDraft ? listSteerableControls(program, { assetPlacements }) : [];
  const doubts = verdict?.doubts ?? [];
  const doubtsByLayer = new Map<string, Doubt[]>();
  for (const doubt of doubts) {
    const list = doubtsByLayer.get(doubt.layerId) ?? [];
    list.push(doubt);
    doubtsByLayer.set(doubt.layerId, list);
  }

  // One budget for everything to check: product concerns first, then findings; the rest waits behind More. A finding
  // keeps its number from the full list, so "Area 3" names the same place whether or not it is behind the disclosure.
  const budget = Math.max(0, Math.floor(checkBudget));
  const shownConcerns = productConcerns.slice(0, budget);
  const shownDoubts = doubts.slice(0, budget - shownConcerns.length);
  const moreConcerns = productConcerns.slice(shownConcerns.length);
  const moreDoubts = doubts.slice(shownDoubts.length);
  const moreCount = moreConcerns.length + moreDoubts.length;
  const focusedInMore = moreDoubts.some(doubt => doubt.box !== null && sameNormRect(focusedDoubtBox, doubt.box));
  const doubtItem = (doubt: Doubt, index: number) => (
    <li
      key={`${doubt.layerId}:${doubt.primitive}:${index}`}
      data-general-image-doubt-item="true"
      data-general-image-doubt-gating={doubt.gating ? 'true' : 'false'}
      className="grid gap-1 text-[12px] leading-4 text-primary"
    >
      {/* The finding takes the full row and its actions sit beneath it: in a shared flex row the two
          unshrinkable buttons squeeze the sentence to a few characters in the narrow Ask column. */}
      <span data-general-image-doubt-note="true" className="min-w-0 break-words">{doubt.note}</span>
      <div data-general-image-doubt-actions="true" className="flex flex-wrap items-center gap-1.5">
        {doubt.box && onFocusDoubtBox ? (
          <button
            type="button"
            data-general-image-doubt-box-button="true"
            aria-pressed={sameNormRect(focusedDoubtBox, doubt.box)}
            aria-label={`${COPY.doubtLocationCue(index + 1)}: ${doubt.note}`}
            onClick={() => onFocusDoubtBox(doubt.box!, doubt)}
            className={`btn btn-ghost focus-ring mo-press inline-flex min-h-6 shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 ease-pro ${sameNormRect(focusedDoubtBox, doubt.box) ? 'bg-accent-surface-strong text-primary' : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary'}`}
          >
            <PointGlyph size={12} />
            <span>{COPY.doubtLocationCue(index + 1)}</span>
          </button>
        ) : null}
        {doubt.groundedMarkTargetId === undefined && hasDraft && onRepairDoubt
          && (verdict?.state === 'look' || verdict?.state === 'partial') ? (
          <button
            type="button"
            data-general-image-doubt-repair-button="true"
            aria-label={`${doubt.suggestedFix?.label ?? COPY.repairDoubtAction}: ${doubt.note}`}
            title={doubt.suggestedFix?.description}
            disabled={repairDisabled}
            onClick={() => onRepairDoubt(doubt)}
            className="btn btn-quiet focus-ring mo-press inline-flex shrink-0 items-center rounded border border-transparent bg-button-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
          >
            {doubt.suggestedFix?.label ?? COPY.repairDoubtAction}
          </button>
        ) : null}
      </div>
    </li>
  );

  const banner = verdictBanner(verdict, checking, hasDraft, missed !== null);
  // Once the draft's verdict is in, every row says Done, so the heading moves to the past tense with them.
  const title = banner.state === 'drafting' || banner.state === 'checking' || banner.state === 'pending' ? COPY.planTitle : COPY.planTitleDone;

  return (
    <section
      ref={sectionRef}
      data-general-image-layer-program-panel="true"
      data-general-image-verdict-state={banner.state}
      aria-label={title}
      className="relative grid gap-2 rounded bg-panel-raised p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[12px] font-medium text-primary">{title}</h4>
        {banner.label ? (
          <span
            data-general-image-verdict-badge={banner.state}
            className={`inline-flex items-center gap-1 text-[11px] font-medium ${banner.tone}`}
          >
            <AskStatusGlyph state={banner.glyph} {...('orbit' in banner ? { motion: 'orbit' as const } : {})} className="shrink-0" />
            <span>{banner.label}</span>
          </span>
        ) : null}
      </div>

      {program.intent.length > 0 ? (
        <ul className="grid gap-1.5">
          {program.intent.map(item => {
            const status = missed && banner.state === 'missed'
              ? { label: missed, tone: 'text-warn', glyph: 'look' as AskStatusState, key: 'missed' }
              : intentRowStatus(item.layerId, verdict, doubtsByLayer, checking, hasDraft);
            return (
              <li
                key={item.id}
                data-general-image-intent-id={item.id}
                data-general-image-intent-status={status.key}
                className="grid grid-cols-[auto_1fr] items-start gap-x-2"
              >
                <AskStatusGlyph state={status.glyph} {...('orbit' in status ? { motion: 'orbit' as const } : {})} className={`mt-0.5 shrink-0 ${status.tone}`} />
                <div className="min-w-0">
                  <span className="break-words text-[12px] leading-4 text-primary">{item.say}</span>
                  <span className="ml-1.5 text-[11px] text-secondary">{status.label}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {shownConcerns.length > 0 ? (
        <ul className="grid gap-1.5 border-t border-border pt-2 text-[12px] leading-4 text-primary">
          {shownConcerns.map(note => <li key={note} data-general-image-product-concern="true" className="break-words">{note}</li>)}
        </ul>
      ) : null}

      {doubts.length > 0 ? (
        <div
          data-general-image-doubts-list="true"
          className="grid gap-1.5 border-t border-border pt-2"
        >
          <p className="text-[11px] font-medium text-secondary">{COPY.doubtsHeading}</p>
          {verdict?.state === 'look' && doubts.some(doubt => doubt.groundedMarkTargetId === undefined) ? (
            <p data-general-image-look-explanation="true" className="text-[11px] leading-4 text-secondary">
              {COPY.lookExplanation}
            </p>
          ) : null}
          {shownDoubts.length > 0 ? <ul className="grid gap-1.5">
            {shownDoubts.map(doubtItem)}
          </ul> : null}
        </div>
      ) : null}

      {moreCount > 0 ? (
        <details
          data-general-image-more-checks="true"
          className="border-t border-border pt-2"
          open={moreOpen || focusedInMore}
          onToggle={event => setMoreOpen(event.currentTarget.open)}
        >
          <summary className="focus-ring w-fit cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary">{CHECK_COPY.moreToCheck(moreCount)}</summary>
          <ul className="mt-1.5 grid gap-1.5">
            {moreConcerns.map(note => <li key={note} data-general-image-product-concern="true" className="break-words text-[12px] leading-4 text-primary">{note}</li>)}
            {moreDoubts.map((doubt, index) => doubtItem(doubt, shownDoubts.length + index))}
          </ul>
        </details>
      ) : null}

      {onSteer && steerableControls.length > 0 ? (
        <div
          ref={steerRef}
          onPointerDownCapture={holdSteady}
          data-general-image-steer-controls="true"
          data-ask-pill-avoid="true"
          className="grid gap-2 border-t border-border pt-2"
        >
          <p className="text-[11px] font-medium text-secondary">{COPY.steerHeading}</p>
          <div className="grid gap-1.5">
            {steerableControls.map(control => {
              const key = control.kind === 'adjust-param'
                ? `${control.layerId}:${control.paramName}`
                : control.kind === 'adjust-opacity'
                  ? `${control.layerId}:opacity`
                  : 'layerId' in control
                    ? `${control.layerId}:${control.kind}`
                    : control.kind;
              if (control.kind === 'asset-finish') {
                return (
                  <div key={key} className="flex items-center justify-between gap-2 text-[12px] text-primary">
                    <span>{control.label}</span>
                    <div data-general-image-steer-asset-finish={control.layerId}>
                      <Select
                        label={control.label}
                        value={control.value}
                        disabled={steeringDisabled}
                        options={[...control.options]}
                        onChange={next => sendAssetSteer(key, {
                          kind: 'asset-finish', layerId: control.layerId, finish: next === 'decal' ? 'decal' : 'print',
                        })}
                      />
                    </div>
                  </div>
                );
              }
              if (control.kind === 'asset-scale' || control.kind === 'asset-offset-x' || control.kind === 'asset-offset-y') {
                const shown = assetDragValues[key] ?? control.value;
                const sendAsset = (nextVal: number) => {
                  const edit: AssetSteerEdit = control.kind === 'asset-scale'
                    ? { kind: 'asset-scale', layerId: control.layerId, width: nextVal }
                    : control.kind === 'asset-offset-x'
                      ? { kind: 'asset-offset-x', layerId: control.layerId, centerX: nextVal }
                      : { kind: 'asset-offset-y', layerId: control.layerId, centerY: nextVal };
                  sendAssetSteer(key, edit, nextVal);
                };
                return (
                  <div key={key} className="text-[12px] text-primary" data-general-image-steer-slider={key}>
                    <FillBar
                      label={control.label}
                      min={control.min}
                      max={control.max}
                      step={control.step}
                      format={percentText}
                      value={shown}
                      defaultValue={control.value}
                      disabled={steeringDisabled}
                      createGesture={steerGesture(sendAsset, control.value)}
                    />
                  </div>
                );
              }
              if (control.kind === 'adjust-param' && control.paramKind === 'checkbox' && typeof control.value === 'boolean') {
                return (
                  <div key={key} className="flex items-center justify-between gap-2 text-[12px] text-primary">
                    <span>{control.label}</span>
                    <Checkbox
                      label={<span className="sr-only">{control.label}</span>}
                      aria-label={control.label}
                      checked={control.value}
                      disabled={steeringDisabled}
                      onChange={event => onSteer({ kind: 'adjust-param', layerId: control.layerId, paramName: control.paramName, value: event.target.checked })}
                    />
                  </div>
                );
              }
              if (control.kind === 'adjust-param' && control.paramKind === 'choice' && control.options && typeof control.value === 'string') {
                return (
                  <div key={key} className="flex items-center justify-between gap-2 text-[12px] text-primary">
                    <span>{control.label}</span>
                    <Select
                      label={control.label}
                      value={control.value}
                      disabled={steeringDisabled}
                      options={[...control.options]}
                      onChange={next => onSteer({ kind: 'adjust-param', layerId: control.layerId, paramName: control.paramName, value: next })}
                    />
                  </div>
                );
              }
              if (
                (control.kind === 'adjust-param' && (control.paramKind === 'slider' || control.paramKind === 'angle') && typeof control.value === 'number' && control.min !== undefined && control.max !== undefined)
                || control.kind === 'adjust-opacity'
                || control.kind === 'reframe-margin'
                || control.kind === 'reframe-rotation'
              ) {
                const min = control.min!;
                const max = control.max!;
                const step = control.step ?? 0.01;
                const numericValue = control.value as number;
                const send = (nextVal: number) => {
                  if (control.kind === 'reframe-margin') {
                    onSteer({ kind: 'reframe-margin', margin: nextVal });
                  } else if (control.kind === 'reframe-rotation') {
                    onSteer({ kind: 'reframe-rotation', rotationDegrees: nextVal });
                  } else if (control.kind === 'adjust-opacity') {
                    onSteer({ kind: 'adjust-opacity', layerId: control.layerId, opacity: nextVal });
                  } else {
                    onSteer({ kind: 'adjust-param', layerId: control.layerId, paramName: control.paramName, value: nextVal });
                  }
                };
                const gesture = steerGesture(send, numericValue);
                const defaultNumber = typeof control.defaultValue === 'number' ? control.defaultValue : undefined;
                const isUnit = control.kind === 'adjust-opacity' || control.kind === 'reframe-margin' || (control.kind === 'adjust-param' && max <= 1 && min >= 0 && !control.suffix);
                const glyph = control.kind === 'adjust-param' ? GLYPH_PARAMS[control.paramName] : undefined;
                return (
                  <div key={key} className="text-[12px] text-primary" data-general-image-steer-slider={key} {...(steeringDisabled ? { inert: '', 'aria-disabled': true } : {})}>
                    {glyph ? (
                      <div className="rounded bg-inset pr-2 [&_[role=slider]]:!bg-transparent">
                      <RadiusGlyph
                        label={control.label}
                        min={min}
                        max={max}
                        step={step}
                        value={numericValue}
                        defaultValue={defaultNumber}
                        variant={glyph}
                        suffix={control.kind === 'adjust-param' ? control.suffix : undefined}
                        createGesture={gesture}
                        onSet={send}
                      />
                      </div>
                    ) : (
                      <FillBar
                        label={control.label}
                        min={min}
                        max={max}
                        step={step}
                        value={numericValue}
                        defaultValue={defaultNumber}
                        suffix={control.kind === 'adjust-param' || control.kind === 'reframe-rotation' ? control.suffix : undefined}
                        format={isUnit ? percentText : undefined}
                        disabled={steeringDisabled}
                        createGesture={gesture}
                      />
                    )}
                  </div>
                );
              }
              return null;
            })}
          </div>
          {assetRefused ? (
            <p role="status" data-general-image-steer-asset-refused="true" className="text-[11px] leading-4 text-warn">
              {COPY.steerAssetRefused}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
