/**
 * What belongs to no single project — brand kits with their logos, looks from Adjust, text styles, layer styles and
 * export presets — stored in one file (`workspace.json`) beside `Projects` inside the safety copies folder.
 *
 * Each device writes under its own `deviceId` in `byDevice`, preserving other devices' entries in the same file.
 */
import type { LayerStylePreset } from '@/engine/layerStylePresets';
import type { OpPreset } from '@/engine/ops/presets';
import type { ScopedExportPreset } from '@/lib/export/exportPresetInventory';
import { isRecord } from '@/lib/guards';
import type { BatchExportPreset } from '@/lib/library/batchExportPresets';
import { BRAND_KIT_LIMITS, type BrandKitFonts } from '@/lib/library/brandKitStore';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import { answered, isNotFound, sha256Hex, writeWhole, type SafetyCopyFolder } from './safetyCopyFolder';

export const WORKSPACE_COPY_FILE = 'workspace.json';
const FORMAT = 'gates-safety-workspace';
const VERSION = 1;
const MAX_LOGO_BASE64_CHARS = Math.ceil((BRAND_KIT_LIMITS.maxLogoBytes * 4) / 3) + 16;

export interface WorkspaceBrandKitCopy {
  readonly id: string;
  readonly name: string;
  readonly swatches: readonly string[];
  readonly updatedAt: number;
  readonly lookName?: string;
  readonly lookText?: string;
  readonly fonts?: BrandKitFonts;
  readonly logoPngBase64?: string;
  readonly logoDarkPngBase64?: string;
}

export interface WorkspaceSnapshot {
  readonly deviceId: string;
  readonly deviceName?: string;
  readonly copiedAt: number;
  readonly brandKits: readonly WorkspaceBrandKitCopy[];
  readonly adjustLooks: readonly OpPreset[];
  readonly textStyles: readonly TextStylePreset[];
  readonly layerStyles: readonly LayerStylePreset[];
  readonly exportPresets: readonly ScopedExportPreset[];
  readonly batchExportPresets: readonly BatchExportPreset[];
}

export interface SafetyWorkspaceFile {
  readonly byDevice: Readonly<Record<string, WorkspaceSnapshot>>;
}

export interface MergedWorkspaceItems {
  readonly brandKits: readonly WorkspaceBrandKitCopy[];
  readonly adjustLooks: readonly OpPreset[];
  readonly textStyles: readonly TextStylePreset[];
  readonly layerStyles: readonly LayerStylePreset[];
  readonly exportPresets: readonly ScopedExportPreset[];
  readonly batchExportPresets: readonly BatchExportPreset[];
}

