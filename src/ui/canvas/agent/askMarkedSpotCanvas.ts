import type { Compositor } from '@/engine/Compositor';
import { solveMarkedSpotHeal, type SpotHealComponentReceipt, type SpotHealPatch } from '@/lib/automation/generalImage/markedSpotHeal';
import type { MarkedHealPoint, SpotHealRect } from '@/lib/automation/generalImage/markedSpotHealContract';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewPresentation,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import { replaceLayers } from '@/model/Document';
import { isCompositeChannelView } from '@/model/EditorValueTypes';
import { createGroupLayer, createId, createRasterLayer } from '@/model/Layer';
import { selectionValueAt } from '@/model/Selection';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';

export interface AskSpotCanvasPort {
  readonly renderer: Pick<Compositor, 'readCompositeRegionPixelsSrgb' | 'isContextLost'>;
  readonly preview: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  readonly awaitDisplayed: (ownerToken: string, leaseToken: string) => Promise<boolean>;
}

export interface AskSpotCanvasCopy {
  readonly repairName: string;
  readonly spotName: (n: number) => string;
  readonly presentation: TransientDocumentPreviewPresentation;
}

export function openAskMarkedSpotCanvas(port: AskSpotCanvasPort, copy: AskSpotCanvasCopy, onLost: () => void) {
  const initial = useEditorStore.getState();
  const { document, resourceBridge: bridge, history } = initial;
  if (!document || !bridge?.installLayerPixelsChecked || initial.activeEditTarget?.kind !== 'layer') return null;

  const ownerToken = createId('ask-spot-heal');
  let lease: string | null = null;
  let displayed = false;
  let staged: ReturnType<typeof prepare> | null = null;
  let shownReads: readonly (readonly [SpotHealRect, Uint8Array])[] = [];
  const reads = new Map<string, readonly [SpotHealRect, Uint8Array]>();
  const current = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge
      && live.activeEditTarget?.kind === 'layer' && live.activeTool === 'heal' && !live.quickMaskActive
      && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
      && !live.studioPublicationTransitionQuarantine && isCompositeChannelView(live.channelView) && !port.renderer.isContextLost();
  };

  function prepare(patches: readonly SpotHealPatch[], components: readonly SpotHealComponentReceipt[]) {
    const group = createGroupLayer({ name: copy.repairName, width: document!.width, height: document!.height, collapsed: true });
    const entries = patches.map((patch, i) => ({
      patch,
      layer: createRasterLayer({
        name: copy.spotName(i + 1), width: patch.w, height: patch.h,
        offset: { x: patch.x, y: patch.y }, parentId: group.id,
      }),
    }));
    const after = {
      ...replaceLayers(document!, [...document!.layers, group, ...entries.map(entry => entry.layer)], document!.activeLayerId),
      revision: document!.revision,
    };
    const dispose = (target = useEditorStore.getState().resourceBridge) => {
      for (const { layer } of entries) target?.disposeLayer(layer.id);
    };
    const install = () => {
      const target = useEditorStore.getState().resourceBridge;
      if (!target?.installLayerPixelsChecked) throw new Error('spot-heal-resource-unavailable');
      const installed: string[] = [];
      try {
        for (const { layer, patch } of entries) {
          if (!target.installLayerPixelsChecked(layer, patch.w, patch.h, patch.rgba)) throw new Error('spot-heal-install-failed');
          installed.push(layer.id);
        }
      } catch (error) {
        for (const id of installed) target.disposeLayer(id);
        throw error;
      }
    };
    return { after, install, dispose, components, bytes: patches.reduce((total, patch) => total + patch.rgba.byteLength, 0) };
  }

  const clear = () => {
    const previous = lease;
    lease = null;
    displayed = false;
    staged = null;
    shownReads = [];
    if (previous) port.preview({ kind: 'clear', ownerToken, leaseToken: previous });
  };
  const readRegion = (rect: SpotHealRect) => {
    try {
      return port.renderer.readCompositeRegionPixelsSrgb(document, rect)?.data ?? null;
    } catch {
      return null;
    }
  };

  return {
    async show(points: readonly MarkedHealPoint[]) {
      clear();
      if (!current()) return { components: [], visible: false };
      const usedReads: (readonly [SpotHealRect, Uint8Array])[] = [];
      const draft = solveMarkedSpotHeal({
        size: document, points,
        coverageAt: (x, y) => selectionValueAt(document.selection, x, y),
        readRegion: rect => {
          const key = `${rect.x},${rect.y},${rect.w},${rect.h}`;
          let retained = reads.get(key);
          if (!retained) {
            const rgba = readRegion(rect);
            if (!rgba) return null;
            retained = [rect, rgba];
            reads.set(key, retained);
          }
          usedReads.push(retained);
          return retained[1].slice();
        },
      });
      // Keep only crops referenced by the current list so marking and removing
      // points indefinitely cannot accumulate readback memory.
      for (const [key, value] of reads) if (!usedReads.includes(value)) reads.delete(key);
      if (!draft.patches?.length || !current()) return { components: draft.components, visible: false };

      const next = prepare(draft.patches, draft.components);
      const fail = { components: draft.components, visible: false };
      if (!admitPredictedDocumentByteGrowth({
        beforeDocument: document,
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(next.after),
        historyBytes: history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: next.bytes,
      }).admitted) return fail;
      let installed = false;
      try {
        next.install();
        installed = true;
        const shown = port.preview({
          kind: 'show', ownerToken, sourceDocument: document,
          previewDocument: next.after, affectedEffectNodeIds: [],
          presentation: copy.presentation,
          onCleared: () => {
            next.dispose(bridge);
            if (staged === next) {
              lease = null;
              staged = null;
              onLost();
            }
          },
        });
        if (shown.code !== 'shown') {
          next.dispose(bridge);
          return fail;
        }
        staged = next;
        lease = shown.leaseToken;
        shownReads = usedReads;
        const presented = await port.awaitDisplayed(ownerToken, shown.leaseToken);
        if (staged !== next || lease !== shown.leaseToken) return fail;
        if (!presented || !current()) {
          clear();
          return fail;
        }
        displayed = true;
        return { components: draft.components, visible: true };
      } catch {
        if (staged === next) clear();
        else if (installed) next.dispose(bridge);
        return fail;
      }
    },
    keep() {
      if (!staged || !lease || !displayed || !current()
        || staged.components.some(component => component.status === 'refused')) return null;
      const step = staged;
      const expectedReads = shownReads;
      clear();
      if (!current() || expectedReads.some(([rect, expected]) => {
        const actual = readRegion(rect);
        return !actual || actual.length !== expected.length || actual.some((value, i) => value !== expected[i]);
      })) {
        reads.clear();
        return null;
      }

      try {
        step.install();
        if (current()) {
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            copy.repairName, document, step.after, step.install, step.dispose, undefined, step.bytes,
          );
          const command = commandPublishedForWitness(witness);
          if (command) return { command, components: step.components };
        }
      } catch {
        // A thrown observer may follow publication. Leave referenced resources
        // resident and allow the editor's History witness to settle the command.
      }
      if (useEditorStore.getState().document === document) step.dispose();
      return null;
    },
    release() {
      clear();
      reads.clear();
    },
  };
}
