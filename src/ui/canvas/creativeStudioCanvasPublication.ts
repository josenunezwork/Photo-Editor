/** Human-only, local Creative Studio publication into one fresh editable tab. */
import type { CreativeStudioSelectedIntentV1 } from '@/automationRuntime/creativeStudioArtifactController';
import type { DocumentResourceResidencyWitnessV1, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { requireCreativeStudioPublicationRecovery } from '@/lib/automation/studio/creativeStudioLayout';
import {
  canAddDocumentTab,
  createEmptyDocumentTab,
  documentTabSessionCapacityError,
  documentTabTitle,
  estimateDocumentRetainedBytes,
  estimateDocumentSessionBytes,
  type DocumentTabSession,
} from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import {
  editorDocumentSessionsEqual,
  useEditorStore,
  type DocumentTransitionToken,
  type EditorDocumentSession,
} from '@/state/editorStore';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';

import {
  claimCreativeStudioCanvasPublicationV1,
  completeCreativeStudioCanvasPublicationV1,
  prepareCreativeStudioCanvasPublicationV1,
  releaseCreativeStudioCanvasPublicationV1,
  sealCreativeStudioCanvasPublicationV1,
  type ClaimedCreativeStudioCanvasPublicationV1,
  type CompletedCreativeStudioCanvasPublicationV1,
  type CreativeStudioCanvasArtifactDependenciesV1,
  type CreativeStudioCanvasEnvironmentV1,
  type PreparedCreativeStudioCanvasPublicationV1,
} from './creativeStudioCanvasArtifactHost';

export interface CreativeStudioCanvasPublicationInputV1 {
  readonly intent: CreativeStudioSelectedIntentV1;
  readonly dependencies: CreativeStudioCanvasArtifactDependenciesV1;
  /** Canvas-owned File System Access bindings. A fresh Studio tab must own none. */
  readonly documentFileHandles: Map<string, FileSystemFileHandle>;
  readonly documentFileHandleDocuments: Map<string, Document>;
  /** Cancels only while queued for the shared Web Lock; ignored after entry. */
  readonly signal?: AbortSignal;
}

export type CreativeStudioCanvasPublicationResultV1 =
  | Readonly<{
      readonly code: 'published';
      readonly tabId: string;
      readonly receipt: CompletedCreativeStudioCanvasPublicationV1['receipt'];
      readonly session: CompletedCreativeStudioCanvasPublicationV1['session'];
      readonly persistence: 'not-attempted';
      readonly intentRetained: false;
    }>
  | Readonly<{
      readonly code: 'execution-gate-unavailable';
      readonly intentRetained: true;
    }>
  | Readonly<{
      readonly code: 'cancelled';
      readonly intentRetained: true;
    }>
  | Readonly<{
      readonly code: 'tab-capacity-exceeded';
      readonly intentRetained: boolean;
    }>
  | Readonly<{
      readonly code: 'invalid-intent' | 'source-stale' | 'preparation-failed' | 'memory-capacity-exceeded' | 'publication-failed' | 'recovery-required';
      readonly intentRetained: false;
    }>;

interface PublicationBaseline {
  readonly editorSession: EditorDocumentSession;
  readonly editorSessionWitness: ExactDataWitness;
  readonly editorEpoch: number;
  readonly tabs: readonly DocumentTabSession[];
  readonly inactiveTabSessionWitnesses: ReadonlyMap<string, ExactDataWitness>;
  readonly activeTabId: string;
  readonly busy: boolean;
  readonly transitioning: boolean;
  readonly automationLease: unknown;
  readonly automationIsolation: unknown;
  readonly savedDocumentByTabId: ReadonlyMap<string, Document>;
  readonly fileHandles: ReadonlyMap<string, FileSystemFileHandle>;
  readonly fileHandleDocuments: ReadonlyMap<string, Document>;
}

function outcome<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function mapsMatch<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) if (right.get(key) !== value) return false;
  return true;
}

function privateTabRecord(tab: DocumentTabSession): DocumentTabSession {
  return Object.freeze({ ...tab });
}

function publishTabRecords(tabs: readonly DocumentTabSession[]): DocumentTabSession[] {
  return tabs.map((tab) => ({ ...tab }));
}

type WitnessValue =
  | Readonly<{ readonly kind: 'primitive'; readonly value: unknown }>
  | Readonly<{ readonly kind: 'node'; readonly index: number }>;

type WitnessProperty = Readonly<{
  readonly key: PropertyKey;
  readonly configurable: boolean;
  readonly enumerable: boolean;
  readonly writable: boolean | null;
  readonly get: (() => unknown) | undefined;
  readonly set: ((value: unknown) => void) | undefined;
  readonly value: WitnessValue | null;
}>;

