import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { describe, expect, it } from 'vitest';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { ASK_JOB_LIST_COPY } from './askJobListCopy';
import { ASK_REFINE_ROW_COPY } from './askRefineRowCopy';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import {
  ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_ENGINE_STARTERS, ASK_IMAGE_ROUTE_BLOCKED_COPY, ASK_IMAGE_STARTERS, ASK_MORE_MOODS,
  ASK_REFUSAL_COPY, ASK_STARTERS, ASK_SUBJECT_STARTERS, askCanvasStatusLine, askStageCopy,
} from './askCopy';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';

describe('Ask first-run copy policy', () => {
  it('keeps each starter short, distinct and unable to exceed the brief limit', () => {
    expect(new Set(ASK_STARTERS.map(starter => starter.id)).size).toBe(ASK_STARTERS.length);
    expect(new Set(ASK_STARTERS.map(starter => starter.label)).size).toBe(ASK_STARTERS.length);
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      expect(starter.label.length).toBeLessThanOrEqual(20);
      expect(starter.text.trim().length).toBeGreaterThan(0);
      expect(starter.text.length).toBeLessThan(200);
    }
  });

  it('keeps the engine and image-service starters short and distinct from each other and the on-device ones', () => {
    const all = [...ASK_STARTERS, ...ASK_SUBJECT_STARTERS, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS];
    expect(new Set(all.map(starter => starter.id)).size).toBe(all.length);
    expect(new Set(all.map(starter => starter.label)).size).toBe(all.length);
    for (const starter of [...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS]) {
      expect(starter.label.length).toBeLessThanOrEqual(20);
      expect(starter.text.trim().length).toBeGreaterThan(0);
      expect(starter.text.length).toBeLessThan(200);
    }
    // An image starter leaves the cursor where the person finishes the sentence.
    for (const starter of ASK_IMAGE_STARTERS) expect(starter.text.endsWith(' ')).toBe(true);
    expect(ASK_IMAGE_STARTERS.map(starter => starter.label)).toEqual(['Remove…']);
    // Scene staging is shelved: no starter may advertise it.
    expect(JSON.stringify([...ASK_IMAGE_STARTERS, ...Object.values(ASK_IMAGE_ROUTE_BLOCKED_COPY)])).not.toMatch(/scene/i);
  });

  it('offers only on-device starters the on-device interpreter fully serves', () => {
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      const result = interpretCreativeAssignmentLocallyV1({ attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), originalText: starter.text, clauses: [] },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null }, currentDraft: null, scope: { kind: 'whole-photo' }, text: starter.text, photoStatistics: analysePhotoStatistics(new Uint8Array([40, 40, 40, 255])) });
      expect(result.code, starter.text).toBe('interpreted');
      if (result.code !== 'interpreted') continue;
      expect(result.graph.operations.length, starter.text).toBeGreaterThan(0);
      expect(result.brief.clauses.every(clause => clause.support === 'executable'), starter.text).toBe(true);
    }
    // The engine's starters are a separate list and share no id with them.
    expect(ASK_ENGINE_STARTERS.some(starter => ASK_STARTERS.some(quick => quick.id === starter.id))).toBe(false);
  });
});

it('offers subject starter wording understood locally, without provider interpretation', () => {
  for (const starter of ASK_SUBJECT_STARTERS) {
    expect(readSubjectBackgroundRequest(starter.text, 'local')).not.toBeNull();
    expect(readSubjectBackgroundRequest(starter.text, 'model')).toBeNull();
  }
});

it('describes draft resolution without claiming the edit was verified', () => {
  const view = { publication: 'none', sourceStatus: 'current', source: creativeAssignmentAttemptFixtureV1().source,
    execution: 'idle', presentation: 'exact-draft', successor: null } as Parameters<typeof askStageCopy>[0];
  expect(askStageCopy(view)).not.toMatch(/check/iu);
  expect(ASK_ANNOUNCEMENT_COPY['draft-ready']).not.toMatch(/check/iu);
});

it('asks what a first request means without calling it a revision, and keeps "revise" for a draft on the photo', async () => {
  const words = 'make the mailbox navy blue';
  expect(ASK_COPY.clarification(words)).toContain(`“${words}”`);
  expect(ASK_COPY.clarification(words)).not.toMatch(/\brevis/iu);
  expect(ASK_COPY.clarification(words, true)).toMatch(/\brevise\b/iu);
  const firstRequest = creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification',
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: words, clauses: [] } });
  expect(askCanvasStatusLine(firstRequest, true)).toBe(ASK_COPY.clarification(words));
  const drafted = await creativeAssignmentCheckedViewFixtureV1();
  const onDraft = { ...drafted, refusal: 'needs-clarification' as const, brief: { ...drafted.brief!, originalText: words, clauses: [] } };
  expect(askCanvasStatusLine(onDraft, true)).toBe(ASK_COPY.clarification(words, true));
});

