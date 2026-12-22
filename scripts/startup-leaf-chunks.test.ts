import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';

it.each([
  'src/lib/automation/core/modelOperationRanges.ts',
  'src/lib/automation/core/upscaleLimits.ts',
  'src/ui/projects/projectRunStatusCopy.ts',
])('keeps shared startup values outside optional manual chunks: %s', source => {
  expect(existsSync(resolve(source))).toBe(true);
  expect(manualChunkForPinnedSource(resolve(source))).toBeUndefined();
});

// One value import of any of these from a start-up module brings the whole barrel or chunk back into every cold start.
const FIRST_USE_ONLY = /^import (?!type )[^;]*? from '(?:@\/ui\/primitives|(?:@\/lib\/shell|\.)\/(?:toolStatus|shortcutHelp)|@\/engine\/gl\/rawTexture(?:Tile)?Snapshot|@\/ui\/layout\/toolOptionsBarCopy)';/mu;

it.each([
  'src/App.tsx',
  'src/lib/shell/keymap.ts',
  'src/state/editorStore.ts',
  'src/state/textSourceHistory.ts',
  'src/tools/paint/brush.ts',
  'src/ui/canvas/CanvasView.tsx',
  'src/ui/canvas/hooks/useCanvasInteraction.ts',
  'src/ui/canvas/hooks/useDocumentIO.ts',
  'src/ui/canvas/overlay/CanvasViewBar.tsx',
  'src/ui/canvas/overlay/ContextualActionBar.tsx',
  'src/ui/canvas/overlay/InstantEffectPill.tsx',
  'src/ui/canvas/pixelOps/regionTileHistory.ts',
  'src/ui/dialogs/CloseDocumentDialog.tsx',
  'src/ui/hub/ContinueStrip.tsx',
  'src/ui/hub/HubPhotoEntry.tsx',
  'src/ui/hub/HubSampleProject.tsx',
  'src/ui/hub/ProjectHub.tsx',
  'src/ui/hub/RecentsSection.tsx',
  'src/ui/hub/StartSection.tsx',
  'src/ui/layout/AppShell.tsx',
  'src/ui/layout/AskPanelRail.tsx',
  'src/ui/layout/DocumentNavigator.tsx',
  'src/ui/layout/MenuBar.tsx',
])('keeps first-use modules out of the start-up file %s', source => {
  const text = readFileSync(resolve(source), 'utf8');
  expect(FIRST_USE_ONLY.exec(text)?.[0]).toBeUndefined();
  expect(text).not.toMatch(/\} from '\.\/shortcutHelp'/u);
});

it('mounts the automation runtime only after the first screen has painted', () => {
  const shell = readFileSync(resolve('src/ui/layout/AppShell.tsx'), 'utf8');
  expect(shell).toContain('const automationRootReady = useAfterFirstScreen(hubOpen);');
  expect(shell).toMatch(/\{automationRootReady (?:&&|\?)[\s\S]{0,120}<AutomationRoot/u);
});