type WitnessNode = Readonly<{
  readonly reference: object;
  readonly identityRequired: boolean;
  readonly prototype: object | null;
  readonly mode: 'identity' | 'record' | 'bytes';
  readonly properties: readonly WitnessProperty[];
  readonly bytes: Uint8Array | null;
  readonly byteOffset: number;
  readonly byteLength: number;
  /** Identity token only: compared by reference against `value.constructor`, never invoked. */
  readonly byteConstructor: object | null;
}>;

interface ExactDataWitness {
  readonly nodes: readonly WitnessNode[];
  readonly root: WitnessValue;
}

interface ExactDataWitnessBudget {
  remainingNodes: number;
  remainingBytes: number;
}

const MAX_PUBLICATION_WITNESS_NODES = 100_000;
const MAX_PUBLICATION_WITNESS_BYTES = 128 * 1024 * 1024;

function isPlainPublicationData(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

/**
 * Captures the exact trusted editor data graph without invoking accessors.
 * Object identity alone cannot prove rollback because a synchronous Zustand
 * subscriber can mutate a shared document/history object in place.
 */
function captureExactDataWitness(
  value: unknown,
  flexibleReferences: ReadonlySet<object> = new Set(),
  budget: ExactDataWitnessBudget = { remainingNodes: MAX_PUBLICATION_WITNESS_NODES, remainingBytes: MAX_PUBLICATION_WITNESS_BYTES },
): ExactDataWitness | null {
  try {
    const nodes: WitnessNode[] = [];
    const seen = new Map<object, number>();
    const visit = (current: unknown): WitnessValue => {
      if ((typeof current !== 'object' || current === null) && typeof current !== 'function') {
        return Object.freeze({ kind: 'primitive' as const, value: current });
      }
      const object = current as object;
      const prior = seen.get(object);
      if (prior !== undefined) return Object.freeze({ kind: 'node' as const, index: prior });
      if (budget.remainingNodes < 1) throw new Error('publication-witness-node-budget');
      budget.remainingNodes -= 1;
      const index = nodes.length;
      seen.set(object, index);
      nodes.push(null as unknown as WitnessNode);
      const prototype = Object.getPrototypeOf(object);
      let mode: WitnessNode['mode'] = 'identity';
      let bytes: Uint8Array | null = null;
      let byteOffset = 0;
      let byteLength = 0;
      let byteConstructor: object | null = null;
      const properties: WitnessProperty[] = [];
      if (ArrayBuffer.isView(object)) {
        const view = object as ArrayBufferView;
        byteOffset = view.byteOffset;
        byteLength = view.byteLength;
        byteConstructor = object.constructor;
        if (budget.remainingBytes < byteLength) throw new Error('publication-witness-byte-budget');
        budget.remainingBytes -= byteLength;
        bytes = new Uint8Array(byteLength);
        bytes.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        mode = 'bytes';
      } else if (object instanceof ArrayBuffer
        || (typeof SharedArrayBuffer !== 'undefined' && object instanceof SharedArrayBuffer)) {
        const buffer = object as ArrayBufferLike;
        byteLength = buffer.byteLength;
        byteConstructor = object.constructor;
        if (budget.remainingBytes < byteLength) throw new Error('publication-witness-byte-budget');
        budget.remainingBytes -= byteLength;
        bytes = new Uint8Array(byteLength);
        bytes.set(new Uint8Array(buffer));
        mode = 'bytes';
      } else if (isPlainPublicationData(object)) {
        mode = 'record';
        for (const key of Reflect.ownKeys(object)) {
          const descriptor = Object.getOwnPropertyDescriptor(object, key);
          if (!descriptor) throw new Error('publication-witness-descriptor');
          properties.push(Object.freeze({
            key,
            configurable: descriptor.configurable ?? false,
            enumerable: descriptor.enumerable ?? false,
            writable: 'value' in descriptor ? (descriptor.writable ?? false) : null,
            get: 'get' in descriptor ? descriptor.get : undefined,
            set: 'set' in descriptor ? descriptor.set : undefined,
            value: 'value' in descriptor ? visit(descriptor.value) : null,
          }));
        }
      }
      nodes[index] = Object.freeze({
        reference: object,
        identityRequired: !flexibleReferences.has(object),
        prototype,
        mode,
        properties: Object.freeze(properties),
        bytes,
        byteOffset,
        byteLength,
        byteConstructor,
      });
      return Object.freeze({ kind: 'node' as const, index });
    };
    const root = visit(value);
    return Object.freeze({ nodes: Object.freeze(nodes), root });
  } catch {
    return null;
  }
}

function exactDataWitnessMatches(value: unknown, witness: ExactDataWitness): boolean {
  try {
    const matched = new Map<number, object>();
    const reverseMatched = new Map<object, number>();
    const match = (current: unknown, expected: WitnessValue, root = false): boolean => {
      if (expected.kind === 'primitive') return Object.is(current, expected.value);
      if ((typeof current !== 'object' || current === null) && typeof current !== 'function') return false;
      const object = current as object;
      const node = witness.nodes[expected.index];
      if (!node) return false;
      const prior = matched.get(expected.index);
      if (prior !== undefined) return prior === object;
      const reversePrior = reverseMatched.get(object);
      if (reversePrior !== undefined && reversePrior !== expected.index) return false;
      matched.set(expected.index, object);
      reverseMatched.set(object, expected.index);
      if (!root && node.identityRequired && object !== node.reference) return false;
      if (Object.getPrototypeOf(object) !== node.prototype) return false;
      if (node.mode === 'identity') return !node.identityRequired || object === node.reference;
      if (node.mode === 'bytes') {
        let currentBytes: Uint8Array;
        let currentOffset = 0;
        let currentLength = 0;
        if (ArrayBuffer.isView(object)) {
          const view = object as ArrayBufferView;
          currentOffset = view.byteOffset;
          currentLength = view.byteLength;
          if (object.constructor !== node.byteConstructor) return false;
          currentBytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        } else if (object instanceof ArrayBuffer
          || (typeof SharedArrayBuffer !== 'undefined' && object instanceof SharedArrayBuffer)) {
          const buffer = object as ArrayBufferLike;
          currentLength = buffer.byteLength;
          if (object.constructor !== node.byteConstructor) return false;
          currentBytes = new Uint8Array(buffer);
        } else return false;
        if (currentOffset !== node.byteOffset || currentLength !== node.byteLength || !node.bytes) return false;
        for (let index = 0; index < currentBytes.length; index += 1) if (currentBytes[index] !== node.bytes[index]) return false;
        return true;
      }
      const keys = Reflect.ownKeys(object);
      if (keys.length !== node.properties.length) return false;
      for (let index = 0; index < keys.length; index += 1) {
        const property = node.properties[index];
        if (!property || !Object.is(keys[index], property.key)) return false;
        const descriptor = Object.getOwnPropertyDescriptor(object, property.key);
        if (!descriptor
          || (descriptor.configurable ?? false) !== property.configurable
          || (descriptor.enumerable ?? false) !== property.enumerable) return false;
        if ('value' in descriptor) {
          if (property.value === null || property.writable === null
            || (descriptor.writable ?? false) !== property.writable
            || !match(descriptor.value, property.value)) return false;
        } else if (property.value !== null || property.writable !== null
          || descriptor.get !== property.get || descriptor.set !== property.set) return false;
      }
      return true;
    };
    return match(value, witness.root, true);
  } catch {
    return false;
  }
}

function baselineTabSessionsMatch(tabs: readonly DocumentTabSession[], baseline: PublicationBaseline): boolean {
  for (const expected of baseline.tabs) {
    const current = tabs.find((tab) => tab.id === expected.id);
    if (!current || current.id !== expected.id || current.title !== expected.title
      || current.kind !== expected.kind || current.dirty !== expected.dirty
      || current.memoryBytes !== expected.memoryBytes || current.saveDestination !== expected.saveDestination) return false;
    if (expected.id === baseline.activeTabId) {
      if (!current.session || !exactDataWitnessMatches(current.session, baseline.editorSessionWitness)) return false;
      continue;
    }
    const witness = baseline.inactiveTabSessionWitnesses.get(expected.id);
    if ((current.session === null) !== (expected.session === null)
      || (current.session !== null && (!witness || !exactDataWitnessMatches(current.session, witness)))) return false;
  }
  return true;
}

function environmentMatches(
  current: CreativeStudioCanvasEnvironmentV1 | null,
  claimed: ClaimedCreativeStudioCanvasPublicationV1,
): current is CreativeStudioCanvasEnvironmentV1 {
  const expected = claimed.sourceEnvironment;
  return current !== null
    && current.document === expected.document
    && current.document.revision === claimed.sourceRevision
    && current.history === expected.history
    && current.resourceBridge === expected.resourceBridge
    && current.compositor === expected.compositor
    && current.activeTabId === expected.activeTabId
    && current.documentReplacementEpoch === expected.documentReplacementEpoch
    && current.canvasGeneration === expected.canvasGeneration
    && !current.compositor.isContextLost();
}

function claimedDocumentIsExact(claimed: ClaimedCreativeStudioCanvasPublicationV1): boolean {
  if (claimed.document.revision !== 1 || claimed.document.layoutFrames.length !== 0
    || claimed.document.layers.length !== claimed.layers.length) return false;
  const ids = new Set<string>();
  for (let index = 0; index < claimed.layers.length; index += 1) {
    const item = claimed.layers[index];
    if (!item || claimed.document.layers[index] !== item.layer || ids.has(item.layer.id)
      || item.width < 1 || item.height < 1
      || item.pixels.byteLength !== item.width * item.height * 4) return false;
    ids.add(item.layer.id);
  }
  return true;
}

function freshTabId(baseline: PublicationBaseline, claimed: ClaimedCreativeStudioCanvasPublicationV1): string | null {
  const occupied = new Set(baseline.tabs.map((tab) => tab.id));
  for (const tab of baseline.tabs) if (tab.session?.document?.id === claimed.document.id) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const id = createId('studio-tab');
    if (!occupied.has(id) && !baseline.savedDocumentByTabId.has(id)
      && !baseline.fileHandles.has(id) && !baseline.fileHandleDocuments.has(id)) return id;
  }
  return null;
}

