import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseScenario, validateScenario } from './scenario';

const SCENARIO_DIR = join(__dirname, '..', 'scenarios');
const base = { name: 'x', description: 'test' };
const check = (steps: unknown[], extra: Record<string, unknown> = {}) => validateScenario({ ...base, ...extra, steps });

describe('scenario schema', () => {
  const files = readdirSync(SCENARIO_DIR).filter((file) => file.endsWith('.json'));

  it('ships the five scenarios of the brief', () => {
    expect(files.filter((file) => !file.startsWith('failure-')).sort()).toEqual(['ask-empty.json', 'automation-recorded.json', 'editor-layers.json', 'project-grid.json', 'project-tour.json']);
  });

  it.each(files)('%s validates against the anchor catalogue and is named for its file', (file) => {
    const scenario = parseScenario(readFileSync(join(SCENARIO_DIR, file), 'utf8'), file);
    expect(`${scenario.name}.json`).toBe(file);
  });

  it('accepts every step kind', () => {
    expect(() => check([
      { step: 'seed', seed: 'sampleProject' },
      { step: 'seed', seed: 'project', name: 'Shoot', files: ['samples/scene.png'], colorLabel: 'blue' },
      { step: 'seed', seed: 'openImage', file: 'samples/colorchart.png', as: 'layer' },
      { step: 'goto', screen: 'editor', workspace: 'pro', ask: 'open', openPhoto: true },
      { step: 'idle', quietMs: 500, timeoutMs: 1000, models: ['objectFinder'] },
      { step: 'still', caret: true }, { step: 'still', off: true }, { step: 'clearToasts' },
      { step: 'click', anchor: 'layers-add' }, { step: 'click', photo: [0.5, 0.5], double: true },
      { step: 'click', role: 'button', name: 'Stop' }, { step: 'hover', role: 'button', name: 'Expand History', exact: false },
      { step: 'type', text: 'Hi', perCharMs: 10 }, { step: 'key', key: 'Meta+a' }, { step: 'key', key: 'Enter' },
      { step: 'drag', photo: [[0.1, 0.1], [0.9, 0.9]] }, { step: 'wait', anchor: 'review', state: 'absent' },
      { step: 'record', action: 'start' }, { step: 'mark', label: 'go' }, { step: 'record', action: 'stop' },
      { step: 'seed', seed: 'storedRun', kind: 'batch', ending: 'canceled' }, { step: 'reload' },
      { step: 'folder', name: 'Studio', files: ['samples/scene.png'] }, { step: 'wait', text: 'Saved' },
      { step: 'fault', fault: 'storage-full' }, { step: 'fault', fault: 'offline', off: true },
      { step: 'probe', name: 'state' }, { step: 'views', name: 'state' },
      { step: 'shot', name: 'end', anchor: 'layers-panel' }, { step: 'pause', ms: 100 },
    ])).not.toThrow();
  });

  it('has no step that runs code or calls the automation bridge', () => {
    expect(() => check([{ step: 'evaluate', code: 'window.gimpshopAutomation.run()' }])).toThrow(/unknown step "evaluate"/);
    expect(() => check([{ step: 'click', anchor: 'layers-add', script: 'x()' }])).toThrow(/unknown key "script"/);
    expect(() => validateScenario({ ...base, steps: [{ step: 'clearToasts' }], init: 'x' })).toThrow(/unknown key "init"/);
  });

  it('refuses an unknown run, fault, limit or engine', () => {
    expect(() => check([{ step: 'seed', seed: 'storedRun', kind: 'nope', ending: 'canceled' }])).toThrow(/kind/);
    expect(() => check([{ step: 'fault', fault: 'fire' }])).toThrow(/fault/);
    expect(() => check([{ step: 'wait' }])).toThrow(/exactly one of anchor or text/);
    expect(() => check([{ step: 'folder', name: '../up', files: ['samples/scene.png'] }])).toThrow(/folder|name/);
    expect(() => check([{ step: 'reload' }], { limits: { 'psd-memory': 10 }, engine: 'stand-in' })).not.toThrow();
    expect(() => check([{ step: 'reload' }], { limits: { disk: 10 } })).toThrow(/unknown limit "disk"/);
    expect(() => check([{ step: 'reload' }], { limits: { 'psd-memory': 0 } })).toThrow(/whole number/);
    expect(() => check([{ step: 'reload' }], { engine: 'real' })).toThrow(/engine/);
  });

  it('reads only committed samples', () => {
    expect(() => check([{ step: 'seed', seed: 'openImage', file: 'tests/fixtures/photos/smb/a.jpg' }])).toThrow(/not a committed sample/);
    expect(() => check([{ step: 'seed', seed: 'openImage', file: 'samples/../package.json' }])).toThrow(/not a committed sample/);
    expect(() => check([{ step: 'seed', seed: 'openImage', file: '/etc/passwd.png' }])).toThrow(/not a committed sample/);
    expect(() => check([{ step: 'seed', seed: 'project', name: 'p', files: ['samples/notes.txt'] }])).toThrow(/not a committed sample/);
  });

  it('refuses unknown anchors, ambiguous targets and bad values', () => {
    expect(() => check([{ step: 'click', anchor: 'nope' }])).toThrow(/unknown anchor "nope"/);
    expect(() => check([{ step: 'click', anchor: 'layers-add', photo: [0, 0] }])).toThrow(/exactly one/);
    expect(() => check([{ step: 'click' }])).toThrow(/exactly one/);
    expect(() => check([{ step: 'click', photo: [1.5, 0] }])).toThrow(/between 0 and 1/);
    expect(() => check([{ step: 'click', role: 'blink', name: 'x' }])).toThrow(/unknown role/);
    expect(() => check([{ step: 'click', anchor: 'layers-add', exact: false }])).toThrow(/role \+ name only/);
    expect(() => check([{ step: 'key', key: 'rm -rf' }])).toThrow(/key name/);
    expect(() => check([{ step: 'shot', name: 'Bad Name' }])).toThrow(/lower-case/);
    expect(() => check([{ step: 'pause' }])).toThrow(/required/);
    expect(() => check([{ step: 'goto', screen: 'projects', openPhoto: true }])).toThrow(/editor screen only/);
    expect(() => check([{ step: 'seed', seed: 'sampleProject', name: 'x' }])).toThrow(/does not apply/);
  });

  it('takes exact allowed hosts and no wildcard', () => {
    expect(check([{ step: 'clearToasts' }], { allowHosts: ['models.example'] }).allowHosts).toEqual(['models.example']);
    for (const host of ['*', '*.example', 'https://models.example/', 'models.example:443', '', 'Models.example']) {
      expect(() => check([{ step: 'clearToasts' }], { allowHosts: [host] }), host).toThrow(/allowHosts\[0\]/);
    }
    expect(() => check([{ step: 'clearToasts' }], { allowHosts: '*' })).toThrow(/needs a list/);
    expect(() => check([{ step: 'clearToasts' }], { allowNetwork: 'models' })).toThrow(/replaced by "allowHosts"/);
  });

  it('ships no scenario that may reach a host outside this machine', () => {
    for (const file of readdirSync(SCENARIO_DIR).filter((name) => name.endsWith('.json'))) {
      expect(parseScenario(readFileSync(join(SCENARIO_DIR, file), 'utf8'), file).allowHosts, file).toBeUndefined();
    }
  });

  it('takes project-tour from the suggested look to the export without a Download press', () => {
    const { steps } = parseScenario(readFileSync(join(SCENARIO_DIR, 'project-tour.json'), 'utf8'), 'project-tour.json');
    expect(steps.flatMap((step) => (step.step === 'click' && 'name' in step ? [step.name] : [])))
      .toEqual(['Use This Look on All 6', 'See Them Together', 'Keep 6', 'Export 6 Photos']);
    expect(steps).toContainEqual({ step: 'wait', anchor: 'look-model-question', state: 'absent' });
  });

  it('pairs recordings', () => {
    expect(() => check([{ step: 'record', action: 'stop' }])).toThrow(/no recording to stop/);
    expect(() => check([{ step: 'record', action: 'start' }, { step: 'record', action: 'start' }])).toThrow(/already running/);
  });

  it('names the file in parse errors', () => {
    expect(() => parseScenario('{', 'a.json')).toThrow(/a\.json: not JSON/);
    expect(() => parseScenario('{"name":"a","description":"d","steps":[{"step":"nope"}]}', 'a.json')).toThrow(/a\.json: steps\[0\]: unknown step/);
  });
});
