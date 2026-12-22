// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_PINS_STORAGE_KEY, projectIsPinned, projectStartKey, readProjectPins, setProjectPinned } from '@/lib/library/projectsHomePrefs';
import type { LibraryProject } from '@/lib/library/types';
import { removeProjectDeviceLeftovers } from '@/state/libraryStore';
import {
  addProjectTemplate, EMPTY_PROJECT_SETUP, parseProjectSetup, PROJECT_TEMPLATES_STORAGE_KEY,
  PROJECT_TEMPLATE_LIMITS, readProjectStart, readProjectTemplates, writeProjectStart, type ProjectSetupV1,
} from './projectTemplateStore';

const look = { projectId: 'p1', projectCreatedAt: 5, methodId: 'm1', name: 'Clean white' };
const setup: ProjectSetupV1 = { ...EMPTY_PROJECT_SETUP, looks: [look], colorTag: 'blue' };
const project = (id: string, createdAt = 1): LibraryProject => ({ id, name: id, createdAt, updatedAt: createdAt, documents: [] });

beforeEach(() => localStorage.clear());

describe('project templates', () => {
  it('keeps rows it cannot read through every write, and never writes over a list from another version', () => {
    const newer = { v: 2, id: 'pt-new', shape: 'unknown' };
    localStorage.setItem(PROJECT_TEMPLATES_STORAGE_KEY, JSON.stringify({ version: 1, templates: [newer] }));
    expect(readProjectTemplates()).toEqual({ templates: [], unreadable: 1 });
    addProjectTemplate('Mugs', setup);
    expect((JSON.parse(localStorage.getItem(PROJECT_TEMPLATES_STORAGE_KEY)!) as { templates: unknown[] }).templates).toContainEqual(newer);
    const other = JSON.stringify({ version: 9, templates: [] });
    localStorage.setItem(PROJECT_TEMPLATES_STORAGE_KEY, other);
    expect(addProjectTemplate('Mugs', setup)).toEqual({ ok: false, reason: 'unreadable' });
    expect(localStorage.getItem(PROJECT_TEMPLATES_STORAGE_KEY)).toBe(other);
  });

  it('is bounded and refuses a damaged part instead of dropping it', () => {
    for (let index = 0; index < PROJECT_TEMPLATE_LIMITS.maxTemplates; index += 1) addProjectTemplate(`T${index.toString()}`, setup);
    expect(addProjectTemplate('One more', setup)).toEqual({ ok: false, reason: 'too-many' });
    expect(parseProjectSetup({ ...setup, looks: [{ ...look, methodId: 7 }] })).toBeNull();
    expect(parseProjectSetup({ ...setup, colorTag: 'plaid' })).toBeNull();
  });

  it('stores no more than the fields it names, so a photo can never ride along', () => {
    addProjectTemplate('Mugs', { ...setup, documents: [{ thumbnail: 'data:image/png;base64,AA' }] } as ProjectSetupV1);
    expect(localStorage.getItem(PROJECT_TEMPLATES_STORAGE_KEY)).not.toContain('thumbnail');
  });
});

describe('what stays beside a project', () => {
  it('never loses a pin to a full quota, and never drops or writes over what another version stored', () => {
    const mugs = project('a', 7);
    const newer = { v: 2, group: 'top' };
    localStorage.setItem(PROJECT_PINS_STORAGE_KEY, JSON.stringify({ version: 1, order: 'mine', pins: [newer] }));
    setProjectPinned(mugs, true, 1);
    setProjectPinned(project('b'), true, 2);
    const stored = localStorage.getItem(PROJECT_PINS_STORAGE_KEY);
    expect(JSON.parse(stored!)).toMatchObject({ order: 'mine', pins: [{ projectId: 'b' }, { projectId: 'a' }, newer] });
    // Refuses the first write only: a list that dropped its oldest half would then be accepted.
    let refusals = 1;
    const real = localStorage;
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => real.getItem(key),
      setItem: (key: string, value: string) => { if (refusals-- > 0) throw new DOMException('full', 'QuotaExceededError'); real.setItem(key, value); },
    });
    expect(setProjectPinned(project('c'), true)).toBe(false);
    vi.unstubAllGlobals();
    expect(localStorage.getItem(PROJECT_PINS_STORAGE_KEY)).toBe(stored);
    const other = JSON.stringify({ version: 9, pins: [] });
    localStorage.setItem(PROJECT_PINS_STORAGE_KEY, other);
    expect(setProjectPinned(mugs, true)).toBe(false);
    expect(localStorage.getItem(PROJECT_PINS_STORAGE_KEY)).toBe(other);
  });

  it('goes with the project when it is deleted for good, and never belongs to one recreated under its id', () => {
    const mugs = project('a', 7);
    writeProjectStart(mugs, 'Monthly', setup);
    setProjectPinned(mugs, true);
    expect(readProjectStart(mugs)?.looks).toEqual([look]);
    expect(readProjectStart(project('a', 8))).toBeNull();
    expect(projectIsPinned(readProjectPins(), project('a', 8))).toBe(false);
    removeProjectDeviceLeftovers(mugs);
    expect(localStorage.getItem(projectStartKey(mugs))).toBeNull();
    expect(readProjectPins()).toEqual([]);
  });
});
