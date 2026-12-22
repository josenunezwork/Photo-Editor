import { describe, expect, it } from 'vitest';
import { PROJECT_ENGINE_STEP_WORDS, PROJECT_METHODS_COPY as COPY, PROJECT_METHOD_SUBJECT_REASONS, projectMethodReasonText } from './projectMethodsCopy';
import { PROJECT_METHOD_EDIT_COPY } from './projectMethodEditCopy';
import { PROJECT_METHOD_INSPECTOR_COPY } from './projectMethodInspectorCopy';
import { isStaleProjectLookOrRunError } from '@/lib/automation/project/jobs/projectMethodStaleResult';

describe('PROJECT_METHODS_COPY percent formatting', () => {
  it('rounds floating-point noise and drops trailing .0 in fixSampleMargin', () => {
    expect(COPY.fixSampleMargin(28.999999999999996)).toBe('Use a wider margin (29%)');
    expect(COPY.fixSampleMargin(7.5)).toBe('Use a wider margin (7.5%)');
    expect(COPY.fixSampleMargin(7.000000000000001)).toBe('Use a wider margin (7%)');
    expect(COPY.fixSampleMargin(7.54)).toBe('Use a wider margin (7.5%)');
    expect(COPY.fixSampleMargin(7.55)).toBe('Use a wider margin (7.6%)');
    expect(COPY.fixSampleMargin(7.96)).toBe('Use a wider margin (8%)');
  });

  it('uses the same rounding rule across every percent interpolation in projectMethodsCopy', () => {
    expect(COPY.handName(COPY.white, 28.999999999999996, 1200, 1200)).toBe('White, 29% margin, 1200 px');
    expect(COPY.handName(COPY.white, 7.5, 1500, 1800)).toBe('White, 7.5% margin, 1500 × 1800 px');

    expect(COPY.handSummary(COPY.white, 28.999999999999996, 'keep', false, 1200, 1200)).toContain(
      'product centered with 29% margin',
    );
    expect(COPY.handSummary(COPY.lightGrey, 7.5, 'remove', false, 1200, 1200)).toContain(
      'product centered with 7.5% margin',
    );

    expect(COPY.logoWidthValue(14.000000000000002)).toBe('14% of photo width');
    expect(COPY.logoWidthValue(7.5, true)).toBe('7.5% of the short edge');

    expect(COPY.logoInsetValue(3.5000000000000004, 42)).toBe('3.5% (42 px)');
    expect(COPY.logoInsetValue(4.999999999999999, 60)).toBe('5% (60 px)');

    expect(COPY.marginValue(28.999999999999996)).toBe('29%');
    expect(COPY.marginValue(7.5)).toBe('7.5%');
  });

  it('normalizes zero, negative zero, and non-finite inputs cleanly', () => {
    expect(COPY.marginValue(0)).toBe('0%');
    expect(COPY.marginValue(-0.01)).toBe('0%');
    expect(COPY.marginValue(Number.NaN)).toBe('0%');
    expect(COPY.marginValue(Number.POSITIVE_INFINITY)).toBe('0%');
  });
});

it('keeps the missing-download sentence true after the download and where no Download button shows', () => {
  expect(COPY.sampleNeedsModel).toBe('Finding the product in this photo needs a one-time download that wasn’t on this device. Once it is downloaded, try again.');
});

describe('projectMethodReasonText refusal sentences', () => {
  const SPECIFIC_REFUSAL_CASES: readonly (readonly [string, string])[] = [
    ['logo-residual', 'Part of the corner logo remained after cleanup.'],
    ['split-subject', 'The product outline split into separate pieces.'],
    ['implausible-subject-size', 'The product outline is too small or too large to trust.'],
    ['local-object-model-unavailable', 'The on-device product finder wasn’t ready for this photo.'],
    ['local-segmenter-unavailable', 'The on-device outline helper couldn’t run on this photo.'],
    ['subject-evidence-unavailable', 'The product could not be separated from its background.'],
    ['admitted-matte-required', 'This look needed a clean product outline before changing the background.'],
    ['comparable-tone-evidence-unavailable', 'Couldn’t read this photo’s lighting reliably enough to match the look.'],
    ['reference-white-point-unavailable', 'Couldn’t read a usable white balance from the saved lighting reference.'],
    ['reference-tone-cap-exceeded', 'The lighting difference from the reference photo was too large to match safely.'],
    ['stale-source', 'This photo changed after the look was tried on it.'],
    ['invalid-margin-marks', 'The saved marks to leave out beside the product couldn’t be read.'],
  ];

  it.each(SPECIFIC_REFUSAL_CASES)('explains %s in plain English instead of the generic fallback', (token, expected) => {
    const text = projectMethodReasonText([token]);
    expect(text).toBe(expected);
    expect(text).not.toBe(COPY.checkFailed);
    expect(text).not.toContain('!');
  });

  it('passes subjectRoute and capability context through PROJECT_METHOD_INSPECTOR_COPY.failed', () => {
    expect(PROJECT_METHOD_INSPECTOR_COPY.failed(['not-separated'], { subjectRoute: 'busy-scene' }))
      .toBe(`Full-size check failed: ${PROJECT_METHOD_SUBJECT_REASONS.busy}`);
    expect(PROJECT_METHOD_INSPECTOR_COPY.failed(['capability-verdict:Hold kits'], {
      capability: {
        failedCapability: {
          capabilityId: 'hold-kits',
          name: 'Hold kits',
          outputKind: 'verdict',
          code: 'capability-verdict',
          reasonText: 'Multiple items packed in one box.',
        },
      },
    })).toBe('Full-size check failed: Multiple items packed in one box.');
  });
});

