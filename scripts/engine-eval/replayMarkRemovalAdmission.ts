import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE, generalImageOperationReplyAllowed } from '@/lib/automation/generalImage/operationRegistry';
import { generalImageRemovalWindow, type GeneralImageRemovalLocation } from '@/lib/automation/generalImage/operationRemoval';
import { measureGeneralImageOperationScene } from '@/lib/automation/generalImage/operationSceneFacts';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba, planWholePhotoScale } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { describeGeneralImagePythonTools } from '../generalImageWorker/pythonToolCatalog';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import cases from './devMarkRemovalCases.json';
import { readImageRgba } from './imageIo';

const out = process.argv[2];
if (!out || process.argv.length !== 3) throw new Error('Supply the prepared development artifact directory.');
const root = resolve(out);
const tools = qualifiedGeneralImagePythonTools({
  imageId: 'sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3',
  revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
});
const fullManualBytes = Buffer.byteLength(JSON.stringify(describeGeneralImagePythonTools(tools)));

const rows = [];
for (const { id, goal } of cases) {
  const fixture = join(root, id);
  const nativeImage = await readImageRgba(join(fixture, 'marked.png'));
  const native = { width: nativeImage.width, height: nativeImage.height };
  const { location, sourceSha256 } = JSON.parse(await readFile(join(fixture, 'meta.json'), 'utf8')) as {
    location: GeneralImageRemovalLocation; sourceSha256: string;
  };
  const scale = planWholePhotoScale(native.width, native.height);
  if (!scale) throw new Error(`Cannot size ${id}`);
  const working = { width: scale.requestWidth, height: scale.requestHeight };
  const data = scale.downscaled ? downsampleWholePhotoRgba(nativeImage.data, native.width, native.height, working.width, working.height) : nativeImage.data;
  const pixels = encodeGeneralImagePixels(working.width, working.height, data);
  const facts = pixels && measureGeneralImageOperationScene(pixels, native);
  if (!facts) throw new Error(`Cannot measure ${id}`);
  const operationScene = { ...facts.scene, markRemoval: true as const };
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: id, intentEpoch: 0, role: 'planner', goal, operationScene,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 0,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
    assets: [{ id: 'source', role: 'source', name: 'Development photo', ...working }],
    previews: [renderGeneralImagePreviewFromBytes(working.width, working.height, data, 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
  };
  const parsed = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)));
  const proposal = { kind: 'operation-plan', operations: [{ kind: 'remove-mark', parameters: location }] };
  const reply = parseGeneralImageProposalForRole(JSON.parse(JSON.stringify(proposal)), 'planner');
  const window = generalImageRemovalWindow(location, native);
  let admitted = false;
  let helperManualBytes = 0;
  if (parsed && reply && window && generalImageOperationReplyAllowed(reply, parsed.operationScene, goal)) {
    bindGeneralImagePythonToolContext(parsed, tools, () => true);
    const contract = prepareGeneralImageModelContract(parsed);
    const model = validateGeneralImageModelProposal({ proposal }, parsed);
    admitted = model.kind === 'operation-plan' && contract.previews.length === 1 && JSON.stringify(contract.schema).includes('remove-mark');
    helperManualBytes = Buffer.byteLength(JSON.stringify(JSON.parse(contract.metadata).helperManual));
  }
  const row = { id, native, sourceSha256, admitted, window, helperManualBytes, fullManualBytes };
  rows.push(row);
  console.log(JSON.stringify(row));
}
await writeFile(join(root, 'admission.json'), JSON.stringify(rows, null, 2) + '\n');
const source = await readFile(new URL('../generalImageWorker/measuredMarkRemoval.py', import.meta.url), 'utf8');
const program = prepareGeneralImageProgram(source + '\n_MEASURED_REMOVAL_INPAINT_QUALIFIED = True');
if (!program) throw new Error('The same local worker program exceeds its sandbox limit.');
await writeFile(join(root, 'prepared-removal.py'), program.program);
if (rows.some(row => !row.admitted)) process.exitCode = 1;
