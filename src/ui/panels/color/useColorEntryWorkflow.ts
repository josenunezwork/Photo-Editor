import { useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { hsvToRgb, rgbaToHex, type HsvColor } from '@/lib/color/color';
import { MAX_RECENT_COLORS } from '@/lib/recent/recentColors';
import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import { maskInkColor, maskPaintActive, paintBackgroundColor, paintForegroundColor } from '@/state/slices/workspaceSlice';
import { COLOR_ENTRY_COPY as COPY } from './colorEntryCopy';
import { COLOR_ENTRY_TEXT_LIMIT, colorEntryCandidate, colorEntryClampNotice, colorEntryValue, effectiveColorEntryHsv, parseColorEntry,
  type ColorEntryChannel, type ColorEntryHints, type ColorEntryTarget } from './colorEntryModel';

type Editor = ReturnType<typeof useEditorStore.getState>;
interface NumericOwner {
  target: ColorEntryTarget; channel: ColorEntryChannel; text: string; composing: boolean;
  startHex: string; startHsv: HsvColor; expectedHex: string; previewed: boolean;
  input: WeakRef<HTMLInputElement>; setter: Editor['setForegroundColor']; recent: Editor['publishRecentColor'];
}
export interface ColorSpectrumEntry {
  target: ColorEntryTarget; startHex: string; startHsv: HsvColor; expectedHex: string; previewed: boolean;
  input: WeakRef<HTMLButtonElement>;
  setter: Editor['setForegroundColor']; recent: Editor['publishRecentColor'];
}
interface EntrySnapshot { draft: { target: ColorEntryTarget; channel: ColorEntryChannel; text: string; composing: boolean } | null; message: string | null }
interface Dispatch {
  before: WeakRef<Editor>; after: WeakRef<Editor> | null; key: 'foregroundColor' | 'backgroundColor' | 'recentColors';
  hex: string; recent: readonly string[] | null; failed: boolean;
  /** Set while a mask is the edit target: the grey the setter must show for this target. */
  maskInk: { target: ColorEntryTarget; color: string } | null;
}
interface Runtime {
  mounted: boolean; numeric: NumericOwner | null; spectrum: ColorSpectrumEntry | null;
  hints: ColorEntryHints; dispatch: Dispatch | null; cleanup: (() => void) | null; drawer: MutationObserver | null;
}

function colorKey(target: ColorEntryTarget): 'foregroundColor' | 'backgroundColor' {
  return target === 'foreground' ? 'foregroundColor' : 'backgroundColor';
}
/** The colour painting uses for a target: the mask's own pair while a mask is the edit target. */
export function colorEntryColor(state: Editor, target: ColorEntryTarget): string {
  return target === 'foreground' ? paintForegroundColor(state) : paintBackgroundColor(state);
}
function colorSetter(state: Editor, target: ColorEntryTarget): Editor['setForegroundColor'] {
  return target === 'foreground' ? state.setForegroundColor : state.setBackgroundColor;
}
function colorPanelPresented(state: Editor): boolean {
  return !state.hubOpen && !state.zenMode && (state.experienceMode === 'essentials'
    ? state.activeEssentialPanel === 'color' : !state.collapsedPanels.color);
}
function equalExcept(left: Editor, right: Editor, key?: keyof Editor, extraKey?: keyof Editor): boolean {
  const keys = Object.keys(left) as (keyof Editor)[];
  return keys.length === Object.keys(right).length && keys.every(field => field === key || field === extraKey || left[field] === right[field]);
}
function entryInputPresented(input: HTMLElement | undefined): input is HTMLElement {
  return document.visibilityState !== 'hidden' && !!input?.isConnected
    && !input.closest('[inert], [aria-hidden="true"], [data-essential-panel-content][data-state="inactive"]');
}

/** Owned setter calls admit exactly one synchronous notification; every reentrant publication retires the call. */
export function useColorEntryWorkflow(intent: MutableRefObject<number>, selectedTarget: MutableRefObject<ColorEntryTarget>) {
  const [snapshot, setSnapshot] = useState<EntrySnapshot>({ draft: null, message: null });
  const [hints, setHints] = useState<ColorEntryHints>({ foreground: null, background: null });
  const runtime = useRef<Runtime>({ mounted: false, numeric: null, spectrum: null,
    hints: { foreground: null, background: null }, dispatch: null, cleanup: null, drawer: null });

  const controller = useMemo(() => {
    const live = runtime.current;
    const updateHints = (next: ColorEntryHints) => {
      if (next.foreground === live.hints.foreground && next.background === live.hints.background) return;
      live.hints = next;
      if (live.mounted) setHints(next);
    };
    const clearNumeric = (message: string | null = null) => {
      live.numeric = null;
      live.cleanup?.(); live.cleanup = null;
      if (live.mounted) setSnapshot(previous => previous.draft === null && previous.message === message
        ? previous : { draft: null, message });
    };
    const retire = (message: string | null = COPY.retired) => {
      const hadNumeric = live.numeric !== null;
      if (hadNumeric) clearNumeric(message);
      else { live.cleanup?.(); live.cleanup = null; }
      live.spectrum = null;
      if (live.dispatch) live.dispatch.failed = true;
    };
    const current = (owner: NumericOwner | ColorSpectrumEntry) => {
      if (live.drawer?.takeRecords().length) { retire(); return false; }
      const state = useEditorStore.getState();
      return live.mounted && colorPanelPresented(state) && entryInputPresented(owner.input.deref())
        && colorEntryColor(state, owner.target) === owner.expectedHex
        && colorSetter(state, owner.target) === owner.setter && state.publishRecentColor === owner.recent;
    };
    const hsvFor = (target: ColorEntryTarget, hex: string) => effectiveColorEntryHsv(hex, live.hints[target]);
    const dispatch = (target: ColorEntryTarget, hex: string, mode: 'preview' | 'recent' | 'replace'): boolean => {
      if (!live.mounted || live.dispatch || !colorPanelPresented(useEditorStore.getState())) return false;
      const before = useEditorStore.getState();
      const mask = maskPaintActive(before);
      // The normal palette and Recent are untouched while a mask is the edit target.
      if (mask && mode === 'recent') return true;
      const ink = mask ? maskInkColor(hex) : null;
      if (mask && ink === null) return false;
      const call: Dispatch = { before: new WeakRef(before), after: null, key: mode === 'recent' ? 'recentColors' : colorKey(target), hex,
        recent: mode !== 'preview' && !mask ? [hex, ...before.recentColors.filter(color => color !== hex)].slice(0, MAX_RECENT_COLORS) : null, failed: false,
        maskInk: ink === null ? null : { target, color: ink } };
      live.dispatch = call;
      try {
        if (mode === 'recent') before.publishRecentColor(hex);
        else colorSetter(before, target)(hex, mode === 'replace');
      } catch { call.failed = true; }
      finally { live.dispatch = null; }
      return !call.failed && call.after?.deref() === useEditorStore.getState();
    };
    const preview = (owner: NumericOwner | ColorSpectrumEntry, hex: string, hsv: HsvColor | null): boolean => {
      if (!current(owner) || !dispatch(owner.target, hex, 'preview')) {
        retire(COPY.unconfirmed);
        updateHints({ ...live.hints, [owner.target]: null });
        if (live.mounted) setSnapshot({ draft: null, message: COPY.unconfirmed });
        return false;
      }
      const state = useEditorStore.getState();
      if (maskPaintActive(state)) {
        owner.expectedHex = colorEntryColor(state, owner.target);
        updateHints({ ...live.hints, [owner.target]: null });
        return true;
      }
      owner.expectedHex = hex;
      updateHints({ ...live.hints, [owner.target]: hsv ? { ...hsv, expectedHex: hex } : null });
      return true;
    };
    const expose = (owner: NumericOwner, message: string | null = null) => {
      if (live.mounted) setSnapshot({ draft: { target: owner.target, channel: owner.channel, text: owner.text, composing: owner.composing }, message });
    };
    const watchDrawer = (input: HTMLElement): (() => void) | null => {
      const drawer = input.closest('[data-narrow-panel-sheet]');
      if (!drawer) return null;
      const observer = new MutationObserver(() => { intent.current++; retire(); });
      live.drawer = observer;
      observer.observe(drawer, { attributes: true, attributeFilter: ['data-narrow-panel-sheet'] });
      return () => { observer.disconnect(); if (live.drawer === observer) live.drawer = null; };
    };
    const begin = (channel: ColorEntryChannel, input: HTMLInputElement): NumericOwner | null => {
      const existing = live.numeric;
      if (existing?.input.deref() === input && existing.channel === channel && existing.target === selectedTarget.current && current(existing)) return existing;
      retire(null);
      clearNumeric();
      const state = useEditorStore.getState();
      if (!live.mounted || !colorPanelPresented(state) || !entryInputPresented(input)) return null;
      const target = selectedTarget.current, hex = colorEntryColor(state, target), hsv = hsvFor(target, hex);
      const owner: NumericOwner = { target, channel, text: String(colorEntryValue(hex, hsv, channel)), composing: false,
        startHex: hex, startHsv: hsv, expectedHex: hex, previewed: false, input: new WeakRef(input),
        setter: colorSetter(state, target), recent: state.publishRecentColor };
      live.numeric = owner;
      intent.current++;
      const depart = () => { intent.current++; retire(); };
      const hidden = () => { if (document.visibilityState === 'hidden') depart(); };
      const stopDrawer = watchDrawer(input);
      window.addEventListener('blur', depart);
      window.addEventListener('pagehide', depart);
      document.addEventListener('visibilitychange', hidden);
      live.cleanup = () => {
        stopDrawer?.();
        window.removeEventListener('blur', depart);
        window.removeEventListener('pagehide', depart);
        document.removeEventListener('visibilitychange', hidden);
      };
      expose(owner);
      return owner;
    };
    const ownedInput = (input: HTMLInputElement) => {
      const owner = live.numeric;
      if (!owner || owner.input.deref() !== input) return null;
      if (owner.target !== selectedTarget.current || !current(owner)) { retire(); return null; }
      return owner;
    };
    const cancel = (input: HTMLInputElement) => {
      const owner = ownedInput(input);
      if (!owner) return;
      intent.current++;
      if (owner.previewed && !preview(owner, owner.startHex, owner.startHsv)) return;
      clearNumeric();
    };
    const change = (channel: ColorEntryChannel, input: HTMLInputElement, composing?: boolean) => {
      const owner = begin(channel, input);
      if (!owner) return;
      intent.current++;
      owner.text = input.value.slice(0, COLOR_ENTRY_TEXT_LIMIT);
      owner.composing = composing ?? owner.composing;
      expose(owner);
      const value = owner.composing ? null : parseColorEntry(owner.text, channel);
      if (value === null) return;
      // A mask's color is one grey, so R, G or B names it whole; mixed into the other two it would drift with every digit.
      const candidate = (channel === 'r' || channel === 'g' || channel === 'b') && maskPaintActive(useEditorStore.getState())
        ? { hex: rgbaToHex({ r: value / 255, g: value / 255, b: value / 255, a: 1 }), hsv: null }
        : colorEntryCandidate(owner.expectedHex, hsvFor(owner.target, owner.expectedHex), channel, value);
      if (preview(owner, candidate.hex, candidate.hsv)) owner.previewed = true;
    };
    const settle = (input: HTMLInputElement, blur: boolean): boolean => {
      const owner = ownedInput(input);
      if (!owner) return true;
      if (owner.composing || parseColorEntry(owner.text, owner.channel) === null) {
        if (blur) cancel(input); else expose(owner, COPY.invalid);
        return false;
      }
      // Consume before Recent dispatch, so Enter's ensuing blur has no second settlement. A number
      // outside the channel's range was pulled into it; say so until the next edit begins.
      clearNumeric(colorEntryClampNotice(owner.text, owner.channel));
      if (!dispatch(owner.target, owner.expectedHex, 'recent') && live.mounted) {
        updateHints({ ...live.hints, [owner.target]: null });
        setSnapshot({ draft: null, message: COPY.unconfirmed });
      }
      return true;
    };
    return {
      connect() {
        live.mounted = true;
        return () => {
          intent.current++; live.mounted = false; retire(null);
          live.hints = { foreground: null, background: null };
        };
      },
      observe(next: Editor, previous: Editor) {
        const call = live.dispatch;
        if (call) {
          const recentMatches = call.recent === null || (next.recentColors.length === call.recent.length
            && next.recentColors.every((color, index) => color === call.recent?.[index]));
          const published = call.maskInk !== null
            ? equalExcept(previous, next, 'maskForegroundWhite', 'maskGrays') && colorEntryColor(next, call.maskInk.target) === call.maskInk.color
            : equalExcept(previous, next, call.key, call.recent ? 'recentColors' : undefined) && recentMatches
              && (call.key === 'recentColors' || next[call.key] === call.hex);
          if (!call.failed && !call.after && previous === call.before.deref() && next === useEditorStore.getState() && published) {
            call.after = new WeakRef(next);
            return;
          }
          call.failed = true;
        }
        const foregroundChanged = next.foregroundColor !== previous.foregroundColor;
        const backgroundChanged = next.backgroundColor !== previous.backgroundColor;
        const hasHints = live.hints.foreground !== null || live.hints.background !== null;
        // Native Reset has no action marker; a foreign color change to its default pair clears both hints.
        const possibleReset = hasHints && (foregroundChanged || backgroundChanged)
          && next.foregroundColor === DEFAULT_FOREGROUND_COLOR && next.backgroundColor === DEFAULT_BACKGROUND_COLOR;
        // A same-value setter has no target marker. Ambiguous no-op/Recent-only notifications fail closed.
        const ambiguous = possibleReset || (hasHints && !foregroundChanged && !backgroundChanged && equalExcept(previous, next, 'recentColors'));
        if (live.numeric || live.spectrum) intent.current++;
        retire();
        if (foregroundChanged || backgroundChanged || ambiguous) {
          updateHints({ foreground: foregroundChanged || ambiguous ? null : live.hints.foreground,
            background: backgroundChanged || ambiguous ? null : live.hints.background });
        }
      },
      begin, change, cancel, settle,
      compose(channel: ColorEntryChannel, input: HTMLInputElement) {
        const owner = begin(channel, input);
        if (owner) { intent.current++; owner.composing = true; expose(owner); }
      },
      selectTarget() { if (live.numeric) clearNumeric(COPY.retired); },
      interrupt() { intent.current++; retire(null); clearNumeric(); },
      replace() {
        intent.current++; retire(null); clearNumeric();
        updateHints({ foreground: null, background: null });
      },
      replaceColor(target: ColorEntryTarget, hex: string): boolean {
        intent.current++; retire(null); clearNumeric();
        updateHints({ ...live.hints, [target]: null });
        const confirmed = dispatch(target, hex, 'replace');
        if (!confirmed && live.mounted) setSnapshot({ draft: null, message: COPY.unconfirmed });
        return confirmed;
      },
      previewColor(target: ColorEntryTarget, hex: string): boolean {
        intent.current++; retire(null); clearNumeric();
        updateHints({ ...live.hints, [target]: null });
        const confirmed = dispatch(target, hex, 'preview');
        if (!confirmed && live.mounted) setSnapshot({ draft: null, message: COPY.unconfirmed });
        return confirmed;
      },
      commitPreviewColor(target: ColorEntryTarget, hex: string): boolean {
        intent.current++; retire(null); clearNumeric();
        const confirmed = dispatch(target, hex, 'recent');
        if (!confirmed && live.mounted) {
          updateHints({ ...live.hints, [target]: null });
          setSnapshot({ draft: null, message: COPY.unconfirmed });
        }
        return confirmed;
      },
      beginSpectrum(target: ColorEntryTarget, input: HTMLButtonElement): ColorSpectrumEntry | null {
        retire(null); clearNumeric(); intent.current++;
        const state = useEditorStore.getState();
        if (!live.mounted || !colorPanelPresented(state) || !entryInputPresented(input)) return null;
        const hex = colorEntryColor(state, target);
        const entry = { target, startHex: hex, startHsv: hsvFor(target, hex), expectedHex: hex, previewed: false,
          input: new WeakRef(input),
          setter: colorSetter(state, target), recent: state.publishRecentColor };
        live.spectrum = entry;
        live.cleanup = watchDrawer(input);
        return entry;
      },
      /** False when the entry was already retired, so a keyboard run can begin a fresh one. */
      changeSpectrum(entry: ColorSpectrumEntry, hsv: HsvColor): boolean {
        if (live.spectrum !== entry) return false;
        intent.current++;
        if (preview(entry, rgbaToHex(hsvToRgb(hsv.h, hsv.s, hsv.v)), hsv)) entry.previewed = true;
        return true;
      },
      commitSpectrum(entry: ColorSpectrumEntry) {
        if (live.spectrum !== entry) return;
        if (!current(entry)) { retire(); return; }
        live.spectrum = null;
        live.cleanup?.(); live.cleanup = null;
        if (!dispatch(entry.target, entry.expectedHex, 'recent') && live.mounted) {
          updateHints({ ...live.hints, [entry.target]: null });
          setSnapshot({ draft: null, message: COPY.unconfirmed });
        }
      },
      cancelSpectrum(entry: ColorSpectrumEntry) {
        if (live.spectrum !== entry) return;
        if (!current(entry)) { retire(); return; }
        if (!entry.previewed) { retire(null); return; }
        intent.current++;
        if (preview(entry, entry.startHex, entry.startHsv)) {
          live.spectrum = null; live.cleanup?.(); live.cleanup = null;
        }
      },
    };
  }, [intent, selectedTarget]);

  useLayoutEffect(() => controller.connect(), [controller]);
  return { controller, snapshot, hints };
}

export type ColorEntryController = ReturnType<typeof useColorEntryWorkflow>['controller'];
