// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MenuBar } from '@/ui/layout/MenuBar';
import { askEditorCommands } from './askEditorCommands';
import { commandAliasKeywords } from './commandAliases';
import { rankPaletteCommands } from './commandPalette';
import { commandPaletteDisplayTitle } from './commandPaletteCopy';
import { uniquePaletteActions, type PaletteCommand } from './commandPaletteCore';

/**
 * The everyday words people type, against the commands MenuBar really registers. Ask reads the same alias table, so
 * the second half holds its offers still: a phrase Ask already answered keeps exactly the offers it had.
 */
const registry = vi.hoisted(() => ({ latest: [] as readonly unknown[] }));
vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(), getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: (commands: readonly PaletteCommand[]) => { registry.latest = commands; return { release: vi.fn() }; },
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

/** MenuBar adds these to the palette only; Ask never receives them. */
const PALETTE_ONLY: readonly PaletteCommand[] = [{
  id: 'human:inspector:looks', title: 'Browse Effect Presets', group: 'Effect Presets',
  keywords: 'looks presets styles filter gallery preview audition', enabled: true, run: () => {},
}, {
  id: 'editor.file.revert-to-saved', title: 'Revert to Saved', group: 'File',
  keywords: commandAliasKeywords('Revert to Saved'), enabled: true, run: () => {},
}];

/** Every command runnable, so the order under test is what the words name and not what this blank document allows. */
async function registeredCommands(state: Partial<ReturnType<typeof useEditorStore.getState>> = {}): Promise<PaletteCommand[]> {
  const original = useEditorStore.getState();
  registry.latest = [];
  act(() => useEditorStore.setState({ document: createBlankDocument(20, 20), experienceMode: 'pro', hubOpen: false, showPanels: true, ...state }));
  render(<MenuBar />);
  const latest = () => registry.latest as readonly PaletteCommand[];
  await waitFor(() => expect(latest().find((command) => command.title === 'Image Size')?.keywords).toContain('resample'), { timeout: 10_000 });
  const commands = latest().map((command) => ({ ...command, enabled: true }));
  cleanup();
  act(() => useEditorStore.setState(original));
  return commands;
}

let commands: PaletteCommand[] = [];
let withViewAidsOn: PaletteCommand[] = [];
beforeAll(async () => {
  commands = await registeredCommands();
  withViewAidsOn = await registeredCommands({ showPixelGrid: true, showRulers: true, showGuides: false, snapToGuides: false });
}, 30_000);

const firstResult = (from: readonly PaletteCommand[], query: string): string | null =>
  rankPaletteCommands([...uniquePaletteActions(from), ...PALETTE_ONLY], query, 1, [], commandPaletteDisplayTitle)[0]?.command.title ?? null;
const askOffers = (query: string): string[] => askEditorCommands(commands, query).map((command) => command.title);

