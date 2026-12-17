import { encodePngWasm, PNG_WASM_PACK_MODE } from '@/lib/export/pngWasmEncode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resampleComposite } from '@/lib/marketplace/resample';
import { decodeSource } from './admission';
import { filenameFor, hashBytes, LIMITS, pendingOutcomes, targetReason, type RunRequest, type WorkerReply } from './contract';
import { planFit } from './plan';

/** Serial source decoding keeps source copies and resampler scratch independent of batch length. */
export async function processPack(request: RunRequest, send: (reply: WorkerReply) => void): Promise<void> {
  const { files, targets, generation } = request;
  if (files.length > LIMITS.sources || targets.length > LIMITS.targets || request.srgb !== true) throw new Error('batch-limit');
  let retained = 0, totalWork = 0;
  const previewReservation = Math.max(0, ...targets.filter(t => !targetReason(t, targets)).map(t => t.width * t.height * 4));
  const seen = new Map<string, number>();
  const rows = pendingOutcomes(files, targets);
  for (let sourceIndex = 0; sourceIndex < files.length; sourceIndex++) {
    const file = files[sourceIndex]!;
    let sourceHash: string | undefined, duplicateOf: number | undefined;
    let source: Awaited<ReturnType<typeof decodeSource>> | undefined, failure: string | undefined;
    try {
      if (file.size > LIMITS.sourceBytes) throw new Error('source-bytes-limit');
      const bytes = new Uint8Array(await file.arrayBuffer());
      sourceHash = await hashBytes(bytes);
      duplicateOf = seen.get(sourceHash);
      if (duplicateOf === undefined) seen.set(sourceHash, sourceIndex);
      source = await decodeSource(bytes);
    } catch (e) { failure = e instanceof Error ? e.message : 'invalid-png'; }
    for (const row of rows.filter(r => r.sourceIndex === sourceIndex)) {
      try {
        const invalidTarget = targetReason(row.target, targets);
        if (failure || invalidTarget || !source) throw new Error(failure ?? invalidTarget ?? 'invalid-png');
        const plan = planFit(source, row.target);
        const reservation = 5 * row.target.width * row.target.height + 65536;
        if (retained + reservation + previewReservation > LIMITS.retainedBytes) throw new Error('retained-memory-limit');
        if (totalWork + plan.work > LIMITS.totalWork) throw new Error('batch-work-limit');
        totalWork += plan.work;
        const alpha = new Float32Array(source.width * source.height).fill(1);
        const rgba = resampleComposite({ foreground: source, alpha, transform: plan.transform }).rgba;
        const raster = { width: row.target.width, height: row.target.height, data: rgba };
        const encoded = await encodePngWasm(rgba, raster.width, raster.height, PNG_WASM_PACK_MODE) ?? encodeRgba8Png(raster);
        if (encoded.byteLength > reservation) throw new Error('retained-memory-limit');
        const bytes = new Uint8Array(encoded);
        const hash = await hashBytes(bytes);
        retained += reservation;
        send({ generation, outcome: { ...row, state: 'ready', sourceHash, duplicateOf,
          filename: filenameFor(row, sourceHash!), hash, bytes } });
      } catch (e) {
        send({ generation, outcome: { ...row, state: 'held', sourceHash, duplicateOf, reason: e instanceof Error ? e.message : 'processing-failed' } });
      }
    }
  }
  send({ generation, done: true });
}