it('says Apply, not Use, when a draft made with an earlier look must be made again', () => {
  expect(COPY.keptWithEarlierLookOne).toBe('Made with an earlier version of the look. Apply the look again to keep it.');
});

it('says the editor was updated, not the look, for a stale look or run, while stored run errors keep their old wording', () => {
  expect(COPY.editorUpdatedLook).toBe('The editor was updated after this look was saved. Try it on samples again to keep using it.');
  expect(COPY.editorUpdatedRun).toBe('GIMPshop Web was updated after this run. Apply the look again.');
  expect(COPY.keepOutcome['stale-look']).toBe(COPY.editorUpdatedLook);
  // Saved run errors hold the old sentences; they must still be recognised as stale.
  expect(COPY.staleLook).toBe('This look was made with an earlier version of the editor. Try it on samples again to keep using it.');
  expect(COPY.staleRun).toBe('This run was made with an earlier version of the editor. Run the look again.');
  expect(isStaleProjectLookOrRunError(COPY.staleLook)).toBe(true);
  expect(isStaleProjectLookOrRunError(COPY.staleRun)).toBe(true);
  expect(isStaleProjectLookOrRunError(COPY.editorUpdatedLook)).toBe(false);
});

it('writes "version N" in lower case inside a sentence, and Rename says it goes on to samples', () => {
  expect(COPY.stepTurnedOffNotice('Shadow', 'White', 3)).toBe('Turned off “Shadow” in “White” (version 3).');
  expect(COPY.stepTurnedOnNotice('Shadow', 'White', 3)).toBe('Turned on “Shadow” in “White” (version 3).');
  expect(COPY.stepRemovedNotice('Shadow', 'White', 3)).toBe('Removed “Shadow” from “White” (version 3).');
  expect(COPY.stepAddedInVersion(3)).toBe('Added in version 3');
  expect(COPY.version(3)).toBe('Version 3');
  expect(COPY.renameContinue).toBe('Continue to Samples');
  expect(COPY.renameHelp).toBe('Renaming saves a new version, so the look is checked on samples first.');
  expect(COPY.chooseSamplesToRename).toBe('Try the look on these samples to save the new name.');
});

it('writes "look" in lower case inside a sentence, and the row and strip both say New for arrivals', () => {
  expect(PROJECT_ENGINE_STEP_WORDS.writing).toBe('Write the look');
  expect(PROJECT_METHOD_EDIT_COPY.editLookHelp).toBe('Change this look’s settings and try them on samples. Nothing runs or saves until you do.');
  expect(COPY.runScopeLabel).toBe('Apply to');
  expect(COPY.applyNew(5)).toBe('Apply to 5 New Photos');
});

it('drops the speaker from its failures: "Couldn’t …", never "The editor couldn’t …", which would name the editing screen', () => {
  expect(COPY.runFailed).toBe('Couldn’t apply the look. Check the photos and try again.');
  expect(COPY.editorUpdatedRun).toBe('GIMPshop Web was updated after this run. Apply the look again.');
  const walk = (value: unknown): string[] => typeof value === 'string' ? [value]
    : value && typeof value === 'object' ? Object.values(value).flatMap(walk) : [];
  for (const line of walk(COPY)) expect(line).not.toMatch(/The editor couldn’t/);
});

describe('empty saved-looks lines point at the next step', () => {
  it('names New Look, the button that fills the list, and drops "on this device"', () => {
    expect(COPY.noSaved).toBe('No saved looks yet. Choose New Look to try one on a few photos; saving it lists it here.');
    expect(COPY.noSaved).toContain(COPY.newMethod);
    expect(COPY.otherProjectsEmpty).toBe('No saved looks in your other projects yet.');
  });
});
