import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useEditorStore } from '@/state/editorStore';
import type { GeneralImageAsset, GeneralImageCapture, GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import { generalImageSessionSetup } from './generalImageSessionSetup';

interface Props {
  readonly pairingAddress: string;
  readonly enabled: boolean;
  readonly capture: (signal: AbortSignal) => Promise<GeneralImageCapture | null>;
  readonly controller?: Pick<GeneralImageTaskController, 'prewarmPhoto'>;
}
interface Connection {
  readonly attempted: Set<string>;
  ready: boolean;
  unavailable: boolean;
  controller?: WeakRef<NonNullable<Props['controller']>>;
}
const connections = new Map<string, Connection>();
let observingSetup = false;
function observeSessionSetup(): void {
  if (observingSetup) return;
  observingSetup = true;
  // The cache outlives mounted views. Observe after mount, then retain cleanup across unmounts and disconnects.
  generalImageSessionSetup.subscribe(() => {
    const address = generalImageSessionSetup.get()?.pairingAddress;
    for (const key of connections.keys()) if (key !== address) connections.delete(key);
  });
}

/** Photo warmup requires a remembered preview-sharing choice for this connection. */
export function GeneralImagePhotoWarmup({ pairingAddress, enabled, capture, controller }: Props) {
  useEffect(observeSessionSetup, []);
  const setup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get, generalImageSessionSetup.get);
  const keptAddress = setup?.pairingAddress;
  const sharePreviews = setup?.sharePreviews === true;
  const document = useEditorStore(state => state.document);
  const replacementEpoch = useEditorStore(state => state.documentReplacementEpoch);
  const captureRef = useRef(capture);
  captureRef.current = capture;
  useEffect(() => {
    if (!enabled || !document || !sharePreviews || keptAddress !== pairingAddress) return;
    const connection: Connection = connections.get(pairingAddress) ?? { attempted: new Set<string>(), ready: false, unavailable: false };
    connections.set(pairingAddress, connection);
    if (controller && connection.controller?.deref() !== controller) { connection.controller = new WeakRef(controller); connection.unavailable = false; }
    if (connection.unavailable) return;
    const abort = new AbortController();
    const current = () => {
      const liveSetup = generalImageSessionSetup.get();
      return !abort.signal.aborted && liveSetup?.sharePreviews === true && liveSetup.pairingAddress === pairingAddress
        && useEditorStore.getState().document === document && useEditorStore.getState().documentReplacementEpoch === replacementEpoch;
    };
    const timer = window.setTimeout(() => { void (async () => {
      try {
        let warm: (source: GeneralImageAsset, signal: AbortSignal) => Promise<unknown>;
        if (controller) warm = (source, signal) => controller.prewarmPhoto?.(source, signal) ?? Promise.resolve(false);
        else {
          // The worker transport cannot run in offline-only builds; keep its protocols behind that boundary.
          if (!__AGENTIC_PROVIDERS__) return;
          const { createGeneralImageWorkerClient } = await import('@/lib/automation/generalImage/client');
          if (!current()) return;
          const client = createGeneralImageWorkerClient(pairingAddress);
          if (!connection.ready) {
            const status = await client.status(abort.signal);
            if (!current()) return;
            if (status.runtime !== 'ready') { connection.unavailable = true; return; }
            connection.ready = true;
          }
          if (!client.prewarmPhoto) return;
          warm = (source, signal) => client.prewarmPhoto!(source, signal);
        }
        if (!current()) return;
        const photo = await captureRef.current(abort.signal);
        if (!current() || !photo?.sourceKey) return;
        const identity = JSON.stringify([photo.binding.documentId, photo.binding.generation, photo.binding.revision, photo.sourceKey]);
        if (connection.attempted.has(identity)) return;
        // Mark before dispatch so another mounted view cannot warm the same source twice.
        connection.attempted.add(identity);
        const result = await warm(photo.asset, abort.signal);
        if (current() && result === false) connection.unavailable = true;
      } catch {
        // A stopped engine stays quiet until a person connects again through the task panel.
        if (current()) connection.unavailable = true;
      }
    })(); }, 150);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [controller, document, enabled, keptAddress, pairingAddress, replacementEpoch, sharePreviews]);
  return null;
}
