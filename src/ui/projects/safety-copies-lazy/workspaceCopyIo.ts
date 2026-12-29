/**
 * Reads and restores device-wide items (brand kits with logos, looks from Adjust, text styles, layer styles and export
 * presets) between this browser's stores and the safety copies folder's `workspace.json`.
 */
import { CUSTOM_LAYER_STYLE_PRESET_LIST } from '@/engine/layerStylePresets';
import { CUSTOM_PRESET_LIST } from '@/engine/ops/presets';
import { editExportPresetInventory, exportPresetNameKey, readExportPresetInventory } from '@/lib/export/exportPresetInventory';
import { readBatchExportPresets, writeBatchExportPresets } from '@/lib/library/batchExportPresets';
import { createBrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { readBrandKits, saveBrandKit, type BrandKitLogoRef } from '@/lib/library/brandKitStore';
import {
  base64ToBytes, bytesToBase64, type MergedWorkspaceItems, type WorkspaceBrandKitCopy, type WorkspaceSnapshot,
} from '@/lib/library/safetyCopies/workspaceCopy';
import { changeStoredList, readStoredList } from '@/lib/platform/storedList';
import { CUSTOM_TEXT_STYLE_PRESET_LIST } from '@/lib/text/textStylePresets';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';

export interface WorkspaceItemCounts {
  readonly brandKits: number;
  readonly brandKitLogos: number;
  readonly adjustLooks: number;
  readonly textStyles: number;
  readonly layerStyles: number;
  readonly exportPresets: number;
  readonly total: number;
}

export interface WorkspaceRestoreResult {
  readonly restored: WorkspaceItemCounts;
  readonly restoredLines: readonly string[];
  readonly skipped: readonly string[];
}

export function workspaceCountLines(counts: WorkspaceItemCounts): string[] {
  const lines: string[] = [];
  if (counts.brandKits > 0) {
    lines.push(counts.brandKitLogos > 0
      ? `${countNoun(counts.brandKits, 'brand kit')} (with ${countNoun(counts.brandKitLogos, 'logo')})`
      : countNoun(counts.brandKits, 'brand kit'));
  }
  if (counts.adjustLooks > 0) lines.push(`${countNoun(counts.adjustLooks, 'look')} from Adjust`);
  if (counts.textStyles > 0) lines.push(countNoun(counts.textStyles, 'text style'));
  if (counts.layerStyles > 0) lines.push(countNoun(counts.layerStyles, 'layer style'));
  if (counts.exportPresets > 0) lines.push(countNoun(counts.exportPresets, 'export preset'));
  return lines;
}

/**
 * Captures all brand kits (including logo PNGs), Adjust looks, text styles, layer styles and export presets on this device.
 * Null when kits or presets cannot be read right now: an empty answer would write over the good copy in the folder.
 */
export async function readLocalWorkspaceSnapshot(deviceId: string, deviceName?: string, now = Date.now()): Promise<{ snapshot: WorkspaceSnapshot; unreadLogos: readonly string[] } | null> {
  const logoStore = createBrandKitLogoStore();
  const kitsRead = readBrandKits();
  const inventory = readExportPresetInventory();
  if (kitsRead.status !== 'ok' || inventory.kind !== 'readable') return null;
  const brandKits: WorkspaceBrandKitCopy[] = [];
  const unreadLogos: string[] = [];
  for (const kit of kitsRead.kits) {
    const logoBytes = kit.logo ? await logoStore.read(kit.logo) : null;
    const logoDarkBytes = kit.logoDark ? await logoStore.read(kit.logoDark) : null;
    if ((kit.logo && !logoBytes) || (kit.logoDark && !logoDarkBytes)) unreadLogos.push(kit.id);
    brandKits.push({
      id: kit.id,
      name: kit.name,
      swatches: kit.swatches,
      updatedAt: kit.updatedAt,
      ...(kit.lookName !== undefined && kit.lookText !== undefined ? { lookName: kit.lookName, lookText: kit.lookText } : {}),
      ...(kit.fonts ? { fonts: kit.fonts } : {}),
      ...(logoBytes ? { logoPngBase64: bytesToBase64(logoBytes) } : {}),
      ...(logoDarkBytes ? { logoDarkPngBase64: bytesToBase64(logoDarkBytes) } : {}),
    });
  }
  const adjustLooks = readStoredList(CUSTOM_PRESET_LIST);
  const textStyles = readStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST);
  const layerStyles = readStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST);
  const exportPresets = inventory.entries.map(entry => entry.preset);
  const batchExportPresets = readBatchExportPresets();
  return {
    unreadLogos,
    snapshot: {
      deviceId, ...(deviceName ? { deviceName } : {}), copiedAt: now,
      brandKits, adjustLooks, textStyles, layerStyles, exportPresets, batchExportPresets,
    },
  };
}

