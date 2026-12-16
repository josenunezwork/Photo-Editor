import SelectionFillWorker from './selectionFill.worker?worker';

/** Apart from the host so unit tests can run the host without a browser `Worker`. */
export const createSelectionFillWorker = (): Worker => new SelectionFillWorker();

export { applySelectionFill, prepareSelectionFill } from './selectionFill';
export { runSelectionFillWorker } from './selectionFillWorkerHost';