function syncSourceTab(tab: DocumentTabSession, session: EditorDocumentSession): DocumentTabSession | null {
  const document = session.document;
  if (!document) return null;
  return {
    ...tab,
    title: documentTabTitle(document.name, session.savedProjectName),
    kind: 'document',
    dirty: session.dirty,
    memoryBytes: estimateDocumentSessionBytes(session),
    session,
  };
}

function tabStateMatches(
  state: DocumentTabsState,
  expectedTabs: readonly DocumentTabSession[],
  activeTabId: string,
  savedDocumentByTabId: ReadonlyMap<string, Document>,
  busy: boolean,
  transitioning: boolean,
  automationLease: unknown,
  automationIsolation: unknown,
): boolean {
  return state.activeTabId === activeTabId
    && state.busy === busy
    && state.transitioning === transitioning
    && state.automationLease === automationLease
    && state.automationIsolation === automationIsolation
    && state.tabs.length === expectedTabs.length
    && state.tabs.every((tab, index) => {
      const expected = expectedTabs[index];
      return expected !== undefined
        && tab.id === expected.id
        && tab.title === expected.title
        && tab.kind === expected.kind
        && tab.dirty === expected.dirty
        && tab.memoryBytes === expected.memoryBytes
        && tab.saveDestination === expected.saveDestination
        && ((tab.session === null && expected.session === null)
          || (tab.session !== null && expected.session !== null && editorDocumentSessionsEqual(tab.session, expected.session)));
    })
    && mapsMatch(state.savedDocumentByTabId, savedDocumentByTabId);
}

