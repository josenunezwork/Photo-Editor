// @ts-check
export const WORKERS = ['batchPhotoWorker', 'releaseQualifyWorker', 'methodWorker', 'sharedObjectModel']
  .map(name => `scripts/catalogue/${name}.ts`);
