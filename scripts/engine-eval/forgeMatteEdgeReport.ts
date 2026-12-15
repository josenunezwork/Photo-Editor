import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { applyLayerReframe } from '@/lib/automation/generalImage/layerProgramRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { GeneralImageDockerRunner } from '../generalImageWorker/dockerRunner';
import { availableWorkerLayerSources, executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from '../generalImageWorker/pythonToolContext';
import { resolveSafeDevPhotoPath } from './forge';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { forgeMatteEdge, MATTE_EDGE_CASES } from './forgeMatteEdge';

function readPhoto(path: string): Raster {
  const decoded = execFileSync(resolveIsolatedPython(), ['-c', `
from PIL import Image, ImageOps
import struct, sys
with Image.open(sys.argv[1]) as src:
    photo = ImageOps.exif_transpose(src).convert("RGBA")
    sys.stdout.buffer.write(struct.pack(">II", *photo.size))
    sys.stdout.buffer.write(photo.tobytes())
`, path], { maxBuffer: 60 * 1024 * 1024 });
  return { width: decoded.readUInt32BE(0), height: decoded.readUInt32BE(4), data: new Uint8Array(decoded.subarray(8)) };
}

function writePng(path: string, { width, height, data }: Raster): void {
  const raw = `${path}.rgba`;
  writeFileSync(raw, data);
  const fd = openSync(raw, 'r');
  try {
    execFileSync(resolveIsolatedPython(), ['-c', `
from PIL import Image
import sys
Image.frombytes("RGBA", (int(sys.argv[2]), int(sys.argv[3])), sys.stdin.buffer.read()).save(sys.argv[1])
`, path, String(width), String(height)], { stdio: [fd, 'pipe', 'pipe'], timeout: 30_000 });
  } finally {
    closeSync(fd);
    unlinkSync(raw);
  }
}

const output = '.tmp/forge-matte-edge';
const args = process.argv.slice(2).filter(arg => arg !== '--');
const nativeKeep = args.includes('--time-12mp');
const paths = args.filter(arg => arg !== '--time-12mp');
if (paths.length === 0) throw new Error('Pass one or more development photo paths.');

const image = 'gimpshop/general-image-worker:cx-lama1-v4';
const dockerSocket = join(homedir(), '.colima/gimpshop-image-agent/docker.sock');
const imageId = execFileSync('docker', ['--host', `unix://${dockerSocket}`, 'image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8' }).trim();
const runner = new GeneralImageDockerRunner({
  dockerSocket, image, namespace: `forge-edge-${process.pid}`,
  pythonToolQualification: { imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION },
});
if (!await runner.available()) throw new Error('The local image worker is unavailable.');
const worker: GeneralImageWorkerPort = {
  status: async () => { throw new Error('Truth Factory uses the local layer source directly.'); },
  propose: async () => { throw new Error('Truth Factory does not call a model provider.'); },
  experiment: (...input) => runner.experiment(...input),
  imageEdit: async () => { throw new Error('Truth Factory does not call an image provider.'); },
  cancel: id => runner.cancel(id),
  runLayerSource: (request, signal) => executeWorkerLayerSource(request, runner, signal),
};

const rows = [];
mkdirSync(output, { recursive: true });
for (const photoPath of paths) {
  const path = await resolveSafeDevPhotoPath(photoPath);
  const photo = readPhoto(path);
  const name = basename(path).replace(/\.[^.]+$/, '');
  for (const kind of MATTE_EDGE_CASES) {
    const sample = forgeMatteEdge(photo, path, kind);
    const encoded = encodeGeneralImagePixels(photo.width, photo.height, sample.source.data);
    if (!encoded) throw new Error('This photo exceeds the working Source limit.');
    const runSource = createGeneralImageProgramWorkerSources(worker, {
      source: { ...encoded, id: 'source', name, role: 'source' }, nativeSize: photo,
      workingBytes: sample.source.data, assets: [], layerSources: availableWorkerLayerSources(runner),
      sceneModel: null, taskId: `forge-edge-${kind}`, signal: new AbortController().signal,
      dispatchGenerativeSource: async () => { throw new Error('Generative Sources are unavailable in this proof.'); },
    });
    await sample.renderUnmixedTruth(runSource);
    const before = await sample.execute(true, runSource);
    const start = performance.now();
    const after = await sample.execute(false, runSource);
    const elapsed = performance.now() - start;
    const outside = sample.outside(after.raster);
    if (outside.violatedPixels) throw new Error(`${kind} wrote ${outside.violatedPixels} pixels outside the modeled band.`);
    rows.push({
      photo: name, dimensions: `${photo.width}×${photo.height}`, kind,
      before: sample.imageBandError(before.raster), after: sample.imageBandError(after.raster),
      holesBefore: sample.imageBandError(before.raster, sample.interiorBand), holesAfter: sample.imageBandError(after.raster, sample.interiorBand),
      milliseconds: elapsed,
    });
    const outputDir = join(output, name, kind);
    mkdirSync(outputDir, { recursive: true });
    writePng(join(outputDir, 'before.png'), before.raster);
    writePng(join(outputDir, 'after.png'), after.raster);
    writePng(join(outputDir, 'truth.png'), sample.truth);

    if (nativeKeep && kind === 'tone') {
      const scale = Math.sqrt(12_000_000 / (photo.width * photo.height));
      const width = Math.ceil(photo.width * scale), height = Math.ceil(photo.height * scale);
      const upscale = (input: Raster) => applyLayerReframe(input, { kind: 'upscale', scale, width, height }, null, 'native-keep').raster;
      const native = forgeMatteEdge(upscale(photo), path, kind);
      const beforeSteps = buildLayerProgramOperationRaster(before).programSteps!;
      const afterSteps = buildLayerProgramOperationRaster(after).programSteps!;
      const nativeBefore = renderLayerProgramPublication(native.source, beforeSteps).after;
      const nativeStart = performance.now();
      const nativeAfter = renderLayerProgramPublication(native.source, afterSteps).after;
      rows.push({
        photo: name, dimensions: `${width}×${height}`, kind: 'native tone Keep',
        before: native.imageBandError(nativeBefore), after: native.imageBandError(nativeAfter),
        milliseconds: performance.now() - nativeStart,
      });
      writePng(join(outputDir, 'native-source.png'), native.source);
      writePng(join(outputDir, 'native-keep.png'), nativeAfter);
    }
  }
}
console.log(JSON.stringify(rows, null, 2));
