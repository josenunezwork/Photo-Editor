import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  editExportPresetInventory, exportPresetNameKey, readExportPresetInventory,
  type ExportPresetInventory, type ScopedExportPreset,
} from '@/lib/export/exportPresetInventory';
import { MAX_EXPORT_PRESETS } from '@/lib/export/exportSizePresets';
import type { ExportDialogVisit } from './useExportSourceReview';
import type { ExportPresetChoice, ExportPresetReplacement } from './exportWorkspaceModel';
import { EXPORT_WORKSPACE_COPY, exportPresetSaved } from './exportWorkspaceCopy';
import {
  EXPORT_PRESET_INVENTORY_COPY as COPY, exportPresetDeleted, exportPresetInventoryNotice,
} from './exportPresetInventoryCopy';

interface PresetView {
  inventory: ExportPresetInventory;
  sessions: ScopedExportPreset[];
  selected: ExportPresetChoice | null;
  replacement: ExportPresetReplacement | null;
  status: string;
}

function choices(view: PresetView): ExportPresetChoice[] {
  return [
    ...(view.inventory.kind === 'readable' ? view.inventory.entries.map((entry) => ({
      ...entry, id: 'stored:' + exportPresetNameKey(entry.preset.name), origin: 'stored' as const,
    })) : []),
    ...view.sessions.map((preset) => ({
      preset, witness: JSON.stringify(preset), id: 'session:' + exportPresetNameKey(preset.name), origin: 'session' as const,
    })),
  ];
}

