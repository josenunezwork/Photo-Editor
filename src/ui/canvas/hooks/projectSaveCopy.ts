export function projectSaveTabChangedReason(fileName: string, destination: 'on-disk' | 'downloaded'): string {
  return `${destination === 'on-disk' ? 'Saved on disk' : 'Requested a browser download for'} “${fileName}”, but the tab changed during save. Review the editor before saving again.`;
}
