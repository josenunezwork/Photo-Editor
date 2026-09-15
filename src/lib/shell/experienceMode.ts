/**
 * The experience mode changes how much editor chrome is disclosed. It is a
 * device preference only: both modes continue to use the same document model,
 * command catalog, and rendering engine.
 */

export type ExperienceMode = 'essentials' | 'pro';

export const EXPERIENCE_MODE_STORAGE_KEY = 'gimpshop:experienceMode';
export const DEFAULT_EXPERIENCE_MODE: ExperienceMode = 'essentials';
export const CONSERVATIVE_EXPERIENCE_MODE: ExperienceMode = 'pro';

export interface ExperienceModeOption {
  description: string;
  label: string;
  value: ExperienceMode;
}

export const EXPERIENCE_MODE_OPTIONS: readonly ExperienceModeOption[] = [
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
];

/**
 * What switching workspaces does NOT cost. It shipped as an inline literal in
 * PreferencesDialog, so the top-bar toggle - the only in-editor route between
 * the two workspaces, and the place the question is actually asked - could not
 * reuse it. Same D9-4 gap as `nextDescription` below, one surface later.
 */
export const EXPERIENCE_MODE_PARITY_NOTE = 'Both workspaces use the same document, history, shortcuts, and file format. Only direct controls change.';

export interface ExperienceModeToggleMeta {
  ariaLabel: string;
  currentLabel: string;
  label: string;
  /**
   * What the other workspace adds, in its own words.
   *
   * D9-4 — a fresh install lands in Essentials and the only in-editor route to
   * Pro is the top-bar toggle, whose tooltip said only 'Switch to Pro
   * workspace'. The sentence that answers "what is Pro?" already shipped, but
   * only in Preferences and in the toast shown AFTER the switch. This is the
   * same string, so the toggle and Preferences can never state different things.
   */
  nextDescription: string;
  nextLabel: string;
  nextMode: ExperienceMode;
  tooltip: string;
}

interface ExperienceModeRoot {
  dataset: {
    experience?: string;
  };
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function documentRoot(): ExperienceModeRoot | null {
  try {
    return typeof document === 'undefined' ? null : document.documentElement;
  } catch {
    return null;
  }
}

function isGimpshopStorageKey(key: string): boolean {
  return key.startsWith('gimpshop:') || key.startsWith('gimpshop.');
}

/**
 * A missing mode key is only considered a fresh install when storage can be
 * enumerated successfully and contains no existing GIMPshop state.
 */
function hasLegacyGimpshopState(storage: Storage): boolean | null {
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);

      if (key === null) {
        return null;
      }

      if (key !== EXPERIENCE_MODE_STORAGE_KEY && isGimpshopStorageKey(key)) {
        return true;
      }
    }

    return false;
  } catch {
    return null;
  }
}

export function isExperienceMode(value: unknown): value is ExperienceMode {
  return value === 'essentials' || value === 'pro';
}

export function normalizeExperienceMode(
  value: unknown,
  fallback: ExperienceMode = CONSERVATIVE_EXPERIENCE_MODE,
): ExperienceMode {
  if (typeof value !== 'string') {
    return fallback;
  }

  const normalized = value.trim();
  return isExperienceMode(normalized) ? normalized : fallback;
}

/** Best-effort persistence. The boolean lets migration avoid claiming a stable fresh-install choice. */
export function saveExperienceMode(
  mode: ExperienceMode,
  storage: Storage | null = browserStorage(),
): boolean {
  if (!storage) {
    return false;
  }

  try {
    storage.setItem(EXPERIENCE_MODE_STORAGE_KEY, normalizeExperienceMode(mode));
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve and, when needed, persist the initial mode.
 *
 * - An explicit valid choice always wins.
 * - Existing GIMPshop state migrates to Pro to preserve today's full surface.
 * - Confidently empty storage starts in Essentials.
 * - Malformed or inaccessible storage falls back conservatively to Pro.
 */
export function loadExperienceMode(storage: Storage | null = browserStorage()): ExperienceMode {
  if (!storage) {
    return CONSERVATIVE_EXPERIENCE_MODE;
  }

  let stored: string | null;

  try {
    stored = storage.getItem(EXPERIENCE_MODE_STORAGE_KEY);
  } catch {
    return CONSERVATIVE_EXPERIENCE_MODE;
  }

  if (stored !== null) {
    const normalized = stored.trim();

    if (isExperienceMode(normalized)) {
      return normalized;
    }

    saveExperienceMode(CONSERVATIVE_EXPERIENCE_MODE, storage);
    return CONSERVATIVE_EXPERIENCE_MODE;
  }

  const hasLegacyState = hasLegacyGimpshopState(storage);
  const resolved = hasLegacyState === false
    ? DEFAULT_EXPERIENCE_MODE
    : CONSERVATIVE_EXPERIENCE_MODE;

  return saveExperienceMode(resolved, storage)
    ? resolved
    : CONSERVATIVE_EXPERIENCE_MODE;
}

/** Apply the mode to the document root for CSS-driven disclosure. */
export function applyExperienceMode(
  mode: ExperienceMode,
  root: ExperienceModeRoot | null = documentRoot(),
): void {
  if (!root) {
    return;
  }

  root.dataset.experience = normalizeExperienceMode(mode);
}

export function experienceModeOption(mode: ExperienceMode): ExperienceModeOption {
  return EXPERIENCE_MODE_OPTIONS.find((option) => option.value === mode) ?? EXPERIENCE_MODE_OPTIONS[1];
}

export function experienceModeSummary(mode: ExperienceMode): string {
  const option = experienceModeOption(mode);
  return option.label + ' · ' + option.description;
}

export function toggleExperienceMode(mode: ExperienceMode): ExperienceMode {
  return mode === 'essentials' ? 'pro' : 'essentials';
}

export function experienceModeToggleMeta(mode: ExperienceMode): ExperienceModeToggleMeta {
  const current = experienceModeOption(mode);
  const nextMode = toggleExperienceMode(mode);
  const next = experienceModeOption(nextMode);
  const switchLabel = 'Switch to ' + next.label + ' workspace';

  return {
    ariaLabel: switchLabel + '. Current workspace: ' + current.label + '.',
    currentLabel: current.label,
    label: current.label + ' workspace',
    nextDescription: next.description,
    nextLabel: next.label,
    nextMode,
    tooltip: switchLabel,
  };
}
