import { realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { EVAL_TASK_SETS, type EvalTaskDefinition } from './types';
import { loadEvalTaskSelection, resolveEvalPhotoPath } from './tasks';
import { readImageRgba } from './imageIo';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE, generalImageOperationAllowedForGoal, generalImageOperationReplyAllowed, type GeneralImageLocalSkillKind, type GeneralImageOperation,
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
  const reply: GeneralImageOperationPlanReply = { kind: 'operation-plan', operations };
  return operations.every(operation => generalImageOperationAllowedForGoal(operation.kind, scene, task.prompt))
    ? reply : cannot;
}


const localSkillExamples: Readonly<Record<GeneralImageLocalSkillKind, GeneralImageOperation>> = {
  'recolor-surface': { kind: 'recolor-surface', parameters: { left: 1500, top: 1500, right: 8500, bottom: 8500, red: 30, green: 70, blue: 120 },
    variants: [{ strength: 0.8, featherPx: 1 }, { strength: 1, featherPx: 2 }] },
  'ground-composite': { kind: 'ground-composite', parameters: { left: 1500, top: 1500, right: 8500, bottom: 8500,
    floorLeft: 500, floorTop: 7000, floorRight: 9500, floorBottom: 9800 },
    variants: [{ harmonize: 0.5, contact: 0.4 }, { harmonize: 0.7, contact: 0.5 }] },
  'cutout-background': { kind: 'cutout-background', parameters: { left: 1500, top: 1500, right: 8500, bottom: 8500,
    mode: 'transparent', red: 0, green: 0, blue: 0 },
    variants: [{ edgeSoftness: 0.8 }, { edgeSoftness: 1.2 }] },
  'masked-tone': { kind: 'masked-tone', parameters: { left: 1500, top: 1500, right: 8500, bottom: 8500, targetLuma: 150, direction: 'brighter' },
    variants: [{ exposureMilliEv: 400 }, { exposureMilliEv: 800 }] },
};

/** Check the structured-output shape separately from the runtime parser. */
function matchesSchema(value: unknown, schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return false;
  const rule = schema as Record<string, unknown>;
  if (Array.isArray(rule.anyOf)) return rule.anyOf.some(child => matchesSchema(value, child));
  if (Array.isArray(rule.enum) && !rule.enum.includes(value)) return false;
  switch (rule.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value) || !rule.properties || typeof rule.properties !== 'object') return false;
      const record = value as Record<string, unknown>;
      const properties = rule.properties as Record<string, unknown>;
      if (Array.isArray(rule.required) && rule.required.some(key => typeof key !== 'string' || !Object.hasOwn(record, key))) return false;
      return Object.entries(record).every(([key, item]) => Object.hasOwn(properties, key)
        ? matchesSchema(item, properties[key]) : rule.additionalProperties !== false);
    }
    case 'array':
      return Array.isArray(value) && (typeof rule.minItems !== 'number' || value.length >= rule.minItems)
        && (typeof rule.maxItems !== 'number' || value.length <= rule.maxItems)
        && value.every(item => matchesSchema(item, rule.items));
    case 'integer':
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && (rule.type !== 'integer' || Number.isInteger(value))
        && (typeof rule.minimum !== 'number' || value >= rule.minimum) && (typeof rule.maximum !== 'number' || value <= rule.maximum);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    default: return false;
  }
}

function checkReply(reply: GeneralImageOperationPlanReply, request: GeneralImageModelRequest) {
  const parsed = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)));
  const client = parseGeneralImageProposalForRole(JSON.parse(JSON.stringify(reply)), 'planner');
  if (!parsed || !client) return { request: !!parsed, client: !!client, schema: false, worker: false, allowed: false };
  const contract = prepareGeneralImageModelContract(parsed);
  const schema = contract.previews.length === 1 && matchesSchema({ proposal: reply }, contract.schema);
  const allowed = generalImageOperationReplyAllowed(client, parsed.operationScene, parsed.goal);
  let worker = false;
  try { worker = validateGeneralImageModelProposal({ proposal: reply }, parsed).kind === reply.kind; } catch { worker = false; }
  return { request: true, client: true, schema, worker, allowed };
}

function admitted(check: ReturnType<typeof checkReply>): boolean {
  return Object.values(check).every(Boolean);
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
  let plans = 0, admittedPlans = 0, cannotCount = 0;
  const skills = new Map<GeneralImageLocalSkillKind, { proposed: number; admitted: number }>();
  const taskChecks = new Map<string, boolean>();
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
      const operationScene = { ...facts.scene, localSkills: 'evaluation' as const, localSkillSegmentation: true as const };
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
      const check = checkReply(reply, request);
      const mainAdmitted = admitted(check);
      const covered = mainAdmitted && reply.kind === 'operation-plan' && (reply.operations[0]?.kind === 'upscale'
        || executeGeneralImageOperationPlan(reply, facts) !== null);
      family.admitted += Number(mainAdmitted);
      family.planAdmitted += Number(mainAdmitted && reply.kind === 'operation-plan');
      admittedPlans += Number(mainAdmitted && reply.kind === 'operation-plan');
      cannotCount += Number(reply.kind === 'operation-cannot');
      family.covered += Number(covered);
      const skillChecks = (Object.keys(localSkillExamples) as GeneralImageLocalSkillKind[])
        .filter(kind => generalImageOperationAllowedForGoal(kind, operationScene, goal))
        .map(kind => {
          const synthetic: GeneralImageOperationPlanReply = { kind: 'operation-plan', operations: [localSkillExamples[kind]] };
          const result = checkReply(synthetic, request);
          const summary = skills.get(kind) ?? { proposed: 0, admitted: 0 };
          summary.proposed++;
          summary.admitted += Number(admitted(result));
          skills.set(kind, summary);
          return { kind, ...result, admitted: admitted(result) };
        });
      const allAdmitted = mainAdmitted && skillChecks.every(item => item.admitted);
      taskChecks.set(task.id, (taskChecks.get(task.id) ?? true) && allAdmitted);
      console.log(JSON.stringify({ id: task.id, family: task.category, member: index + 1, reply: reply.kind,
        operations: reply.kind === 'operation-plan' ? reply.operations.map(operation => operation.kind) : [],
        admitted: mainAdmitted, check, route: covered ? 'covered' : 'fall-through', syntheticSkillChecks: skillChecks }));
    }
  }
  console.log(JSON.stringify({ tasks: tasks.length, taskAdmission: [...taskChecks.values()].filter(Boolean).length,
    taskTotal: taskChecks.size, plans, admittedPlans, cannotCount, syntheticSkills: Object.fromEntries(skills),
    families: Object.fromEntries(families), note: 'Synthetic skill parameters test schema and admission only. They are not model-generated plans or image-quality evidence.' }));
  if (taskChecks.size !== tasks.length || [...taskChecks.values()].filter(Boolean).length / tasks.length < 0.95
    || plans === 0 || admittedPlans / plans < 0.95 || [...skills.values()].some(skill => skill.admitted !== skill.proposed)) {
    throw new Error('Offline admission did not meet its threshold.');
  }
}

await replay();
