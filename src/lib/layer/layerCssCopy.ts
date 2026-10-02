import { shortenName } from '@/lib/shell/copyFormat';

export function layerCssCopySuccess(name: string): string {
  return `Copied layer CSS for “${shortenName(name.trim() || 'Layer')}”.`;
}

export function layerHtmlCopySuccess(name: string): string {
  return `Copied layer HTML for “${shortenName(name.trim() || 'Layer')}”.`;
}

export function layerHtmlCssCopySuccess(name: string): string {
  return `Copied layer HTML and CSS for “${shortenName(name.trim() || 'Layer')}”.`;
}