describe('the cannot-do reply', () => {
  it('says in one sentence what Ask cannot do, never quotes the request, and names one way to turn the engine on', () => {
    const reply = ASK_COPY.enginePromptForRequest('remove the leaf');
    expect(reply).not.toContain('remove the leaf');
    expect(reply).not.toMatch(/[“”"]/u);
    expect(reply.startsWith('I can’t make this change on this device.')).toBe(true);
    expect(ASK_COPY.connectEngine).toBe('Turn On Image Engine…');
    expect(ASK_COPY.connectEngine).not.toMatch(/\(/u);
  });
});

describe('refusal and recovery copy', () => {
  it('says what happened and names only a step available in that state', () => {
    expect(ASK_REFUSAL_COPY['invalid-input']).toBe('I couldn’t read that request. Edit your words and send again.');
    expect(ASK_REFUSAL_COPY['stale-attempt']).toBe('The photo changed while I was working. Send your request again.');
    expect(ASK_REFUSAL_COPY['stale-frame']).toBe('This draft is out of date. Discard it and send your request again.');
    // Continue From This Photo is hidden when sourceStatus is unchanged and disabled whenever publication is uncertain,
    // so the uncertain-Keep sentence ends after what happened rather than naming an unavailable control.
    expect(ASK_COPY.recovery).toBe('I couldn’t confirm the last Keep.');
    expect(ASK_REFUSAL_COPY['recovery-required']).toBe(ASK_COPY.recovery);
    expect(ASK_ANNOUNCEMENT_COPY['recovery-required']).toBe(ASK_COPY.recovery);
    expect(ASK_COPY.recovery).not.toContain(ASK_COPY.reconcile);
    for (const line of [ASK_REFUSAL_COPY['invalid-input'], ASK_REFUSAL_COPY['stale-attempt'], ASK_REFUSAL_COPY['stale-frame'], ASK_COPY.recovery]) {
      expect(line).not.toMatch(/\breview\b/iu);
    }
    const uncertain = creativeAssignmentViewFixtureV1({ publication: 'uncertain' });
    expect(askStageCopy(uncertain)).toBe(ASK_COPY.recovery);
  });
});

describe('one voice across Ask replies', () => {
  it('speaks as contracted "I" and says "on this device" instead of "quick edits" or "on-device edits"', () => {
    expect(ASK_COPY.extendUnavailable).toBe('I couldn’t extend this photo on this device. Canvas Size can enlarge it by hand.');
    expect(ASK_COPY.partsQuestion(['warmer', 'grain'], ['Warmer', 'Grain'])).toContain('I can make them on this device as Warmer and Grain.');
    expect(ASK_COPY.partsQuestion(['warmer', 'balloon'], ['Warmer'])).toContain('I can make Warmer on this device; say the rest in a few words.');
    for (const key of ['unsupported', 'mask-hides-photo', 'turn-hides-backdrop', 'provider-unavailable'] as const) {
      expect(ASK_REFUSAL_COPY[key], key).not.toMatch(/\bAsk\b/u);
      expect(ASK_REFUSAL_COPY[key], key).toMatch(/\bI\b/u);
      expect(ASK_REFUSAL_COPY[key], key).not.toMatch(/\b(?:cannot|could not)\b/u);
    }
    expect(ASK_REFUSAL_COPY.unsupported).toMatch(/^I can’t /u);
    expect(ASK_REFUSAL_COPY['turn-hides-backdrop']).toMatch(/^I can’t /u);
  });
});

describe('paid wording across Ask surfaces', () => {
  it('uses one Paid badge constant, one honest tooltip, one blocked-route vocabulary, and limit wording on follow-ups', () => {
    expect([
      ASK_COPY.paidBadge,
      ASK_JOB_LIST_COPY.paid,
      ASK_AREA_COPY.menuPaid,
      ASK_REFINE_ROW_COPY.paidBadge,
    ]).toEqual(['Paid', 'Paid', 'Paid', 'Paid']);

    expect([
      ASK_COPY.starterUsesPaid,
      ASK_COPY.starterMayUsePaid,
      ASK_JOB_LIST_COPY.usesPaid,
      ASK_AREA_COPY.menuPaidTooltip,
      ASK_REFINE_ROW_COPY.paidTitle,
    ]).toEqual([
      'May use paid image generation',
      'May use paid image generation',
      'May use paid image generation',
      'May use paid image generation',
      'May use paid image generation',
    ]);

    expect(ASK_IMAGE_ROUTE_BLOCKED_COPY['consent-off']).toBe('Remove uses paid image generation. Turn it on in Preferences.');
    expect(ASK_IMAGE_ROUTE_BLOCKED_COPY['consent-declined']).toBe('Remove uses paid image generation, which your last request turned off. Type a request to allow it again.');
    expect(ASK_IMAGE_ROUTE_BLOCKED_COPY['service-unavailable']).toBe('Paid image generation isn’t set up on this engine, so Remove isn’t offered.');
    expect(ASK_IMAGE_ROUTE_BLOCKED_COPY['provider-error']).toBe('Paid image generation is refusing requests, so Remove isn’t offered.');
    expect(ASK_IMAGE_ROUTE_BLOCKED_COPY['no-headroom']).toBe('Your image limit is too low for Remove. Raise it when you send a request.');
    for (const line of Object.values(ASK_IMAGE_ROUTE_BLOCKED_COPY)) {
      if (line === null) continue;
      expect(line).not.toMatch(/\bimage service\b|\bimage allowance\b|\bis not\b/iu);
      expect(line).not.toContain("'");
    }

    expect(GENERAL_IMAGE_FOLLOWUP_COPY.cost('$0.70', '$0.30')).toBe('Model limit · $0.70 left · Image limit · $0.30 left');
    expect(GENERAL_IMAGE_FOLLOWUP_COPY.cost('$0.70', '$0.30')).not.toMatch(/\bbudget\b/iu);

    const askExperienceSource = readFileSync(
      join(process.cwd(), 'src/ui/automation/agentRun/creative/partner/AskExperience.tsx'),
      'utf8',
    );
    expect(askExperienceSource).toContain('{ASK_COPY.paidBadge}');
    expect(askExperienceSource).not.toContain('data-ask-starter-paid="true" className="ml-1.5 rounded-full bg-panel-raised px-1.5 text-[11px] leading-4 text-secondary">Paid<');
  });
});
