import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYBOARD_SHORTCUT_SECTIONS } from '@/lib/shell/shortcutHelp';
import { TOOL_SHORTCUTS } from '@/lib/shell/shortcutLabels';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const MANUAL_DIR = resolve(REPO_ROOT, 'docs', 'manual');

interface MenuTreeItem {
  label?: string;
  items?: MenuTreeItem[];
  children?: MenuTreeItem[];
}

interface MenuTreeSurface {
  surface: string;
  menus: Array<{ label: string; items: MenuTreeItem[] }>;
}

function readManualFiles(): Array<{ name: string; content: string }> {
  return readdirSync(MANUAL_DIR)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => ({
      name,
      content: readFileSync(resolve(MANUAL_DIR, name), 'utf8'),
    }));
}

function collectPinnedMenuPaths(): Set<string> {
  const raw = readFileSync(resolve(REPO_ROOT, 'src', 'ui', 'layout', 'MenuBar.menuTreePin.json'), 'utf8');
  const surfaces = JSON.parse(raw) as MenuTreeSurface[];
  const valid = new Set<string>();

  const walk = (items: MenuTreeItem[], prefix: string[]): void => {
    for (const item of items) {
      if (!item.label || item.label === '-') continue;
      const path = [...prefix, item.label];
      const joined = path.join(' ▸ ');
      valid.add(joined);
      valid.add(joined.replaceAll('…', '').replaceAll('...', '').trim());
      if (item.items) walk(item.items, path);
      if (item.children) walk(item.children, path);
    }
  };

  for (const surface of surfaces) {
    for (const menu of surface.menus) {
      walk(menu.items, [menu.label]);
    }
  }
  return valid;
}

// Dynamic menu labels that switch with document/mask state in MenuBar.tsx
// and multi-item prose shorthands that intentionally abbreviate several pinned items.
const DYNAMIC_OR_SHORTHAND_MENU_PATHS = new Set([
  'File ▸ Save',
  'File ▸ Save Project',
  'File ▸ Save a Copy as File',
  'Layer ▸ Masks ▸ Enable Layer Mask',
  'Layer ▸ Masks ▸ Disable Layer Mask / Enable Layer Mask',
  'Image ▸ Auto Levels / Auto Color / Auto Contrast / Auto White Balance',
  'Image ▸ Tone / Color',
  'Image ▸ Tone / Color ▸',
  'Layer ▸ Clipping & Scope ▸ Backdrop / Parent Group / Clipping Base',
]);

const RETIRED_MANUAL_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Export for Web', pattern: /\bExport for Web\b/ },
  { label: 'old Hub disabled reason', pattern: /Continue editing before using this command/ },
  { label: 'View ▸ Show Rulers', pattern: /View\s*[▸>→]\s*Show Rulers/ },
  { label: 'View ▸ Show Pixel Grid', pattern: /View\s*[▸>→]\s*Show Pixel Grid/ },
  { label: 'View ▸ Show Guides', pattern: /View\s*[▸>→]\s*Show Guides/ },
  { label: 'View ▸ Show Before', pattern: /View\s*[▸>→]\s*Show Before/ },
  { label: 'View ▸ Show Annotations', pattern: /View\s*[▸>→]\s*Show Annotations/ },
  { label: 'View ▸ Show Performance HUD', pattern: /View\s*[▸>→]\s*Show Performance HUD/ },
  { label: 'View ▸ Show Panels', pattern: /View\s*[▸>→]\s*Show Panels/ },
  { label: 'View ▸ Copy Workspace Summary', pattern: /View\s*[▸>→]\s*Copy Workspace Summary/ },
  { label: 'Window ▸ Panels ▸ Show …', pattern: /Window\s*[▸>→]\s*Panels\s*[▸>→]\s*Show / },
  { label: 'Window ▸ Focus …', pattern: /Window\s*[▸>→]\s*Focus / },
  { label: 'Options → Run Recipe…', pattern: /Options\s*[▸>→]\s*Run Recipe/ },
  { label: 'old Layer ▸ Text submenu', pattern: /Layer\s*[▸>→]\s*Text\s*[▸>→]/ },
  { label: 'old Layer ▸ Vector submenu', pattern: /Layer\s*[▸>→]\s*Vector\s*[▸>→]/ },
  { label: 'old Layer ▸ Smart Object submenu', pattern: /Layer\s*[▸>→]\s*Smart Object\s*[▸>→]/ },
  { label: 'old Layer ▸ Handoff submenu', pattern: /Layer\s*[▸>→]\s*Handoff\s*[▸>→]/ },
  { label: 'old Layer ▸ Lock Layer', pattern: /Layer\s*[▸>→]\s*Lock Layer/ },
  { label: 'old Layer ▸ Order submenu', pattern: /Layer\s*[▸>→]\s*Order\s*[▸>→]/ },
  { label: 'old Share Details menu labels', pattern: /Edit\s*[▸>→]\s*Share Details\s*[▸>→]\s*(?:Copy Editor Handoff Pack|Copy Automation Recipe Pack|Download Automation Recipe Pack|Copy LLM Automation Prompt)/ },
  { label: 'old Export project… label', pattern: /Export project…/ },
  { label: 'old Add folder… casing', pattern: /Add folder…/ },
];

