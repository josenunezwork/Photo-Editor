import { describe, expect, it } from 'vitest';

import {
  CONSERVATIVE_EXPERIENCE_MODE,
  DEFAULT_EXPERIENCE_MODE,
  EXPERIENCE_MODE_OPTIONS,
  EXPERIENCE_MODE_STORAGE_KEY,
  applyExperienceMode,
  experienceModeOption,
  experienceModeSummary,
  experienceModeToggleMeta,
  isExperienceMode,
  loadExperienceMode,
  normalizeExperienceMode,
  saveExperienceMode,
  toggleExperienceMode,
} from './experienceMode';

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries));

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

describe('experience mode normalization', () => {
  it('recognizes only Essentials and Pro values', () => {
    expect(isExperienceMode('essentials')).toBe(true);
    expect(isExperienceMode('pro')).toBe(true);
    expect(isExperienceMode('normal')).toBe(false);
    expect(isExperienceMode(undefined)).toBe(false);
  });

  it('trims valid strings and falls back conservatively for malformed values', () => {
    expect(normalizeExperienceMode(' essentials ')).toBe('essentials');
    expect(normalizeExperienceMode('expert')).toBe(CONSERVATIVE_EXPERIENCE_MODE);
    expect(normalizeExperienceMode(null)).toBe(CONSERVATIVE_EXPERIENCE_MODE);
    expect(normalizeExperienceMode('bad', 'essentials')).toBe('essentials');
  });
});

describe('experience mode persistence and migration', () => {
  it('resolves and immediately persists Essentials for confidently empty GIMPshop storage', () => {
    const storage = memoryStorage({ unrelated: 'kept' });

    expect(loadExperienceMode(storage)).toBe(DEFAULT_EXPERIENCE_MODE);
    expect(storage.getItem(EXPERIENCE_MODE_STORAGE_KEY)).toBe('essentials');

    // The written mode key prevents later GIMPshop preferences from flipping a
    // fresh user to Pro during the next load.
    storage.setItem('gimpshop:appearance', '{}');
    expect(loadExperienceMode(storage)).toBe('essentials');
  });

  it.each([
    'gimpshop:panelDockLayout',
    'gimpshop.recentFiles.v1',
  ])('migrates existing state under %s to Pro and persists the decision', (legacyKey) => {
    const storage = memoryStorage({ [legacyKey]: 'legacy' });

    expect(loadExperienceMode(storage)).toBe('pro');
    expect(storage.getItem(EXPERIENCE_MODE_STORAGE_KEY)).toBe('pro');
  });

  it('lets an explicit valid choice win over existing state', () => {
    const storage = memoryStorage({
      [EXPERIENCE_MODE_STORAGE_KEY]: 'essentials',
      'gimpshop:panelDockLayout': '{}',
    });

    expect(loadExperienceMode(storage)).toBe('essentials');

    storage.setItem(EXPERIENCE_MODE_STORAGE_KEY, ' pro ');
    expect(loadExperienceMode(storage)).toBe('pro');
  });

  it('repairs malformed stored values to the conservative Pro fallback', () => {
    const storage = memoryStorage({ [EXPERIENCE_MODE_STORAGE_KEY]: 'advanced' });

    expect(loadExperienceMode(storage)).toBe('pro');
    expect(storage.getItem(EXPERIENCE_MODE_STORAGE_KEY)).toBe('pro');
  });

  it('uses Pro when storage is unavailable or throws while reading', () => {
    expect(loadExperienceMode(null)).toBe('pro');

    const throwingStorage = memoryStorage();
    throwingStorage.getItem = () => {
      throw new Error('blocked');
    };

    expect(loadExperienceMode(throwingStorage)).toBe('pro');
  });

  it('uses Pro when empty-storage persistence fails', () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error('quota');
    };

    expect(loadExperienceMode(storage)).toBe('pro');
  });

  it('uses Pro when storage cannot be enumerated confidently', () => {
    const storage = memoryStorage({ unrelated: 'value' });
    storage.key = () => null;

    expect(loadExperienceMode(storage)).toBe('pro');
    expect(storage.getItem(EXPERIENCE_MODE_STORAGE_KEY)).toBe('pro');
  });

  it('round-trips explicit choices through the default local storage', () => {
    expect(saveExperienceMode('pro')).toBe(true);
    expect(loadExperienceMode()).toBe('pro');
    expect(saveExperienceMode('essentials')).toBe(true);
    expect(loadExperienceMode()).toBe('essentials');
  });
});

describe('experience mode document and UI metadata', () => {
  it('applies a data-experience attribute without requiring a browser document', () => {
    const root: { dataset: { experience?: string } } = { dataset: {} };

    applyExperienceMode('essentials', root);
    expect(root.dataset.experience).toBe('essentials');
    applyExperienceMode('pro', root);
    expect(root.dataset.experience).toBe('pro');
    expect(() => applyExperienceMode('pro', null)).not.toThrow();
  });

  it('provides concise, complete selector options and summaries', () => {
    expect(EXPERIENCE_MODE_OPTIONS).toEqual([
      {
        description: 'Focused tools, core panels, and guided workflows.',
        label: 'Essentials',
        value: 'essentials',
      },
      {
        description: 'Full tools, precision panels, and automation.',
        label: 'Pro',
        value: 'pro',
      },
    ]);
    expect(experienceModeOption('essentials').label).toBe('Essentials');
    expect(experienceModeSummary('pro')).toBe('Pro · Full tools, precision panels, and automation.');
  });

  it('builds keyboard- and screen-reader-ready toggle metadata', () => {
    expect(toggleExperienceMode('essentials')).toBe('pro');
    expect(toggleExperienceMode('pro')).toBe('essentials');
    expect(experienceModeToggleMeta('essentials')).toEqual({
      ariaLabel: 'Switch to Pro workspace. Current workspace: Essentials.',
      currentLabel: 'Essentials',
      label: 'Essentials workspace',
      nextDescription: 'Full tools, precision panels, and automation.',
      nextLabel: 'Pro',
      nextMode: 'pro',
      tooltip: 'Switch to Pro workspace',
    });
  });

  it('says what the other workspace adds in the same words Preferences uses', () => {
    // D9-4 — the toggle is the only in-editor route to Pro on a fresh install,
    // and it stated the action without ever stating the offer. Deriving the
    // sentence from the option keeps the two surfaces from disagreeing.
    expect(experienceModeToggleMeta('essentials').nextDescription).toBe(
      experienceModeOption('pro').description,
    );
    expect(experienceModeToggleMeta('pro').nextDescription).toBe(
      experienceModeOption('essentials').description,
    );
  });
});
