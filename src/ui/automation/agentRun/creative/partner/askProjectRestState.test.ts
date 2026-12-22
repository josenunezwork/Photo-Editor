import { describe, expect, it } from 'vitest';
import { catalogueStage, type CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { lookRequestRoute } from '@/ui/projects/catalogue-flow/lookRequestRoute';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { askProjectRestState } from './askProjectRestState';

const baseBand: CatalogueStageInputs = {
  photoCount: 200,
  importing: null,
  importResult: null,
  exportRun: null,
  waiting: null,
  secondaryWaiting: null,
  cullWaiting: null,
  withLook: 0,
  delivery: null,
  canChooseLook: true,
  canKeepReady: true,
};

const defaultSettings: HandBuiltMethodSettings = {
  name: '',
  request: '',
  margin: 0.25,
  background: '#ffffff',
  shadow: 'keep',
  size: { width: 1600, height: 1600 },
};

describe('askProjectRestState', () => {
  it('no-look stage surfaces the look on the page row and four look changes understood by lookRequestRoute', () => {
    const band: CatalogueStageInputs = { ...baseBand, proposal: 'showing' };
    const state = askProjectRestState({
      band,
      lookOnPage: {
        summary: 'White · Square · Roomy framing',
        settings: defaultSettings,
        photoCount: 200,
      },
    });
    expect(state.bandStage).toEqual(catalogueStage(band));
    expect(state.group).toBe('no-look');
    expect(state.showThumbnailStrip).toBe(false);
    expect(state.sentence).toBe('Suggested look for 200 photos. Nothing changes until you Keep.');
    expect(state.lookRow).toEqual({
      summary: 'White · Square · Roomy framing',
      primaryLabel: 'Use This Look on All 200',
      photoCount: 200,
      ready: true,
    });
    expect(state.steps).toEqual([
      { kind: 'apply-look', label: 'Use This Look on All 200', count: 200, primary: true },
    ]);
    expect(state.lookChanges.map(change => change.label)).toEqual([
      'Light Gray',
      'More Room',
      'Soft Shadow',
      'Square 2000',
    ]);
    // The chips read the page's words; what each sends stays the sentence the look-request route reads.
    expect(state.lookChanges.map(change => change.words)).toEqual([
      'Light grey instead',
      'More room',
      'Add a soft shadow',
      'Square 2000',
    ]);
    for (const option of state.lookChanges) {
      expect(lookRequestRoute({ words: option.words, look: { settings: defaultSettings } }).kind, option.label).toBe('revise');
    }
  });

  it('offers the strip\'s own words: the count the look runs on, and All only when no photo is left alone', () => {
    const band: CatalogueStageInputs = { ...baseBand, proposal: 'showing' };
    const some = askProjectRestState({ band, lookOnPage: { summary: 'White · Square · Roomy framing', settings: defaultSettings, photoCount: 164 } });
    expect(some.steps).toEqual([{ kind: 'apply-look', label: 'Use This Look on 164', count: 164, primary: true }]);
    expect(some.lookRow).toMatchObject({ primaryLabel: 'Use This Look on 164', photoCount: 164 });
    const all = askProjectRestState({ band, lookOnPage: { summary: 'White · Square · Roomy framing', settings: defaultSettings, photoCount: 200 } });
    expect(all.steps).toEqual([{ kind: 'apply-look', label: 'Use This Look on All 200', count: 200, primary: true }]);
    // The strip's own total wins over the band's: a project can hold photos a look cannot run on yet.
    const strip = askProjectRestState({ band, lookOnPage: { summary: 'White · Square · Roomy framing', settings: defaultSettings, photoCount: 194, photoTotal: 194 } });
    expect(strip.lookRow?.primaryLabel).toBe('Use This Look on All 194');
    const stripSome = askProjectRestState({ band, lookOnPage: { summary: 'White · Square · Roomy framing', settings: defaultSettings, photoCount: 158, photoTotal: 194 } });
    expect(stripSome.lookRow?.primaryLabel).toBe('Use This Look on 158');
    // No count from the page means the whole project, as before.
    const whole = askProjectRestState({ band, lookOnPage: { summary: 'White · Square · Roomy framing', settings: defaultSettings } });
    expect(whole.lookRow?.primaryLabel).toBe('Use This Look on All 200');
  });

  it('adapts look-change chips when the look already uses light grey, max margin, soft shadow, and Square 2000', () => {
    const tweaked: HandBuiltMethodSettings = {
      ...defaultSettings,
      background: '#f2f2f2',
      margin: 0.45,
      shadow: 'add',
      size: { width: 2000, height: 2000 },
    };
    const state = askProjectRestState({
      band: { ...baseBand, proposal: 'showing' },
      lookOnPage: { summary: 'Light grey · Square · Roomy framing · soft shadow', settings: tweaked },
    });
    expect(state.lookChanges.map(change => change.label)).toEqual([
      'White',
      'Less Room',
      'No Shadow',
    ]);
    expect(state.lookChanges.map(change => change.words)).toEqual([
      'White instead',
      'Less room',
      'No soft shadow',
    ]);
    for (const option of state.lookChanges) {
      expect(lookRequestRoute({ words: option.words, look: { settings: tweaked } }).kind, option.label).toBe('revise');
    }
  });

  it('running stage reports progress and held count so far, with Show the N when any need the person', () => {
    const runningWaiting: ProjectWaiting = {
      label: 'Preparing 37 of 200…',
      progress: 37 / 200,
      destination: { kind: 'review', jobId: 'run-1', section: 'progress' },
    };
    const band: CatalogueStageInputs = { ...baseBand, waiting: runningWaiting };
    const state = askProjectRestState({ band, runCounts: { held: 3 } });
    expect(state.bandStage).toEqual(catalogueStage(band));
    expect(state.group).toBe('running');
    expect(state.showThumbnailStrip).toBe(false);
    expect(state.sentence).toBe('37 of 200 done, 3 need you so far');
    expect(state.steps).toEqual([
      { kind: 'show-held', label: 'Show the 3', count: 3, jobId: 'run-1', primary: false },
    ]);

    const cleanRunning = askProjectRestState({ band });
    expect(cleanRunning.sentence).toBe('37 of 200 done');
    expect(cleanRunning.steps).toEqual([]);
  });

  it('results-waiting stage reports ready and need-you counts matching the band, with ordered Keep, Show, Change steps', () => {
    const readyWaiting: ProjectWaiting = {
      label: '192 ready to keep',
      readyCount: 192,
      destination: { kind: 'review', jobId: 'run-2', section: 'ready' },
    };
    const heldWaiting: ProjectWaiting = {
      label: '8 need a check',
      destination: { kind: 'review', jobId: 'run-2', section: 'checks' },
    };
    const band: CatalogueStageInputs = {
      ...baseBand,
      waiting: readyWaiting,
      secondaryWaiting: heldWaiting,
      canKeepReady: true,
    };
    const bandStage = catalogueStage(band);
    const state = askProjectRestState({ band });

    expect(state.bandStage).toEqual(bandStage);
    expect(bandStage.primary?.kind === 'keep-ready' && bandStage.primary.count).toBe(192);
    expect(state.group).toBe('results-waiting');
    expect(state.showThumbnailStrip).toBe(false);
    expect(state.sentence).toBe('192 ready · 8 need you');
    expect(state.steps).toEqual([
      { kind: 'keep-ready', label: 'Keep 192', count: 192, jobId: 'run-2', primary: true },
      { kind: 'show-held', label: 'Show the 8', count: 8, jobId: 'run-2', primary: false },
      { kind: 'change-look', label: 'Looks…', primary: false },
    ]);
  });

  it('agrees with the band while drafts are measured at full size: no Keep at 0 measured, the band\'s Keep after', () => {
    const waiting: ProjectWaiting = { label: '156 ready to keep', readyCount: 156, destination: { kind: 'review', jobId: 'run-3', section: 'ready' } };
    const at = (measured: number) => {
      const band: CatalogueStageInputs = { ...baseBand, waiting, run: { ready: 156, held: 0, stopping: false, measured } };
      return { band: catalogueStage(band), ask: askProjectRestState({ band }) };
    };
    const none = at(0);
    expect(none.band.primary).toBeUndefined();
    expect(none.ask.steps.some(step => step.kind === 'keep-ready')).toBe(false);
    expect(none.ask.sentence).toBe(none.band.headline);
    const some = at(91);
    expect(some.band.primary).toMatchObject({ kind: 'keep-ready', count: 91 });
    expect(some.ask.steps[0]).toEqual({ kind: 'keep-ready', label: 'Keep 91', count: 91, jobId: 'run-3', primary: true });
    expect(some.ask.sentence).toBe(some.band.headline);
  });

  it('checking stage (only held photos waiting) offers Show the N and Looks…', () => {
    const heldWaiting: ProjectWaiting = {
      label: '8 need a check',
      destination: { kind: 'review', jobId: 'run-3', section: 'checks' },
    };
    const band: CatalogueStageInputs = { ...baseBand, waiting: heldWaiting, withLook: 192 };
    const state = askProjectRestState({ band });
    expect(state.bandStage.stage).toBe('checking');
    expect(state.group).toBe('results-waiting');
    expect(state.sentence).toBe('8 need you');
    expect(state.steps.map(step => step.label)).toEqual(['Show the 8', 'Looks…']);
  });

  it('does not misread a stopped resumable run as ready-to-keep', () => {
    const stoppedWaiting: ProjectWaiting = {
      label: 'Stopped at 4 of 11 · 2 ready',
      resumable: true,
      leftToProcess: 7,
      destination: { kind: 'review', jobId: 'run-stop', section: 'stopped' },
    };
    const band: CatalogueStageInputs = { ...baseBand, photoCount: 11, waiting: stoppedWaiting };
    const state = askProjectRestState({ band });
    expect(state.steps.some(step => step.kind === 'keep-ready')).toBe(false);
    expect(state.steps.map(step => step.label)).toEqual(['Resume or Review', 'Looks…']);
  });

  it('kept stage reports how many photos have the look, with Export, Change, and Use the look on N new for arrivals', () => {
    const settledBand: CatalogueStageInputs = { ...baseBand, photoCount: 200, withLook: 200 };
    const settled = askProjectRestState({ band: settledBand });
    expect(settled.bandStage).toEqual(catalogueStage(settledBand));
    expect(settled.group).toBe('kept');
    expect(settled.showThumbnailStrip).toBe(false);
    expect(settled.sentence).toBe('200 photos have this look');
    expect(settled.steps).toEqual([
      { kind: 'export', label: 'Export 200', count: 200, primary: true },
      { kind: 'change-look', label: 'Looks…', primary: false },
    ]);

    const newPhotos: ProjectWaiting = {
      label: '14 new photos don’t have “White” yet',
      destination: {
        kind: 'new-photos',
        methodId: 'look-1',
        photoIds: Array.from({ length: 14 }, (_, i) => `new-${i.toString()}`),
        signature: 'sig',
        arrivals: true,
      },
    };
    const withArrivalsBand: CatalogueStageInputs = {
      ...baseBand,
      photoCount: 214,
      withLook: 200,
      waiting: newPhotos,
    };
    const withArrivals = askProjectRestState({ band: withArrivalsBand });
    expect(withArrivals.bandStage).toEqual(catalogueStage(withArrivalsBand));
    expect(withArrivals.group).toBe('kept');
    expect(withArrivals.sentence).toBe('200 photos have this look');
    expect(withArrivals.steps).toEqual([
      { kind: 'export', label: 'Export 200', count: 200, primary: true },
      { kind: 'change-look', label: 'Looks…', primary: false },
      { kind: 'use-look-on-new', label: 'Use the look on 14 new', count: 14, waiting: newPhotos, primary: false },
    ]);
    expect(withArrivals.steps.length).toBeLessThanOrEqual(3);
  });

  it('a five-photo selection yields the selection scope, shows the thumbnail strip, and offers no Keep 192', () => {
    const band: CatalogueStageInputs = {
      ...baseBand,
      waiting: {
        label: '192 ready to keep',
        readyCount: 192,
        destination: { kind: 'review', jobId: 'run-2', section: 'ready' },
      },
      secondaryWaiting: {
        label: '8 need a check',
        destination: { kind: 'review', jobId: 'run-2', section: 'checks' },
      },
      canKeepReady: true,
    };
    const state = askProjectRestState({ band, selectedCount: 5 });
    expect(state.scope).toEqual({ kind: 'selection', count: 5, label: '5 selected photos' });
    expect(state.showThumbnailStrip).toBe(true);
    expect(state.sentence).toBe('5 selected photos');
    expect(state.steps).toEqual([]);
    expect(state.steps.some(step => step.kind === 'keep-ready')).toBe(false);
    expect(state.lookRow).toBeNull();
    expect(state.lookChanges).toEqual([]);
  });

  it('uses the held-group scope sentence for a 1-photo selection from a multi-photo group, and keeps "1 selected photo" for a group of one or plain selection', () => {
    const multi = askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: { count: 6, reasonLabel: 'Too small' } });
    expect(multi.sentence).toBe('1 of 6 need you: too small. Fix this one, then Ask offers the rest.');
    expect(multi.showThumbnailStrip).toBe(true);
    expect(multi.steps).toEqual([]);
    // Every row label reads as the reason after the colon, adjective or noun phrase alike.
    expect(askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: { count: 4, reasonLabel: 'Text over product' } }).sentence)
      .toBe('1 of 4 need you: text over product. Fix this one, then Ask offers the rest.');

    expect(askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: { count: 1, reasonLabel: 'Too small' } }).sentence).toBe('1 selected photo');
    expect(askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: null }).sentence).toBe('1 selected photo');
    expect(askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: { count: Number.NaN, reasonLabel: 'Too small' } }).sentence).toBe('1 selected photo');
    expect(askProjectRestState({ band: baseBand, selectedCount: 1, heldGroup: { count: 6, reasonLabel: '   ' } }).sentence).toBe('1 selected photo');
    expect(askProjectRestState({ band: baseBand, selectedCount: 2, heldGroup: { count: 6, reasonLabel: 'Too small' } }).sentence).toBe('2 selected photos');
  });

  describe('Keep counts the band\'s Keep, from the same stage', () => {
    // The 42-photo board after Keep Own Size: 29 ready on the page, of which 27 may join Keep N; a spot check was changed.
    const waiting: ProjectWaiting = { label: '29 ready to keep', readyCount: 29, destination: { kind: 'review', jobId: 'run-9', section: 'ready' } };
    const board = { ...baseBand, photoCount: 42, waiting, needYou: 10, setAside: 1 };
    const keepStep = (band: CatalogueStageInputs) => askProjectRestState({ band }).steps.find(step => step.kind === 'keep-ready');
    it('names Keep 27 beside Look Through the Rest, as the band does, and says 29 ready', () => {
      const band = { ...board, lookFirst: true, run: { ready: 29, held: 10, stopping: false, measured: 29, keepable: 27 } };
      expect(catalogueStage(band).primary).toMatchObject({ kind: 'look-through', keep: { count: 27 } });
      expect(keepStep(band)).toMatchObject({ count: 27, label: 'Keep 27', jobId: 'run-9' });
      expect(askProjectRestState({ band }).sentence).toContain('29 ready');
    });
    it('offers no Keep when the band offers none: the ready ones all wait for a spot check', () => {
      const band = { ...board, run: { ready: 2, held: 10, stopping: false, measured: 2, keepable: 0 } };
      expect(catalogueStage(band).primary).toBeUndefined();
      expect(keepStep(band)).toBeUndefined();
    });
    it('names the band\'s capped count when Keep leads', () => {
      const band = { ...board, run: { ready: 29, held: 10, stopping: false, measured: 29, keepable: 27 } };
      expect(keepStep(band)).toMatchObject({ count: 27, label: 'Keep 27' });
      expect(askProjectRestState({ band }).sentence).toContain('29 ready');
    });
  });
});

describe('askProjectRestState: the need-you count is the band\'s (re-look medium 4)', () => {
  it('reads the grid\'s need-you count, not a waiting item\'s label that has not settled yet', () => {
    const band: CatalogueStageInputs = { ...baseBand, photoCount: 42, needYou: 2,
      waiting: { label: '38 ready to keep', readyCount: 38, destination: { kind: 'review', jobId: 'run', section: 'ready' } },
      secondaryWaiting: { label: '40 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } },
      run: { ready: 38, held: 2, stopping: false, measured: 38 } };
    const state = askProjectRestState({ band });
    expect(catalogueStage(band).headline).toBe('38 drafts ready · 2 need you');
    expect(state.sentence).toBe('38 ready · 2 need you');
    expect(state.steps.map(step => step.label)).toContain('Show the 2');
  });
});
