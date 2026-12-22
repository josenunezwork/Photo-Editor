import type { QuickSelectEnvelope, QuickSelectReply, QuickSelectRequest } from './quickSelectProtocol';
import { createQuickSelectSession } from './quickSelectSession';

const scope = globalThis as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<QuickSelectEnvelope<QuickSelectRequest>>) => void): void;
  postMessage(message: QuickSelectEnvelope<QuickSelectReply>, transfer: Transferable[]): void;
};
const answer = createQuickSelectSession();

scope.addEventListener('message', ({ data }) => {
  try {
    const { reply, transfer } = answer(data.body);
    scope.postMessage({ id: data.id, body: reply }, transfer);
  } catch {
    scope.postMessage({ id: data.id, body: { kind: 'failed' } }, []);
  }
});
