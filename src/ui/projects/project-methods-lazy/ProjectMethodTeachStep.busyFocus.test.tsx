// @vitest-environment jsdom
import vm from 'node:vm';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('ProjectMethodTeachStep Save to Look while saving', () => {
  beforeEach(() => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    sessionCapMicros = PROJECT_CAPABILITY_AUTHORING.capMicros;
    connectionState = { phase: 'connected', worker: candidateFixtureStatus };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('keeps focus on Save and Discard stays inert, aria-disabled, and the save runs once', async () => {
    const user = userEvent.setup();
    const fixture = makeFixture();
    const nextVersion = { ...fixture.savedMethod.versions[0]!.version, version: 2 };
    let finish = null as (() => void) | null;
    const save = vi.spyOn(teachStepFlow, 'saveProvenCapabilityToLook').mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({ status: 'saved', name: fixture.savedMethod.name, version: 2, nextVersion });
    }));
    try {
      const onCancel = vi.fn();
      const client: TeachStepClientPort = {
        status: vi.fn(),
        authorTurn: async () => ({
          status: 'proposed', source: GOOD_VERDICT_SOURCE, model: 'mock-model',
          spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 },
        }),
      };
      render(<ProjectMethodTeachStep
        {...fixture} clientOverride={client} onCancel={onCancel} onSaved={vi.fn()}
        openCapabilitySandbox={createVmSandboxFactory()}
        statusOverride={{ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'mock-model' }}
      />);
      await waitFor(() => expect(document.querySelector('[data-teach-step-readiness="ready"]')).not.toBeNull());
      await user.click(screen.getByRole('checkbox', { name: /^Allow sending/ }));
      await user.click(screen.getByRole('button', { name: COPY.teachStepConfirm }));
      const saveButton = await screen.findByRole('button', { name: COPY.teachStepSaveToLook }) as HTMLButtonElement;
      const discard = screen.getByRole('button', { name: COPY.discard }) as HTMLButtonElement;
      saveButton.focus();
      await user.click(saveButton);
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(document.activeElement).toBe(saveButton);
      expect(saveButton.disabled).toBe(false);
      expect(saveButton.getAttribute('aria-disabled')).toBe('true');
      expect(discard.disabled).toBe(false);
      expect(discard.getAttribute('aria-disabled')).toBe('true');
      await user.click(saveButton);
      await user.click(discard);
      expect(save).toHaveBeenCalledTimes(1);
      expect(onCancel).not.toHaveBeenCalled();
      finish?.();
    } finally {
      save.mockRestore();
    }
  });
});
