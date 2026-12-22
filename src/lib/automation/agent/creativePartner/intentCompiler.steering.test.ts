import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { createCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { creativeAssignmentAttemptFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStagePortsV1 } from './assignmentPorts';
import { CREATIVE_ASSIGNMENT_VOCABULARY_V1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';

type RenderRequest = Parameters<CreativeAssignmentStagePortsV1['render']>[0];
const field = (operations: readonly object[], name: string): number => {
  for (const operation of operations) if (name in operation) return (operation as Record<string, number>)[name]!;
  return 0;
};
const TEXTURED = analysePhotoStatistics(new Uint8Array(Array.from({ length: 400 }, (_, i) => {
  const v = 40 + (i * 37) % 170;
  return [v, v - 8, v - 16, 255];
}).flat()));

/** One Ask conversation through the real coordinator, with instant native stages. */
function conversation(photoStatistics: ReturnType<typeof analysePhotoStatistics> = null) {
  const source = creativeAssignmentAttemptFixtureV1().source;
  let branch = 0;
  const prepared = (request: RenderRequest) => ({ code: 'draft-ready' as const, draft: request.draft,
    frame: { frameId: `frame-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
      attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const },
    evidence: [{ evidenceId: `proof-${request.attempt.attemptId}`, clauseIds: [], channel: 'mechanical' as const, kind: 'whole-photo-exact' as const,
      status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null,
      binding: { attempt: request.attempt, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest, frameId: `frame-${request.attempt.attemptId}`,
        renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const, contextManifestDigest: null } }] });
  const coordinator = createCreativeAssignmentCoordinatorV1({
    sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    coverage: {
      getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
        automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
      admit: () => ({ code: 'admitted' }), revoke: () => undefined, continue: () => ({ code: 'covered' }),
    },
    stages: {
      observe: async request => ({ code: 'observed', source: request.attempt.source }),
      interpret: async request => interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics }),
      propose: async request => {
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${++branch}`,
          parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
        return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
      },
      render: async request => prepared(request), showRetained: async request => prepared(request),
      evaluate: async request => ({ code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
      release: () => undefined, dismissPreview: () => undefined,
    },
  });
  const view = () => coordinator.client.getView();
  const say = async (text: string) => {
    const before = view().viewRevision;
    const sent = coordinator.client.dispatch({ type: 'submit', text, context: view().inputContext });
    if (sent.code !== 'accepted') throw new Error(`${text}: ${sent.code}`);
    const done = () => view().viewRevision > before && ['idle', 'awaiting-choice', 'failed'].includes(view().execution);
    if (!done()) await new Promise<void>(resolve => {
      const stop = coordinator.client.subscribe(() => { if (done()) { stop(); resolve(); } });
    });
    return view();
  };
  return { say, view, preview: (text: string) => coordinator.host.previewLocalWords!(text), operations: () => view().currentDraft?.graph.operations ?? [] };
}


describe('a comparison moves as far as the first request did', () => {
  it.each([
    [['brighten it', 'a bit brighter', 'a bit brighter'], 'exposureMilliEv', [350, 470, 590]],
    [['brighten it', 'brighter', 'brighter'], 'exposureMilliEv', [350, 700, 1050]],
    [['a bit brighter', 'a bit brighter'], 'exposureMilliEv', [120, 240]],
    [['darken it', 'a bit darker', 'darker'], 'exposureMilliEv', [-350, -470, -820]],
    [['brighten it', 'much brighter'], 'exposureMilliEv', [350, 1050]],
    [['increase brightness', 'brighter', 'a bit brighter'], 'brightnessPermille', [150, 300, 350]],
    [['make it warmer', 'warmer', 'a bit warmer'], 'temperaturePermille', [480, 960, 1000]],
    // Turning back lands between the draft and the photo first, then goes on past the photo.
    [['brighten it', 'darker', 'darker', 'darker'], 'exposureMilliEv', [350, 175, -175, -525]],
    [['brighten it', 'a bit darker', 'a bit darker', 'a bit darker', 'a bit darker'], 'exposureMilliEv', [350, 230, 110, 0, -120]],
    // Between two drafts the person turned down, each answer still halves what is left.
    [['brighten it', 'brighter', 'darker', 'brighter'], 'exposureMilliEv', [350, 700, 525, 613]],
    [['make it warmer', 'warmer', 'too far, back off'], 'temperaturePermille', [480, 960, 720]],
  ])('%j', async (words, name, expected) => {
    const ask = conversation();
    const reached: number[] = [];
    for (const text of words) { await ask.say(text); reached.push(field(ask.operations(), name)); }
    expect(reached).toEqual(expected);
  });
});

describe('a stated fault is corrected', () => {
  const SAID = ["it's", 'the photo is', 'it looks', 'it still looks'], DEGREES = ['', 'a bit ', 'too ', 'a bit too ', 'still too '];
  const draft = async (text: string, stats = TEXTURED) => { const ask = conversation(stats); await ask.say(text); return ask.operations(); };
  /** What each fault must move, and which way. */
  const FAULTS: readonly (readonly [string, string, 1 | -1])[] = [
    ['blurry', 'scalePermille', 1], ['out of focus', 'scalePermille', 1], ['soft', 'scalePermille', 1],
    ['grainy', 'denoisePermille', 1], ['noisy', 'denoisePermille', 1], ['hazy', 'amountPermille', 1], ['muddy', 'amountPermille', 1],
    ['underexposed', 'exposureMilliEv', 1], ['dark', 'exposureMilliEv', 1], ['dim', 'exposureMilliEv', 1],
    ['overexposed', 'exposureMilliEv', -1], ['blown out', 'exposureMilliEv', -1], ['bright', 'exposureMilliEv', -1],
    ['cold', 'temperaturePermille', 1], ['warm', 'temperaturePermille', -1],
  ];
  it.each(FAULTS)('%s', async (fault, name, direction) => {
    for (const stats of [null, TEXTURED]) for (const said of SAID) for (const degree of DEGREES) {
      const text = `${said} ${degree}${fault}`;
      expect(Math.sign(field(await draft(text, stats), name)), text).toBe(direction);
    }
    expect(Math.sign(field(await draft(`too ${fault}`), name))).toBe(direction);
  });

  it('never adds more of any quality the photo is said to have', async () => {
    let checked = 0;
    for (const [word, [property]] of Object.entries(CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives)) {
      // These two table entries already hold the correction: "unsharp" sharpens and "dull" adds pop.
      if (word.includes('-') || word === 'unsharp' || word === 'dull') continue;
      const wished = await draft(`make it ${word}`, null);
      for (const degree of ['', 'a bit ', 'too ']) {
        const stated = await draft(`it's ${degree}${word}`, null);
        for (const operation of wished) for (const [name, value] of Object.entries(operation)) {
          // Sharpening's radius and threshold shape it; they are not amounts of the quality.
          if (typeof value !== 'number' || value === 0 || /^(?:stdDevMilliPixels|radiusPixels|thresholdPermille)$/u.test(name) && operation.kind !== 'gaussian-blur') continue;
          const same = stated.find(item => item.kind === operation.kind) as Record<string, unknown> | undefined;
          expect(Math.sign(Number(same?.[name] ?? 0)) === Math.sign(value), `it's ${degree}${word} (${property}): ${name}`).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('a wish or a command keeps its own direction', async () => {
    for (const [text, name, direction] of [
      ['blur it', 'stdDevMilliPixels', 1], ['make it blurry', 'stdDevMilliPixels', 1], ['add grain', 'grainPermille', 1], ['make it look grainy', 'grainPermille', 1],
      ['make it dark', 'exposureMilliEv', -1], ['I want it dark', 'exposureMilliEv', -1], ['a bit darker', 'exposureMilliEv', -1], ['a bit dark', 'exposureMilliEv', -1],
      ['underexpose it', 'exposureMilliEv', -1], ['make it soft and warm', 'temperaturePermille', 1],
    ] as const) expect(Math.sign(field(await draft(text, null), name)), text).toBe(direction);
  });

  it.each(["it's sharp", "it's cool", 'it looks cinematic'])('asks about "%s", which may be praise', async text => {
    const ask = conversation(TEXTURED);
    const view = await ask.say(text);
    expect(ask.operations()).toEqual([]);
    expect(view.reply?.text).toMatch(/^Not sure what to change/u);
  });

  it('does not promise lost focus back', async () => {
    expect((await conversation(TEXTURED).say("it's blurry")).reply?.text).toBe('Sharper, +90%. Sharpening helps a little, but it cannot bring back lost focus.');
  });

  it('corrects two faults said together', async () => {
    const operations = await draft("it's dark and blurry");
    expect(field(operations, 'exposureMilliEv')).toBeGreaterThan(0);
    expect(field(operations, 'scalePermille')).toBeGreaterThan(0);
  });

  it('takes down blur or grain Ask added before it repairs the photo', async () => {
    for (const [effect, complaint, name] of [['blur it', "it's too blurry", 'stdDevMilliPixels'], ['add grain', "it's grainy", 'grainPermille']] as const) {
      const ask = conversation();
      await ask.say(effect);
      const added = field(ask.operations(), name);
      await ask.say(complaint);
      expect(field(ask.operations(), name)).toBeLessThan(added);
      expect(ask.operations()).toHaveLength(1);
    }
  });
});

describe('undoing one named change, or all of them', () => {
  const kinds = (ask: ReturnType<typeof conversation>) => ask.operations().filter(operation => Object.entries(operation)
    .some(([, value]) => typeof value === 'number' && value !== 0)).map(operation => operation.kind).sort();
  it.each([
    [['brighten it', 'make it warmer'], 'undo the warmth', ['exposure']],
    [['make it warmer', 'brighten it'], 'undo the warmth', ['exposure']],
    [['brighten it and make it warmer'], 'undo the warmth', ['exposure']],
    [['brighten it', 'make it warmer'], 'undo the brightness', ['temperature']],
    [['brighten it', 'make it warmer'], 'remove the warmth', ['exposure']],
    [['add grain', 'brighten it'], 'take off the grain', ['exposure']],
    [['make it warmer', 'brighten it'], 'undo the warm look', ['exposure']],
    [['make it warmer', 'brighten it', 'add grain'], 'undo everything', []],
    [['make it warmer', 'brighten it'], 'undo both', []],
  ])('%j, then "%s"', async (first, words, left) => {
    const ask = conversation(null);
    for (const text of first) await ask.say(text);
    await ask.say(words);
    expect(kinds(ask)).toEqual(left);
  });

  it('names what it undid, and "undo that" brings it back', async () => {
    const ask = conversation(TEXTURED);
    await ask.say('brighten it');
    const bright = field(ask.operations(), 'exposureMilliEv');
    await ask.say('make it warmer');
    const warm = field(ask.operations(), 'temperaturePermille');
    expect((await ask.say('undo the warmth')).reply?.text).toBe('Undid the warming.');
    expect(field(ask.operations(), 'temperaturePermille')).toBe(0);
    expect(field(ask.operations(), 'exposureMilliEv')).toBe(bright);
    await ask.say('undo that');
    expect(field(ask.operations(), 'temperaturePermille')).toBe(warm);
  });

  it.each(['remove the background', 'remove the shadow', 'remove the logo', 'remove the glare', 'remove the yellow', 'undo the contrast'])(
    'leaves the draft alone for "%s", which names nothing in it', async words => {
      const ask = conversation();
      for (const text of ['brighten it', 'make it warmer']) await ask.say(text);
      const before = ask.operations();
      await ask.say(words);
      // "Remove the glare" adds its own highlight draft; what was there stays exactly as it was.
      expect(ask.operations()).toEqual(expect.arrayContaining([...before]));
    });

  it('"undo both" asks when the draft holds three changes', async () => {
    const ask = conversation();
    for (const text of ['brighten it', 'make it warmer', 'add grain', 'undo both']) await ask.say(text);
    expect(kinds(ask)).toEqual(['exposure', 'film-grain', 'temperature']);
  });
});

describe('reading words without running them', () => {
  it.each([
    [['brighten it', 'make it warmer'], 'undo that'],
    [['brighten it and make it warmer'], 'undo that'],
    [['brighten it and lift the shadows'], 'undo the shadows'],
  ])('%j, then "%s": the reading is what sending leaves, and changes nothing', async (first, words) => {
    const ask = conversation(TEXTURED);
    for (const text of first) await ask.say(text);
    const before = ask.view();
    const read = ask.preview(words);
    expect(ask.view()).toBe(before);
    await ask.say(words);
    expect(read?.operations).toEqual(ask.operations());
  });

  it('reads nothing without an open draft', () => {
    expect(conversation().preview('undo that')).toBeNull();
  });

  it('offers no strength for a change taken back by name, and offers it again once that is undone', async () => {
    const ask = conversation(TEXTURED);
    await ask.say('brighten it and lift the shadows');
    expect(ask.view().strength).not.toBeNull();
    await ask.say('undo the shadows');
    expect(ask.view().strength).toBeNull();
    await ask.say('undo that');
    expect(ask.view().strength).not.toBeNull();
  });

  it.each([[[]], [['make it warmer']]])('after %j, "remove the grain" asks for less noise and keeps its strength', async first => {
    const ask = conversation(TEXTURED);
    for (const text of first) await ask.say(text);
    await ask.say('remove the grain');
    expect(ask.operations().map(operation => operation.kind)).toContain('denoise');
    expect(ask.view().strength).not.toBeNull();
  });

  it('leaves a draft usable after a change is taken back by name', async () => {
    const ask = conversation(TEXTURED);
    await ask.say('brighten it and lift the shadows');
    const { keep } = ask.view().actions, { presentation } = ask.view();
    await ask.say('undo the shadows');
    expect(ask.view()).toMatchObject({ presentation, actions: { keep } });
    await ask.say('warmer');
    expect(ask.view().strength).not.toBeNull();
    expect(ask.operations().map(operation => operation.kind)).toContain('temperature');
  });
});
