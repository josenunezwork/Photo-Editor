import { refineSubjectCutout, type SubjectCutoutGrid } from './subjectCutoutRefinement';

self.onmessage = (event: MessageEvent<{ width: number; height: number; rgba: Uint8Array; seed: Uint8Array; grid: SubjectCutoutGrid }>) => {
  try {
    const { width, height, rgba, seed, grid } = event.data;
    const result = refineSubjectCutout({ width, height, rgba }, seed, grid);
    self.postMessage({ result }, { transfer: [result.buffer] });
  } catch {
    self.postMessage({ result: null });
  }
};
