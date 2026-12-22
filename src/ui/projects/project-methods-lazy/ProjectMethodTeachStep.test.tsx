// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  validateCapabilityOutput,
  type CapabilityDefinition,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { buildCapabilityWorkerSource } from '@/lib/automation/generalImage/capability/capabilityWorkerSource';
import {
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringTurnRequest,
  type ProjectCapabilityAuthoringTurnResult,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryProject } from '@/lib/library/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import type { EngineConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { ENGINE_DOOR_COPY } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import type { ProjectMethodFix, ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { ProjectMethodFixLearn } from './ProjectMethodFixLearn';
import { isProjectMethodFixGroup, projectMethodFixGroups, type ProjectMethodFixGroup } from './projectMethodFixGroups';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import type { ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import type { ProjectMethodResultRow, ProjectMethodSourceReader, SavedProjectMethod } from './projectMethodFlow';
import { ProjectMethodTeachStep } from './ProjectMethodTeachStep';
import {
  PROJECT_METHOD_TEACH_STEP_COPY as COPY,
  teachStepRecipientLabel,
} from './projectMethodTeachStepCopy';
import {
  defaultTeachStepKindForGroup,
  saveProvenCapabilityToLook,
  type TeachStepClientPort,
} from './projectMethodTeachStepFlow';
import * as teachStepFlow from './projectMethodTeachStepFlow';

const polyfilled = ['hasPointerCapture', 'releasePointerCapture', 'setPointerCapture', 'scrollIntoView'] as const;
beforeAll(() => { for (const key of polyfilled) Object.defineProperty(Element.prototype, key, { configurable: true, value: () => false }); });
afterAll(() => { for (const key of polyfilled) Reflect.deleteProperty(Element.prototype, key); });

let connectionState: EngineConnection = { phase: 'connected', worker: candidateFixtureStatus };
const connectionListeners = new Set<() => void>();
let sessionCapMicros: number | undefined = PROJECT_CAPABILITY_AUTHORING.capMicros;
const setupListeners = new Set<() => void>();

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: {
    get: () => connectionState,
    subscribe: (listener: () => void) => {
      connectionListeners.add(listener);
      return () => { connectionListeners.delete(listener); };
    },
    discover: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageSessionSetup', () => ({
  generalImageSessionSetup: {
    get: () => ({ pairingAddress: 'http://127.0.0.1:48732#' + 'a'.repeat(64), maxModelCostMicros: sessionCapMicros }),
    getOffer: () => null,
    subscribe: (listener: () => void) => {
      setupListeners.add(listener);
      return () => { setupListeners.delete(listener); };
    },
  },
}));

