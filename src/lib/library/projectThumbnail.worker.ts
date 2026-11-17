import { renderProjectThumbnail } from './projectThumbnailRender';
import type { ProjectThumbnailRequest } from './projectThumbnailWorkerClient';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ProjectThumbnailRequest>) => void) | null;
  postMessage(message: unknown): void;
};

scope.onmessage = event => {
  void renderProjectThumbnail(event.data).then(
    result => scope.postMessage(result),
    () => scope.postMessage(null),
  );
};
