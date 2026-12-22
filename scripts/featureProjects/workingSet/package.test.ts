import { describe, expect, it } from 'vitest';
import { checkDispatch, command, rendererPackage, script } from './package.mjs';
import { zipSync } from 'fflate';
import { compareArchive } from './archive';

const packageBytes = (scripts: Record<string, string>, fields = '"name":"example","version":"0.0.0"') =>
  Buffer.from(`{${fields},"scripts":${JSON.stringify(scripts)}}`);

describe('ordered package metadata and exact native dispatch', () => {
  it('ignores only unrelated scripts, preserving non-script fields and conditional-map order', () => {
    const a = packageBytes({ [script]: command }), b = packageBytes({ unrelated: 'echo harmless', [script]: command });
    expect(rendererPackage(a)).toEqual(rendererPackage(b)); checkDispatch(a); checkDispatch(b);
    for (const field of ['"version":"1.0.0"', '"exports":{"default":"./a.js","node":"./b.js"}',
      '"files":["a.js"]', '"dependencies":{"vite":"0.0.0"}']) {
      expect(rendererPackage(packageBytes({}, field))).not.toEqual(rendererPackage(a));
    }
    expect(rendererPackage(packageBytes({}, '"exports":{"node":"./a.js","default":"./b.js"}')))
      .not.toEqual(rendererPackage(packageBytes({}, '"exports":{"default":"./b.js","node":"./a.js"}')));
    expect(rendererPackage(Buffer.from('{"version":1.0,"scripts":{}}')))
      .not.toEqual(rendererPackage(Buffer.from('{"version":1,"scripts":{}}')));
  });
  it('requires absent lifecycle hooks including empty ones, and the exact executable alias', () => {
    for (const scripts of [{}, { [script]: 'vite-node scripts/featureProjects/workingSet/cli.ts' },
      { [script]: 'echo injected && ' + command }, { [script]: command, ['pre' + script]: '' },
      { [script]: command, ['post' + script]: 'echo injected' }]) expect(() => checkDispatch(packageBytes(scripts))).toThrow('dispatch-refused');
  });
  it('refuses duplicate keys, ambiguous maps, trailing bytes and invalid UTF-8', () => {
    for (const bytes of [Buffer.from('{"scripts":{},"scripts":{}}'), Buffer.from('{"scripts":{},"exports":{"node":"a","node":"b"}}'),
      Buffer.from('{"scripts":{},"__proto__":{}}'), Buffer.from('{"scripts":{}}x'), Buffer.from([255])]) {
      expect(() => rendererPackage(bytes)).toThrow();
    }
  });
});

describe('archive', () => {
  const archive = (sidecar: unknown, pixel = 1, extra = false) => zipSync({
    'manifest.json': new TextEncoder().encode(JSON.stringify({ savedAt: '2026-01-01T00:00:00Z', layers: [sidecar] }, null, 2)),
    'layer.png': new Uint8Array([pixel]), ...(extra ? { 'extra.png': new Uint8Array([0]) } : {}),
  });
  describe('whole native member and structure comparison', () => {
    it('rejects one changed raster channel, extra member and changed vector geometry', () => {
      const source = archive({ vector: { x: 1 } });
      expect(() => compareArchive(archive({ vector: { x: 1 } }, 2), source)).toThrow('raster');
      expect(() => compareArchive(archive({ vector: { x: 1 } }, 1, true), source)).toThrow('members');
      expect(() => compareArchive(archive({ vector: { x: 2 } }), source)).toThrow('geometry');
    });
    it('rejects loss of native text instead of accepting a flattened substitute', () => {
      expect(() => compareArchive(archive({}), archive({ text: { content: 'Round ' } }))).toThrow('sidecars');
    });
  });
});