function restoreMap<K, V>(target: Map<K, V>, snapshot: ReadonlyMap<K, V>): void {
  target.clear();
  for (const [key, value] of snapshot) target.set(key, value);
}

function captureBaseline(input: CreativeStudioCanvasPublicationInputV1): PublicationBaseline | null {
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  const activeTabId = tabs.activeTabId;
  if (!activeTabId || tabs.busy || tabs.transitioning || tabs.automationLease !== null || tabs.automationIsolation !== null) return null;
  const active = tabs.tabs.find((tab) => tab.id === activeTabId);
  const editorSession = editor.captureDocumentSession();
  if (!active?.session || !editorSession.document
    || active.kind !== 'document'
    || active.session.document !== editorSession.document
    || active.session.history !== editorSession.history) return null;
  const syncedActive = syncSourceTab(active, editorSession);
  if (!syncedActive) return null;
  const aggregateWitnessBudget: ExactDataWitnessBudget = {
    remainingNodes: MAX_PUBLICATION_WITNESS_NODES,
    remainingBytes: MAX_PUBLICATION_WITNESS_BYTES,
  };
  const editorSessionWitness = captureExactDataWitness(editorSession, new Set([editorSession.selectedLayerIds]), aggregateWitnessBudget);
  if (!editorSessionWitness || !exactDataWitnessMatches(editorSession, editorSessionWitness)) return null;
  const inactiveTabSessionWitnesses = new Map<string, ExactDataWitness>();
  for (const tab of tabs.tabs) {
    if (tab.id === activeTabId || tab.session === null) continue;
    const witness = captureExactDataWitness(tab.session, new Set(), aggregateWitnessBudget);
    if (!witness) return null;
    inactiveTabSessionWitnesses.set(tab.id, witness);
  }
  return {
    editorSession,
    editorSessionWitness,
    editorEpoch: editor.documentReplacementEpoch,
    tabs: Object.freeze(tabs.tabs.map((tab) => privateTabRecord(tab.id === activeTabId ? syncedActive : tab))),
    inactiveTabSessionWitnesses,
    activeTabId,
    busy: tabs.busy,
    transitioning: tabs.transitioning,
    automationLease: tabs.automationLease,
    automationIsolation: tabs.automationIsolation,
    savedDocumentByTabId: new Map(tabs.savedDocumentByTabId),
    fileHandles: new Map(input.documentFileHandles),
    fileHandleDocuments: new Map(input.documentFileHandleDocuments),
  };
}