/** Counts every item in `items`, and how many of them are not already present on this device. */
export function inspectWorkspaceItems(items: MergedWorkspaceItems): { readonly all: WorkspaceItemCounts; readonly missing: WorkspaceItemCounts } {
  const localKits = readBrandKits();
  const localKitByName = new Map(localKits.status === 'ok' ? localKits.kits.map(kit => [kit.name.trim().toLowerCase(), kit]) : []);
  const localLookIds = new Set(readStoredList(CUSTOM_PRESET_LIST).map(item => item.id));
  const localLookLabels = new Set(readStoredList(CUSTOM_PRESET_LIST).map(item => item.label.trim().toLowerCase()));
  const localTextIds = new Set(readStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST).map(item => item.id));
  const localTextLabels = new Set(readStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST).map(item => item.label.trim().toLowerCase()));
  const localLayerIds = new Set(readStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST).map(item => item.id));
  const localLayerLabels = new Set(readStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST).map(item => item.label.trim().toLowerCase()));
  const localExportInv = readExportPresetInventory();
  const localExportNames = new Set(localExportInv.kind === 'readable' ? localExportInv.entries.map(entry => exportPresetNameKey(entry.preset.name)) : []);
  const localBatchNames = new Set(readBatchExportPresets().map(preset => preset.name.trim().toLowerCase()));

  const countLogos = (kits: readonly WorkspaceBrandKitCopy[]) =>
    kits.reduce((sum, kit) => sum + (kit.logoPngBase64 ? 1 : 0) + (kit.logoDarkPngBase64 ? 1 : 0), 0);

  const missingKits = items.brandKits.filter(kit => {
    const existing = localKitByName.get(kit.name.trim().toLowerCase());
    if (!existing) return true;
    return (Boolean(kit.logoPngBase64) && !existing.logo) || (Boolean(kit.logoDarkPngBase64) && !existing.logoDark);
  });
  const missingLooks = items.adjustLooks.filter(item => !localLookIds.has(item.id) && !localLookLabels.has(item.label.trim().toLowerCase()));
  const missingText = items.textStyles.filter(item => !localTextIds.has(item.id) && !localTextLabels.has(item.label.trim().toLowerCase()));
  const missingLayer = items.layerStyles.filter(item => !localLayerIds.has(item.id) && !localLayerLabels.has(item.label.trim().toLowerCase()));
  const missingExports = items.exportPresets.filter(preset => !localExportNames.has(exportPresetNameKey(preset.name)));
  const missingBatch = items.batchExportPresets.filter(preset => !localBatchNames.has(preset.name.trim().toLowerCase()));

  const all: WorkspaceItemCounts = {
    brandKits: items.brandKits.length,
    brandKitLogos: countLogos(items.brandKits),
    adjustLooks: items.adjustLooks.length,
    textStyles: items.textStyles.length,
    layerStyles: items.layerStyles.length,
    exportPresets: items.exportPresets.length + items.batchExportPresets.length,
    total: items.brandKits.length + items.adjustLooks.length + items.textStyles.length + items.layerStyles.length + items.exportPresets.length + items.batchExportPresets.length,
  };
  const missing: WorkspaceItemCounts = {
    brandKits: missingKits.length,
    brandKitLogos: countLogos(missingKits),
    adjustLooks: missingLooks.length,
    textStyles: missingText.length,
    layerStyles: missingLayer.length,
    exportPresets: missingExports.length + missingBatch.length,
    total: missingKits.length + missingLooks.length + missingText.length + missingLayer.length + missingExports.length + missingBatch.length,
  };
  return { all, missing };
}