vi.mock('./RgbaView', async importOriginal => ({
  ...await importOriginal<typeof import('./RgbaView')>(),
  RgbaView: () => null,
}));

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createVmSandboxFactory(): CapabilitySandboxFactory {
  return (def: CapabilityDefinition) => {
    const scriptSource = buildCapabilityWorkerSource(def, 'node');
    const runRaw = (opCode: 0 | 1, width: number, height: number, count: number, rgba: Uint8Array, summary?: Uint8Array) => {
      const start = performance.now();
      const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
      const entry = new vm.Script(scriptSource).runInContext(context, { timeout: def.limits.maxMilliseconds }) as {
        alloc(rgbaBytes: number, summaryBytes: number): [ArrayBuffer, ArrayBuffer | null];
        exec(op: number, w: number, h: number, c: number): unknown[];
      };
      const [rgbaBuf, summaryBuf] = entry.alloc(rgba.byteLength, summary ? summary.byteLength : 0);
      new Uint8Array(rgbaBuf).set(rgba);
      if (summary && summaryBuf) new Uint8Array(summaryBuf).set(summary);
      const reply = entry.exec(opCode, width, height, count);
      const elapsedMs = performance.now() - start;
      if (reply[0] !== 1) {
        const raw = typeof reply[1] === 'string' ? reply[1] : 'capability-execution-error';
        throw new CapabilitySandboxError(classifyCapabilityRuntimeError(raw), raw);
      }
      const outBuf = reply[2] as ArrayBuffer;
      const copy = new Uint8Array(outBuf.byteLength);
      copy.set(new Uint8Array(outBuf));
      return { buffer: copy.buffer, usedBytes: reply[3] as number, fuelRemaining: reply[4] as number, elapsedMs };
    };
    return {
      async reduceSet(rasters) {
        const res = runRaw(1, rasters.width, rasters.height, rasters.count, rasters.rgba);
        return { summary: new Uint8Array(res.buffer), elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
      },
      async executePhoto(photo, summary) {
        const res = runRaw(0, photo.width, photo.height, 1, photo.rgba, summary);
        const validated = validateCapabilityOutput(def, res.buffer, photo.width, photo.height);
        if (!validated.ok) throw new CapabilitySandboxError(classifyCapabilityRuntimeError(validated.reason), validated.reason);
        return { result: validated.value, elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
      },
      close() {},
    };
  };
}

/** Builds a distinct 32x32 synthetic photo where `positive` photos carry a red stripe marker in row 0. */
function makeDistinctSource(layout: number, positive: boolean, duplicateOfLayout?: number): LocalMethodSource {
  const width = 32;
  const height = 32;
  const rgba = new Uint8Array(width * height * 4);
  rgba.fill(255);
  const pat = duplicateOfLayout ?? layout;
  for (let y = 4; y < 28; y += 1) {
    for (let x = 4; x < 28; x += 1) {
      let dark = false;
      if (pat === 0) dark = x < 16;
      else if (pat === 1) dark = x >= 16;
      else if (pat === 2) dark = y < 16;
      else if (pat === 3) dark = y >= 16;
      else if (pat === 4) dark = ((x + y) % 8) < 4;
      else if (pat === 5) dark = ((x * 2 + y) % 10) < 5;
      else if (pat === 6) dark = (x - 16) * (x - 16) + (y - 16) * (y - 16) < 81;
      else dark = Math.abs(x - 16) + Math.abs(y - 16) < 10;
      if (dark) {
        const p = (y * width + x) * 4;
        rgba[p] = 80;
        rgba[p + 1] = 80;
        rgba[p + 2] = 80;
        rgba[p + 3] = 255;
      }
    }
  }
  if (positive) {
    for (let x = 0; x < 16; x += 1) {
      const p = x * 4;
      rgba[p] = 230;
      rgba[p + 1] = 20;
      rgba[p + 2] = 20;
      rgba[p + 3] = 255;
    }
  }
  return {
    identity: `id-${layout}-${positive ? 'pos' : 'neg'}`,
    revision: '1',
    decoder: 'test-png',
    orientation: 1,
    profile: 'srgb',
    width,
    height,
    rgba,
    originalByteDigest: `digest-${layout}-${positive ? 'pos' : 'neg'}`,
  };
}

function makeFixture(count = 6, duplicateHeldOut = false) {
  const docs = Array.from({ length: count }, (_, i) => ({
    id: `photo-${i}`,
    title: `Photo ${i + 1}`,
    width: 32,
    height: 32,
    source: { kind: 'snapshot' as const, tileDocumentId: `photo-${i}` },
  }));
  const project = { id: 'proj-teach', name: 'Shop', documents: docs } as unknown as LibraryProject;
  const sources = new Map<string, LocalMethodSource>();
  for (let i = 0; i < count; i += 1) {
    const positive = i < Math.floor(count / 2);
    sources.set(`photo-${i}`, makeDistinctSource(i, positive, duplicateHeldOut ? (positive ? 0 : 1) : undefined));
  }
  const readSource: ProjectMethodSourceReader = async (_proj, id) => {
    const found = sources.get(id);
    if (!found) throw new Error(`Missing ${id}`);
    return found;
  };
  const heldRows: ProjectMethodResultRow[] = docs.slice(0, Math.floor(count / 2)).map((doc, idx) => ({
    ordinal: idx,
    documentRefId: doc.id,
    state: 'needs-check',
    reason: 'More than one product or a busy scene was found.',
    failure: { failures: ['more-than-one-product'] },
  }));
  const readyPhotoIds = docs.slice(Math.floor(count / 2)).map(d => d.id);
  const group: ProjectMethodNeedCheckGroup = {
    kind: 'multiple-products',
    groupKey: 'multiple-products',
    title: 'More than one product',
    fix: 'Open in the editor to pick one product.',
    canRetryWithSettings: false,
    rows: heldRows,
  };
  const savedMethod = {
    methodId: 'look-1',
    name: 'Studio Look',
    versions: [{
      version: {
        methodId: 'look-1',
        version: 1,
        contentDigest: 'a'.repeat(64),
        definition: {
          schema: 'general-image-method-v6',
          name: 'Studio Look',
          artifact: {
            kind: 'local-recipe',
            capabilities: [],
          },
        },
      },
      proof: { trials: [], parameters: {} },
    }],
  } as unknown as SavedProjectMethod;
  return { project, readSource, group, readyPhotoIds, savedMethod, heldRows };
}

const GOOD_VERDICT_SOURCE = `
function run(photo, std, summary) {
  const rgba = photo.rgba;
  const out = std.u8(2);
  if (rgba[0] > 180 && rgba[1] < 80) {
    out[0] = 0;
    out[1] = 2;
    return out;
  }
  out[0] = 1;
  out[1] = 0;
  return out;
}
`.trim();

const BAD_SAMPLES_VERDICT_SOURCE = `
function run(photo, std, summary) {
  const out = std.u8(2);
  out[0] = 1;
  out[1] = 0;
  return out;
}
`.trim();

/** Passes every sample photo but deliberately misclassifies one held-out photo (layout 2 or 5). */
function makeOverfitVerdictSource(overfitPositivePhoto: LocalMethodSource): string {
  // Check a pixel unique to the positive samples vs held-out positive (pixel (8, 8) grayscale value)
  const sampleDark = overfitPositivePhoto.rgba[(8 * 32 + 8) * 4]!;
  return `
function run(photo, std, summary) {
  const rgba = photo.rgba;
  const out = std.u8(2);
  const p = (8 * 32 + 8) * 4;
  if (rgba[0] > 180 && rgba[1] < 80 && rgba[p] === ${sampleDark}) {
    out[0] = 0;
    out[1] = 2;
    return out;
  }
  out[0] = 1;
  out[1] = 0;
  return out;
}
`.trim();
}

describe('ProjectMethodTeachStep & Need-a-check entry', () => {
  beforeEach(() => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    sessionCapMicros = PROJECT_CAPABILITY_AUTHORING.capMicros;
    connectionState = { phase: 'connected', worker: candidateFixtureStatus };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows nothing in standalone builds (__AGENTIC_PROVIDERS__ = false)', () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    const { project, group, readyPhotoIds, readSource, savedMethod, heldRows } = makeFixture(6);
    const onTeachStep = vi.fn();

    const groupsView = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-1"
        onTeachStep={onTeachStep}
        project={project}
        rows={heldRows}
        terminal
      />,
    );
    expect(groupsView.queryByRole('button', { name: COPY.teachStepAction })).toBeNull();
    expect(groupsView.queryByText(COPY.engineRequired)).toBeNull();
    groupsView.unmount();

    const teachView = render(
      <ProjectMethodTeachStep
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
      />,
    );
    expect(teachView.container.firstChild).toBeNull();
  });

  it('offers engine setup within Teach a Step and keeps labels when authoring becomes available', async () => {
    const user = userEvent.setup();
    connectionState = { phase: 'absent', worker: null };
    const { project, group, readyPhotoIds, readSource, savedMethod, heldRows } = makeFixture();
    const onTeachStep = vi.fn();
    const groupsView = render(
      <ProjectMethodNeedCheckGroups
        busy={false} connected={false} jobId="job-offline" onTeachStep={onTeachStep} project={project} rows={heldRows} terminal
      />,
    );
    expect(screen.queryByText(COPY.engineRequired)).toBeNull();
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup })).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.teachStepAction }));
    expect(onTeachStep).toHaveBeenCalledOnce();
    groupsView.unmount();

    const props = { group, onCancel: vi.fn(), onSaved: vi.fn(), project, readSource, readyPhotoIds, savedMethod };
    const teachView = render(<ProjectMethodTeachStep {...props} />);
    expect(screen.getByText(COPY.engineRequired)).toBeTruthy();
    // The engine door: its one fix is in the open, with no setup disclosure to press first.
    expect(await screen.findByRole('button', { name: ENGINE_DOOR_COPY.action.copyStart })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup })).toBeNull();
    const stepName = screen.getByRole('textbox', { name: COPY.stepNameLabel });
    await user.clear(stepName);
    await user.type(stepName, 'Check hardware kits');
    const hold = (await screen.findAllByRole('button', { name: COPY.labelHold })).find(button => button.getAttribute('aria-pressed') === 'false')!;
    await user.click(hold);

    teachView.rerender(<ProjectMethodTeachStep
      {...props}
      clientOverride={{ status: vi.fn(), authorTurn: vi.fn() }}
      statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
    />);
    expect(screen.getByText(COPY.engineReady)).toBeTruthy();
    expect((stepName as HTMLInputElement).value).toBe('Check hardware kits');
    expect(hold.getAttribute('aria-pressed')).toBe('true');
  });

  it('tells the person how to recover when the engine is not ready or refuses as unavailable', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture();
    const props = { group, onCancel: vi.fn(), onSaved: vi.fn(), project, readSource, readyPhotoIds, savedMethod };

    // Connected engine whose step authoring status is not ready names the planner requirement, restart, and re-check control.
    const view = render(
      <ProjectMethodTeachStep
        {...props}
        clientOverride={null}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: false }}
      />,
    );
    const engineCard = document.querySelector<HTMLElement>('[data-project-method-teach-engine="true"]')!;
    const statusText = within(engineCard).getByRole('status').textContent ?? '';
    expect(statusText).toBe(COPY.engineUnavailable);
    expect(statusText).toContain(COPY.checkStepAuthoring);
    expect(statusText).toMatch(/restart/i);
    expect(statusText).toContain('OpenAI');
    expect(statusText).toContain('Codex');
    expect(statusText).toContain('Antigravity');

    // Fallback recipient notice says how to start the engine on this computer.
    expect(COPY.recipientUnknown).toContain('Start the image engine on this computer');

    // Mid-run unavailable refusal explains nothing was saved and gives a next step.
    const authorTurn = vi.fn(async (): Promise<ProjectCapabilityAuthoringTurnResult> => ({
      status: 'unavailable',
      spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 },
    }));
    view.rerender(
      <ProjectMethodTeachStep
        {...props}
        clientOverride={{ status: vi.fn(), authorTurn }}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'gpt-6.2-sol' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    await user.click(document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement);
    await user.click(document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement);
    const unproven = await waitFor(() => {
      const card = document.querySelector<HTMLElement>('[data-project-method-teach-step-unproven="true"]');
      expect(card).not.toBeNull();
      return card!;
    });
    const refusalText = within(unproven).getByRole('status').textContent ?? '';
    expect(refusalText).toBe(COPY.refusalCopy.unavailable);
    expect(refusalText).toContain('Nothing was saved.');
    expect(refusalText).toMatch(/try again/i);
    expect(screen.queryByRole('button', { name: COPY.teachStepSaveToLook })).toBeNull();
  });

  it('offers an on-device route to logo and margin settings even with no image engine', async () => {
    const user = userEvent.setup();
    connectionState = { phase: 'absent', worker: null };
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture();
    const onChangeLookSettings = vi.fn();
    const { container } = render(<ProjectMethodTeachStep
      group={group}
      onCancel={vi.fn()}
      onChangeLookSettings={onChangeLookSettings}
      onSaved={vi.fn()}
      project={project}
      readSource={readSource}
      readyPhotoIds={readyPhotoIds}
      savedMethod={savedMethod}
    />);
    const shortcut = container.querySelector<HTMLButtonElement>('[data-teach-step-look-settings]');
    expect(shortcut).toBeTruthy();
    await user.click(shortcut!);
    expect(onChangeLookSettings).toHaveBeenCalledOnce();
  });

  it('draws the Ask spark tile, the 16-grid step-kind glyphs and the on-device glyph, with no stock icons for them', () => {
    connectionState = { phase: 'absent', worker: null };
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture();
    const { container } = render(<ProjectMethodTeachStep
      group={group} onCancel={vi.fn()} onSaved={vi.fn()} project={project} readSource={readSource} readyPhotoIds={readyPhotoIds} savedMethod={savedMethod}
    />);
    expect(container.querySelector('[data-dialog-icon-tile="ask"] [data-ask-mark]')).toBeTruthy();
    const kinds = within(screen.getByRole('radiogroup', { name: COPY.kindHeading })).getAllByRole('radio');
    expect(kinds.map(radio => radio.querySelector('[data-project-method-step-glyph]')?.getAttribute('data-project-method-step-glyph')))
      .toEqual(['verdict', 'exclusion-mask', 'subject-mask']);
    expect(container.querySelector('[data-project-method-teach-engine] [data-ask-glyph="onDevice"]')).toBeTruthy();
    const source = readFileSync('src/ui/projects/project-methods-lazy/ProjectMethodTeachStep.tsx', 'utf8');
    const lucide = /import\s*\{([^}]*)\}\s*from 'lucide-react'/.exec(source)?.[1] ?? '';
    for (const name of ['Sparkles', 'Cpu', 'Eraser', 'ScanSearch', 'Hand', 'CircleCheck', 'TriangleAlert']) expect(lucide).not.toMatch(new RegExp(`\\b${name}\\b`));
  });

  it('disables Teach a Step… when project has < 6 photos and enables it at >= 6 photos in agentic builds', async () => {
    const user = userEvent.setup();
    const small = makeFixture(5);
    const onTeachSmall = vi.fn();
    const { rerender } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected
        jobId="job-1"
        onTeachStep={onTeachSmall}
        project={small.project}
        rows={small.heldRows}
        terminal
      />,
    );
    const disabledBtn = screen.getByRole('button', { name: COPY.teachStepAction });
    expect(disabledBtn.getAttribute('aria-disabled')).toBe('true');
    expect(disabledBtn.getAttribute('title')).toBe(COPY.teachStepNeedsPhotosHint);
    await user.click(disabledBtn);
    expect(onTeachSmall).not.toHaveBeenCalled();

    const large = makeFixture(6);
    const onTeachLarge = vi.fn();
    rerender(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected
        jobId="job-2"
        onTeachStep={onTeachLarge}
        project={large.project}
        rows={large.heldRows}
        terminal
      />,
    );
    const enabledBtn = screen.getByRole('button', { name: COPY.teachStepAction });
    expect(enabledBtn.getAttribute('aria-disabled')).toBeNull();
    await user.click(enabledBtn);
    expect(onTeachLarge).toHaveBeenCalledTimes(1);
  });

  it('names the actual recipient from connected engine status (Codex or Antigravity, never hard-coded OpenAI)', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture(6);
    const client: TeachStepClientPort = {
      status: vi.fn(),
      authorTurn: vi.fn(),
    };

    const { rerender } = render(
      <ProjectMethodTeachStep
        clientOverride={client}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'agy-cli', model: 'gemini-4-neon-low' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    const agyConsent = document.querySelector('[data-project-method-teach-step-consent="true"]')!;
    expect(agyConsent.textContent).toContain('Google (through Antigravity)');
    expect(agyConsent.textContent).toContain('from this computer’s image engine');
    expect(agyConsent.textContent).not.toMatch(/via .+ via/i);
    expect(agyConsent.textContent).not.toContain('OpenAI');
    expect(agyConsent.textContent).toContain(COPY.teachStepHeldOutNeverSent);
    expect(agyConsent.textContent).toContain('$1.40');
    const share = screen.getByRole('checkbox', { name: /^Allow sending/ }) as HTMLInputElement;
    const previews = screen.getByRole('checkbox', { name: /^Include small previews/ }) as HTMLInputElement;
    await user.click(share);
    await user.click(previews);

    rerender(
      <ProjectMethodTeachStep
        clientOverride={client}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'codex-cli', model: 'gpt-6.2-sol' }}
      />,
    );
    expect(agyConsent.textContent).toContain('OpenAI (through Codex)');
    expect(agyConsent.textContent).not.toMatch(/via .+ via/i);
    expect(share.checked).toBe(false);
    expect(previews.checked).toBe(false);

    // Every recipient's sharing sentence and consent label name the recipient strictly once.
    for (const recipient of ['openai', 'gemini', 'codex-cli', 'claude-cli', 'agy-cli'] as const) {
      const label = teachStepRecipientLabel(recipient)!;
      const disclosure = COPY.recipientDisclosure(label);
      const consent = COPY.shareConsentLabel(label);
      expect(disclosure.split(label)).toHaveLength(2);
      expect(consent.split(label)).toHaveLength(2);
      expect(disclosure).not.toMatch(/via .+ via/i);
      expect(consent).not.toMatch(/via .+ via/i);
    }
  });

  it('defaults hold reason and step name from the source group across built-in and held-by-step groups', async () => {
    expect(defaultTeachStepKindForGroup('busy-background').defaultVerdictReasonCode).toBe(4);
    expect(defaultTeachStepKindForGroup('cropped-at-edge').defaultVerdictReasonCode).toBe(6);
    expect(defaultTeachStepKindForGroup('overlay-text').defaultVerdictReasonCode).toBe(5);
    expect(defaultTeachStepKindForGroup('multiple-products').defaultVerdictReasonCode).toBe(2);
    expect(defaultTeachStepKindForGroup('outline-uncertain').defaultVerdictReasonCode).toBeNull();
    expect(defaultTeachStepKindForGroup('capability-held', 'exclusion-mask').defaultKind).toBe('exclusion-mask');

    const { project, readyPhotoIds, readSource, savedMethod } = makeFixture(6);
    const heldRows: ProjectMethodResultRow[] = [
      {
        ordinal: 0,
        documentRefId: 'photo-0',
        state: 'needs-check',
        reason: 'Kit with several separate parts.',
        failure: {
          failures: ['capability-verdict:Hold number sheets and hardware kits'],
          failedCapability: {
            capabilityId: 'hold-sheets-and-kits',
            name: 'Hold number sheets and hardware kits',
            outputKind: 'verdict',
            code: 'capability-verdict',
            reasonCode: 2,
            reasonText: 'Kit with several separate parts.',
          },
        },
      },
      {
        ordinal: 1,
        documentRefId: 'photo-1',
        state: 'needs-check',
        reason: 'Sheet of labels or repeated items.',
        failure: {
          failures: ['capability-verdict:Hold number sheets and hardware kits'],
          failedCapability: {
            capabilityId: 'hold-sheets-and-kits',
            name: 'Hold number sheets and hardware kits',
            outputKind: 'verdict',
            code: 'capability-verdict',
            reasonCode: 3,
            reasonText: 'Sheet of labels or repeated items.',
          },
        },
      },
      {
        ordinal: 2,
        documentRefId: 'photo-2',
        state: 'needs-check',
        reason: 'Kit with several separate parts.',
        failure: {
          failures: ['capability-verdict:Hold number sheets and hardware kits'],
          failedCapability: {
            capabilityId: 'hold-sheets-and-kits',
            name: 'Hold number sheets and hardware kits',
            outputKind: 'verdict',
            code: 'capability-verdict',
            reasonCode: 2,
            reasonText: 'Kit with several separate parts.',
          },
        },
      },
    ];
    const stepHeldGroup: ProjectMethodNeedCheckGroup = {
      kind: 'capability-held',
      groupKey: 'capability-held:hold-sheets-and-kits',
      title: 'Held by “Hold number sheets and hardware kits”',
      fix: 'This step held these photos so the look wouldn’t change them.',
      canRetryWithSettings: true,
      capability: {
        capabilityId: 'hold-sheets-and-kits',
        name: 'Hold number sheets and hardware kits',
        outputKind: 'verdict',
        code: 'capability-verdict',
      },
      rows: heldRows,
    };

    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn: vi.fn() }}
        group={stepHeldGroup}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'agy-cli', model: 'gemini-4-neon-low' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    // Step name uses the step's name cleanly without "Hold held by …".
    const nameInput = screen.getByLabelText(COPY.stepNameLabel) as HTMLInputElement;
    expect(nameInput.value).toBe('Hold number sheets and hardware kits');
    // Each held example preserves its recorded hold reason (kits = 2, sheet = 3) — never glare (9).
    const reasons = screen.getAllByRole('combobox', { name: COPY.verdictReasonLabel }).map(el => el.textContent).sort();
    expect(reasons).toEqual([
      'Kit with several separate parts.',
      'Kit with several separate parts.',
      'Sheet of labels or repeated items.',
    ]);
  });

  it('defaults verdict reasons from group kind (kits/sheets) and leaves ambiguous cutout groups unset until chosen', async () => {
    const user = userEvent.setup();
    const { project, readyPhotoIds, readSource, savedMethod, heldRows } = makeFixture(6);
    const ambiguousGroup: ProjectMethodNeedCheckGroup = {
      kind: 'outline-uncertain',
      groupKey: 'outline-uncertain',
      title: 'Product outline wasn’t clear',
      fix: 'Open in the editor or select in the project.',
      canRetryWithSettings: false,
      rows: heldRows,
    };

    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn: vi.fn() }}
        group={ambiguousGroup}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'agy-cli', model: 'gemini-4-neon-low' }}
      />,
    );

    // Must NOT default to "Severe glare or reflection on the product." (code 9); stays unset and blocks Write Step.
    await waitFor(() => expect(document.querySelector('[data-teach-step-blocker="missing-verdict-reasons"]')).not.toBeNull());
    const selects = screen.getAllByRole('combobox', { name: COPY.verdictReasonLabel });
    expect(selects.length).toBeGreaterThanOrEqual(2);
    for (const select of selects) {
      expect(select.textContent).toContain(COPY.verdictReasonPlaceholder);
    }

    const shareBox = document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement;
    await user.click(shareBox);
    expect(submitBtn.disabled).toBe(true);

    // Changing a sample label asks for fresh confirmation before sending.
    for (const select of selects) {
      await user.click(select);
      await user.click(await screen.findByRole('option', { name: 'Kit with several separate parts.' }));
    }
    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    expect(shareBox.checked).toBe(false);
    expect(submitBtn.disabled).toBe(true);
    await user.click(shareBox);
    expect(submitBtn.disabled).toBe(false);
  });

  it('replaces a look-alike in the unseen split and preserves the remaining labels', async () => {
    const user = userEvent.setup();
    const fixture = makeFixture();
    const extra = { ...fixture.project.documents[0]!, id: 'extra-photo', title: 'Extra Photo' };
    const lookAlike = { ...extra, id: 'look-alike', title: 'Look-alike Photo', thumbnail: TINY_PNG };
    const project = { ...fixture.project, documents: [...fixture.project.documents, extra, lookAlike] };
    let duplicateOf = '';
    const readSource: ProjectMethodSourceReader = vi.fn(async (currentProject, id) => {
      const originalId = id === lookAlike.id ? duplicateOf : id;
      if (originalId === extra.id) return makeDistinctSource(6, false);
      return fixture.readSource(currentProject, originalId);
    });
    render(<ProjectMethodTeachStep
      {...fixture} project={project} readSource={readSource} clientOverride={null} statusOverride={null} onCancel={vi.fn()} onSaved={vi.fn()}
    />);

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    const sample = document.querySelector<HTMLElement>('[data-teach-step-split="sample"]')!;
    duplicateOf = sample.dataset.teachStepExample!;
    const choice = document.querySelector<HTMLElement>('[data-teach-step-split="heldOut"] button[aria-pressed=true]')!.closest('li')!;
    const originalId = choice.dataset.teachStepExample!;
    const untouched = [...document.querySelectorAll<HTMLElement>('[data-teach-step-example]')].filter(card => card !== choice);
    const previousLabels = untouched.map(card => card.querySelector('button[aria-pressed=true]')?.textContent);
    const readCount = vi.mocked(readSource).mock.calls.length;
    await user.click(within(choice).getByRole('button', { name: /^Replace / }));
    const picker = screen.getByRole('group', { name: COPY.replacementPhotoLabel });
    const choices = within(picker);
    expect(document.activeElement).toBe(choices.getAllByRole('radio')[0]);
    expect(choice.contains(picker)).toBe(false);
    expect(choices.queryByRole('radio', { name: sample.querySelector('[title]')?.textContent ?? '' })).toBeNull();
    await user.type(choices.getByRole('searchbox', { name: COPY.filterReplacementPhotos }), 'LOOK-ALIKE');
    expect(choices.getAllByRole('radio')).toHaveLength(1);
    const candidate = choices.getByRole('radio', { name: lookAlike.title }) as HTMLInputElement;
    expect(candidate.closest('label')?.querySelector('img')?.getAttribute('src')).toBe(TINY_PNG);
    await user.click(candidate);
    expect(candidate.checked).toBe(true);
    expect(vi.mocked(readSource)).toHaveBeenCalledTimes(readCount);
    await user.click(screen.getByRole('button', { name: COPY.replaceInSplit('heldOut') }));
    const replacementButton = await screen.findByRole('button', { name: COPY.replacePhotoLabel(lookAlike.title) });
    const replacement = replacementButton.closest('li')!;
    expect(replacement.dataset.teachStepSplit).toBe('heldOut');
    expect(document.activeElement).toBe(replacementButton);
    expect(document.querySelector(`[data-teach-step-example="${originalId}"]`)).toBeNull();
    expect(await within(replacement).findByText(COPY.readinessDuplicatePhoto)).toBeTruthy();
    expect(document.querySelector('[data-teach-step-readiness="ready"]')).toBeNull();
    expect(vi.mocked(readSource).mock.calls.slice(readCount).map(([, id]) => id)).toEqual([lookAlike.id]);
    expect(untouched.map(card => card.querySelector('button[aria-pressed=true]')?.textContent)).toEqual(previousLabels);

    await user.click(within(replacement).getByRole('button', { name: COPY.replacePhotoLabel(lookAlike.title) }));
    const originalTitle = project.documents.find(photo => photo.id === originalId)!.title;
    await user.click(screen.getByRole('radio', { name: originalTitle }));
    await user.click(screen.getByRole('button', { name: COPY.replaceInSplit('heldOut') }));
    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    expect(untouched.map(card => card.querySelector('button[aria-pressed=true]')?.textContent)).toEqual(previousLabels);
  });

  it('can repair a missing positive with a new photo and reconfirms sharing after a sample change', async () => {
    const user = userEvent.setup();
    const fixture = makeFixture();
    const group = { ...fixture.group, rows: fixture.heldRows.slice(0, 1) };
    const extra = { ...fixture.project.documents[0]!, id: 'extra-photo', title: 'Alternate Hardware Kit' };
    const spare = { ...extra, id: 'spare-photo', title: 'Spare Project Photo' };
    const project = { ...fixture.project, documents: [...fixture.project.documents, extra, spare] };
    const readSource: ProjectMethodSourceReader = (currentProject, id) => (
      id === extra.id || id === spare.id ? Promise.resolve(makeDistinctSource(id === extra.id ? 6 : 7, true)) : fixture.readSource(currentProject, id)
    );
    const client = { status: vi.fn(), authorTurn: vi.fn() };
    render(<ProjectMethodTeachStep
      {...fixture} group={group} project={project} readSource={readSource} clientOverride={client}
      statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
      onCancel={vi.fn()} onSaved={vi.fn()}
    />);
    const blocker = await waitFor(() => {
      const note = document.querySelector('[data-teach-step-blocker]');
      expect(note).not.toBeNull();
      return note!;
    });
    const missingInSample = blocker.getAttribute('data-teach-step-blocker') === 'missing-sample-polarity';
    const split = missingInSample ? 'sample' : 'heldOut';
    expect(blocker.parentElement?.querySelector(`[data-teach-step-split="${split}"]`)).not.toBeNull();
    const target = document.querySelector<HTMLElement>(`[data-teach-step-split="${split}"]`)!;
    await user.click(within(target).getByRole('button', { name: /^Replace / }));
    const picker = screen.getByRole('group', { name: COPY.replacementPhotoLabel });
    const chosen = [extra, spare].find(photo => within(picker).queryByRole('radio', { name: photo.title }))!;
    await user.click(within(picker).getByRole('radio', { name: chosen.title }));
    await user.click(screen.getByRole('button', { name: COPY.replaceInSplit(split) }));
    const replacement = await screen.findByRole('button', { name: COPY.replacePhotoLabel(chosen.title) });
    const newCard = replacement.closest('li')!;
    await user.click(within(newCard).getByRole('button', { name: COPY.labelHold }));
    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());

    const share = screen.getByRole('checkbox', { name: /^Allow sending/ }) as HTMLInputElement;
    const previews = screen.getByRole('checkbox', { name: /^Include small previews/ }) as HTMLInputElement;
    await user.click(share);
    await user.click(previews);
    expect(share.checked).toBe(true);
    expect(previews.checked).toBe(true);
    const sampleCard = document.querySelector<HTMLElement>('[data-teach-step-split="sample"]')!;
    await user.click(within(sampleCard).getByRole('button', { name: /^Replace / }));
    const samplePicker = screen.getByRole('group', { name: COPY.replacementPhotoLabel });
    await user.click(within(samplePicker).getAllByRole('radio')[0]!);
    await user.click(screen.getByRole('button', { name: COPY.replaceInSplit('sample') }));
    await waitFor(() => expect(share.checked).toBe(false));
    expect(previews.checked).toBe(false);
    expect((screen.getByRole('button', { name: COPY.teachStepConfirm }) as HTMLButtonElement).disabled).toBe(true);
    expect(client.authorTurn).not.toHaveBeenCalled();
  });

  it('blocks sending until share checkbox is ticked, keeps sample previews off by default, and never sends held-out photos', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture(6);
    const sentTurns: ProjectCapabilityAuthoringTurnRequest[] = [];

    const client: TeachStepClientPort = {
      status: vi.fn(),
      authorTurn: vi.fn(async (req): Promise<ProjectCapabilityAuthoringTurnResult> => {
        sentTurns.push(req);
        // Attempt 1 fails samples; Attempt 2 succeeds on samples + held-out
        const source = req.attempt === 1 ? BAD_SAMPLES_VERDICT_SOURCE : GOOD_VERDICT_SOURCE;
        return {
          status: 'proposed',
          source,
          model: 'gpt-6.2-sol',
          spend: { calls: req.attempt, actualMicros: req.attempt * 90_000, unsettledMicros: 0 },
        };
      }),
    };

    render(
      <ProjectMethodTeachStep
        clientOverride={client}
        encodeThumbnailPng={async () => TINY_PNG}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        openCapabilitySandbox={createVmSandboxFactory()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'gpt-6.2-sol' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());

    const shareBox = document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement;
    const previewsBox = document.querySelector('[data-teach-step-previews-checkbox="true"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement;

    // Both checkboxes start unchecked; submit is disabled; nothing sent
    expect(shareBox.checked).toBe(false);
    expect(previewsBox.checked).toBe(false);
    expect(submitBtn.disabled).toBe(true);
    await user.click(submitBtn);
    expect(sentTurns).toHaveLength(0);

    // Tick share consent ONLY (leave sample previews unchecked)
    await user.click(shareBox);
    expect(submitBtn.disabled).toBe(false);
    expect(submitBtn.textContent).toBe(COPY.teachStepConfirm);
    await user.click(submitBtn);

    await waitFor(() => expect(document.querySelector('[data-project-method-teach-step-proven="true"]')).not.toBeNull());
    expect(sentTurns).toHaveLength(2);
    const heldOutIds = new Set(
      [...document.querySelectorAll('[data-teach-step-split="heldOut"]')].map(el => el.getAttribute('data-teach-step-example')),
    );
    for (const turn of sentTurns) {
      expect(turn.confirmed).toBe(true);
      expect(turn.shareThumbnails).toBe(false);
      expect(turn.sampleThumbnails).toBeUndefined();
      expect(turn.samples.some(s => heldOutIds.has(s.photoId))).toBe(false);
      expect(JSON.stringify(turn)).not.toContain('heldOut');
    }
    expect(screen.getByRole('button', { name: COPY.teachStepSaveToLook })).toBeTruthy();
  });

  it('sends <= 256 px sample previews ONLY when the opt-in preview checkbox is ticked (never held-out)', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture(6);
    const sentTurns: ProjectCapabilityAuthoringTurnRequest[] = [];

    const client: TeachStepClientPort = {
      status: vi.fn(),
      authorTurn: vi.fn(async (req): Promise<ProjectCapabilityAuthoringTurnResult> => {
        sentTurns.push(req);
        return {
          status: 'proposed',
          source: GOOD_VERDICT_SOURCE,
          model: 'gemini-4-neon-low',
          spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 },
        };
      }),
    };

    render(
      <ProjectMethodTeachStep
        clientOverride={client}
        encodeThumbnailPng={async () => TINY_PNG}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        openCapabilitySandbox={createVmSandboxFactory()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'agy-cli', model: 'gemini-4-neon-low' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    const heldOutIds = new Set(
      [...document.querySelectorAll('[data-teach-step-split="heldOut"]')].map(el => el.getAttribute('data-teach-step-example')),
    );

    const shareBox = document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement;
    const previewsBox = document.querySelector('[data-teach-step-previews-checkbox="true"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement;

    await user.click(shareBox);
    await user.click(previewsBox);
    expect(submitBtn.textContent).toBe(COPY.teachStepConfirmWithPreviews);
    await user.click(submitBtn);

    await waitFor(() => expect(document.querySelector('[data-project-method-teach-step-proven="true"]')).not.toBeNull());
    expect(sentTurns).toHaveLength(1);
    expect(sentTurns[0]!.shareThumbnails).toBe(true);
    expect(sentTurns[0]!.sampleThumbnails?.length).toBe(sentTurns[0]!.samples.length);
    for (const thumb of sentTurns[0]!.sampleThumbnails ?? []) {
      expect(heldOutIds.has(thumb.photoId)).toBe(false);
      expect(thumb.width).toBeLessThanOrEqual(256);
      expect(thumb.height).toBeLessThanOrEqual(256);
    }
  });

  it('explains the new version and releases the dialog before handing a proven save to Review', async () => {
    const user = userEvent.setup();
    const fixture = makeFixture();
    const nextVersion = { ...fixture.savedMethod.versions[0]!.version, version: 2 };
    const save = vi.spyOn(teachStepFlow, 'saveProvenCapabilityToLook').mockResolvedValue({
      status: 'saved', name: fixture.savedMethod.name, version: 2, nextVersion,
    });
    try {
      const handoff: (string | boolean)[] = [];
      const onSaved = vi.fn(() => { handoff.push('review'); view.unmount(); });
      const client: TeachStepClientPort = {
        status: vi.fn(),
        authorTurn: async () => ({
          status: 'proposed', source: GOOD_VERDICT_SOURCE, model: 'mock-model',
          spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 },
        }),
      };
      const view = render(<ProjectMethodTeachStep
        {...fixture} clientOverride={client} onBusyChange={busy => handoff.push(busy)} onCancel={vi.fn()} onSaved={onSaved}
        openCapabilitySandbox={createVmSandboxFactory()}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
      />);
      await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
      await user.click(screen.getByRole('checkbox', { name: /^Allow sending/ }));
      await user.click(screen.getByRole('button', { name: COPY.teachStepConfirm }));
      const saveButton = await screen.findByRole('button', { name: COPY.teachStepSaveToLook });
      expect(saveButton.getAttribute('aria-describedby')).toBe(screen.getByText(COPY.saveVersionEffect(2)).id);
      handoff.length = 0;
      await user.click(saveButton);
      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      expect(save).toHaveBeenCalledTimes(1);
      expect(handoff).toEqual([true, false, 'review']);
    } finally {
      save.mockRestore();
    }
  });

  it('saves a proven step with the evidence its dialog watches for the look model', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(teachStepFlow, 'saveProvenCapabilityToLook').mockResolvedValue({ status: 'failed' });
    const evidence = vi.fn(), watched = vi.fn(), leaving = new AbortController().signal;
    const modelNeed = { photos: 0, skipped: false, round: 0, watch: vi.fn(() => watched), start: vi.fn(() => 7), signal: () => leaving, finish: vi.fn(), clear: vi.fn(), setSkipped: vi.fn() };
    try {
      const client: TeachStepClientPort = { status: vi.fn(), authorTurn: async () => ({
        status: 'proposed', source: GOOD_VERDICT_SOURCE, model: 'mock-model', spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 },
      }) };
      render(<ProjectMethodTeachStep {...makeFixture()} clientOverride={client} modelNeed={modelNeed as never} onCancel={vi.fn()} onSaved={vi.fn()}
        openCapabilitySandbox={createVmSandboxFactory()} subjectEvidence={evidence}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }} />);
      await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
      await user.click(screen.getByRole('checkbox', { name: /^Allow sending/ }));
      await user.click(screen.getByRole('button', { name: COPY.teachStepConfirm }));
      await user.click(await screen.findByRole('button', { name: COPY.teachStepSaveToLook }));
      await waitFor(() => expect(modelNeed.finish).toHaveBeenCalledWith(7));
      expect(modelNeed.watch).toHaveBeenCalledWith(evidence);
      expect(save.mock.calls[0]![0].subjectEvidence).toBe(watched);
      expect(save.mock.calls[0]![0].signal).toBe(leaving);
    } finally {
      save.mockRestore();
    }
  });

  it('blocks spend before Write Step when held-out photos are near-duplicates (< 3 distinct families)', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture(6, true);
    const authorTurn = vi.fn();

    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn }}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'gpt-6.2-sol' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-blocker="too-few-distinct-held-out"]')).not.toBeNull());
    const shareBox = document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement;
    await user.click(shareBox);
    expect(submitBtn.disabled).toBe(true);
    await user.click(submitBtn);
    expect(authorTurn).not.toHaveBeenCalled();
  });

  it('scores held-out once with zero retries and NEVER allows saving an unproven step', async () => {
    const user = userEvent.setup();
    const { project, group, readyPhotoIds, readSource, savedMethod } = makeFixture(6);
    const onSaved = vi.fn();
    const authorTurn = vi.fn(async (req: ProjectCapabilityAuthoringTurnRequest): Promise<ProjectCapabilityAuthoringTurnResult> => {
      // Find the first positive sample photo so the overfit program passes samples and fails held-out!
      const posSample = req.samples.find(s => s.expected.kind === 'verdict' && s.expected.pass === false)!;
      const sampleSrc = await readSource(project, posSample.photoId);
      return {
        status: 'proposed',
        source: makeOverfitVerdictSource(sampleSrc),
        model: 'gpt-6.2-sol',
        spend: { calls: req.attempt, actualMicros: 110_000, unsettledMicros: 0 },
      };
    });

    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn }}
        group={group}
        onCancel={vi.fn()}
        onSaved={onSaved}
        openCapabilitySandbox={createVmSandboxFactory()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'gpt-6.2-sol' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
    await user.click(document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement);
    await user.click(document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement);

    await waitFor(() => expect(document.querySelector('[data-project-method-teach-step-unproven="true"]')).not.toBeNull());
    // Held-out failed on attempt 1 -> NEVER retried (authorTurn called strictly once)!
    expect(authorTurn).toHaveBeenCalledTimes(1);
    // Save Step to Look MUST NOT exist!
    expect(screen.queryByRole('button', { name: COPY.teachStepSaveToLook })).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();

    // Direct guard check: saveProvenCapabilityToLook refuses any non-proven capability fail-closed.
    const directRefusal = await saveProvenCapabilityToLook({
      project,
      savedMethod,
      saved: { proof: { status: 'not-proven' } } as never,
      capabilityId: 'unproven-step',
      name: 'Unproven',
      sentence: 'Unproven step',
      verificationBundle: { task: { kind: 'verdict' }, sampleBindings: [], heldOutBindings: [] },
      readSource,
    });
    expect(directRefusal).toEqual({ status: 'unproven' });
  });

  it('uses DialogChoiceCards for step type and replace-step, a collapsible unseen-test strip, and a How it works fold while keeping consent lines and counts visible', async () => {
    const user = userEvent.setup();
    const fixture = makeFixture(6);
    const savedWithTwoSteps = {
      ...fixture.savedMethod,
      versions: [{
        ...fixture.savedMethod.versions[0]!,
        version: {
          ...fixture.savedMethod.versions[0]!.version,
          definition: {
            schema: 'general-image-method-v6',
            name: 'Studio Look',
            artifact: {
              kind: 'local-recipe',
              capabilities: [
                {
                  capabilityId: 'cap-1',
                  name: 'Hold number sheets',
                  sentence: 'Hold sheets of stickers for review.',
                  outputKind: 'verdict' as const,
                },
                {
                  capabilityId: 'cap-2',
                  name: 'Clean margin marks',
                  sentence: 'Clean corner marks on white background.',
                  outputKind: 'exclusion-mask' as const,
                },
              ],
            },
          },
        },
      }],
    } as unknown as SavedProjectMethod;

    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn: vi.fn() }}
        group={fixture.group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={fixture.project}
        readSource={fixture.readSource}
        readyPhotoIds={fixture.readyPhotoIds}
        savedMethod={savedWithTwoSteps}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());

    // Step type is rendered as DialogChoiceCards with icons
    const kindGroup = screen.getByRole('radiogroup', { name: COPY.kindHeading });
    const kindRadios = within(kindGroup).getAllByRole('radio');
    expect(kindRadios).toHaveLength(3);
    expect(kindRadios[0]?.getAttribute('aria-checked')).toBe('true');
    for (const radio of kindRadios) {
      expect(radio.querySelector('svg')).not.toBeNull();
    }

    // Replace step is rendered as DialogChoiceCards with icons
    const replaceGroup = screen.getByRole('radiogroup', { name: COPY.replaceStepHeading });
    const replaceRadios = within(replaceGroup).getAllByRole('radio');
    expect(replaceRadios).toHaveLength(2);
    expect(replaceRadios[0]?.getAttribute('aria-checked')).toBe('true');
    await user.click(replaceRadios[1]!);
    expect(replaceRadios[1]?.getAttribute('aria-checked')).toBe('true');

    // Long explanatory sentences live inside a closed "How it works" DialogDetails fold
    const howSummary = screen.getByText('How it works').closest('summary');
    const howDetails = howSummary?.closest('details') as HTMLDetailsElement | null;
    expect(howDetails).not.toBeNull();
    expect(howDetails?.open).toBe(false);
    expect(howDetails?.textContent).toContain(COPY.intro);
    expect(howDetails?.textContent).toContain(COPY.samplesHelp);
    expect(howDetails?.textContent).toContain(COPY.heldOutHelp);
    expect(howDetails?.textContent).toContain(COPY.letteringHelp);

    // Every consent line and every count remains outside the closed "How it works" fold
    const consentCard = document.querySelector<HTMLElement>('[data-project-method-teach-step-consent="true"]')!;
    expect(howDetails?.contains(consentCard)).toBe(false);
    expect(consentCard.textContent).toContain('OpenAI');
    expect(consentCard.textContent).toContain(COPY.teachStepHeldOutNeverSent);
    expect(consentCard.textContent).toContain('$1.40');
    expect(howDetails?.contains(screen.getByText(/^Samples \(\d+\)$/))).toBe(false);

    // Unseen test strip starts collapsed with its count and readiness visible, and expands on click
    const unseenStrip = document.querySelector<HTMLDetailsElement>('[data-teach-step-unseen-strip="true"]')!;
    expect(unseenStrip.open).toBe(false);
    const unseenSummary = unseenStrip.querySelector('summary')!;
    expect(unseenSummary.textContent).toMatch(/Unseen test photos \(\d+\)/);
    expect(unseenSummary.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull();
    await user.click(unseenSummary);
    expect(unseenStrip.open).toBe(true);
    await user.click(unseenSummary);
    expect(unseenStrip.open).toBe(false);

    // Sample cards each carry a Hold/Pass segmented control reflecting active polarity
    const sampleCards = [...document.querySelectorAll<HTMLElement>('[data-teach-step-split="sample"]')];
    expect(sampleCards.length).toBeGreaterThanOrEqual(2);
    for (const card of sampleCards) {
      const segmented = card.querySelector<HTMLElement>('[data-teach-step-polarity]');
      expect(segmented).not.toBeNull();
      const buttons = within(segmented!).getAllByRole('button');
      expect(buttons.map(btn => btn.textContent)).toEqual([COPY.labelHold, COPY.labelPass]);
      expect(buttons.filter(btn => btn.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    }
  });

  it('auto-opens the collapsible unseen-test strip when a held-out blocker needs attention', async () => {
    const fixture = makeFixture(6, true);
    render(
      <ProjectMethodTeachStep
        clientOverride={{ status: vi.fn(), authorTurn: vi.fn() }}
        group={fixture.group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={fixture.project}
        readSource={fixture.readSource}
        readyPhotoIds={fixture.readyPhotoIds}
        savedMethod={fixture.savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-teach-step-blocker="too-few-distinct-held-out"]')).not.toBeNull());
    const unseenStrip = document.querySelector<HTMLDetailsElement>('[data-teach-step-unseen-strip="true"]')!;
    expect(unseenStrip.open).toBe(true);
  });
});

describe('Teach the Look from these fixes', () => {
  const unchangedHead = (id: string) => ({ tileDocumentId: id, revisionAtAdd: null, versionCount: 0 });
  const ledgerFix = (ordinal: number, id: string, kind: ProjectMethodFixKind, fixedHead = unchangedHead(id)): ProjectMethodFix => (
    { jobId: 'job-fix', ordinal, documentRefId: id, kind, recordedHead: unchangedHead(id), fixedHead, decidedAt: 1 });
  const marginRows = (count: number): ProjectMethodResultRow[] => Array.from({ length: count }, (_, ordinal) => ({
    ordinal, documentRefId: `photo-${ordinal}`, state: 'needs-check', reason: 'Text in the margin.', failure: { failures: ['margin-text'] },
  }));
  const withCreatedAt = (project: LibraryProject) => ({ ...project, createdAt: 7 }) as LibraryProject;

  beforeEach(() => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    sessionCapMicros = PROJECT_CAPABILITY_AUTHORING.capMicros;
    connectionState = { phase: 'connected', worker: candidateFixtureStatus };
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('opens with the set-aside photos labelled Hold, asks for every remaining label, and sends nothing before consent', async () => {
    const user = userEvent.setup();
    const { project, readSource, readyPhotoIds, savedMethod } = makeFixture(6);
    const { groups } = projectMethodFixGroups({ jobId: 'job-fix', rows: marginRows(2), documents: project.documents,
      fixes: [ledgerFix(0, 'photo-0', 'left-out'), ledgerFix(1, 'photo-1', 'original')] });
    const group = groups[0] as ProjectMethodFixGroup;
    expect(isProjectMethodFixGroup(group)).toBe(true);
    // A margin-text group on its own defaults to cleaning marks; set-aside photos are Hold examples instead.
    expect(defaultTeachStepKindForGroup(group.kind).defaultKind).toBe('exclusion-mask');
    const client: TeachStepClientPort = { status: vi.fn(), authorTurn: vi.fn() };

    render(
      <ProjectMethodTeachStep
        clientOverride={client}
        group={group}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
        project={project}
        readSource={readSource}
        readyPhotoIds={readyPhotoIds}
        savedMethod={savedMethod}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'gpt-6.2-sol' }}
      />,
    );

    await waitFor(() => expect(document.querySelectorAll('[data-teach-step-example]').length).toBeGreaterThanOrEqual(6));
    expect(screen.getByText(COPY.fixesStartedNotice(2))).toBeTruthy();
    const verdictRadio = screen.getByRole('radio', { name: COPY.kindOptions.verdict });
    expect(verdictRadio.getAttribute('aria-checked')).toBe('true');
    expect((screen.getByDisplayValue(COPY.fixesStepSentence(group.title)) as HTMLInputElement).value).toBe(COPY.fixesStepSentence(group.title));
    for (const card of document.querySelectorAll<HTMLElement>('[data-teach-step-example]')) {
      const id = card.getAttribute('data-teach-step-example');
      const hold = within(card).getByRole('button', { name: COPY.labelHold });
      expect(hold.getAttribute('aria-pressed')).toBe(id === 'photo-0' || id === 'photo-1' ? 'true' : 'false');
    }

    const shareBox = document.querySelector('[data-teach-step-share-checkbox="true"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-teach-step-submit="true"]') as HTMLButtonElement;
    expect(shareBox.checked).toBe(false);
    expect(submitBtn.disabled).toBe(true);
    await user.click(submitBtn);
    expect(client.authorTurn).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
  });

  it('offers the button from two set-aside photos and hands Teach a Step the group without any fixed photo as a passing example', async () => {
    const user = userEvent.setup();
    const { project: base } = makeFixture(6);
    const project = withCreatedAt(base);
    const rows: ProjectMethodResultRow[] = [...marginRows(2),
      { ordinal: 2, documentRefId: 'photo-2', state: 'changed', reason: null, hasCandidate: true },
      { ordinal: 3, documentRefId: 'photo-3', state: 'changed', reason: null, hasCandidate: true },
      { ordinal: 4, documentRefId: 'photo-4', state: 'changed', reason: null, hasCandidate: true }];
    const save = (fixes: readonly ProjectMethodFix[]) => window.localStorage.setItem(`gimpshop.projectMethodFixes.v1:${project.id}:7`, JSON.stringify({ v: 1, fixes }));
    save([ledgerFix(0, 'photo-0', 'left-out')]);
    const onTeach = vi.fn();
    const view = render(<ProjectMethodFixLearn jobId="job-fix" onTeach={onTeach} project={project} readyPhotoIds={['photo-2', 'photo-3', 'photo-4']} rows={rows} />);
    expect(document.querySelector('[data-project-method-fix-learn]')).toBeNull();

    // A hand fix gives the photo a new version, so it is counted, never preselected.
    save([ledgerFix(0, 'photo-0', 'left-out'), ledgerFix(1, 'photo-1', 'original'),
      ledgerFix(3, 'photo-3', 'by-hand', { tileDocumentId: 'photo-3-fixed', revisionAtAdd: null, versionCount: 1 })]);
    const edited = withCreatedAt({ ...base, documents: base.documents.map(ref => ref.id === 'photo-3'
      ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'photo-3-fixed' }, versions: [{}] } : ref) } as unknown as LibraryProject);
    view.unmount();
    render(<ProjectMethodFixLearn jobId="job-fix" onTeach={onTeach} project={edited} readyPhotoIds={['photo-2', 'photo-3', 'photo-4']} rows={rows} />);
    const button = await screen.findByRole('button', { name: COPY.teachFromFixesAction });
    expect(screen.getByText(COPY.fixesEditedNotUsed(1))).toBeTruthy();
    await user.click(button);
    expect(onTeach).toHaveBeenCalledTimes(1);
    const [group, readyIds] = onTeach.mock.calls[0] as [ProjectMethodFixGroup, string[]];
    expect(isProjectMethodFixGroup(group)).toBe(true);
    expect(group.rows.map(row => row.documentRefId)).toEqual(['photo-0', 'photo-1']);
    expect(readyIds).toEqual(['photo-2', 'photo-4']);
  });

  it('keeps the 6-photo minimum for the unseen test', async () => {
    const user = userEvent.setup();
    const { project: base } = makeFixture(5);
    const project = withCreatedAt(base);
    window.localStorage.setItem(`gimpshop.projectMethodFixes.v1:${project.id}:7`,
      JSON.stringify({ v: 1, fixes: [ledgerFix(0, 'photo-0', 'left-out'), ledgerFix(1, 'photo-1', 'left-out')] }));
    const onTeach = vi.fn();
    render(<ProjectMethodFixLearn jobId="job-fix" onTeach={onTeach} project={project} readyPhotoIds={[]} rows={marginRows(2)} />);
    const button = screen.getByRole('button', { name: COPY.teachFromFixesAction });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('title')).toBe(COPY.teachStepNeedsPhotosHint);
    await user.click(button);
    expect(onTeach).not.toHaveBeenCalled();
  });
});
