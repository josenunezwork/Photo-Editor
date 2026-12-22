import { describe, expect, it } from 'vitest';

import { isLocalRequestUrl, refuseHeldOutPath, refuseOutDir, requireDriveUrl } from './guards';

const REPO = '/work/repo';

describe('app:drive guards', () => {
  it('accepts loopback URLs only', () => {
    expect(requireDriveUrl('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173/');
    expect(requireDriveUrl('http://localhost:4190/')).toBe('http://localhost:4190/');
    expect(requireDriveUrl('http://[::1]:4190/')).toBe('http://[::1]:4190/');
    expect(() => requireDriveUrl('http://example.com/')).toThrow(/this machine/);
    expect(() => requireDriveUrl('http://127.0.0.1.example.com/')).toThrow(/this machine/);
    expect(() => requireDriveUrl('http://192.168.1.4:4190/')).toThrow(/this machine/);
    expect(() => requireDriveUrl('file:///tmp/index.html')).toThrow(/http/);
    expect(() => requireDriveUrl('not a url')).toThrow(/not a URL/);
  });

  it('classifies requests that leave the machine', () => {
    expect(isLocalRequestUrl('http://127.0.0.1:5173/src/main.tsx')).toBe(true);
    expect(isLocalRequestUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isLocalRequestUrl('blob:http://127.0.0.1:5173/abc')).toBe(true);
    expect(isLocalRequestUrl('ws://127.0.0.1:5173/')).toBe(true);
    expect(isLocalRequestUrl('http://engine.localhost:4190/')).toBe(true);
    expect(isLocalRequestUrl('http://[::1]:4190/')).toBe(true);
    expect(isLocalRequestUrl('http://localhost.example.com/')).toBe(false);
    expect(isLocalRequestUrl('http://169.254.1.1/')).toBe(false);
    expect(isLocalRequestUrl('https://huggingface.co/model.onnx')).toBe(false);
    expect(isLocalRequestUrl('wss://example.com/socket')).toBe(false);
  });

  it('refuses held-out and fixture photo paths', () => {
    expect(() => refuseHeldOutPath('/x/holdout/a.png')).toThrow(/held-out/);
    expect(() => refuseHeldOutPath('/x/Held-Out/a.png')).toThrow(/held-out/);
    expect(() => refuseHeldOutPath('tests/fixtures/photos/smb')).toThrow(/fixtures\/photos/);
    expect(refuseHeldOutPath('samples/scene.png')).toBe('samples/scene.png');
  });

  it('refuses an --out under .artifacts, the repo root, or a held-out path', () => {
    expect(refuseOutDir('.tmp/drive/x', REPO)).toBe('/work/repo/.tmp/drive/x');
    expect(refuseOutDir('/elsewhere/takes', REPO)).toBe('/elsewhere/takes');
    expect(() => refuseOutDir('.artifacts/drive', REPO)).toThrow(/\.artifacts/);
    expect(() => refuseOutDir('.artifacts', REPO)).toThrow(/\.artifacts/);
    expect(() => refuseOutDir('/work/repo/.artifacts/x', REPO)).toThrow(/\.artifacts/);
    expect(() => refuseOutDir('.tmp/../.artifacts/x', REPO)).toThrow(/\.artifacts/);
    expect(() => refuseOutDir('.', REPO)).toThrow(/repo root/);
    expect(() => refuseOutDir('.tmp/heldout-shots', REPO)).toThrow(/held-out/);
    expect(() => refuseOutDir('tests/fixtures/photos/out', REPO)).toThrow(/fixtures/);
  });
});