describe('User manual and command docs parity', () => {
  it('links every manual chapter from docs/manual/README.md', () => {
    const readme = readFileSync(resolve(MANUAL_DIR, 'README.md'), 'utf8');
    const missing = readManualFiles()
      .map((file) => file.name)
      .filter((name) => name !== 'README.md' && !readme.includes(`(${name})`));
    expect(missing).toEqual([]);
  });

  it('uses only current menu paths from MenuBar.menuTreePin.json across docs/manual', () => {
    const validPaths = collectPinnedMenuPaths();
    const boldMenuPath = /\*\*((?:File|Edit|Image|Layer|Select|Filter|View|Window|Help)(?:\s*[▸>→]\s*[^*`]+)+)\*\*/g;
    const unknown: string[] = [];

    for (const file of readManualFiles()) {
      const lines = file.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        for (const match of line.matchAll(boldMenuPath)) {
          const raw = match[1] ?? '';
          if (raw.includes('<') && raw.includes('>')) continue;
          const normalized = raw
            .split(/\s*[▸>→]\s*/)
            .map((part) => part.trim())
            .join(' ▸ ')
            .replaceAll('…', '')
            .replaceAll('...', '')
            .trim();
          if (!validPaths.has(normalized) && !DYNAMIC_OR_SHORTHAND_MENU_PATHS.has(normalized)) {
            unknown.push(`${file.name}:${String(i + 1)}: ${normalized}`);
          }
        }
      }
    }

    expect(unknown).toEqual([]);
  });

  it('contains no retired menu labels or superseded UI strings in docs/manual', () => {
    const hits: string[] = [];
    for (const file of readManualFiles()) {
      const lines = file.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        for (const { label, pattern } of RETIRED_MANUAL_PATTERNS) {
          if (pattern.test(line)) {
            hits.push(`${file.name}:${String(i + 1)} [${label}]`);
          }
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('documents current shortcuts and all tool keys in docs/manual/shortcuts-and-command-palette.md', () => {
    const doc = readFileSync(resolve(MANUAL_DIR, 'shortcuts-and-command-palette.md'), 'utf8');
    const requiredSnippets = [
      'Cmd/Ctrl+,',
      'Cmd/Ctrl+/',
      'Alt+Shift+Cmd/Ctrl+E',
      'Cmd/Ctrl+Alt+I',
      'Cmd/Ctrl+Alt+C',
      'Cmd/Ctrl+L',
      'Cmd/Ctrl+M',
      'Cmd/Ctrl+U',
      'Cmd/Ctrl+B',
      'Cmd/Ctrl+I',
      'Shift+Cmd/Ctrl+U',
      'Cmd/Ctrl+Alt+G',
      'Alt+Backspace',
      'Cmd/Ctrl+Backspace',
      'Shift+\\',
      'Quick Export',
      'Toggle 100% zoom',
      'Compare photos side by side (desktop)',
      'Lock 100% zoom while browsing (desktop)',
    ];
    for (const snippet of requiredSnippets) {
      expect(doc, `missing shortcut documentation for ${snippet}`).toContain(snippet);
    }

    for (const [toolId, key] of Object.entries(TOOL_SHORTCUTS)) {
      if (!key) continue;
      const platformNeutral = key.replace(/^(?:Cmd|Ctrl)\+/, 'Cmd/Ctrl+');
      expect(doc, `missing tool shortcut ${platformNeutral} for ${toolId}`).toContain(`| ${platformNeutral} |`);
    }
  });

  it('references only real package.json scripts in manual and validation command docs', () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const docsToCheck = [
      ...readManualFiles().map((file) => ({ path: `docs/manual/${file.name}`, content: file.content })),
      {
        path: 'automation-agent-kit/validation/commands.md',
        content: readFileSync(resolve(REPO_ROOT, 'automation-agent-kit', 'validation', 'commands.md'), 'utf8'),
      },
    ];
    const missing: string[] = [];
    for (const doc of docsToCheck) {
      for (const match of doc.content.matchAll(/npm\s+(?:--silent\s+)?run\s+([\w:.-]+)/g)) {
        const scriptName = match[1] ?? '';
        if (!(scriptName in pkg.scripts)) {
          missing.push(`${doc.path}: ${scriptName}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('documents the 0.9 default for --keep-size-min-fill on new keep-size Looks', () => {
    const cliDoc = readFileSync(resolve(MANUAL_DIR, 'saved-look-cli.md'), 'utf8');
    expect(cliDoc).toContain('default of 0.9 for new `keep-size`');
  });

  // Real product defects discovered during the docs audit (reported; not fixed in this docs-only lane).
  it.fails('defect: scripts/method.ts:31 lists --keep-captions under Create options even though create rejects it', () => {
    const source = readFileSync(resolve(REPO_ROOT, 'scripts', 'method.ts'), 'utf8');
    const createOptionsSection = source.slice(
      source.indexOf("'Create options'"),
      source.indexOf("'Run options'"),
    );
    expect(createOptionsSection).not.toContain('--keep-captions');
  });

  it.fails('defect: src/lib/shell/shortcutHelp.ts omits Alt+click temporary Eyedropper and Cmd/Ctrl+click pixel thumbnail alpha selection', () => {
    const canvasSection = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Canvas and Pointer');
    const selectSection = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Select');
    const hasAltEyedropper = canvasSection?.rows.some((row) =>
      row.shortcut === 'Alt+click' && /eyedropper|paint|brush/i.test(row.action),
    ) ?? false;
    const hasPixelAlphaClick = selectSection?.rows.some((row) =>
      /pixel|layer thumbnail|alpha/i.test(row.action) || /pixel|thumbnail/i.test(row.shortcut),
    ) ?? false;
    expect(hasAltEyedropper).toBe(true);
    expect(hasPixelAlphaClick).toBe(true);
  });
});
