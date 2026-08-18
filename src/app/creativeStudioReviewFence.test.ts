/*
 * The fence the Creative Studio review preconditions actually rest on.
 *
 * ## The finding this file answers
 *
 * `markCreativeStudioPreviewPresentedV1` and
 * `markCreativeStudioEvidencePresentedV1` are **caller-attested**. The first
 * takes a plain `{ currentSrc, naturalWidth, naturalHeight }` and the second a
 * bare evidence digest, and each is compared only against values the controller
 * already holds. A holder of the review handle can therefore satisfy both gates
 * without ever rendering an `<img>` or expanding the verification panel.
 *
 * ## Why there is no stronger runtime check, honestly
 *
 * Inside one JavaScript realm, no attestation of "a person saw this" is
 * unforgeable. Every candidate check is satisfiable by the same caller that
 * already holds the handle:
 *
 * - Taking the real `HTMLImageElement` instead of three numbers raises forgery
 *   from "type three values" to "construct an image, point it at the blob URL
 *   the module minted, await load" — four lines — while putting a live DOM node
 *   onto an action surface a Proxy gateway forwards. That trades a real (if
 *   small) boundary cost for a negligible increase in forgery cost.
 * - `checkVisibility()` / `getBoundingClientRect()` would additionally demand a
 *   laid-out, on-screen element. Still forgeable by actually rendering one, and
 *   it would refuse honest reviewers whose preview is momentarily scrolled out
 *   of view — retiring their whole review. That is a user-visible regression
 *   bought with no authority gain.
 *
 * So the strengthening here is deliberately NOT a new runtime check. It is an
 * executable pin of the containment the preconditions genuinely rely on: these
 * actions exist only on `CanvasActions`, which the human canvas host registers,
 * and are absent from `AutomationCanvasActions` and from every UI-neutral
 * automation module. That fence was real but untested — a single `extends` or a
 * new manifest row could have removed it silently. It cannot now.
 *
 * What this does NOT claim: that a human looked at a preview. Nothing in a
 * browser can prove that. It claims only that no automation surface can reach
 * the gates at all, so the caller doing the attesting is always the human UI.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Every human-only Creative Studio action on `CanvasActions`. */
const HUMAN_ONLY_STUDIO_ACTIONS = [
  'createCreativeStudioReview',
  'markCreativeStudioPreviewPresented',
  'markCreativeStudioEvidencePresented',
  'approveCreativeStudioReview',
  'publishCreativeStudioSelection',
  'releaseCreativeStudioReview',
] as const;

type HumanOnlyStudioAction = (typeof HUMAN_ONLY_STUDIO_ACTIONS)[number];

/** Compile-time half of the fence: the list above must stay a real subset of `CanvasActions`. */
const declaredOnCanvasActions: readonly Extract<keyof CanvasActions, HumanOnlyStudioAction>[] = HUMAN_ONLY_STUDIO_ACTIONS;
/**
 * …and none of them may appear on the automation port. If a future edit widens
 * `AutomationCanvasActions` — directly or through the `AutomationPhotoActionPort`
 * mapped type — this assignment stops compiling before any test runs.
 */
const automationPortExcludesStudioActions: [Extract<keyof AutomationCanvasActions, HumanOnlyStudioAction>] extends [never] ? true : false = true;

function filesUnder(directory: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry)) found.push(path);
    }
  };
  walk(directory);
  return found;
}

describe('Creative Studio review fence', () => {
  it('keeps every human-only review action off the automation port and out of UI-neutral code', () => {
    expect(declaredOnCanvasActions).toEqual(HUMAN_ONLY_STUDIO_ACTIONS);
    expect(automationPortExcludesStudioActions).toBe(true);

    const src = resolve(import.meta.dirname, '..');
    // `src/lib` is UI-neutral by contract (AGENTS.md) and `src/ui/automation`
    // presents automation. Neither may so much as name a gate the human review
    // depends on; the canvas host and the Studio workspace are the only callers.
    const offenders: string[] = [];
    for (const file of [...filesUnder(resolve(src, 'lib')), ...filesUnder(resolve(src, 'ui/automation'))]) {
      const text = readFileSync(file, 'utf8');
      for (const action of HUMAN_ONLY_STUDIO_ACTIONS) {
        if (text.includes(action)) offenders.push(`${file.replace(src, 'src')} names ${action}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('says at the declaration site that the two gates are caller-attested', () => {
    // The gates read like verification. A future refactor that drops the note
    // should fail here rather than leave the next reader — or the next
    // reviewer — believing the observation is checked against something real.
    const controller = readFileSync(resolve(import.meta.dirname, 'creativeStudioArtifactController.ts'), 'utf8');
    const preface = controller.slice(0, controller.indexOf('export function markCreativeStudioPreviewPresentedV1'));
    expect(preface.slice(-1_400)).toContain('caller-attested');
  });
});
