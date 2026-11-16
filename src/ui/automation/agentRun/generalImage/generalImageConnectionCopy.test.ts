import { expect, it } from 'vitest';
import { engineSetupCommand } from './generalImageConnectionCopy';

it('names the repository folder and quotes spaces and apostrophes for the terminal', () => {
  expect(engineSetupCommand('/tmp/photo editor', 'engine')).toBe("cd '/tmp/photo editor' && npm run engine");
  expect(engineSetupCommand("/tmp/owner's editor", 'engine:doctor')).toBe("cd '/tmp/owner'\\''s editor' && npm run engine:doctor");
});
it('marks the repository location for shipped builds instead of including a developer machine path', () => {
  expect(engineSetupCommand(null, 'engine')).toBe("cd '/path/to/gimpshop-web' && npm run engine");
});
