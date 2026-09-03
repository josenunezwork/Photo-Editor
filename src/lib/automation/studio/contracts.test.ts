import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CREATIVE_STUDIO_V1, canonicalCreativeStudioArtifactV1, decisionMatchesCandidateArtifactV1, digestCreativeStudioArtifactV1,
  parseBrandPolicyV1, parseCreativeDirectionV1, parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1,
  parseCreativeLayoutV1, parseDesignCritiqueV1, parseReferenceBoardV1, parseStudioDecisionV1, parseStudioReceiptV1,
  parseStudioTaskGraphV1, transitionCreativeStudioSessionV1, type CreativeStudioSessionV1,
} from './contracts';

const d = (letter: string) => letter.repeat(64);
const uniqueDigest = (index: number) => index.toString(16).padStart(64, '0');
const source = { sourceDigest: d('a'), sourceRevision: 4 } as const;
const brief = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch campaign', audience: 'Photography fans', deliverable: 'Poster', hierarchy: ['Headline'], requiredCopy: ['Studio'], constraints: ['Contrast'], acceptanceCriteria: ['Readable'] } as const;
const brand = { version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: 'Local brand rules', allowedColors: ['#112233'], allowedFontFamilies: ['Inter'], rules: ['Use contrast'] } as const;
const board = { version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: d('b'), role: 'mood', summary: 'Soft light', width: 2048, height: 2048 }] } as const;
const direction = { version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: 'Editorial', rationale: 'Clear hierarchy', hierarchy: ['Headline'], referenceDigests: [d('b')] } as const;
const layoutFrame = (role: string, x: number, y: number, width: number, height: number, textSource: string, preset: string, fit: string | null = null, shape: string | null = null) => ({ role, x, y, width, height, textSource, palette: 'neutral-light', emphasis: 'normal', preset, fit, shape });
const layout = { version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look: 'editorial-contrast', frames: [
  layoutFrame('image', 0, 0, 10_000, 10_000, 'none', 'soft-photo', 'cover'),
  layoutFrame('headline', 600, 680, 8_800, 1_600, 'brief-objective', 'editorial'),
  layoutFrame('body', 600, 2_520, 5_800, 760, 'brief-required-copy-1', 'editorial'),
  layoutFrame('treatment', 0, 0, 10_000, 10_000, 'none', 'high-contrast'),
] } as const;
const panel = layoutFrame('shape', 0, 0, 3_800, 10_000, 'none', 'bold', null, 'rectangle');
const candidate = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: d('c'), brandPolicyDigest: null, referenceBoardDigest: d('d'), source, directionDigest: d('e'), canvasWidth: 1200, canvasHeight: 1500, layout, elements: [{ role: 'headline', x: -100000, y: 100000, width: 100000, height: 100000, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial' }] } as const;
const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest: d('f'), materializationDigest: d('1'), source, previewDigest: d('0'), previewWidth: 2048, previewHeight: 2048, previewByteLength: 1048576 } as const;
const critique = { version: CREATIVE_STUDIO_V1, kind: 'design-critique', role: 'art-director', candidateDigest: d('f'), disposition: 'support', rationale: 'Strong hierarchy', evidence: ['Contrast'] } as const;
const graph = { version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: [{ task: 'draft-direction', status: 'completed', subjectDigest: d('1'), dependsOn: [] }, { task: 'render-candidate', status: 'pending', subjectDigest: d('2'), dependsOn: [d('1')] }] } as const;
const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: d('f'), materializationDigest: d('1'), previewDigest: d('0'), evidenceDigest: d('2'), rationale: 'Human chose it', accepted: true } as const;
const receipt = { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: d('c'), source, generation: 0, candidateDigest: d('f'), materializationDigest: d('1'), previewDigest: d('0'), evidenceDigest: d('2'), decisionDigest: d('3'), materializerVersion: 'creative-studio-materializer-v1', mappingVersion: 'creative-studio-materialization-mapping-v1', publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome: 'published' } as const;
const briefing = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing', briefDigest: d('c'), source, generation: 0, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null } as const;
const review = { ...briefing, phase: 'review' as const, candidateDigests: [d('f')] };
const selected = { ...review, phase: 'selected' as const, selectedCandidateDigest: d('f') };
const published = { ...selected, phase: 'published' as const, publishedReceiptDigest: d('4') };