/** Session setups survive visits; replacement authority belongs only to the current visit and draft. */
export function useExportPresetInventory(open: boolean, visit: ExportDialogVisit, fingerprint: string, error: string | null) {
  const [view, setView] = useState<PresetView>(() => ({
    inventory: readExportPresetInventory(), sessions: [], selected: null, replacement: null, status: '',
  }));
  const currentRef = useRef(view);
  const ownerRef = useRef<{ visit: ExportDialogVisit; fingerprint: string } | null>(null);
  const publish = useCallback((next: PresetView) => {
    currentRef.current = next;
    setView(next);
  }, []);

  useLayoutEffect(() => {
    const current = currentRef.current;
    const changedVisit = ownerRef.current?.visit !== visit;
    ownerRef.current = open && visit.active ? { visit, fingerprint } : null;
    const stale = current.replacement !== null && (current.replacement.fingerprint !== fingerprint || error !== null);
    if (!open || changedVisit || stale) publish({
      ...current, selected: !open || changedVisit ? null : current.selected, replacement: null,
      status: stale && open && !changedVisit ? EXPORT_WORKSPACE_COPY.replacementStale : '',
    });
  }, [error, fingerprint, open, publish, visit]);

  useLayoutEffect(() => () => { ownerRef.current = null; }, []);

  const ownsVisit = () => open && visit.active && ownerRef.current?.visit === visit
    && ownerRef.current.fingerprint === fingerprint;
  const announce = (status: string) => {
    if (ownsVisit()) publish({ ...currentRef.current, status });
  };
  const cancel = () => {
    if (ownsVisit()) publish({ ...currentRef.current, replacement: null, status: '' });
  };
  const refresh = () => {
    if (!ownsVisit()) return;
    const inventory = readExportPresetInventory();
    publish({ ...currentRef.current, inventory, replacement: null,
      status: exportPresetInventoryNotice(inventory) || COPY.refreshed });
  };
  const choose = (id: string, admit?: (preset: ScopedExportPreset) => boolean): ScopedExportPreset | null => {
    if (!ownsVisit()) return null;
    const selected = choices(currentRef.current).find((entry) => entry.id === id) ?? null;
    if (selected && admit && !admit(selected.preset)) return null;
    publish({ ...currentRef.current, selected, replacement: null, status: '' });
    return selected?.preset ?? null;
  };

  const save = (candidate: ScopedExportPreset | null, replace = false) => {
    if (!ownsVisit()) return;
    const current = currentRef.current;
    if (error || !candidate) {
      publish({ ...current, replacement: null, status: error ?? EXPORT_WORKSPACE_COPY.nameRequired });
      return;
    }
    const session = current.sessions.find((preset) => exportPresetNameKey(preset.name) === exportPresetNameKey(candidate.name)) ?? null;
    const review = replace ? current.replacement : null;
    if (replace && (!review || review.fingerprint !== fingerprint || review.session !== session)) {
      publish({ ...current, replacement: null, status: COPY.replacementChanged });
      return;
    }
    const result = editExportPresetInventory({
      type: 'save', candidate, expected: review?.stored, reviewOnly: !replace && session !== null,
    });
    const next = { ...current, inventory: result.inventory, replacement: null };
    if (result.kind === 'invalid') {
      publish({ ...next, status: EXPORT_WORKSPACE_COPY.invalidDeliveryPreset });
      return;
    }
    if (result.kind === 'changed') {
      publish({ ...next, status: COPY.replacementChanged });
      return;
    }
    if (result.kind === 'review' || (result.kind === 'blocked' && session && !replace)) {
      publish({ ...next, replacement: {
        candidate, fingerprint, session, stored: result.kind === 'review' ? result.existing : undefined,
      }, status: '' });
      return;
    }
    if (result.kind === 'capacity') {
      publish({ ...next, status: EXPORT_WORKSPACE_COPY.capacity });
      return;
    }
    if (result.kind === 'blocked' || result.kind === 'write-failed') {
      if (!session && current.sessions.length >= MAX_EXPORT_PRESETS) {
        publish({ ...next, status: COPY.sessionFull });
        return;
      }
      const sessions = [candidate, ...current.sessions.filter((preset) => preset !== session)];
      const selected: ExportPresetChoice = {
        preset: candidate, witness: JSON.stringify(candidate), origin: 'session', id: 'session:' + exportPresetNameKey(candidate.name),
      };
      publish({ ...next, sessions, selected, status: exportPresetSaved(candidate.name, false) });
      return;
    }
    if (result.kind === 'saved') {
      const sessions = current.sessions.filter((preset) => preset !== session);
      const selected: ExportPresetChoice = {
        preset: candidate, witness: JSON.stringify(candidate), origin: 'stored', id: 'stored:' + exportPresetNameKey(candidate.name),
      };
      publish({ ...next, sessions, selected, status: exportPresetSaved(candidate.name, true) });
    }
  };

  const remove = () => {
    if (!ownsVisit() || !view.selected || currentRef.current.selected !== view.selected) return;
    const current = currentRef.current;
    const selected = view.selected;
    if (selected.origin === 'session') {
      const inventory = readExportPresetInventory();
      publish({ ...current, inventory, sessions: current.sessions.filter((preset) => preset !== selected.preset),
        selected: null, replacement: null, status: exportPresetDeleted(selected.preset.name, true) });
      return;
    }
    const result = editExportPresetInventory({ type: 'delete', expected: selected });
    publish({ ...current, inventory: result.inventory, replacement: null,
      selected: result.kind === 'deleted' ? null : selected,
      status: result.kind === 'deleted' ? exportPresetDeleted(selected.preset.name, false)
        : result.kind === 'changed' ? COPY.changed : result.kind === 'blocked' ? COPY.deleteBlocked : COPY.deleteFailed });
  };

  const entries = choices(view);
  const selected = view.selected;
  const selectedAvailable = selected !== null && entries.some((entry) => entry.id === selected.id && entry.witness === selected.witness);
  const conflict = view.sessions.some((preset) => entries.some((entry) => entry.origin === 'stored'
    && exportPresetNameKey(entry.preset.name) === exportPresetNameKey(preset.name)));
  return { ...view, entries, selectedAvailable, conflict, announce, cancel, refresh, choose, save, remove };
}
