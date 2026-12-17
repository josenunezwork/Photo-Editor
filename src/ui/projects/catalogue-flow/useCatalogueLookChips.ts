import { useEffect, useRef, useState } from 'react';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { Size } from '@/lib/marketplace/types';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { applyLookChip, LOOK_HISTORY_LIMIT, lookChipView, lookSnapshot, restoreLookSnapshot, type LookChip, type LookChipView,
  type LookSettingsForm, type LookShadowOff, type LookSnapshot } from './catalogueLookChips';
import { sameHandSettings } from './useProjectLookAuthoring';

/** Clicks closer together than this become one try; only the last settings are tried. */
export const LOOK_CHIP_SETTLE_MS = 200;

/** The part of the authoring hook the chips use: its settings form calls, its Try on Samples and its running trial. */
export interface LookChipAuthoring {
  readonly settings: HandBuiltMethodSettings;
  readonly photoDefaults: { readonly size?: Size };
  readonly updateSettings: (next: HandBuiltMethodSettings) => void;
  readonly usePhotoSize: () => void;
  /** The dialog's "logos were chosen by hand" flag; without it the authoring hook keeps choosing logos on its own. */
  readonly setLogosEdited?: (edited: boolean) => void;
  readonly tryOnSamples: () => Promise<void>;
  readonly sampleTrial: { readonly current: AbortController | null };
  readonly version: GeneralImageMethodVersion | null;
  readonly trials: readonly ProjectSampleTrial[];
  readonly previousTrials: readonly string[];
}

export interface CatalogueLookChips {
  readonly view: LookChipView;
  /** A change was made here; the proposal stops repairing on its own so it never undoes the person's choice. */
  readonly adjusted: boolean;
  /** A change is waiting to be tried or is being tried. */
  readonly busy: boolean;
  /** The trial on screen is for the settings shown (false while a change waits for its try). */
  readonly fresh: boolean;
  readonly canUndo: boolean;
  /** The last result each sample showed, kept on screen (dimmed) until the try of a newer change replaces it. */
  readonly lastShown: ReadonlyMap<string, ProjectSampleTrial>;
  readonly choose: (chip: LookChip) => boolean;
  /** Takes settings made elsewhere (the dialog) as one change of its own, and tries them; false when already shown. */
  readonly adopt: (next: HandBuiltMethodSettings) => boolean;
  /**
   * A typed change (`reviseHandBuiltLook`): its whole settings, then the photos' size when it asked for that, through the
   * same form calls as the chips, as one change of its own. False when it changes nothing.
   */
  readonly revise: (next: HandBuiltMethodSettings, followsPhotos: boolean) => boolean;
  readonly undo: () => void;
}

/**
 * Chips that change the suggested look in place. Each change goes through the dialog form's own calls, then the same
 * three samples are tried again with Try on Samples. Rapid changes coalesce: a change made while a try runs stops that
 * try, and the newest settings are tried once it has ended. Tries never overlap, so an older result cannot land after
 * a newer one.
 */
export function useCatalogueLookChips(authoring: LookChipAuthoring): CatalogueLookChips {
  const [history, setHistory] = useState<readonly LookSnapshot[]>([]);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lastShown, setLastShown] = useState<ReadonlyMap<string, ProjectSampleTrial>>(new Map());
  const latest = useRef(authoring);
  latest.current = authoring;
  const pump = useRef<{ wanted: number; tried: number; running: boolean }>({ wanted: 0, tried: 0, running: false });
  // True from a change until its try takes it: further clicks in that time join the same undo step.
  const waiting = useRef(false);
  const live = useRef(true);
  // The last shadow other than a soft one the look has shown (its start, the dialog's choice, an Undo Change), so Soft
  // Shadow off puts it back. Read from every render, so it follows whatever path set it.
  const shadowOff = useRef<LookShadowOff | undefined>(undefined);
  if (authoring.settings.shadow !== 'add') shadowOff.current = authoring.settings.shadow;
  // The authoring hook stops its own trial on unmount; this only stops the loop.
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const form = (): LookSettingsForm => ({ settings: authoring.settings, photoSize: authoring.photoDefaults.size, shadowOff: shadowOff.current,
    updateSettings: authoring.updateSettings, usePhotoSize: authoring.usePhotoSize });
  const changed = (before: LookSnapshot | null) => {
    // Clicks that become one try are one undo step: only the first of them keeps the look it started from.
    if (before && !waiting.current) setHistory(current => [...current, before].slice(-LOOK_HISTORY_LIMIT));
    waiting.current = before !== null;
    setBusy(true);
    setRevision(current => current + 1);
  };
  const choose = (chip: LookChip) => {
    const before = lookSnapshot(form());
    if (!applyLookChip(form(), chip)) return false;
    changed(before);
    return true;
  };
  const adopt = (next: HandBuiltMethodSettings) => {
    if (sameHandSettings(next, authoring.settings)) return false;
    const before = lookSnapshot(form());
    authoring.updateSettings(next);
    changed(before);
    return true;
  };
  const revise = (next: HandBuiltMethodSettings, followsPhotos: boolean) => {
    const before = lookSnapshot(form());
    if (sameHandSettings(next, authoring.settings) && (!followsPhotos || before.photoSize)) return false;
    if ((next.logos?.policy ?? 'keep') !== (authoring.settings.logos?.policy ?? 'keep')) authoring.setLogosEdited?.(true);
    restoreLookSnapshot(form(), { settings: next, photoSize: followsPhotos });
    changed(before);
    return true;
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    restoreLookSnapshot(form(), previous);
    setHistory(current => current.slice(0, -1));
    changed(null);
  };

  // `wanted` moves only after the change has rendered, so the try below always reads settings at least that new.
  useEffect(() => {
    if (revision === 0) return;
    pump.current.wanted = revision;
    const timer = setTimeout(() => {
      const state = pump.current;
      // A try is running: stop it; the loop below tries the newest settings when it ends.
      if (state.running) { latest.current.sampleTrial.current?.abort(); return; }
      state.running = true;
      void (async () => {
        try {
          while (live.current && state.tried < state.wanted) {
            state.tried = state.wanted;
            waiting.current = false;
            await latest.current.tryOnSamples();
          }
        } finally {
          state.running = false;
          if (live.current) setBusy(false);
        }
      })();
    }, LOOK_CHIP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [revision]);

  const { trials, previousTrials } = authoring;
  useEffect(() => {
    setLastShown(current => {
      const shown = trials.filter(trial => !previousTrials.includes(trial.refId) && current.get(trial.refId) !== trial);
      return shown.length ? new Map([...current, ...shown.map(trial => [trial.refId, trial] as const)]) : current;
    });
  }, [trials, previousTrials]);

  const tried = authoring.version ? handBuiltSettingsOf(authoring.version) : null;
  return {
    view: lookChipView(authoring.settings, authoring.photoDefaults.size),
    adjusted: revision > 0,
    busy,
    fresh: Boolean(tried && sameHandSettings(tried, authoring.settings)),
    canUndo: history.length > 0,
    lastShown,
    choose,
    adopt,
    revise,
    undo,
  };
}
