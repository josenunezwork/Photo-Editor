import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { CROP_PRESETS, STRAIGHTEN_TOOL_COMMAND_TITLE, centeredCropRect } from '@/tools/cropPresets';
import { useCropSession } from '@/tools/cropSession';
import { cropPresetCommands, selectCropPreset, selectStraightenTool } from './cropPresetCommands';

const baseline = useEditorStore.getState();
afterEach(() => {
  useEditorStore.setState(baseline, true);
  useCropSession.setState({ custom: false, width: 3, height: 2, flipped: false, constrain: true });
});

describe('crop preset commands', () => {
  it.each(CROP_PRESETS.filter(preset => preset.value !== 'free'))('prepares $title exactly like the manual preset without editing or history', preset => {
    const document = createBlankDocument(1200, 800, 'Landscape');
    useEditorStore.setState({ document, activeTool: 'move' });
    const history = useEditorStore.getState().history;
    const start = vi.fn(() => {
      const live = useEditorStore.getState();
      expect(live.activeTool).toBe('crop');
      return centeredCropRect(live.toolOptions.cropAspectRatio, document);
    });
    const preview = () => { start(); return true; };
    const command = cropPresetCommands(preview).find(command => command.title === preset.title)!;
    expect(command.enabled).toBe(true);
    command.run();
    const commandedRect = start.mock.results[0].value;
    useEditorStore.setState({ activeTool: 'move', toolOptions: baseline.toolOptions });
    selectCropPreset(preset.value, preview);
    expect(start.mock.results[1].value).toEqual(commandedRect);
    expect(commandedRect.x).toBeCloseTo((1200 - commandedRect.w) / 2);
    expect(commandedRect.y).toBeCloseTo((800 - commandedRect.h) / 2);
    expect(commandedRect.w === 1200 || commandedRect.h === 800).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('disables every command without a document and refuses a stale click', () => {
    const start = vi.fn(() => true);
    useEditorStore.setState({ document: createBlankDocument(1200, 800, 'Landscape') });
    const stale = cropPresetCommands(start)[0];
    useEditorStore.setState({ document: null, activeTool: 'move' });
    for (const command of cropPresetCommands(start)) {
      expect(command.enabled).toBe(false);
      expect(command.disabledReason).toBe(menuCommandsCopy.openOrCreateDocument);
      command.run();
    }
    stale.run();
    expect(start).not.toHaveBeenCalled();
    expect(useEditorStore.getState().activeTool).toBe('move');
    expect(useEditorStore.getState().toolOptions).toBe(baseline.toolOptions);
  });

  it('leaves tool options alone when the preview host is unavailable', () => {
    useEditorStore.setState({ document: createBlankDocument(100, 80, 'Landscape') });
    expect(selectCropPreset('1:1', undefined)).toBe(false);
    expect(selectStraightenTool(undefined)).toBe(false);
    expect(useEditorStore.getState().toolOptions).toBe(baseline.toolOptions);
    expect(cropPresetCommands(undefined).every(command => !command.enabled)).toBe(true);
  });

  it('activates Straighten in horizon-drawing crop mode without mutating the document', () => {
    const document = createBlankDocument(1200, 800, 'Landscape');
    useEditorStore.setState({ document, activeTool: 'move' });
    const history = useEditorStore.getState().history;
    const start = vi.fn(() => true);
    const command = cropPresetCommands(start).find(entry => entry.id === 'tool-options:crop:straighten')!;
    expect(command.title).toBe(STRAIGHTEN_TOOL_COMMAND_TITLE);
    expect(command.enabled).toBe(true);
    command.run();
    expect(useEditorStore.getState().activeTool).toBe('crop');
    expect(useEditorStore.getState().toolOptions.cropAspectRatio).toBe('original');
    expect(start).toHaveBeenCalledWith('canvas', undefined, true, true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('takes Straighten search words from the caller-loaded alias lookup, so the alias tables stay out of boot', () => {
    const lookup = vi.fn((title: string) => (title === STRAIGHTEN_TOOL_COMMAND_TITLE ? 'level horizon' : undefined));
    const withAliases = cropPresetCommands(vi.fn(() => true), true, lookup).find(entry => entry.id === 'tool-options:crop:straighten')!;
    expect(withAliases.keywords).toBe('level horizon');
    expect(cropPresetCommands(vi.fn(() => true), true).find(entry => entry.id === 'tool-options:crop:straighten')!.keywords).toBeUndefined();
  });

  it('resets stale flipped orientation when choosing a ratio and when entering Straighten', () => {
    const document = createBlankDocument(1200, 800, 'Landscape');
    useEditorStore.setState({ document, activeTool: 'crop' });
    useCropSession.setState({ flipped: true });

    selectCropPreset('9:16', () => true);
    expect(useCropSession.getState().flipped).toBe(false);
    useCropSession.setState({ flipped: true });

    selectStraightenTool(() => true);
    expect(useCropSession.getState().flipped).toBe(false);
  });
});
