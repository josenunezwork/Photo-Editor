import { describe, expect, it } from 'vitest';
import { parseAutomationCommand } from './commands';
import { AUTOMATION_AGENT_COMMAND_SCHEMA } from './agentCommandSchema';

const policy = { allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
  caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
  target: { exposure: .2, whiteBalance: 'keep-cast' }, holdIfUncertain: true };

describe('tone command admission', () => {
  it('accepts a complete explicit policy and rejects an omitted cap', () => {
    expect(parseAutomationCommand({ command: 'correct-photo-tone', payload: policy }).command).toEqual({ command: 'correct-photo-tone', policy });
    expect(parseAutomationCommand({ command: 'correct-photo-tone', payload: { ...policy, caps: {} } }).command).toBeNull();
  });
  it('advertises the command in the generated schema source', () => {
    expect(AUTOMATION_AGENT_COMMAND_SCHEMA.oneOf.some(row => 'command' in row.properties && 'const' in row.properties.command && row.properties.command.const === 'correct-photo-tone')).toBe(true);
  });
});
