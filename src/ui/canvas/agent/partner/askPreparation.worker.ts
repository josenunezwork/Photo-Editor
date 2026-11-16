import {
  executeAskPreparationRequest,
  type AskPreparationWorkerRequest,
} from './askPreparationWorkerProtocol';

interface DedicatedWorkerGlobalLike {
  onmessage: ((event: MessageEvent<AskPreparationWorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as DedicatedWorkerGlobalLike;

workerScope.onmessage = (event: MessageEvent<AskPreparationWorkerRequest>) => {
  void executeAskPreparationRequest(event.data).then(({ response, transfer }) => {
    workerScope.postMessage(response, transfer);
  });
};
