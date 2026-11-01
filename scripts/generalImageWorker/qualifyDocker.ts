/** Actual-container checks supplement the runner's inspected confinement contract. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { GeneralImageDockerRunner, GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';

const socket = process.argv[2] ?? '/var/run/docker.sock';
const exec = promisify(execFile);
async function docker(args: string[]): Promise<string> {
  return (await exec('docker', ['--host', `unix://${socket}`, ...args], { timeout: 10_000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: '/dev/null' } })).stdout.trim();
}
const runner = new GeneralImageDockerRunner({ dockerSocket: socket });
const ownership = createServer(connection => connection.destroy());
await new Promise<void>((resolve, reject) => { ownership.once('error', reject); ownership.listen(48732, '127.0.0.1', resolve); });
const bytes = Buffer.alloc(4 * 4 * 4);
for (let i = 0; i < bytes.length; i += 4) bytes.set([100, 60, 30, 255], i);
const source: GeneralImageAsset = { id: 'source', name: 'Fixture', role: 'source', width: 4, height: 4, rgbaBase64: bytes.toString('base64') };
const reference: GeneralImageAsset = { ...source, id: 'reference', role: 'reference', rgbaBase64: Buffer.alloc(bytes.length, 128).toString('base64') };
const candidateProgram = (body: string) => `def edit(images, context):\n${body.split('\n').map(line => `    ${line}`).join('\n')}\n    return {"pixels": out, "summary": "qualified fixture", "measurements": {}}`;
async function outcome(name: string, program: string, assets: GeneralImageAsset[] = [source]): Promise<GeneralImageExperimentOutcome> {
  return runner.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: name, intentEpoch: 0, assets, program }, new AbortController().signal);
}
async function experiment(name: string, body: string, assets: GeneralImageAsset[] = [source]) {
  const result = await outcome(name, candidateProgram(body), assets);
  assert.equal(result.kind, 'candidate');
  return Buffer.from(result.pixels.rgbaBase64, 'base64');
}
const positive = `gimpshop-readonly-control-${randomBytes(8).toString('hex')}`;
try {
  if (!await runner.available()) throw new Error('A supported local Linux Docker socket and fixed image are required.');
  // The same UID can write this path when the root is writable; EROFS below
  // therefore tests the mount restriction, rather than ordinary UID permissions.
  assert.equal(await docker(['run', '--name', positive, '--rm', '--network', 'none', '--user', '65534:65534', '--cap-drop', 'ALL', '--entrypoint', 'python', GENERAL_IMAGE_DOCKER_IMAGE, '-c', 'open("/var/tmp/gimpshop-control", "w").write("ok"); print("WRITABLE")']), 'WRITABLE');
  await experiment('confinement', `import os, errno
assert os.getuid() == 65534
assert os.stat("/var/tmp").st_mode & 0o002
try:
    open("/var/tmp/gimpshop-control", "w")
    raise AssertionError("root unexpectedly writable")
except OSError as error:
    assert error.errno == errno.EROFS
open("/tmp/scratch", "w").write("ok")
assert os.listdir("/sys/class/net") == ["lo"]
assert not any(line.split()[1] == "00000000" for line in open("/proc/net/route").readlines()[1:])
assert "OPENAI_API_KEY" not in os.environ
assert not os.path.exists("/host")
out = images["source"].copy()`);
  const recolor = await experiment('recolor', 'out = images["source"].copy()\nout[:, :, 1] = 200');
  const expectedRecolor = Buffer.from(bytes);
  for (let i = 1; i < expectedRecolor.length; i += 4) expectedRecolor[i] = 200;
  assert.deepEqual(recolor, expectedRecolor);
  const transparent = await experiment('removal', 'out = images["source"].copy()\nout[:, :2, :] = 0');
  const expectedTransparent = Buffer.from(bytes);
  for (let y = 0; y < 4; y += 1) expectedTransparent.fill(0, y * 16, y * 16 + 8);
  assert.deepEqual(transparent, expectedTransparent);
  const pasted = await experiment('reference-paste', 'out = images["source"].copy()\nout[1:3, 1:3, :] = images["reference"][1:3, 1:3, :]', [source, reference]);
  const expectedPaste = Buffer.from(bytes);
  for (let y = 1; y < 3; y += 1) expectedPaste.fill(128, y * 16 + 4, y * 16 + 12);
  assert.deepEqual(pasted, expectedPaste);
  const methodProgram = candidateProgram('out = images["source"].copy()\nout[:, :, 1] = int(context["parameters"]["green"])\nout[0, 0, 0] = images[context["referenceBindings"]["sample"]][0, 0, 0]');
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Recolor sample', purpose: 'Apply a controlled channel value', appliesWhen: 'The input has an admitted reference', excludes: '', guidance: '', parameters: [{ name: 'green', type: 'number', min: 0, max: 255, default: 200 }], referenceSlots: [{ name: 'sample', required: true }], artifact: { kind: 'python', program: methodProgram } };
  const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'green', value: 200 }], referenceBindings: [{ name: 'sample', assetId: 'reference' }] };
  const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const methodResult = await runner.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'method-data', intentEpoch: 0, assets: [source, reference], program: methodProgram, method }, new AbortController().signal);
  assert.equal(methodResult.kind, 'candidate');
  const expectedMethod = Buffer.from(expectedRecolor); expectedMethod[0] = 128;
  assert.deepEqual(Buffer.from(methodResult.pixels.rgbaBase64, 'base64'), expectedMethod);
  const observation = await outcome('observation', 'def edit(images, context):\n    return {"kind": "observation", "summary": "localized area only", "measurements": {"area pixels": 16}}');
  assert.deepEqual(observation, { kind: 'observation', report: { summary: 'localized area only', measurements: { 'area pixels': 16 } } });
  const secret = 'never-return-this-secret';
  const compileRefusal = await outcome('compile-refusal', 'def edit(images, context)');
  assert.deepEqual(compileRefusal, { kind: 'refused', diagnostic: { stage: 'compile', code: 'syntax-error', exceptionClass: 'SyntaxError', programLine: 1 } });
  const executeRefusal = await outcome('execute-refusal', `def edit(images, context):\n    raise RuntimeError("${secret}")`);
  assert.deepEqual(executeRefusal, { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: 2 } });
  const resultRefusal = await outcome('result-refusal', 'def edit(images, context):\n    return {"pixels": "not-an-image", "summary": "invalid", "measurements": {}}');
  assert.deepEqual(resultRefusal, { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: 'ValueError', programLine: null } });
  const omittedPixels = await outcome('omitted-pixels', 'def edit(images, context):\n    return {"summary": "missing pixels", "measurements": {}}');
  assert.deepEqual(omittedPixels, { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: 'ValueError', programLine: null } });
  const nullCandidatePixels = await outcome('null-candidate-pixels', 'def edit(images, context):\n    return {"kind": "candidate", "pixels": None, "summary": "missing pixels", "measurements": {}}');
  assert.deepEqual(nullCandidatePixels, { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: 'ValueError', programLine: null } });
  assert.equal(JSON.stringify([compileRefusal, executeRefusal, resultRefusal, omittedPixels, nullCandidatePixels]).includes(secret), false);
  const abort = new AbortController();
  const pending = runner.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'stop-proof', intentEpoch: 0, assets: [source], program: 'def edit(images, context):\n    while True: pass' }, abort.signal).then(() => false, () => true);
  const deadline = Date.now() + 10_000;
  let running = '';
  while (!running && Date.now() < deadline) running = await docker(['ps', '--quiet', '--filter', 'label=gimpshop.general-image-worker=1']);
  assert.ok(running, 'The Stop probe must reach a running container.');
  abort.abort();
  await runner.cancel('stop-proof');
  assert.equal(await pending, true);
  assert.equal(await docker(['ps', '--all', '--quiet', '--filter', 'label=gimpshop.general-image-worker=1']), '');
  assert.deepEqual(await experiment('after-stop', 'out = images["source"].copy()'), bytes);
  process.stdout.write('GENERAL_IMAGE_OCI_QUALIFICATION=PASS\nThree pixel methods, observation-only output, closed compile/execute/result diagnostics, inspected confinement, EROFS positive control, Stop/removal, and next-job recovery passed.\nNetwork evidence is effective no-network configuration plus interface/route inspection; no external connectivity claim is made.\n');
} finally {
  try {
    await runner.drain();
    const leftover = await docker(['ps', '--all', '--quiet', '--filter', `name=^/${positive}$`]);
    if (leftover) await docker(['rm', '--force', positive]);
  } finally { await new Promise<void>(resolve => ownership.close(() => resolve())); }
}
