/**
 * Every `window`/`document` keydown listener in the editor surface must say what it
 * does while the Project Hub covers the editor.
 *
 * The canvas stays mounted behind the Hub, inert and invisible. `inert` fences focus
 * and hit-testing but not `window` or `document` listeners, so every key pressed on a
 * Hub tile, pane or button still reaches them. The canvas keyboard handler once had
 * no Hub check, and Delete, Alt/Cmd+Backspace and the arrow keys edited the photo
 * hidden behind the Hub.
 *
 * A listener that can change the document, commit or cancel a gesture, or claim a
 * key with preventDefault is `fenced`: its handler must return early on
 * `editorSurfaceKeysSuspended()` (or read `hubOpen`). Anything else is listed with
 * the reason it is harmless behind the Hub. A new listener fails here until it is
 * classified.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FENCED = 'fenced';

const CANVAS_KEY_LISTENERS: Record<string, string> = {
  'CanvasView.tsx#cancelPlacement': FENCED,
  'CanvasView.tsx#cancelOnUnhandledEscape': FENCED,
  'hooks/useCanvasInteraction.ts#onKeyDown': FENCED,
  'hooks/useCanvasKeyboardInteraction.ts#onKeyDownCapture': FENCED,
  'hooks/useCanvasKeyboardInteraction.ts#onKeyDown': FENCED,
  'hooks/useInlineTextBox.ts#onKeyDown': FENCED,
  'useAdjustmentBeforePeek.ts#down': FENCED,
  'overlay/useZoomScrub.ts#onKeyDown': FENCED,
  'hooks/useCanvasDragUndo.ts#onOther': 'renames the Undo row during a drag; changes nothing',
  'canvasContextMenu.ts#stop': 'stops waiting to mark an area for Ask; changes nothing',
  'SelectionRefinementMount.tsx#switchView': 'acts only on targets inside #canvas-workspace, which is inert behind the Hub',
  'document-close-review-lazy/useOpenDocumentCloseReview.ts#gesture': 'notes a user gesture so focus is not restored; changes nothing',
  'segmentation-lazy/subjectCutoutIdle.ts#activity': 'restarts an idle timer; changes nothing',
  'editor-coach-lazy/ToolHint.tsx#onKey': 'remembers whether Space is held, so a pan is not taken for the tool’s gesture; changes nothing',
  'hooks/photoColorPick.ts#onKey': 'Escape puts the photo eyedropper down; opening the Hub ends the pick and removes the listener',
  'hooks/useSubjectSelectionCommand.ts#track': 'records Shift and Alt for the next subject selection; changes nothing',
  'hooks/useWindowFileDrop.ts#key': 'Escape hides the file-drop hint',
  'hooks/useSelectionRefinementWorkflow.ts#abandonFocus': 'drops a pending focus move; changes nothing',
  'hooks/useCanvasInteraction.ts#onSelectionModifierKey': 'reshapes a marquee drag in progress; no drag can run behind the inert canvas',
  'overlay/NotificationCenter.tsx#onKeyDown': 'F8 and Escape move between the canvas, a toast and the notification panel, which the Hub hides',
  'overlay/InstantEffectPill.tsx#onKeyDown': 'Escape dismisses the applied-effect pill without preventing default',
};

const canvasRoot = dirname(fileURLToPath(import.meta.url));
// The handler capture stops at the first comma or parenthesis, so an inline arrow
// handler registers as an unclassified id such as `File.tsx#(event` and fails below.
const REGISTRATION = /(?:window|globalThis|(?:globalThis\.|window\.)?document)\.addEventListener\(\s*'keydown'\s*,\s*([^,)\s]+)/g;
const HUB_FENCE = /editorSurfaceKeysSuspended\(\)|\bhubOpen\b/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

interface Registration { readonly id: string; readonly handlerSource: string }

function registrations(): Registration[] {
  return sourceFiles(canvasRoot).flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    const file = relative(canvasRoot, path).split('\\').join('/');
    return [...source.matchAll(REGISTRATION)].map((match) => {
      const name = match[1]!;
      const definition = source.lastIndexOf(`const ${name} = `, match.index);
      return { id: `${file}#${name}`, handlerSource: definition < 0 ? '' : source.slice(definition, match.index) };
    });
  });
}

describe('canvas key listeners behind the Project Hub', () => {
  const found = registrations();

  it('classifies every window and document keydown listener in the editor surface', () => {
    expect(found.length).toBeGreaterThan(0);
    expect([...new Set(found.map((entry) => entry.id))].sort()).toEqual(Object.keys(CANVAS_KEY_LISTENERS).sort());
  });

  it.each(Object.entries(CANVAS_KEY_LISTENERS).filter(([, verdict]) => verdict === FENCED).map(([id]) => id))(
    '%s returns early while the Hub is open',
    (id) => {
      const entries = found.filter((entry) => entry.id === id);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) expect(entry.handlerSource).toMatch(HUB_FENCE);
    },
  );
});
