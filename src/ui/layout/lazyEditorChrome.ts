/**
 * IMP13 Lane B — the editor chrome's chunk boundary.
 *
 * Every component re-exported here renders only when the editor is active
 * (`!hubOpen`, and for most of them `!zenMode` too), yet static imports pinned
 * the whole group — the five chrome surfaces plus the entire panel graph that
 * `PanelDock` pulls in — into the entry chunk for every cold boot of the
 * PM-first hub. AppShell `lazy()`-imports each name from this one module, so
 * Rollup emits a single shared chunk for all of them and the boot path only
 * parses it after the hub is interactive (idle prefetch) or when a document
 * opens, whichever comes first.
 *
 * `CanvasView` is deliberately NOT behind this boundary: it hosts the hub
 * itself (`ProjectHub` renders inside it as a sibling of the always-mounted
 * canvas) and owns the WebGL2 compositor lifecycle, so its mount timing is
 * load-bearing.
 */
export { SelectionBar } from '@/ui/canvas/SelectionBar';
export { CanvasGuideStrips } from '@/ui/canvas/overlay/CanvasGuideStrips';
export { CanvasViewBar } from '@/ui/canvas/overlay/CanvasViewBar';
export { NextStepsStripMount } from '@/ui/canvas/overlay/NextStepsStripMount';
export { CloseDocumentDialog } from '@/ui/dialogs/CloseDocumentDialog';
export { AskPanelFrame } from '@/ui/layout/AskPanelFrame';
export { DocumentTabStrip } from '@/ui/layout/DocumentTabStrip';
export { PanelDock } from '@/ui/layout/PanelDock';
export { StatusBar } from '@/ui/layout/StatusBar';
export { Toolbar } from '@/ui/layout/Toolbar';
export { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