function rollbackPublication(
  token: DocumentTransitionToken,
  baseline: PublicationBaseline,
  claimed: ClaimedCreativeStudioCanvasPublicationV1,
  sourceResourceWitness: DocumentResourceResidencyWitnessV1,
  installedLayerIds: readonly string[],
  input: CreativeStudioCanvasPublicationInputV1,
): boolean {
  const editor = useEditorStore.getState();
  try {
    if (!editorDocumentSessionsEqual(editor.captureDocumentSession(), baseline.editorSession)
      || !exactDataWitnessMatches(editor.captureDocumentSession(), baseline.editorSessionWitness)) {
      try { editor.restoreDocumentSession(baseline.editorSession, undefined, token); } catch { /* audit below */ }
    }
    if (!editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), baseline.editorSession)
      || !exactDataWitnessMatches(useEditorStore.getState().captureDocumentSession(), baseline.editorSessionWitness)) return false;

    try {
      useDocumentTabsStore.setState({
        tabs: publishTabRecords(baseline.tabs),
        activeTabId: baseline.activeTabId,
        busy: baseline.busy,
        transitioning: baseline.transitioning,
        automationLease: baseline.automationLease,
        automationIsolation: baseline.automationIsolation,
        savedDocumentByTabId: new Map(baseline.savedDocumentByTabId),
      });
    } catch { /* Zustand may have published before a subscriber threw. */ }
    restoreMap(input.documentFileHandles, baseline.fileHandles);
    restoreMap(input.documentFileHandleDocuments, baseline.fileHandleDocuments);
    const restoredTabs = useDocumentTabsStore.getState();
    if (!tabStateMatches(restoredTabs, baseline.tabs, baseline.activeTabId, baseline.savedDocumentByTabId, baseline.busy, baseline.transitioning, baseline.automationLease, baseline.automationIsolation)
      || !baselineTabSessionsMatch(restoredTabs.tabs, baseline)
      || !mapsMatch(input.documentFileHandles, baseline.fileHandles)
      || !mapsMatch(input.documentFileHandleDocuments, baseline.fileHandleDocuments)
      || restoredTabs.tabs.some((tab) => tab.session?.document === claimed.document)) return false;

    let disposalFailed = false;
    for (let index = installedLayerIds.length - 1; index >= 0; index -= 1) {
      try { claimed.sourceEnvironment.compositor.disposeLayerResource(installedLayerIds[index]!); } catch { disposalFailed = true; }
    }
    if (disposalFailed) return false;
    if (installedLayerIds.some((id) => !claimed.sourceEnvironment.compositor.layerResourceAbsent(id))) return false;
    const tabs = useDocumentTabsStore.getState();
    return tabStateMatches(tabs, baseline.tabs, baseline.activeTabId, baseline.savedDocumentByTabId, baseline.busy, baseline.transitioning, baseline.automationLease, baseline.automationIsolation)
      && baselineTabSessionsMatch(tabs.tabs, baseline)
      && exactDataWitnessMatches(useEditorStore.getState().captureDocumentSession(), baseline.editorSessionWitness)
      && tabs.automationLease === baseline.automationLease
      && tabs.automationIsolation === baseline.automationIsolation
      && mapsMatch(input.documentFileHandles, baseline.fileHandles)
      && mapsMatch(input.documentFileHandleDocuments, baseline.fileHandleDocuments)
      && useEditorStore.getState().documentReplacementEpoch === baseline.editorEpoch
      && useEditorStore.getState().resourceBridge === claimed.sourceEnvironment.resourceBridge
      && claimed.sourceEnvironment.compositor.documentResourceWitnessMatches(sourceResourceWitness)
      && !claimed.sourceEnvironment.compositor.isContextLost();
  } catch {
    return false;
  }
}

function documentRuntimeIds(document: Document): readonly string[] {
  const ids: string[] = [document.id];
  for (const layer of document.layers) {
    ids.push(layer.id);
    for (const effect of layer.effects) ids.push(effect.id);
  }
  return ids;
}

