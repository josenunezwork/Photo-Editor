import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CREATIVE_STUDIO_V1, canonicalCreativeStudioArtifactV1, decisionMatchesCandidateArtifactV1, digestCreativeStudioArtifactV1,
  parseBrandPolicyV1, parseCreativeDirectionV1, parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1,
  parseDesignCritiqueV1, parseReferenceBoardV1, parseStudioDecisionV1, parseStudioReceiptV1,
  parseStudioTaskGraphV1, transitionCreativeStudioSessionV1, type CreativeStudioSessionV1,
} from './contracts';

const d = (letter: string) => letter.repeat(64);
const uniqueDigest = (index: number) => index.toString(16).padStart(64, '0');
const source = { sourceDigest: d('a'), sourceRevision: 4 } as const;
const brief = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch campaign', audience: 'Photography fans', deliverable: 'Poster', hierarchy: ['Headline'], requiredCopy: ['Studio'], constraints: ['Contrast'], acceptanceCriteria: ['Readable'] } as const;
const brand = { version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: 'Local brand rules', allowedColors: ['#112233'], allowedFontFamilies: ['Inter'], rules: ['Use contrast'] } as const;
const board = { version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: d('b'), role: 'mood', summary: 'Soft light', width: 2048, height: 2048 }] } as const;
const direction = { version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: 'Editorial', rationale: 'Clear hierarchy', hierarchy: ['Headline'], referenceDigests: [d('b')] } as const;
const candidate = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: d('c'), brandPolicyDigest: null, referenceBoardDigest: d('d'), source, directionDigest: d('e'), canvasWidth: 1200, canvasHeight: 1500, elements: [{ role: 'headline', x: -100000, y: 100000, width: 100000, height: 100000, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial' }] } as const;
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

  it('has canonical artifact strings and domain-separated pinned digests', async () => {
    expect(canonicalCreativeStudioArtifactV1(brief)).toBe('{"acceptanceCriteria":["Readable"],"audience":"Photography fans","constraints":["Contrast"],"deliverable":"Poster","hierarchy":["Headline"],"kind":"creative-studio-brief","objective":"Launch campaign","requiredCopy":["Studio"],"version":"creative-studio-v1"}');
    expect(canonicalCreativeStudioArtifactV1(candidate)).toContain('"brandPolicyDigest":null');
    await expect(digestCreativeStudioArtifactV1(brief)).resolves.toBe('ecb392b3a5df05ccc753ecaf2ce38f46e77246efff8c80163dada4f554db132c');
    await expect(digestCreativeStudioArtifactV1(candidate)).resolves.toBe('62092d20e4e8d0a47d9d4508d96902739c3434162c4c5d6d60c355808c4adfdb');
    await expect(digestCreativeStudioArtifactV1(review)).resolves.toBe('47a856557d3c4a0fd8bfdfaed661773701faa4c1a0fd2a21310671f9442dcd65');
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
    expect(sourceText).toContain("from '../core/exactData'");
    expect(sourceText).toContain("from '../core/canonicalJson'");
    expect(sourceText).toContain("from '../core/digest'");
    expect(sourceText).toContain("from '../core/budgets'");
    expect(sourceText).not.toMatch(/from ['"]\.\.\/core['"]/u);
    expect(sourceText).not.toContain('../core/idb');
  });
});
