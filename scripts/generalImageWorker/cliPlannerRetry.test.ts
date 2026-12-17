import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { projectAgyRequest } from './agyCliProtocol';
import { CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES, UNKNOWN_REFERENCE_HINT, formatInvalidJsonRetryMessage, formatInvalidProposalRetryMessage, formatSchemaTopLevelReminder } from './cliPlannerRetry';

const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-1',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: 'a'.repeat(64),
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
  journal: [],
  previews: [],
  feedback: '',
  shareEvidence: false,
  remainingInspections: 4,
  observations: [],
  userDirections: [],
  previousProgram: null,
  remainingExperiments: 8,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
  step: 1,
};

describe('schema-derived JSON retry reminder', () => {
  it('names the required top-level keys and admitted kinds from the request schema within 200 bytes', () => {
    const schemaText = projectAgyRequest(planner).schemaText;
    const reminder = formatSchemaTopLevelReminder(schemaText)!;
    expect(reminder.startsWith('Required top-level keys: "proposal".')).toBe(true);
    expect(reminder).toContain('proposal.kind: "');
    expect(reminder).toContain('"finish"');
    expect(Buffer.byteLength(reminder)).toBeLessThanOrEqual(CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES);
    // Every kind named is one the schema admits (nothing hand-written).
    const named = [...reminder.matchAll(/"([a-z-]+)"/g)].map(match => match[1]).filter(name => name !== 'proposal');
    for (const kind of named) expect(schemaText).toContain(`"${kind}"`);

    const critic = formatSchemaTopLevelReminder(projectAgyRequest({ ...planner, role: 'critic', routing: { route: 'critic', reason: 'critic' } }).schemaText)!;
    expect(critic.startsWith('Required top-level keys: "proposal".')).toBe(true);
    expect(Buffer.byteLength(critic)).toBeLessThanOrEqual(CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES);

    const message = formatInvalidJsonRetryMessage('planner', reminder);
    expect(message.endsWith(`\n${reminder}`)).toBe(true);
  });

  it('caps long kind lists and refuses schemas without required keys', () => {
    const many = JSON.stringify({ type: 'object', properties: { proposal: { anyOf: Array.from({ length: 60 }, (_, index) => ({ properties: { kind: { enum: [`kind-number-${index}`] } } })) } }, required: ['proposal'] });
    const capped = formatSchemaTopLevelReminder(many)!;
    expect(Buffer.byteLength(capped)).toBeLessThanOrEqual(CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES);
    expect(capped).toContain('"kind-number-0"');
    expect(capped).not.toContain('"kind-number-59"');
    expect(capped.endsWith('.')).toBe(true);
    expect(formatSchemaTopLevelReminder('{"type":"object"}')).toBeUndefined();
    expect(formatSchemaTopLevelReminder('not json')).toBeUndefined();
    expect(formatSchemaTopLevelReminder(JSON.stringify({ required: ['x'.repeat(300)] }))).toBeUndefined();
  });
});

describe('unknown pick or part retry hint', () => {
  const legacy = (role: string, detail: string) => `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;

  it('names numbered scene picks or own query ids in fixed text, never the reply id', () => {
    for (const detail of ['unknown part mailbox-door', 'unknown pick 99', 'unknown part q-zzz']) {
      const message = formatInvalidProposalRetryMessage('planner', detail);
      expect(message.startsWith(legacy('planner', detail))).toBe(true);
      const tail = message.slice(legacy('planner', detail).length);
      expect(tail).toBe(` ${UNKNOWN_REFERENCE_HINT} Return the same plan with only that reference corrected; keep everything else as it was.`);
      // The hint after the legacy base is identical for every id: no model text is interpolated.
      expect(tail).not.toContain(detail.split(' ')[2]!);
    }
    expect(UNKNOWN_REFERENCE_HINT).toContain('numbered scene picks');
    expect(UNKNOWN_REFERENCE_HINT).toContain('your own query ids');
    expect(formatInvalidProposalRetryMessage('critic', 'unknown pick 3').endsWith('Return the same answer with only that reference corrected; keep everything else as it was.')).toBe(true);
  });

  it('leaves other root refusals on the legacy wording', () => {
    for (const detail of ['program has no pre, reframe or post layer', 'operation plans are retired', 'finish proposal does not parse']) {
      expect(formatInvalidProposalRetryMessage('planner', detail)).toBe(legacy('planner', detail));
    }
  });
});
