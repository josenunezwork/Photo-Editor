import { expect, it } from 'vitest';
import { engineSetupCommand } from './generalImageConnectionCopy';

it('names the repository folder and quotes spaces and apostrophes for the terminal', () => {
  expect(engineSetupCommand('/tmp/photo editor', 'engine')).toBe("cd '/tmp/photo editor' && npm run engine");
  expect(engineSetupCommand("/tmp/owner's editor", 'engine:doctor')).toBe("cd '/tmp/owner'\\''s editor' && npm run engine:doctor");
});
it('names the Mac app as the page the engine should answer', () => {
  expect(engineSetupCommand('/tmp/editor', 'engine', 'gimpshop://app')).toBe("cd '/tmp/editor' && npm run engine -- --origin 'gimpshop://app'");
});
it.each(['gimpshop://app/', 'gimpshop://app.evil', 'gimpshop://app:80', 'gimpshop://other', 'GIMPSHOP://app', '*', 'null', 'file:///tmp/editor', 'https://editor.example/path', 'http://localhost:43100;touch /tmp/x'])('refuses a non-origin command argument %s', origin => {
  expect(() => engineSetupCommand(null, 'engine', origin)).toThrow();
});
