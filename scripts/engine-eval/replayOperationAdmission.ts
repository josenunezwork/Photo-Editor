import { realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { EVAL_TASK_SETS, type EvalTaskDefinition } from './types';
import { loadEvalTaskSelection, resolveEvalPhotoPath } from './tasks';
import { readImageRgba } from './imageIo';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE, generalImageOperationReplyAllowed, type GeneralImageOperation,
  type GeneralImageOperationPlanReply } from '@/lib/automation/generalImage/operationRegistry';
import { executeGeneralImageOperationPlan } from '@/lib/automation/generalImage/operationPlanRunner';
import { measureGeneralImageOperationScene, type GeneralImageOperationFacts } from '@/lib/automation/generalImage/operationSceneFacts';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { downsampleWholePhotoRgba, planWholePhotoScale } from '@/lib/automation/generalImage/wholePhotoScale';
import { generalImageUpscaleDimensions, generalImageUpscaleRequestForSource, generalImageUpscaleRefusal } from '@/lib/automation/generalImage/upscale';
import { requestContract } from '@/lib/automation/generalImage/requestContract';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

const cannot = { kind: 'operation-cannot' } as const;
const white = { kind: 'replace-background', parameters: { mode: 'solid', red: 255, green: 255, blue: 255 } } as const;

function stub(task: EvalTaskDefinition, facts: GeneralImageOperationFacts): GeneralImageOperationPlanReply {
  if (task.followup) return cannot;
  const { scene } = facts;
  const corner = scene.corners.length === 1 ? scene.corners[0] : undefined;
  const remove = corner && { kind: 'remove-corner-mark', parameters: { corner } } as const;
  const operations: GeneralImageOperation[] = [];
  switch (task.category) {
    case 'old-badge':
      if (!remove || /bottom-right|lower-right/iu.test(task.prompt) && corner !== 'bottom-right') return cannot;
      operations.push(remove);
      break;
    case 'framing':
    case 'catalogue':
      if (!scene.subject || scene.backdrop === 'uncertain' || !remove) return cannot;
      operations.push(remove, { kind: 'frame', parameters: { width: 1000, height: 1000, square: true, margin: 0, marginPixels: 80 } }, white);
      break;
    case 'upscale': {
      const request = generalImageUpscaleRequestForSource(task.prompt, scene.working) ?? requestContract(task.prompt).targetSize;
      if (!request || !scene.upscale) return cannot;
      const { width, height } = generalImageUpscaleDimensions(scene.working, request);
      if (generalImageUpscaleRefusal(scene.working, { width, height })) return cannot;
      operations.push({ kind: 'upscale', parameters: { scale: 1, width, height } });
      break;
    }
    // The registered scenes require selective cleanup, isolated tone, or a crop constrained by protected people.
    default:
      return cannot;
  }
  return { kind: 'operation-plan', operations };
}

function prohibited(path: string): boolean {
  return path.split(/[\\/]/u).some(segment => /^(?:heldout|holdout)(?:$|[-_])/iu.test(segment));
}

async function replay() {
  const args = process.argv.slice(2);
  if (args.length > 1) throw new Error('Pass at most one development photo root.');
  const { tasks, defaultPhotoRoot } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const root = resolve(args[0] ?? defaultPhotoRoot);
  if (prohibited(root)) throw new Error('The replay takes development photos only.');
  const families = new Map<string, { tasks: number; members: number; admitted: number; planAdmitted: number; covered: number }>();
  let plans = 0, admittedPlans = 0;
  for (const task of tasks) {
    const family = families.get(task.category) ?? { tasks: 0, members: 0, admitted: 0, planAdmitted: 0, covered: 0 };
    family.tasks++;
    families.set(task.category, family);
    for (const [index, path] of task.photoPaths.entries()) {
      if (prohibited(path)) throw new Error(`Unexpected fixture in development task ${task.id}.`);
      const candidate = resolveEvalPhotoPath(path, root);
      if (prohibited(candidate)) throw new Error(`Unexpected fixture path in development task ${task.id}.`);
      const photo = await realpath(candidate);
      if (prohibited(photo) || relative(root, photo).startsWith('..')) throw new Error(`Unexpected fixture target in development task ${task.id}.`);
      const native = await readImageRgba(photo);
      const scale = planWholePhotoScale(native.width, native.height);
      if (!scale) throw new Error(`Could not size development fixture ${task.id}.`);
      const working = { width: scale.requestWidth, height: scale.requestHeight };
      const rgba = scale.downscaled ? downsampleWholePhotoRgba(native.data, native.width, native.height, working.width, working.height) : native.data;
      const pixels = encodeGeneralImagePixels(working.width, working.height, rgba);
      const facts = pixels && measureGeneralImageOperationScene(pixels, native, undefined, true);
      if (!facts) throw new Error(`Could not measure development fixture ${task.id}.`);
      const operationScene = facts.scene;
      const goal = task.followup
        ? `The input shows the first draft of this request: "${task.followup.originalGoal}" The user's follow-up on that draft: "${task.prompt}"`
        : task.prompt;
      const reply = stub(task, facts);
      family.members++;
      plans += Number(reply.kind === 'operation-plan');
      const request: GeneralImageModelRequest = {
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'offline-replay', intentEpoch: 0, role: 'planner', goal,
        operationScene, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
        shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 0,
        previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
        requirements: [{ id: 'req-1', text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters), status: 'open' }], remainingInspections: 0, remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
        assets: [{ id: 'source', role: 'source', name: 'Development photo', ...working }],
        previews: [renderGeneralImagePreviewFromBytes(working.width, working.height, facts.source.data, 'source', 'source',
          GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
      };
      const parsed = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)));
      const client = parseGeneralImageProposalForRole(JSON.parse(JSON.stringify(reply)), 'planner');
      let admitted = false, covered = false;
      if (parsed && client && generalImageOperationReplyAllowed(client, parsed.operationScene, parsed.goal)) {
        const contract = prepareGeneralImageModelContract(parsed);
        const result = validateGeneralImageModelProposal({ proposal: client }, parsed);
        admitted = result.kind === reply.kind && contract.previews.length === 1;
        // This is routing evidence. Upscale's image model and fidelity are exercised by controller tests, not by this replay.
        covered = admitted && reply.kind === 'operation-plan' && (reply.operations[0]?.kind === 'upscale'
          || executeGeneralImageOperationPlan(reply, facts) !== null);
      }
      family.admitted += Number(admitted);
      family.planAdmitted += Number(admitted && reply.kind === 'operation-plan');
      admittedPlans += Number(admitted && reply.kind === 'operation-plan');
      family.covered += Number(covered);
      console.log(JSON.stringify({ id: task.id, family: task.category, member: index + 1, reply: reply.kind,
        operations: reply.kind === 'operation-plan' ? reply.operations.map(operation => operation.kind) : [],
        admitted, route: covered ? 'covered' : 'fall-through' }));
    }
  }
  console.log(JSON.stringify({ tasks: tasks.length, plans, admittedPlans, families: Object.fromEntries(families) }));
  if (plans === 0 || admittedPlans / plans < 0.95 || [...families.values()].some(family => family.admitted !== family.members)) {
    throw new Error('Offline admission did not meet its threshold.');
  }
}

await replay();