function claimedRuntimeIdsAreFresh(
  claimed: ClaimedCreativeStudioCanvasPublicationV1,
  tabs: readonly DocumentTabSession[],
): boolean {
  const candidateIds = documentRuntimeIds(claimed.document);
  if (new Set(candidateIds).size !== candidateIds.length) return false;
  const occupied = new Set<string>();
  for (const tab of tabs) {
    const document = tab.session?.document;
    if (document) for (const id of documentRuntimeIds(document)) occupied.add(id);
  }
  return candidateIds.every((id) => !occupied.has(id));
}

/**
 * The mutation tail is intentionally synchronous. All preparation, parsing,
 * hashing, and receipt construction completed before this function is called.
 */
function commitCreativeStudioPublicationSync(
  capability: PreparedCreativeStudioCanvasPublicationV1,
  claimed: ClaimedCreativeStudioCanvasPublicationV1,
  input: CreativeStudioCanvasPublicationInputV1,
): CreativeStudioCanvasPublicationResultV1 {
  const currentEnvironment = (() => { try { return input.dependencies.readEnvironment(); } catch { return null; } })();
  const baseline = captureBaseline(input);
  if (!environmentMatches(currentEnvironment, claimed) || !baseline || !claimedDocumentIsExact(claimed)
    || !claimedRuntimeIdsAreFresh(claimed, baseline.tabs)) {
    return outcome({ code: 'source-stale' as const, intentRetained: false as const });
  }
  const preparedDocumentWitness = captureExactDataWitness(claimed.document);
  if (!preparedDocumentWitness || !exactDataWitnessMatches(claimed.document, preparedDocumentWitness)) {
    return outcome({ code: 'preparation-failed' as const, intentRetained: false as const });
  }
  const sourceResourceWitness = claimed.sourceEnvironment.compositor.captureDocumentResourceWitness(claimed.sourceEnvironment.document);
  if (!sourceResourceWitness) return outcome({ code: 'source-stale' as const, intentRetained: false as const });
  if (!canAddDocumentTab(baseline.tabs)) return outcome({ code: 'tab-capacity-exceeded' as const, intentRetained: false as const });
  const sourceTab = baseline.tabs.find((tab) => tab.id === baseline.activeTabId);
  const syncedSourceTab = sourceTab && syncSourceTab(sourceTab, baseline.editorSession);
  const retainedTabs = syncedSourceTab
    ? Object.freeze(baseline.tabs.map((tab) => privateTabRecord(tab.id === baseline.activeTabId ? syncedSourceTab : tab)))
    : [];
  const retainedBytes = estimateDocumentRetainedBytes(claimed.document);
  if (!syncedSourceTab || documentTabSessionCapacityError(retainedTabs, retainedBytes, '') !== null) {
    return outcome({ code: 'memory-capacity-exceeded' as const, intentRetained: false as const });
  }
  const tabId = freshTabId(baseline, claimed);
  if (!tabId || !sourceTab || !syncedSourceTab) return outcome({ code: 'preparation-failed' as const, intentRetained: false as const });

  const editor = useEditorStore.getState();
  let token: DocumentTransitionToken | null = null;
  const installedLayerIds: string[] = [];
  const installedWitnesses: LayerResourceResidencyWitnessV1[] = [];
  try {
    token = editor.acquireDocumentTransition();
    const afterAcquire = useEditorStore.getState();
    const afterAcquireTabs = useDocumentTabsStore.getState();
    if (afterAcquire.document !== claimed.sourceEnvironment.document
      || afterAcquire.history !== claimed.sourceEnvironment.history
      || afterAcquire.resourceBridge !== claimed.sourceEnvironment.resourceBridge
      || afterAcquire.documentReplacementEpoch !== baseline.editorEpoch
      || !exactDataWitnessMatches(afterAcquire.captureDocumentSession(), baseline.editorSessionWitness)
      || !claimed.sourceEnvironment.compositor.documentResourceWitnessMatches(sourceResourceWitness)
      || afterAcquireTabs.activeTabId !== baseline.activeTabId
      || afterAcquireTabs.busy || afterAcquireTabs.transitioning
      || claimed.sourceEnvironment.compositor.isContextLost()) throw new Error('source-drift');

    const pendingTab = privateTabRecord(createEmptyDocumentTab(tabId, claimed.document.name));
    const pendingExpectedTabs = Object.freeze([...retainedTabs, pendingTab]);
    try {
      useDocumentTabsStore.setState({
        tabs: publishTabRecords(pendingExpectedTabs),
        activeTabId: tabId,
        busy: true,
        transitioning: true,
        automationLease: null,
        automationIsolation: null,
        savedDocumentByTabId: new Map(baseline.savedDocumentByTabId),
      });
    } catch { /* audit the applied state below */ }
    if (!tabStateMatches(useDocumentTabsStore.getState(), pendingExpectedTabs, tabId, baseline.savedDocumentByTabId, true, true, null, null)) {
      throw new Error('pending-tab-publication-failed');
    }
    if (!baselineTabSessionsMatch(useDocumentTabsStore.getState().tabs, baseline)
      || !exactDataWitnessMatches(useEditorStore.getState().captureDocumentSession(), baseline.editorSessionWitness)
      || !claimed.sourceEnvironment.compositor.documentResourceWitnessMatches(sourceResourceWitness)) {
      throw new Error('source-session-drift');
    }

    for (const item of claimed.layers) {
      if (!claimed.sourceEnvironment.compositor.installLayerPixelsChecked(item.layer, item.width, item.height, item.pixels)) throw new Error('resource-install-failed');
      installedLayerIds.push(item.layer.id);
      const witness = claimed.sourceEnvironment.compositor.captureLayerResourceWitness(item.layer.id, item.width, item.height);
      if (!witness) throw new Error('resource-witness-failed');
      installedWitnesses.push(witness);
    }
    if (!exactDataWitnessMatches(useEditorStore.getState().captureDocumentSession(), baseline.editorSessionWitness)
      || !baselineTabSessionsMatch(useDocumentTabsStore.getState().tabs, baseline)
      || !claimed.sourceEnvironment.compositor.documentResourceWitnessMatches(sourceResourceWitness)) {
      throw new Error('source-session-drift');
    }

    try {
      editor.setDocument(claimed.document, {
        dirty: true,
        savedProjectName: null,
        savedProjectDestination: null,
        transitionToken: token,
      });
    } catch { /* audit the exact applied editor state below */ }
    const publishedSession = useEditorStore.getState().captureDocumentSession();
    if (publishedSession.document !== claimed.document
      || !exactDataWitnessMatches(claimed.document, preparedDocumentWitness)
      || publishedSession.document.revision !== 1
      || publishedSession.document.layoutFrames.length !== 0
      || publishedSession.dirty !== true
      || publishedSession.savedProjectName !== null
      || (publishedSession.savedProjectDestination ?? null) !== null
      || publishedSession.history.undoStack.length !== 0
      || publishedSession.history.redoStack.length !== 0
      || publishedSession.history.estimatedMemoryBytes !== 0
      || publishedSession.activeLayerId !== claimed.document.activeLayerId
      || publishedSession.selectedLayerIds.length !== (claimed.document.activeLayerId === null ? 0 : 1)
      || publishedSession.selectedLayerIds[0] !== (claimed.document.activeLayerId ?? undefined)
      || Object.keys(publishedSession.layerThumbnails).length !== 0
      || useEditorStore.getState().documentReplacementEpoch !== baseline.editorEpoch + 1) {
      throw new Error('editor-publication-failed');
    }
    const publishedSessionWitness = captureExactDataWitness(publishedSession);
    if (!publishedSessionWitness) throw new Error('published-session-witness-failed');
    const newTab = privateTabRecord({
      id: tabId,
      title: documentTabTitle(claimed.document.name, null),
      kind: 'document',
      dirty: true,
      memoryBytes: estimateDocumentSessionBytes(publishedSession),
      session: publishedSession,
    });
    if (documentTabSessionCapacityError(retainedTabs, newTab.memoryBytes, '') !== null) {
      throw new Error('final-memory-capacity-exceeded');
    }
    const finalTabs = Object.freeze([...retainedTabs, newTab]);
    try {
      useDocumentTabsStore.setState({
        tabs: publishTabRecords(finalTabs),
        activeTabId: tabId,
        busy: false,
        transitioning: false,
        automationLease: null,
        automationIsolation: null,
        savedDocumentByTabId: new Map(baseline.savedDocumentByTabId),
      });
    } catch { /* audit the applied state below */ }

    const finalTabState = useDocumentTabsStore.getState();
    const finalEditorState = useEditorStore.getState();
    const sourceRetained = finalTabState.tabs.find((tab) => tab.id === baseline.activeTabId);
    if (!tabStateMatches(finalTabState, finalTabs, tabId, baseline.savedDocumentByTabId, false, false, null, null)
      || !editorDocumentSessionsEqual(finalEditorState.captureDocumentSession(), publishedSession)
      || !exactDataWitnessMatches(finalEditorState.captureDocumentSession(), publishedSessionWitness)
      || !exactDataWitnessMatches(claimed.document, preparedDocumentWitness)
      || finalEditorState.document !== claimed.document
      || finalEditorState.documentReplacementEpoch !== baseline.editorEpoch + 1
      || !sourceRetained?.session
      || !editorDocumentSessionsEqual(sourceRetained.session, baseline.editorSession)
      || !exactDataWitnessMatches(sourceRetained.session, baseline.editorSessionWitness)
      || !baselineTabSessionsMatch(finalTabState.tabs, baseline)
      || finalTabState.savedDocumentByTabId.has(tabId)
      || input.documentFileHandles.has(tabId)
      || input.documentFileHandleDocuments.has(tabId)
      || !mapsMatch(input.documentFileHandles, baseline.fileHandles)
      || !mapsMatch(input.documentFileHandleDocuments, baseline.fileHandleDocuments)
      || installedWitnesses.some((witness) => !claimed.sourceEnvironment.compositor.layerResourceWitnessMatches(witness))
      || !claimed.sourceEnvironment.compositor.documentResourceWitnessMatches(sourceResourceWitness)
      || finalEditorState.resourceBridge !== claimed.sourceEnvironment.resourceBridge
      || finalEditorState.studioPublicationTransitionQuarantine !== null
      || finalEditorState.automationDocumentIsolationActive
      || finalEditorState.automationIsolationQuarantine !== null
      || claimed.sourceEnvironment.compositor.isContextLost()) {
      throw new Error('publication-postcondition-failed');
    }

    if (!sealCreativeStudioCanvasPublicationV1(capability, tabId)) throw new Error('publication-seal-failed');
    const completed = completeCreativeStudioCanvasPublicationV1(capability);
    if (!completed) throw new Error('publication-completion-failed');
    editor.releaseDocumentTransition(token);
    token = null;
    return outcome({ code: 'published' as const, tabId, receipt: completed.receipt, session: completed.session, persistence: 'not-attempted' as const, intentRetained: false as const });
  } catch {
    if (token) {
      const liveToken = token;
      const restored = rollbackPublication(liveToken, baseline, claimed, sourceResourceWitness, installedLayerIds, input);
      if (restored) {
        try {
          useEditorStore.getState().releaseDocumentTransition(liveToken);
          token = null;
          return outcome({ code: 'publication-failed' as const, intentRetained: false as const });
        } catch { /* quarantine below */ }
      }
      try {
        useEditorStore.getState().quarantineStudioPublicationTransition(liveToken, 'restoring', 'restore-integrity-failed');
      } catch { /* the closure-held transition still blocks replacement if publication failed */ }
      try {
        requireCreativeStudioPublicationRecovery();
      } catch { /* editor quarantine is authoritative even when a UI subscriber throws */ }
      return outcome({ code: 'recovery-required' as const, intentRetained: false as const });
    }
    return outcome({ code: 'publication-failed' as const, intentRetained: false as const });
  }
}

