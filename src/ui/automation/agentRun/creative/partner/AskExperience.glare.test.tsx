// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { GLARE_HONESTY_COPY_V1 } from '@/lib/automation/agent/creativePartner/glareHonesty';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { issueSubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { clearAskMarkedArea, resetAskAreaState, setAskMarkedArea } from './area/askAreaState';

const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn() };
const DESCRIPTION = 'Recovered highlights';

/** A settled on-device draft for `text`, made by the real interpreter from an empty graph. */
async function draftView(text: string, inArea = false): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const region = creativeAssignmentRegionFixtureV1(), attempt = creativeAssignmentAttemptFixtureV1();
  const empty = { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: inArea ? [region] : [] };
  const brief = { ...checked.brief!, originalText: text, clauses: [] };
  const result = interpretCreativeAssignmentLocallyV1({ attempt, currentDraft: null,
    scope: inArea ? { kind: 'region', regionId: region.regionId } : { kind: 'whole-photo' }, text, graph: empty, brief: { ...brief, version: 'creative-assignment-v1' },
    ...(inArea ? { hasMarkedTarget: true, subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined } : {}) });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'branch-1', parentBranchId: null, intentRevision: 1, graph: result.graph });
  if (!draft) throw new Error('invalid draft');
  const displayedFrame = { ...checked.displayedFrame!, graphDigest: draft.graphDigest };
  return { ...checked, brief: { ...brief, clauses: result.brief.clauses }, currentDraft: draft, retainedDrafts: [draft], displayedFrame,
    publicationReview: { ...checked.publicationReview!, graphDigest: draft.graphDigest }, reply: { kind: 'draft', text: DESCRIPTION, parts: [] } };
}

function props(view: CreativeAssignmentViewV1, text: string, extra: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, photo, messages: [{ id: 'm1', role: 'user', text }], draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(),
    onKeep: vi.fn(), presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...extra };
}

const reply = () => document.querySelector('[data-ask-reply="true"]')?.textContent ?? '';
const engineButton = () => screen.queryByRole('button', { name: GLARE_HONESTY_COPY_V1.useEngine });

afterEach(() => { cleanup(); act(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); }); document.getElementById('canvas-workspace')?.remove(); });

describe('Ask says a glare draft only recovered the highlights and offers the engine', () => {
  it.each(['fix the glare', 'reduce glare', 'tone down the glare'])('%s: note after the reply line, and Use the engine opens the engine with the words', async text => {
    const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
    const onOpenEngine = vi.fn(), onConnectEngine = vi.fn();
    render(<AskExperience {...props(await draftView(text), text, { onOpenEngine, onConnectEngine })} />);
    expect(reply()).toBe(`${DESCRIPTION}. ${GLARE_HONESTY_COPY_V1.note}`);
    // The draft keeps its own name: the bar (and so Keep's History name) never carries the note.
    expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(DESCRIPTION);
    fireEvent.click(engineButton()!);
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith(text);
    expect(onConnectEngine).not.toHaveBeenCalled();
  });

  it('with no engine connected, the button opens the connection flow with the words', async () => {
    const onConnectEngine = vi.fn();
    render(<AskExperience {...props(await draftView('fix the glare'), 'fix the glare', { onConnectEngine })} />);
    fireEvent.click(engineButton()!);
    expect(onConnectEngine).toHaveBeenCalledExactlyOnceWith('fix the glare');
  });

  it('with no engine route at all, the note stays and no dead button is shown', async () => {
    render(<AskExperience {...props(await draftView('fix the glare'), 'fix the glare')} />);
    expect(reply()).toContain(GLARE_HONESTY_COPY_V1.note);
    expect(engineButton()).toBeNull();
  });

  it('"fix the glare here" hands off while the marked area is live, and not once the mark is gone', async () => {
    const doc = createDocument({ name: 'Photo', width: 8, height: 4 });
    act(() => useEditorStore.setState({ document: doc }));
    const mask = new Float32Array(32); mask.fill(1, 0, 12);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 8, height: 4 }, mask));
    const onOpenEngine = vi.fn();
    const view = await draftView('fix the glare here', true);
    expect(view.currentDraft!.graph.operations.map(op => op.scope.kind)).toEqual(['region']);
    const rendered = render(<AskExperience {...props(view, 'fix the glare here', { onOpenEngine })} />);
    fireEvent.click(engineButton()!);
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith('fix the glare here');
    act(() => clearAskMarkedArea());
    rendered.rerender(<AskExperience {...props(view, 'fix the glare here', { onOpenEngine })} />);
    expect(reply()).toContain(GLARE_HONESTY_COPY_V1.note);
    expect(engineButton()).toBeNull();
  });

  it.each(['recover the highlights', 'the sky is blown out'])('%s: neither the note nor the button', async text => {
    render(<AskExperience {...props(await draftView(text), text, { onOpenEngine: vi.fn(), onConnectEngine: vi.fn() })} />);
    expect(reply()).toBe(`${DESCRIPTION}.`);
    expect(engineButton()).toBeNull();
  });
});
