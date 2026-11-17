import { expect, it } from 'vitest';
import { localMethodFixture, localMethodPixels } from '../../../../tests/fixtures/localMethod';
import { runAutomationLocalMethod } from '@/lib/automation/generalImage/methodAutomation';
import { parseAutomationCommand } from './commands';

async function request() {
  const pixels = localMethodPixels();
  return { methodJson: JSON.stringify(await localMethodFixture()), source: {
    width: pixels.width, height: pixels.height, rgbaBase64: btoa(Array.from(pixels.rgba, byte => String.fromCharCode(byte)).join('')),
    identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const,
  } };
}
it('rejects file paths, executable fields, malformed pixels and unknown command fields', async () => {
  const valid = await request();
  const parse = (payload: unknown) => parseAutomationCommand({ command: 'run-local-method', payload });
  expect(parse({ ...valid, path: '/tmp/photo.png' }).command).toBeNull();
  expect(parse({ ...valid, provider: 'anything' }).command).toBeNull();
  expect(parse({ ...valid, source: { ...valid.source, rgbaBase64: 'AAAA' } }).command).toBeNull();
  expect(parse({ ...valid, source: { ...valid.source, width: 100000 } }).command).toBeNull();
  expect(parse({ ...valid, parameters: { margin: {} } }).command).toBeNull();
});
it('refuses method ranges and missing implementations before producing any detached output', async () => {
  const valid = await request();
  await expect(runAutomationLocalMethod({ ...valid, parameters: { margin: 2 } })).rejects.toThrow('parameter-out-of-range');
  const changed = JSON.parse(valid.methodJson);
  changed.artifact.helpers[0].digest = '0'.repeat(64);
  await expect(runAutomationLocalMethod({ ...valid, methodJson: JSON.stringify(changed) })).rejects.toThrow('local-capability-mismatch');
});