/**
 * Enters the shared browser Web Lock before consuming the selected intent.
 * A rejected/unavailable lock therefore leaves the exact approval reusable.
 */
export async function publishCreativeStudioCanvasSelectionV1(
  input: CreativeStudioCanvasPublicationInputV1,
): Promise<CreativeStudioCanvasPublicationResultV1> {
  let enteredGate = false;
  let capability: PreparedCreativeStudioCanvasPublicationV1 | null = null;
  try {
    automationExecutionGate.assertAvailable();
    return await automationExecutionGate.runExclusive(async () => {
      enteredGate = true;
      const tabs = useDocumentTabsStore.getState();
      if (!canAddDocumentTab(tabs.tabs)) return outcome({ code: 'tab-capacity-exceeded' as const, intentRetained: true as const });
      const prepared = await prepareCreativeStudioCanvasPublicationV1(input.dependencies, input.intent);
      if (prepared.code !== 'prepared') {
        const code = prepared.code === 'receipt-invalid' ? 'preparation-failed' : prepared.code;
        return outcome({ code, intentRetained: false as const });
      }
      capability = prepared.capability;
      const claimed = claimCreativeStudioCanvasPublicationV1(capability);
      if (!claimed) return outcome({ code: 'source-stale' as const, intentRetained: false as const });
      return commitCreativeStudioPublicationSync(capability, claimed, input);
    }, { signal: input.signal });
  } catch (error) {
    if (!enteredGate) {
      void error;
      return input.signal?.aborted
        ? outcome({ code: 'cancelled' as const, intentRetained: true as const })
        : outcome({ code: 'execution-gate-unavailable' as const, intentRetained: true as const });
    }
    return outcome({ code: 'publication-failed' as const, intentRetained: false as const });
  } finally {
    if (capability) releaseCreativeStudioCanvasPublicationV1(capability);
  }
}