export function workspaceHasItems(snapshot: Pick<WorkspaceSnapshot, 'brandKits' | 'adjustLooks' | 'textStyles' | 'layerStyles' | 'exportPresets' | 'batchExportPresets'>): boolean {
  return snapshot.brandKits.length > 0
    || snapshot.adjustLooks.length > 0
    || snapshot.textStyles.length > 0
    || snapshot.layerStyles.length > 0
    || snapshot.exportPresets.length > 0
    || snapshot.batchExportPresets.length > 0;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.byteLength; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(encoded: string): Uint8Array | null {
  if (encoded.length === 0 || encoded.length > MAX_LOGO_BASE64_CHARS) return null;
  try {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function isBrandKitCopy(value: unknown): value is WorkspaceBrandKitCopy {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.updatedAt !== 'number' || !Array.isArray(value.swatches)) return false;
  if (!value.swatches.every(swatch => typeof swatch === 'string')) return false;
  if (value.logoPngBase64 !== undefined && (typeof value.logoPngBase64 !== 'string' || value.logoPngBase64.length > MAX_LOGO_BASE64_CHARS)) return false;
  if (value.logoDarkPngBase64 !== undefined && (typeof value.logoDarkPngBase64 !== 'string' || value.logoDarkPngBase64.length > MAX_LOGO_BASE64_CHARS)) return false;
  return true;
}

function parseSnapshot(value: unknown): WorkspaceSnapshot | null {
  if (!isRecord(value) || typeof value.deviceId !== 'string' || typeof value.copiedAt !== 'number') return null;
  if (!Array.isArray(value.brandKits) || !Array.isArray(value.adjustLooks) || !Array.isArray(value.textStyles)
    || !Array.isArray(value.layerStyles) || !Array.isArray(value.exportPresets) || !Array.isArray(value.batchExportPresets)) return null;
  return {
    deviceId: value.deviceId,
    ...(typeof value.deviceName === 'string' && value.deviceName.trim() ? { deviceName: value.deviceName.trim().slice(0, 80) } : {}),
    copiedAt: value.copiedAt,
    brandKits: value.brandKits.filter(isBrandKitCopy),
    adjustLooks: value.adjustLooks.filter((item): item is OpPreset => isRecord(item) && typeof item.id === 'string' && typeof item.label === 'string' && Array.isArray(item.nodes)),
    textStyles: value.textStyles.filter((item): item is TextStylePreset => isRecord(item) && typeof item.id === 'string' && typeof item.label === 'string' && isRecord(item.patch)),
    layerStyles: value.layerStyles.filter((item): item is LayerStylePreset => isRecord(item) && typeof item.id === 'string' && typeof item.label === 'string' && Array.isArray(item.styles)),
    exportPresets: value.exportPresets.filter((item): item is ScopedExportPreset => isRecord(item) && typeof item.name === 'string' && Array.isArray(item.sizes)),
    batchExportPresets: value.batchExportPresets.filter((item): item is BatchExportPreset => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' && isRecord(item.settings)),
  };
}

/** Reads `workspace.json` from the folder root, or null when no workspace file exists yet. */
export async function readSafetyWorkspace(folder: SafetyCopyFolder): Promise<SafetyWorkspaceFile | 'damaged' | 'newer' | 'unread' | null> {
  if (!folder.root) return null;
  const { signal } = folder;
  let text: string;
  try {
    const handle = await answered(folder.root.getFileHandle(WORKSPACE_COPY_FILE), signal);
    const file = await answered(handle.getFile(), signal);
    if (file.size === 0) return null;
    text = await answered(file.text(), signal, file.size);
    signal?.throwIfAborted();
  } catch (error) {
    if (isNotFound(error)) return null;
    if (signal?.aborted || (error as { name?: unknown } | null)?.name === 'FolderSilentError') throw error;
    return 'unread';
  }
  try {
    const cut = text.indexOf('\n');
    const head: unknown = JSON.parse(text.slice(0, cut));
    const bodyText = text.slice(cut + 1);
    if (!isRecord(head) || head.format !== FORMAT) return 'damaged';
    if (typeof head.version === 'number' && head.version > VERSION) return 'newer';
    if (head.version !== VERSION || head.sha256 !== await sha256Hex(new TextEncoder().encode(bodyText))) return 'damaged';
    const body: unknown = JSON.parse(bodyText);
    if (!isRecord(body) || !isRecord(body.byDevice)) return 'damaged';
    const byDevice: Record<string, WorkspaceSnapshot> = {};
    for (const [deviceId, raw] of Object.entries(body.byDevice)) {
      const parsed = parseSnapshot(raw);
      if (parsed) byDevice[deviceId] = parsed;
    }
    return { byDevice };
  } catch {
    return 'damaged';
  }
}

/**
 * Writes this device's workspace items into `workspace.json`, keeping other devices' entries intact.
 * Skips writing when this device has no items and no workspace file exists yet. A kit named in `unreadLogos` keeps the
 * logos copied before: its own could not be read this time.
 */
export async function writeSafetyWorkspace(folder: SafetyCopyFolder, local: WorkspaceSnapshot, unreadLogos: readonly string[] = []): Promise<boolean> {
  if (!folder.root) return false;
  const existing = await readSafetyWorkspace(folder);
  if (existing === 'newer' || existing === 'unread') return false;
  const previousByDevice = existing && typeof existing !== 'string' ? existing.byDevice : {};
  const current = previousByDevice[local.deviceId];
  const snapshot: WorkspaceSnapshot = unreadLogos.length === 0 ? local : { ...local, brandKits: local.brandKits.map(kit => {
    const before = unreadLogos.includes(kit.id) ? current?.brandKits.find(entry => entry.id === kit.id) : undefined;
    return {
      ...kit,
      ...(!kit.logoPngBase64 && before?.logoPngBase64 ? { logoPngBase64: before.logoPngBase64 } : {}),
      ...(!kit.logoDarkPngBase64 && before?.logoDarkPngBase64 ? { logoDarkPngBase64: before.logoDarkPngBase64 } : {}),
    };
  }) };
  if (!workspaceHasItems(snapshot) && !current) return false;
  const comparable = (item: WorkspaceSnapshot | undefined) =>
    item ? JSON.stringify([item.brandKits, item.adjustLooks, item.textStyles, item.layerStyles, item.exportPresets, item.batchExportPresets]) : '';
  if (current && comparable(current) === comparable(snapshot)) return false;
  const nextByDevice: Record<string, WorkspaceSnapshot> = { ...previousByDevice, [snapshot.deviceId]: snapshot };
  const body = JSON.stringify({ byDevice: nextByDevice });
  const head = JSON.stringify({ format: FORMAT, version: VERSION, sha256: await sha256Hex(new TextEncoder().encode(body)) });
  await writeWhole(folder.root, WORKSPACE_COPY_FILE, new TextEncoder().encode(`${head}\n${body}`), folder.signal);
  return true;
}

/** Combines workspace items across all devices recorded in `workspace.json`, newest snapshot first. */
export function mergeWorkspaceSnapshots(file: SafetyWorkspaceFile): MergedWorkspaceItems {
  const ordered = Object.values(file.byDevice).sort((a, b) => b.copiedAt - a.copiedAt);
  const brandKits: WorkspaceBrandKitCopy[] = [];
  const seenKitNames = new Set<string>();
  const adjustLooks: OpPreset[] = [];
  const seenLookIds = new Set<string>();
  const textStyles: TextStylePreset[] = [];
  const seenTextIds = new Set<string>();
  const layerStyles: LayerStylePreset[] = [];
  const seenLayerIds = new Set<string>();
  const exportPresets: ScopedExportPreset[] = [];
  const seenExportNames = new Set<string>();
  const batchExportPresets: BatchExportPreset[] = [];
  const seenBatchNames = new Set<string>();

  for (const snapshot of ordered) {
    for (const kit of snapshot.brandKits) {
      const key = kit.name.trim().toLowerCase();
      if (seenKitNames.has(key)) continue;
      seenKitNames.add(key);
      brandKits.push(kit);
    }
    for (const look of snapshot.adjustLooks) {
      if (seenLookIds.has(look.id)) continue;
      seenLookIds.add(look.id);
      adjustLooks.push(look);
    }
    for (const style of snapshot.textStyles) {
      if (seenTextIds.has(style.id)) continue;
      seenTextIds.add(style.id);
      textStyles.push(style);
    }
    for (const style of snapshot.layerStyles) {
      if (seenLayerIds.has(style.id)) continue;
      seenLayerIds.add(style.id);
      layerStyles.push(style);
    }
    for (const preset of snapshot.exportPresets) {
      const key = preset.name.trim().toLowerCase();
      if (seenExportNames.has(key)) continue;
      seenExportNames.add(key);
      exportPresets.push(preset);
    }
    for (const preset of snapshot.batchExportPresets) {
      const key = preset.name.trim().toLowerCase();
      if (seenBatchNames.has(key)) continue;
      seenBatchNames.add(key);
      batchExportPresets.push(preset);
    }
  }
  return { brandKits, adjustLooks, textStyles, layerStyles, exportPresets, batchExportPresets };
}
