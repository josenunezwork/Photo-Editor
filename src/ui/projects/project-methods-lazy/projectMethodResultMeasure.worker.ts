import { measureResultTask, type ResultMeasureReply, type ResultMeasureTask } from './projectMethodResultDifference';

// Most Different First's per-row measure, off the page: a 2048-3000 px result takes 15-30 ms to scale and measure.
const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ResultMeasureTask>) => void;
  postMessage: (reply: ResultMeasureReply) => void;
};
scope.onmessage = ({ data }) => scope.postMessage(measureResultTask(data));