/** Command title, then the searches that must list it first. */
const EVERYDAY: ReadonlyArray<readonly [title: string, queries: string]> = [
  ['Revert to Saved', 'revert | revert to saved | restore original | discard changes'],
  ['Crop', 'crop | crop tool | crop picture | aspect ratio'],
  ['Crop: Square (1:1)', 'square | make square | crop for instagram'],
  ['Straighten', 'straighten | level horizon | crooked | straighten picture'],
  ['Image Size', 'resize | resize image | resize photo | make smaller | make bigger | scale down | change size | reduce size | resolution | dpi | enlarge'],
  ['Canvas Size', 'canvas size | add border | add white border | add frame | padding | change canvas size'],
  ['Trim', 'trim | autocrop | auto crop | remove empty border'],
  ['Free Transform', 'transform | skew | perspective | fix perspective'],
  ['Rotate 90° CW', 'rotate | rotate right | rotate photo | rotate image | turn right'],
  ['Rotate 90° CCW', 'rotate left | turn left'],
  ['Rotate 180°', 'upside down'],
  ['Flip Horizontal', 'flip | mirror | flip photo | mirror image | flip horizontally'],
  ['Flip Vertical', 'flip vertically'],
  ['Brightness-Contrast', 'brightness'],
  ['Levels', 'levels | whites | blacks | gamma'],
  ['Shadows-Highlights', 'shadows | highlights'],
  ['Hue-Saturation', 'saturation | hue | change color | replace color | recolor'],
  ['Vibrance', 'vibrance'],
  ['Color Temperature', 'temperature'],
  ['Auto White Balance', 'white balance'],
  ['Auto Levels', 'auto fix | auto enhance | auto adjust'],
  ['Auto Color', 'color correction'],
  ['Black & White', 'black and white | bw'],
  ['Desaturate', 'desaturate | grayscale'],
  ['Invert', 'invert | invert colors | negative'],
  ['Sharpen', 'sharpen'],
  ['Gaussian Blur', 'blur | blur background'],
  ['Denoise (Non-Local Means)', 'denoise | remove noise'],
  ['RGB Noise', 'noise | add noise'],
  ['Film Grain', 'grain'],
  ['Vignette', 'vignette'],
  ['Pixelize', 'pixelate | censor'],
  ['Dehaze', 'haze'],
  ['Replace Background', 'remove background | change background | delete background | erase background | transparent background | remove bg'],
  ['Remove Red-eye', 'red eye | redeye | remove red eye | fix red eye'],
  ['Healing Brush', 'heal | spot removal | patch | touch up'],
  ['Clone', 'clone stamp | clone tool'],
  ['Content-Aware Fill', 'magic eraser'],
  ['Add Text Layer', 'add text | text box | insert text | watermark | add watermark'],
  ['Place as Layer', 'logo | add logo | add photo | add image'],
  ['Text', 'text | write | text tool'],
  ['Shape', 'shapes | circle | add shape | add circle | add line'],
  ['Move', 'move | move tool | cursor | pointer'],
  ['Hand', 'hand | pan | scroll | move canvas'],
  ['Zoom', 'zoom | zoom tool'],
  ['Brush', 'brush | airbrush | spray'],
  ['Eraser', 'erase | eraser tool'],
  ['Bucket Fill', 'bucket | paint bucket'],
  ['Color Picker', 'color picker | color picker tool'],
  ['Magic Wand', 'magic wand | magic wand tool'],
  ['Lasso', 'lasso | lasso tool | freehand'],
  ['Liquify', 'liquify | slim'],
  ['Undo', 'undo | go back'],
  ['Redo', 'redo'],
  ['Zoom In', 'zoom in'],
  ['Zoom Out', 'zoom out'],
  ['Fit on Screen', 'fit to screen | fit to window | fit image'],
  ['Actual Size', 'actual size | 100% | full size'],
  ['Zen Mode', 'full screen | fullscreen | exit full screen'],
  ['Show Pixel Grid', 'grid | show grid | gridlines | toggle grid'],
  ['Show Rulers', 'rulers | ruler | show rulers'],
  ['New Guide', 'add guide | new guide'],
  ['Clear Guides', 'remove guides'],
  ['Disable Snap to Guides', 'snapping'],
  ['Hide Panels', 'hide panels | toggle panels'],
  ['Show Before and After', 'before and after | compare | show original'],
  ['Export for Web', 'export | print | jpg | pdf | save as png | save as jpg | save photo | convert to jpg | compress | file size'],
  ['Quick Export PNG', 'png | share'],
  ['Export Photoshop (.psd)', 'psd | save as psd'],
  ['Save Project', 'save | save file'],
  ['Save Project As', 'save as'],
  ['Open', 'open | import | upload | open photo | upload photo'],
  ['Open Recent', 'recent | recent files | recent photos'],
  ['New', 'new | new file | new image'],
  ['Close Document', 'close | quit | exit | close file | close tab'],
  ['Copy to Clipboard', 'copy image'],
  ['Paste Photo', 'paste image'],
  ['None', 'deselect | unselect | select none | clear selection'],
  ['Subject', 'cut out | select subject'],
  ['Refine Edge', 'hair | refine selection'],
  ['New Layer', 'new layer'],
  ['Duplicate Layer', 'duplicate'],
  ['Delete Layer', 'delete | delete layer'],
  ['Merge Down', 'merge | combine layers'],
  ['Flatten Image', 'flatten | flatten layers'],
  ['Add Mask', 'mask | layer mask'],
  ['Add Contact Shadow', 'drop shadow | add drop shadow'],
  ['Browse Effect Presets', 'looks | filters | effects | presets'],
  ['Prepare Image Sizes', 'instagram | social media'],
  ['Make Marketplace-Ready Images', 'amazon'],
  ['Project Hub', 'home | projects | my projects | open project'],
  ['Preferences', 'settings | preferences | sign in | log in'],
  ['Keyboard Shortcuts', 'shortcuts | hotkeys | hot keys | help'],
  ['About GIMPshop Web', 'about | version'],
];
const everyday = EVERYDAY.flatMap(([title, queries]) => queries.split(' | ').map((query) => [query, title] as const));

