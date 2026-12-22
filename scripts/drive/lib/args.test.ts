import { describe, expect, it } from 'vitest';

import { parseDriveArgs, parseScale, parseSize } from './args';

describe('parseDriveArgs', () => {
  it('has filming defaults: 1440x900 at 2x, dark, fresh profile, headless', () => {
    const options = parseDriveArgs(['project-grid', '--serve', 'dev']);
    expect(options).toMatchObject({ scenario: 'project-grid', serve: 'dev', url: null, width: 1440, height: 900, scale: 2, scheme: 'dark', profile: null, cursor: false, headed: false, browser: 'chrome', out: null });
  });

  it('reads every option', () => {
    const options = parseDriveArgs(['editor-layers', '--url', 'http://127.0.0.1:5199', '--size', '1280x800', '--scale', '1', '--scheme', 'light', '--profile', '/tmp/p', '--cursor', '--headed', '--browser', 'chromium', '--out', '/tmp/o']);
    expect(options).toMatchObject({ url: 'http://127.0.0.1:5199/', width: 1280, height: 800, scale: 1, scheme: 'light', profile: '/tmp/p', cursor: true, headed: true, browser: 'chromium', out: '/tmp/o' });
  });

  it('refuses a remote --url, both or neither server, and unknown options', () => {
    expect(() => parseDriveArgs(['x', '--url', 'https://example.com/'])).toThrow(/this machine/);
    expect(() => parseDriveArgs(['x', '--url', 'http://127.0.0.1:1/', '--serve', 'dev'])).toThrow(/not both/);
    expect(() => parseDriveArgs(['x'])).toThrow(/--serve dev/);
    expect(() => parseDriveArgs(['x', '--serve', 'preview'])).toThrow(/only supports "dev"/);
    expect(() => parseDriveArgs(['x', '--serve', 'dev', '--eval', '1'])).toThrow(/Unknown option --eval/);
    expect(() => parseDriveArgs(['--serve', 'dev'])).toThrow(/Name a scenario/);
    expect(() => parseDriveArgs(['a', 'b', '--serve', 'dev'])).toThrow(/One scenario/);
    expect(() => parseDriveArgs(['x', '--serve'])).toThrow(/needs a value/);
    expect(() => parseDriveArgs(['x', '--serve', 'dev', '--browser', 'firefox'])).toThrow(/chrome or chromium/);
  });

  it('refuses held-out --out, --profile and scenario paths', () => {
    expect(() => parseDriveArgs(['x', '--serve', 'dev', '--out', '/tmp/holdout'])).toThrow(/held-out/);
    expect(() => parseDriveArgs(['x', '--serve', 'dev', '--profile', 'tests/fixtures/photos/p'])).toThrow(/fixtures/);
    expect(() => parseDriveArgs(['/tmp/heldout/s.json', '--serve', 'dev'])).toThrow(/held-out/);
  });

  it('allows --list and --help without a server', () => {
    expect(parseDriveArgs(['--list']).list).toBe(true);
    expect(parseDriveArgs(['--help']).help).toBe(true);
  });

  it('allows no outside host by default, and only exact repeated names', () => {
    expect(parseDriveArgs(['x', '--serve', 'dev']).allowHosts).toEqual([]);
    expect(parseDriveArgs(['x', '--serve', 'dev', '--allow-host', 'a.example', '--allow-host', 'B.example']).allowHosts).toEqual(['a.example', 'b.example']);
    for (const host of ['*', '*.example', 'https://a.example', 'a.example:443', 'a.example/x']) {
      expect(() => parseDriveArgs(['x', '--serve', 'dev', '--allow-host', host]), host).toThrow(/exact host name/);
    }
  });

  it('bounds size and scale', () => {
    expect(parseSize('1920x1080')).toEqual({ width: 1920, height: 1080 });
    expect(() => parseSize('1440')).toThrow(/width/);
    expect(() => parseSize('9000x900')).toThrow(/between/);
    expect(parseScale('1.5')).toBe(1.5);
    expect(() => parseScale('4')).toThrow(/1 to 3/);
    expect(() => parseScale('x')).toThrow(/1 to 3/);
  });
});