describe('Creative Studio V1 zero-authority grammar', () => {
  it('parses and freezes each of the eleven persistable artifact types', () => {
    const parsers = [
      [parseCreativeStudioBriefV1, brief], [parseBrandPolicyV1, brand], [parseReferenceBoardV1, board],
      [parseCreativeDirectionV1, direction], [parseDesignCandidateSpecV1, candidate], [parseDesignCandidateArtifactV1, artifact],
      [parseDesignCritiqueV1, critique], [parseStudioTaskGraphV1, graph], [parseStudioDecisionV1, decision],
      [parseStudioReceiptV1, receipt], [parseCreativeStudioSessionV1, briefing],
    ] as const;
    for (const [parse, value] of parsers) expect(Object.isFrozen(parse(value))).toBe(true);
  });

  it('enforces every top-level maximum and closed candidate vocabulary', () => {
    expect(parseCreativeStudioBriefV1({ ...brief, hierarchy: Array.from({ length: 8 }, (_, i) => `H${i}`) })).not.toBeNull();
    expect(parseCreativeStudioBriefV1({ ...brief, hierarchy: Array.from({ length: 9 }, (_, i) => `H${i}`) })).toBeNull();
    const maxReferences = Array.from({ length: 24 }, (_, i) => ({ ...board.references[0], digest: uniqueDigest(i) }));
    expect(parseReferenceBoardV1({ ...board, references: maxReferences })).not.toBeNull();
    expect(parseReferenceBoardV1({ ...board, references: [...maxReferences, { ...board.references[0], digest: uniqueDigest(24) }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], role: 'run-command' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: Array.from({ length: 33 }, () => candidate.elements[0]) })).toBeNull();
    expect(parseDesignCandidateArtifactV1({ ...artifact, previewByteLength: 1048577 })).toBeNull();
    expect(parseDesignCandidateArtifactV1({ ...artifact, materializationDigest: 'legacy-plan' })).toBeNull();
    expect(parseStudioDecisionV1({ ...decision, evidenceDigest: null })).toBeNull();
    const rejected = { ...decision, accepted: false };
    expect(parseStudioDecisionV1(rejected)).not.toBeNull();
    expect(decisionMatchesCandidateArtifactV1(rejected, artifact)).toBe(true);
    expect(decisionMatchesCandidateArtifactV1(rejected, { ...artifact, materializationDigest: d('9') })).toBe(false);
    expect(parseStudioReceiptV1({ ...receipt, publicationKind: 'replace-source-document' })).toBeNull();
    expect(parseStudioReceiptV1({ ...receipt, revision: 2 })).toBeNull();
    expect(parseStudioReceiptV1({ ...receipt, materializerVersion: 'unreviewed' })).toBeNull();
    expect(parseStudioReceiptV1({ ...receipt, mappingVersion: 'unreviewed' })).toBeNull();
  });

  it('rejects accessors, prototypes, symbols, sparse arrays and unknown authority-shaped fields', () => {
    const getter = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of Object.entries(brief)) Object.defineProperty(getter, key, { value, enumerable: true, configurable: true });
    Object.defineProperty(getter, 'objective', { get: () => 'escaped', enumerable: true });
    expect(parseCreativeStudioBriefV1(getter)).toBeNull();
    expect(parseCreativeStudioBriefV1(Object.assign(Object.create({ inherited: true }), brief))).toBeNull();
    expect(parseCreativeStudioBriefV1({ ...brief, path: '/tmp/image.png' })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, command: 'editor.file.save' })).toBeNull();
    const sparse = ['Headline']; delete sparse[0];
    expect(parseCreativeStudioBriefV1({ ...brief, hierarchy: sparse })).toBeNull();
    const symbolic = { ...brief, [Symbol('capability')]: true };
    expect(parseCreativeStudioBriefV1(symbolic)).toBeNull();
  });

  it('admits a bounded, quantized, coherent authored layout and refuses everything else whole', () => {
    expect(Object.isFrozen(parseCreativeLayoutV1(layout))).toBe(true);
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], panel, ...layout.frames.slice(1)] })).not.toBeNull();
    // Out of bounds and non-containment are refused, never clamped.
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], x: 10_010 }, ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], x: 2_000, width: 9_000 }, ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], y: -10 }, ...layout.frames.slice(2)] })).toBeNull();
    // Degenerate and unquantized geometry.
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], width: 0 }, ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], x: 605 }, ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], height: 1_605 }, ...layout.frames.slice(2)] })).toBeNull();
    // Cardinality, role coherence and canonical order.
    expect(parseCreativeLayoutV1({ ...layout, frames: layout.frames.slice(1) })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[1], layout.frames[0], ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [...layout.frames, layout.frames[3]] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], layout.frames[1], layout.frames[1], layout.frames[2], layout.frames[3]] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [{ ...layout.frames[0], fit: null }, ...layout.frames.slice(1)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], fit: 'cover' }, ...layout.frames.slice(2)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...panel, shape: null }, ...layout.frames.slice(1)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [...layout.frames.slice(0, 3), { ...layout.frames[3], height: 9_000 }] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [layout.frames[0], { ...layout.frames[1], textSource: 'none' }, ...layout.frames.slice(2)] })).toBeNull();
    // Closed vocabularies and authority-shaped extras.
    expect(parseCreativeLayoutV1({ ...layout, look: 'cinematic' })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [{ ...layout.frames[0], role: 'run-command' }, ...layout.frames.slice(1)] })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, layerId: 'layer-1' })).toBeNull();
    expect(parseCreativeLayoutV1({ ...layout, frames: [{ ...layout.frames[0], command: 'editor.file.save' }, ...layout.frames.slice(1)] })).toBeNull();
    expect(parseCreativeLayoutV1(Object.assign(Object.create({ inherited: true }), layout))).toBeNull();
    // A malformed layout takes the whole candidate specification down with it.
    expect(parseDesignCandidateSpecV1({ ...candidate, layout: { ...layout, look: 'cinematic' } })).toBeNull();
  });

  it('has canonical artifact strings and domain-separated pinned digests', async () => {
    expect(canonicalCreativeStudioArtifactV1(brief)).toBe('{"acceptanceCriteria":["Readable"],"audience":"Photography fans","constraints":["Contrast"],"deliverable":"Poster","hierarchy":["Headline"],"kind":"creative-studio-brief","objective":"Launch campaign","requiredCopy":["Studio"],"version":"creative-studio-v1"}');
    expect(canonicalCreativeStudioArtifactV1(candidate)).toContain('"brandPolicyDigest":null');
    await expect(digestCreativeStudioArtifactV1(brief)).resolves.toBe('ecb392b3a5df05ccc753ecaf2ce38f46e77246efff8c80163dada4f554db132c');
    // Re-pinned by CS4a: the candidate specification now carries its authored
    // layout, which is a closed grammar version bump, not a value drift.
    await expect(digestCreativeStudioArtifactV1(candidate)).resolves.toBe('aa785d03ef9c02ddd4304bc9fc37b789316a3c4f552c318c79c831aa6396f758');
    await expect(digestCreativeStudioArtifactV1(layout)).resolves.toBe('41d0aeb49017d94924a94221bc7a630a35ffc018909b94f88cee73618dbab744');
    await expect(digestCreativeStudioArtifactV1(review)).resolves.toBe('47a856557d3c4a0fd8bfdfaed661773701faa4c1a0fd2a21310671f9442dcd65');
  });

  /*
   * `readDenseDataArray` deliberately admits a null-prototype dense array — the
   * Studio producers hand those out as a prototype-pollution defence — so every
   * array consumer in this file reads through `Array.prototype.X.call`. The
   * publication branch of `transitionCreativeStudioSessionV1` used bare
   * `candidates.every(...)` / `candidates.includes(...)` on the caller's own
   * update array, which `safeSessionUpdate` validates but does not copy. A
   * null-prototype array therefore threw `TypeError: candidates.every is not a
   * function` instead of deciding, which is the opposite of fail-closed: a
   * parser that throws refuses nothing, it just moves the failure to whichever
   * caller forgot a try/catch.
   */
  it('decides rather than throwing for a null-prototype dense candidateDigests update', async () => {
    const nullProto = <T>(values: readonly T[]): readonly T[] => Object.setPrototypeOf(values.slice(), null) as readonly T[];
    const receiptDigest = await digestCreativeStudioArtifactV1(receipt);
    const update = { publishedReceiptDigest: receiptDigest, publicationReceipt: receipt };

    // Admitted, and normalized on the way out — the result is an ordinary frozen array.
    const published = await transitionCreativeStudioSessionV1(selected, 'published', { ...update, candidateDigests: nullProto([d('f')]) });
    expect(published?.phase).toBe('published');
    expect(Object.getPrototypeOf(published!.candidateDigests)).toBe(Array.prototype);
    expect(Object.isFrozen(published!.candidateDigests)).toBe(true);

    // Refused, by returning null rather than by throwing: the candidate-set
    // equality and membership checks still run through the same array.
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { ...update, candidateDigests: nullProto([d('0')]) })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { ...update, candidateDigests: nullProto([d('f'), d('0')]) })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { ...update, candidateDigests: nullProto([]) })).resolves.toBeNull();
  });

  it('has the full forward-only session adjacency and protects omitted versus null updates', async () => {
    const valid: ReadonlyArray<readonly [CreativeStudioSessionV1, Parameters<typeof transitionCreativeStudioSessionV1>[1], object]> = [
      [briefing, 'directions', {}], [review, 'rendering', {}], [review, 'selected', { selectedCandidateDigest: d('f') }],
      [selected, 'cancelled', { selectedCandidateDigest: null }], [selected, 'failed', { selectedCandidateDigest: null }],
    ];
    for (const [from, to, update] of valid) await expect(transitionCreativeStudioSessionV1(from, to, update)).resolves.not.toBeNull();
    for (const terminal of [published, { ...briefing, phase: 'cancelled' as const }, { ...briefing, phase: 'failed' as const }]) {
      for (const phase of ['briefing', 'directions', 'rendering', 'review', 'selected', 'published', 'cancelled', 'failed'] as const) await expect(transitionCreativeStudioSessionV1(terminal, phase, {})).resolves.toBeNull();
    }
    const receiptDigest = await digestCreativeStudioArtifactV1(receipt);
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: d('4') })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: receiptDigest, publicationReceipt: receipt })).resolves.not.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: d('4'), publicationReceipt: receipt })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: receiptDigest, publicationReceipt: { ...receipt, generation: 1 } })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: receiptDigest, publicationReceipt: { ...receipt, source: { ...source, sourceRevision: 5 } } })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { publishedReceiptDigest: receiptDigest, publicationReceipt: { ...receipt, candidateDigest: d('9') } })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { selectedCandidateDigest: d('0'), publishedReceiptDigest: receiptDigest, publicationReceipt: receipt })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(selected, 'published', { candidateDigests: [d('0')], publishedReceiptDigest: receiptDigest, publicationReceipt: receipt })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(review, 'selected', {})).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(review, 'selected', { selectedCandidateDigest: null })).resolves.toBeNull();
    await expect(transitionCreativeStudioSessionV1(review, 'selected', Object.create({ selectedCandidateDigest: d('f') }))).resolves.toBeNull();
    const directions = { ...briefing, phase: 'directions' as const };
    const rendering = { ...briefing, phase: 'rendering' as const };
    const cancelled = { ...briefing, phase: 'cancelled' as const };
    const failed = { ...briefing, phase: 'failed' as const };
    const states: ReadonlyArray<CreativeStudioSessionV1> = [briefing, directions, rendering, review, selected, published, cancelled, failed];
    const permitted: Readonly<Record<CreativeStudioSessionV1['phase'], readonly CreativeStudioSessionV1['phase'][]>> = {
      briefing: ['directions', 'cancelled', 'failed'], directions: ['rendering', 'cancelled', 'failed'], rendering: ['review', 'cancelled', 'failed'], review: ['rendering', 'selected', 'cancelled', 'failed'], selected: ['published', 'cancelled', 'failed'], published: [], cancelled: [], failed: [],
    };
    for (const state of states) for (const next of Object.keys(permitted) as CreativeStudioSessionV1['phase'][]) {
      const update = next === 'review' ? { candidateDigests: [d('f')] } : next === 'selected' ? { selectedCandidateDigest: d('f') } : next === 'published' ? { publishedReceiptDigest: receiptDigest, publicationReceipt: receipt } : (next === 'cancelled' || next === 'failed') ? { selectedCandidateDigest: null, publishedReceiptDigest: null } : {};
      const result = await transitionCreativeStudioSessionV1(state, next, update);
      expect(Boolean(result)).toBe(permitted[state.phase].includes(next));
    }
  });

  it('declares the pre-release cutover: only V1 closed records are accepted', () => {
    expect(parseDesignCandidateSpecV1({ ...candidate, version: 'creative-studio-v0' })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ name: 'x', value: 'y' }] })).toBeNull();
    expect(() => canonicalCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-publication-activation' })).toThrow('Invalid Creative Studio V1 artifact.');
  });

  it('keeps the Studio source import graph narrow and excludes the core barrel and IndexedDB', () => {
    const sourceText = readFileSync(fileURLToPath(new URL('./contracts.ts', import.meta.url)), 'utf8');
    expect(sourceText).toContain("from '@/lib/automation/core/exactData'");
    expect(sourceText).toContain("from '@/lib/automation/core/canonicalJson'");
    expect(sourceText).toContain("from '@/lib/automation/core/digest'");
    expect(sourceText).toContain("from '@/lib/automation/core/budgets'");
    expect(sourceText).not.toMatch(/from ['"]@\/lib\/automation\/core['"]/u);
    expect(sourceText).not.toContain('@/lib/automation/core/idb');
  });
});
