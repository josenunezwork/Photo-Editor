// @ts-check
/** The workers a batch starts in numbers. One that is not here runs from source, as before. */
export const WORKERS = ['batchPhotoWorker', 'releaseQualifyWorker', 'methodWorker', 'sharedObjectModel']
  .map(name => `scripts/catalogue/${name}.ts`);

/** A worker's file inside a build folder. @param {string} worker */
export const builtWorker = worker => worker.replace(/^scripts\//, '').replace(/\.ts$/, '.mjs');
