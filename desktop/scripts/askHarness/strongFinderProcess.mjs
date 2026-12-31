// The model of strongFinder.ts in a process of its own: it computes for seconds without a pause, and questions, boxes and cuts beside it would wait that long.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { folder, home, size, threads } = JSON.parse(process.argv[2]), ort = createRequire(join(home, 'package.json'))(join(home, 'node_modules/onnxruntime-web/dist/ort.node.min.js'));
ort.env.wasm.numThreads = threads;
const opened = ort.InferenceSession.create(readFileSync(join(folder, 'model.onnx')), { executionProviders: ['wasm'] });
let last = Promise.resolve();
process.on('message', ({ id, input }) => {
  last = last.then(async () => {
    try {
      const session = await opened, came = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) }), data = new Float32Array(came[session.outputNames[0]].data);
      process.send({ id, data });
    } catch (error) { process.send({ id, wrong: String(error) }); }
  });
});
// Whoever asked is gone.
process.on('disconnect', () => { process.exit(0); });