/**
 * Adds workspace items from `items` that are not already on this device. Existing local items are never overwritten or
 * deleted.
 */
export async function restoreWorkspaceItems(items: MergedWorkspaceItems): Promise<WorkspaceRestoreResult> {
  const skipped: string[] = [];
  let brandKits = 0;
  let brandKitLogos = 0;
  let adjustLooks = 0;
  let textStyles = 0;
  let layerStyles = 0;
  let exportPresets = 0;

  // 1. Brand kits with logos
  if (items.brandKits.length > 0) {
    const logoStore = createBrandKitLogoStore();
    const localKits = readBrandKits();
    if (localKits.status !== 'ok') {
      skipped.push('Brand kits could not be saved on this device');
    } else {
      const byName = new Map(localKits.kits.map(kit => [kit.name.trim().toLowerCase(), kit]));
      const saveLogo = async (encoded: string | undefined, kitName: string): Promise<BrandKitLogoRef | undefined> => {
        if (!encoded) return undefined;
        const png = base64ToBytes(encoded);
        if (!png) { skipped.push(`The logo for brand kit “${kitName}” could not be read`); return undefined; }
        const written = await logoStore.save(png);
        if (written.status !== 'saved') { skipped.push(`The logo for brand kit “${kitName}” could not be saved`); return undefined; }
        brandKitLogos += 1;
        return written.ref;
      };
      for (const kit of items.brandKits) {
        const existing = byName.get(kit.name.trim().toLowerCase());
        if (existing) {
          // Fill in a missing logo if the local kit had none.
          const needLogo = !existing.logo && Boolean(kit.logoPngBase64);
          const needDark = !existing.logoDark && Boolean(kit.logoDarkPngBase64);
          if (!needLogo && !needDark) continue;
          const logo = needLogo ? await saveLogo(kit.logoPngBase64, kit.name) : undefined;
          const logoDark = needDark ? await saveLogo(kit.logoDarkPngBase64, kit.name) : undefined;
          if (!logo && !logoDark) continue;
          const saved = saveBrandKit({ id: existing.id, name: existing.name, swatches: existing.swatches, ...(logo ? { logo } : {}), ...(logoDark ? { logoDark } : {}) });
          if (saved.status === 'saved') brandKits += 1;
          else skipped.push(`Brand kit “${kit.name}” could not be updated`);
          continue;
        }
        const logo = await saveLogo(kit.logoPngBase64, kit.name);
        const logoDark = await saveLogo(kit.logoDarkPngBase64, kit.name);
        const saved = saveBrandKit({
          name: kit.name,
          swatches: kit.swatches,
          ...(kit.lookName !== undefined && kit.lookText !== undefined ? { lookName: kit.lookName, lookText: kit.lookText } : {}),
          ...(kit.fonts ? { fonts: kit.fonts } : {}),
          ...(logo ? { logo } : {}),
          ...(logoDark ? { logoDark } : {}),
        });
        if (saved.status === 'saved') {
          brandKits += 1;
          byName.set(saved.kit.name.trim().toLowerCase(), saved.kit);
        } else {
          const orphanIds = [logo?.id, logoDark?.id].filter((id): id is string => id !== undefined);
          if (orphanIds.length > 0) await logoStore.remove(orphanIds).catch(() => undefined);
          skipped.push(`Brand kit “${kit.name}” could not be saved`);
        }
      }
    }
  }

  // 2. Looks from Adjust
  if (items.adjustLooks.length > 0) {
    const existing = readStoredList(CUSTOM_PRESET_LIST);
    const ids = new Set(existing.map(item => item.id));
    const labels = new Set(existing.map(item => item.label.trim().toLowerCase()));
    const editor = useEditorStore.getState();
    for (const look of items.adjustLooks) {
      if (ids.has(look.id) || labels.has(look.label.trim().toLowerCase())) continue;
      const result = editor.saveLookPreset ? editor.saveLookPreset(look) : changeStoredList(CUSTOM_PRESET_LIST, { put: look });
      if (result.code === 'stored') {
        adjustLooks += 1;
        ids.add(look.id);
        labels.add(look.label.trim().toLowerCase());
      } else {
        skipped.push(`Look “${look.label}” could not be saved`);
      }
    }
  }

  // 3. Text styles
  if (items.textStyles.length > 0) {
    const existing = readStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST);
    const ids = new Set(existing.map(item => item.id));
    const labels = new Set(existing.map(item => item.label.trim().toLowerCase()));
    const editor = useEditorStore.getState();
    for (const style of items.textStyles) {
      if (ids.has(style.id) || labels.has(style.label.trim().toLowerCase())) continue;
      const result = editor.saveTextStylePreset ? editor.saveTextStylePreset(style) : changeStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST, { put: style });
      if (result.code === 'stored') {
        textStyles += 1;
        ids.add(style.id);
        labels.add(style.label.trim().toLowerCase());
      } else {
        skipped.push(`Text style “${style.label}” could not be saved`);
      }
    }
  }

  // 4. Layer styles
  if (items.layerStyles.length > 0) {
    const existing = readStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST);
    const ids = new Set(existing.map(item => item.id));
    const labels = new Set(existing.map(item => item.label.trim().toLowerCase()));
    const editor = useEditorStore.getState();
    for (const style of items.layerStyles) {
      if (ids.has(style.id) || labels.has(style.label.trim().toLowerCase())) continue;
      const result = editor.saveLayerStylePreset ? editor.saveLayerStylePreset(style) : changeStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST, { put: style });
      if (result.code === 'stored') {
        layerStyles += 1;
        ids.add(style.id);
        labels.add(style.label.trim().toLowerCase());
      } else {
        skipped.push(`Layer style “${style.label}” could not be saved`);
      }
    }
  }

  // 5. Export presets (single-photo + project batch)
  if (items.exportPresets.length > 0) {
    const inv = readExportPresetInventory();
    const names = new Set(inv.kind === 'readable' ? inv.entries.map(entry => exportPresetNameKey(entry.preset.name)) : []);
    for (const preset of items.exportPresets) {
      const key = exportPresetNameKey(preset.name);
      if (names.has(key)) continue;
      const res = editExportPresetInventory({ type: 'save', candidate: preset, expected: null });
      if (res.kind === 'saved') {
        exportPresets += 1;
        names.add(key);
      } else {
        skipped.push(`Export preset “${preset.name}” could not be saved`);
      }
    }
  }
  if (items.batchExportPresets.length > 0) {
    const existing = readBatchExportPresets();
    const names = new Set(existing.map(preset => preset.name.trim().toLowerCase()));
    const toAdd = items.batchExportPresets.filter(preset => !names.has(preset.name.trim().toLowerCase()));
    if (toAdd.length > 0) {
      const written = writeBatchExportPresets([...existing, ...toAdd]);
      if (written) exportPresets += toAdd.length;
      else skipped.push('Batch export presets could not be saved');
    }
  }

  const restored: WorkspaceItemCounts = {
    brandKits,
    brandKitLogos,
    adjustLooks,
    textStyles,
    layerStyles,
    exportPresets,
    total: brandKits + adjustLooks + textStyles + layerStyles + exportPresets,
  };
  return {
    restored,
    restoredLines: workspaceCountLines(restored),
    skipped,
  };
}
