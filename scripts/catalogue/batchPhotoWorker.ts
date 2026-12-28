import { worker as consistencyWorker } from './consistencyIO';
import { oneShapePhoto, type OneShapeWork } from './oneShapeIO';
import { overlayPhoto, type OverlayWork } from './sharedOverlayIO';
import type { PhotoCheckWork } from './photoCheckMeasure';
import type { MarketplaceWork } from '../marketplaceBatch/pipeline';
import type { RoleBatchWork } from './roleProgramBatch';
import type { CatalogueEditorSession, EditorWork } from './editorSession';

type Request =
  | { operation: 'consistency'; work: Parameters<typeof consistencyWorker>[0] }
  | { operation: 'one-shape'; work: OneShapeWork }
  | { operation: 'overlay'; work: OverlayWork }
  | { operation: 'photo-check'; work: PhotoCheckWork }
  | { operation: 'marketplace'; work: MarketplaceWork }
  | { operation: 'role'; work: RoleBatchWork }
  | { operation: 'editor'; work: EditorWork };

let marketplace: Promise<ReturnType<typeof import('../marketplaceBatch/pipeline').marketplacePhotoWorker>> | undefined;
let role: Promise<ReturnType<typeof import('./roleProgramBatch').roleBatchWorker>> | undefined;
let editor: Promise<CatalogueEditorSession> | undefined;

async function execute(request: Request) {
  switch (request.operation) {
    case 'consistency': return consistencyWorker(request.work);
    case 'one-shape': return oneShapePhoto(request.work);
    case 'overlay': return overlayPhoto(request.work);
    case 'photo-check': return (await import('./photoCheckMeasure')).checkPhoto(request.work);
    case 'marketplace': {
      const worker = await (marketplace ??= import('../marketplaceBatch/pipeline').then(module => module.marketplacePhotoWorker()));
      return worker.request(request.work);
    }
    case 'role': {
      const worker = await (role ??= import('./roleProgramBatch').then(module => module.roleBatchWorker()));
      return worker.request(request.work);
    }
    case 'editor': {
      const session = await (editor ??= import('./editorSession').then(module => module.startCatalogueEditorSession()).catch(error => {
        editor = undefined;
        throw error;
      }));
      if (request.work.kind === 'start') return { startupMs: session.startupMs };
      if (request.work.kind === 'analyze') return session.analyzeSource(request.work.input);
      return session.renderCandidate(request.work.input);
    }
  }
}

process.on('message', async (request: Request) => {
  try {
    const result = await execute(request);
    if (process.connected) process.send?.({ result });
  } catch (error) {
    if (process.connected) process.send?.({ error: error instanceof Error ? error.message : String(error) });
  }
});
process.on('disconnect', () => {
  const cleanup = async () => {
    await (await marketplace?.catch(() => undefined))?.close();
    await (await role?.catch(() => undefined))?.close();
    await (await editor?.catch(() => undefined))?.close();
  };
  void cleanup().finally(() => process.exit(0));
});
