import type { ReactNode } from 'react';

import { getLayerChildren } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { TOOL_LABELS, type ToolId } from '@/model/toolRegistry';
import { documentStructureStatusText, estimateDocumentMemoryBytes, formatDpi, formatMegapixels } from '@/lib/document/documentStats';
import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { dimensionText } from '@/lib/shell/copyFormat';
import { currentPlatformLabel, SHORTCUTS, shortcutGlyphLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';
import { statusBarColorPipelineMeta, statusBarTargetMeta } from '@/lib/shell/statusBar';
import { statusBarGeometryMeta, statusBarLayerMeta } from '@/lib/shell/statusBarFacts';
import { paintToolStatusLabel, paintToolStatusText } from '@/lib/shell/paintToolStatus';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { useToolHintMemory } from '@/ui/canvas/editor-coach-lazy/toolHintMemory';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Switch } from '@/ui/primitives/Switch';

import { anywhereGestures, toolGestures, type ToolGesture } from './toolGestureRows';
import type { ToolGestureContext } from './toolGestures';

const KEY_CAP = 'numeric font-sans inline-flex h-[18px] min-w-[18px] items-center justify-center whitespace-nowrap rounded-sm bg-control-fill px-1 '
  + 'text-[11px] font-medium leading-none text-primary shadow-[inset_0_0_0_1px_var(--hairline),0_1px_0_var(--hairline)]';
const HEADING = 'text-[12px] font-semibold text-primary';

/** Words a hand does; everything else in a chord is a key and gets a cap. */
const GESTURE = /^(click|drag|scroll|hover)\b/i;

function GestureKeys({ keys }: { keys: string }) {
  const mac = shortcutPlatform(currentPlatformLabel()) === 'mac';
  const caps: ReactNode[] = [];
  keys.split(' / ').forEach((chord, at) => {
    const parts = chord.split('+');
    // A chord of real keys is one cap in the platform's own order (⌘D); bare modifiers and gestures map to platform glyphs.
    const whole = GESTURE.test(parts[parts.length - 1]!)
      ? parts.map((part) => shortcutGlyph(part, mac))
      : [parts.length === 1 ? shortcutGlyph(chord, mac) : shortcutGlyphLabel(chord)];
    whole.forEach((part, index) => caps.push(GESTURE.test(part)
      ? <span className="text-secondary" key={`${at}-${index}`}>{index ? part.toLowerCase() : part}</span>
      : <kbd className={KEY_CAP} key={`${at}-${index}`}>{part}</kbd>));
  });
  return <span className="flex items-center gap-1 whitespace-nowrap">{caps}</span>;
}

function shortcutGlyph(part: string, mac: boolean): string {
  const glyphs: Record<string, string> = { Alt: '⌥', Shift: '⇧', Ctrl: '⌃', Cmd: '⌘' };
  return (mac && glyphs[part]) || part;
}

function GestureRows({ rows }: { rows: readonly ToolGesture[] }) {
  return <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5">
    {rows.map(({ keys, does }) => <div className="contents" key={keys + does}>
      <dt className="min-w-[92px]"><GestureKeys keys={keys} /></dt>
      <dd className="leading-4 text-secondary">{does}</dd>
    </div>)}
  </dl>;
}

/** Everything the hand can do with the tool in it. */
export function ToolGesturesCard({ tool, context }: { tool: ToolId; context: ToolGestureContext }) {
  return <div className="space-y-2.5 text-[12px]">
    <h2 className={HEADING}>{TOOL_LABELS[tool]}</h2>
    <GestureRows rows={toolGestures(tool, context)} />
    <div className="h-px bg-hairline" />
    <GestureRows rows={[...anywhereGestures(tool), { keys: SHORTCUTS.keyboardShortcuts, does: 'See every shortcut' }]} />
    <div className="h-px bg-hairline" />
    <ShowHintsSwitch />
  </div>;
}

function ShowHintsSwitch() {
  const off = useToolHintMemory((state) => state.off);
  const setOff = useToolHintMemory((state) => state.setOff);
  return <Switch checked={!off} className="w-full" label="Show hints" onChange={(event) => { setOff(!event.target.checked); }} rowClassName="min-h-7 w-full" />;
}

function Fact({ name, value, detail }: { name: string; value: string; detail?: string }) {
  return <div className="contents">
    <dt className="text-secondary">{name}</dt>
    <dd className="numeric min-w-0 break-words text-right text-primary">{value}{detail ? <span className="block text-[11px] text-muted">{detail}</span> : null}</dd>
  </div>;
}

/** The photo's facts and the active layer's, which the bar itself has no room to say calmly. */
export function DocumentFactsCard({ onImageSize }: { onImageSize: () => void }) {
  const document = useDocumentExceptEffectPreview();
  const history = useEditorStore((state) => state.history);
  const editTarget = useEditorStore((state) => state.activeEditTarget);
  const quickMask = useEditorStore((state) => state.quickMaskActive);
  const activeTool = useEditorStore((state) => state.activeTool);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const precision = useCanvasActionsView()?.renderPrecision ?? null;
  if (!document) return null;
  const layer = activeLayerOf(document);
  const group = layer?.type === 'group' ? layer : null;
  const editingMask = Boolean(layer?.hasMask && editTarget?.kind === 'mask' && editTarget.layerId === layer.id);
  const geometry = statusBarGeometryMeta(layer, group ? groupContentBounds(document, group.id) : null);
  const [layerName, ...layerDetail] = layer ? [layer.name, statusBarLayerMeta(layer, group ? getLayerChildren(document, group.id).length : undefined).label.slice(layer.name.length + 3)] : ['None'];
  const [color, ...profile] = statusBarColorPipelineMeta(document.colorSettings, precision).ariaLabel.replace(/^Color pipeline: /, '').split(' · ');
  const paint = paintToolStatusText(activeTool, toolOptions);
  const rows = 'grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 leading-4';
  return <div className="space-y-2.5 text-[12px]">
    <h2 className={HEADING}>This photo</h2>
    <dl className={rows}>
      <Fact name="Size" value={dimensionText(document.width, document.height)} detail={formatMegapixels(document.width * document.height)} />
      <Fact name="Print resolution" value={formatDpi(document.dpi) + ' ppi'} />
      <Fact name="Color" value={color!} detail={profile.join(' · ')} />
      <Fact name="Contents" value={documentStructureStatusText(document)} />
      <Fact name="Memory in use" value={byteSizeText(estimateDocumentMemoryBytes(document, history))} />
    </dl>
    <div className="h-px bg-hairline" />
    <h2 className={HEADING}>Active layer</h2>
    <dl className={rows}>
      <Fact name="Name" value={layerName!} detail={layerDetail[0]} />
      {layer || quickMask ? <Fact name="Editing" value={statusBarTargetMeta(layer, editingMask, quickMask).label} /> : null}
      {geometry ? <Fact name="Position" value={geometry.label} /> : null}
      {paint ? <Fact name={paintToolStatusLabel(activeTool) ?? 'Brush'} value={paint} /> : null}
    </dl>
    <button className={BUTTON_SECONDARY + ' w-full'} onClick={onImageSize} type="button">Image Size…</button>
  </div>;
}
