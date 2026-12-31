/**
 * The last export of each project: a row of its own (`projectRows.ts`), because the list in `projectExportActivity.ts`
 * holds only the newest exports of all projects together. Apart from that list, which the start needs and this is not.
 */
import { listProjectExportReceipt, parseProjectExportReceipt, readProjectExportActivity, subscribeProjectExportActivity, type ProjectExportReceipt } from './projectExportActivity';
import { createProjectRows, type ProjectRowKey } from './projectRows';

const lastExports = createProjectRows<ProjectExportReceipt>({ kind: 'last-export', parse: parseProjectExportReceipt });
function keepAsLast(receipt: ProjectExportReceipt): void {
  void lastExports.change({ projectId: receipt.projectId, projectCreatedAt: receipt.projectCreatedAt },
    stored => stored && (stored.id === receipt.id || stored.at > receipt.at) ? stored : receipt);
}

/** Adds one attempt's receipt to the list and keeps it as its project's last. Returns whether the list has it. */
export function recordProjectExportReceipt(input: ProjectExportReceipt): boolean {
  // Those the list has no room for go to their projects' rows first; an earlier build kept them only there.
  const isListed = listProjectExportReceipt(input, keepAsLast);
  const receipt = parseProjectExportReceipt(input);
  if (receipt) keepAsLast(receipt);
  return isListed;
}

/** The project's newest receipt, or null when it was never exported here. Undefined while its row is being read. */
export function readLastProjectExport({ projectId, projectCreatedAt }: ProjectRowKey): ProjectExportReceipt | null | undefined {
  return readProjectExportActivity().find(entry => entry.projectId === projectId && entry.projectCreatedAt === projectCreatedAt)
    ?? lastExports.read({ projectId, projectCreatedAt });
}
/** The same, once read. Undefined only when it cannot be read. */
export async function loadLastProjectExport(project: ProjectRowKey): Promise<ProjectExportReceipt | null | undefined> {
  return readLastProjectExport(project) ?? lastExports.load(project);
}

const kept = new Set<string>();
/** The list files an export whose tab ended by itself; its row is made up here. */
function keepInterrupted(): void {
  for (const receipt of readProjectExportActivity()) {
    if (receipt.outcome !== 'interrupted' || kept.has(receipt.id)) continue;
    kept.add(receipt.id);
    keepAsLast(receipt);
  }
}
export function subscribeLastProjectExports(listener: () => void): () => void {
  const offActivity = subscribeProjectExportActivity(() => { keepInterrupted(); listener(); });
  const offLast = lastExports.subscribe(listener);
  keepInterrupted();
  return () => { offActivity(); offLast(); };
}