describe('Search Commands finds the command behind an everyday word', () => {
  it('covers at least 150 different searches', () => {
    expect(new Set(everyday.map(([query]) => query)).size).toBe(everyday.length);
    expect(everyday.length).toBeGreaterThanOrEqual(150);
  });

  it('lists the right command first for every one', () => {
    expect(everyday.map(([query]) => [query, firstResult(commands, query)])).toEqual(everyday);
  });

  it('finds an on or off view aid from either word, whichever state it is in', () => {
    const rows = [
      ['show grid', 'Pixel Grid'], ['hide grid', 'Pixel Grid'], ['show rulers', 'Rulers'], ['hide rulers', 'Rulers'],
      ['show guides', 'Guides'], ['hide guides', 'Guides'], ['toggle guides', 'Guides'],
    ] as const;
    for (const [query, noun] of rows) {
      for (const state of [commands, withViewAidsOn]) expect(firstResult(state, query), query).toMatch(new RegExp(`^(?:Show|Hide) ${noun}$`, 'u'));
    }
    expect(firstResult(withViewAidsOn, 'snapping')).toBe('Enable Snap to Guides');
  });
});

/** Recorded from Ask before the everyday aliases were added. A changed row means an alias took a request Ask already answered. */
const ASK_KEPT: ReadonlyArray<readonly [phrase: string, offers: readonly string[]]> = [
  ['crop', ['Crop']], ['crop photo', ['Crop to Selection', 'Crop']], ['crop image', ['Crop Layer to Canvas']],
  // Trim is a command of its own now, so its own name asks for it.
  ['trim', ['Trim']],
  ['resize', ['Image Size', 'Canvas Size', 'Free Transform']], ['make it smaller', ['Image Size']],
  ['enlarge', ['Image Size', 'Grow', 'Zoom In']], ['scale', ['Content-Aware Scale']],
  ['dimensions', ['Copy Document Status', 'Image Size', 'Canvas Size']], ['resolution', ['Image Size']],
  ['rotate', ['Rotate 90° CW']], ['rotate left', ['Rotate 90° CCW', 'Rotate Layer 90° CCW']],
  ['rotate right', ['Rotate 90° CW', 'Rotate Layer 90° CW']], ['turn', ['Rotate 90° CW', 'Rotate Layer 90° CW']],
  ['straighten', ['Straighten', 'Free Transform', 'Free Transform']], ['level', ['Straighten']],
  ['skew', ['Free Transform', 'Free Transform']], ['flip', ['Flip Horizontal', 'Flip Vertical']],
  ['mirror', ['Flip Horizontal', 'Flip Vertical']], ['brighten', ['Auto Contrast', 'Brightness-Contrast']],
  ['brightness', ['Brightness-Contrast']], ['darken', ['Vignette', 'Brightness-Contrast', 'Dodge / Burn']],
  ['contrast', ['Copy Contrast Summary']], ['exposure', ['Exposure']], ['highlights', ['Shadows-Highlights']],
  ['shadows', ['Shadows-Highlights']], ['saturation', ['Hue-Saturation']], ['desaturate', ['Desaturate']],
  ['black and white', ['Black & White', 'Desaturate']], ['b&w', ['Apply B&W Film Look']], ['sepia', ['Sepia']],
  ['warm', ['Apply Warm Sunset Look']], ['white balance', ['Auto White Balance']], ['sharpen', ['Sharpen']],
  ['blur', ['Gaussian Blur']], ['blur background', ['Gaussian Blur']],
  ['soften', ['Feather', 'Gaussian Blur', 'Box Blur']], ['denoise', ['Denoise (Non-Local Means)']],
  ['grain', ['Film Grain']], ['vignette', ['Vignette']],
  ['remove background', ['Replace Background', 'Subject', 'Background']],
  ['white background', ['Make Marketplace-Ready Images', 'Set Readable Background', 'Replace Background']],
  ['transparent', ['New Layer', 'Replace Background', 'Alpha to Selection']],
  ['remove object', ['Healing Brush', 'Clone']], ['remove watermark', ['Healing Brush', 'Clone']],
  ['erase', ['Eraser']], ['heal', ['Healing Brush']], ['stamp', ['Stamp Visible']], ['add text', ['Add Text Layer']],
  ['text', ['Text']], ['undo', ['Undo']], ['redo', ['Redo']], ['history', ['Clear History']], ['revert', ['Undo']],
  ['zoom', ['Zoom']], ['fit to window', ['Fit on Screen']], ['hand', ['Hand']], ['hand tool', ['Direct Selection']],
  ['brush tool', ['Healing Brush', 'Sponge', 'Blur / Sharpen Brush']], ['scroll', ['Hand']],
  ['show grid', ['Show Pixel Grid']], ['show rulers', ['Show Rulers']], ['guides', ['Hide Guides']],
  ['snap', ['Snap Layer to Canvas Top Left']], ['export', ['Export for Web']], ['save', ['Save Project']],
  ['save image', ['Quick Export PNG', 'Export for Web']], ['save a copy', ['Copy Saved Palette']],
  ['jpg', ['Export for Web']], ['png', ['Quick Export PNG']], ['download', ['Download Automation Recipe Pack']],
  ['open', ['Open']], ['open file', ['Open Documents']], ['insert image', ['Paste Photo']],
  ['close', ['Close Document']], ['copy', ['Copy Mask']], ['paste', ['Paste Mask']], ['cut', ['Cut Pixels']],
  ['select', ['Selective Color']], ['select all', ['Copy Editor Handoff Pack']],
  ['invert selection', ['Load Selection']], ['mask', ['Add Mask', 'Hide All', 'Reveal Selection']],
  ['drop shadow', ['Add Contact Shadow', 'Apply Sticker FX', 'Apply Beveled Button FX']],
  ['shadow', ['Shadows-Highlights']], ['border', ['Border']], ['frame', ['Canvas Size']], ['merge', ['Merge Down']],
  ['merge layers', ['Color Picker: Source Merged']], ['resize canvas', ['Fit Layer to Canvas']],
  ['paint', ['Painterly (Anisotropic Kuwahara)']],
  ['eyedropper', ['Copy Last Picked Color', 'Save Last Picked Color', 'Send Last Pick to Opposite Swatch']],
  ['rectangle', ['Layer Bounds to Selection', 'Add Layer Bounds to Selection', 'Subtract Layer Bounds from Selection']],
  ['settings', ['Preferences', 'Focus Adjust Panel']], ['compare', ['Show Before and After']],
];
/** Ask offered nothing for these before; now it names the command. */
const ASK_ADDED: ReadonlyArray<readonly [phrase: string, offers: readonly string[]]> = [
  ['resize the image', ['Image Size']], ['pan', ['Hand']], ['quit', ['Close Document']],
  ['watermark', ['Add Text Layer', 'Place as Layer']],
  ['add a watermark', ['Add Text Layer', 'Place as Layer']], ['logo', ['Place as Layer']],
  ['gridlines', ['Show Pixel Grid']], ['add guide', ['New Guide']], ['red eye', ['Remove Red-eye']],
  ['deselect', ['None']], ['save photo', ['Export for Web']], ['save as png', ['Export for Web']],
  ['convert to jpg', ['Export for Web']], ['open photo', ['Open']], ['upload', ['Open']], ['new file', ['New']],
  ['close tab', ['Close Document']], ['resize photo', ['Image Size']], ['rotate photo', ['Rotate 90° CW']],
  ['flip photo', ['Flip Horizontal', 'Flip Vertical']], ['perspective', ['Free Transform', 'Free Transform']],
  ['bw', ['Black & White']], ['whites', ['Levels']], ['change color', ['Hue-Saturation', 'Selective Color']],
  ['move tool', ['Move']], ['text tool', ['Text']], ['shapes', ['Shape']], ['patch', ['Healing Brush']],
  ['go back', ['Undo']], ['recent files', ['Open Recent']], ['my projects', ['Project Hub']],
];
/** No alias may claim these: Ask drafts most of them or leaves them to the engine or On-Device Upscale. */
const ASK_STILL_NONE = [
  'auto fix', 'enhance', 'warmer', 'vintage', 'print', 'change background', 'upscale', 'upscale this photo',
  'unblur', 'whiten teeth', 'smooth skin', 'remove the car', 'make the sky blue', 'add a photo of a cat',
  'inverse',
] as const;

describe('Ask keeps its on-device offers when an alias is added', () => {
  it('holds at least 100 different phrases', () => {
    const phrases = [...ASK_KEPT.map(([phrase]) => phrase), ...ASK_ADDED.map(([phrase]) => phrase), ...ASK_STILL_NONE];
    expect(new Set(phrases).size).toBe(phrases.length);
    expect(phrases.length).toBeGreaterThanOrEqual(100);
    expect(ASK_KEPT.every(([, offers]) => offers.length > 0)).toBe(true);
  });

  it('offers exactly what it did for every phrase it already answered', () => {
    expect(ASK_KEPT.map(([phrase]) => [phrase, askOffers(phrase)])).toEqual(ASK_KEPT);
  });

  it('only adds offers where it had none', () => {
    expect(ASK_ADDED.map(([phrase]) => [phrase, askOffers(phrase)])).toEqual(ASK_ADDED);
    expect(ASK_STILL_NONE.filter((phrase) => askOffers(phrase).length > 0)).toEqual([]);
  });
});
