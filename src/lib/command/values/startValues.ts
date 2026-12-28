import type { Start } from './tableValues';

/**
 * What the commands without starts of their own begin with, so that one figure in a sentence is enough. They are what the
 * command's window shows when it opens; `text` and `photo` give the sizes that depend on them.
 */
export function startValuesOf(id: string, photo: Readonly<{ width: number; height: number }>, text: string | undefined): Start | null {
  const shorter = Math.min(photo.width, photo.height);
  switch (id) {
    case 'editor.filter.background-blur': return { blur: 50, ground: 'found', groundHeight: 0 };
    case 'editor.filter.recover-detail': return { strength: 100 };
    case 'editor.image.rotate-by-angle': return { corners: 'crop' };
    case 'editor.select.replace-background': return { background: 'color', color: '#ffffff' };
    case 'editor.edit.fill': return { with: 'color', color: '#000000', blend: 'normal', opacity: 100, preserveTransparency: false, onNewLayer: false };
    case 'editor.layer.rename-layer': return { layer: 0 };
    case 'editor.layer.new-layer': return { fill: 'transparent' };
    case 'editor.layer.new-group': case 'editor.layer.change-text': return {};
    case 'editor.layer.add-text-layer': {
      // No color: the command takes the one that shows up on the photo.
      return { size: newTextSize(photo, text), align: 'center', place: 'center', font: 'Sans (Inter)' };
    }
    case 'editor.layer.add-badge': return { design: (text ?? '').length > 8 ? 'pill' : 'circle', colors: 'photo' };
    case 'editor.layer.add-qr-code': return { holds: /^[^\s/]+@/u.test(text ?? '') ? 'email' : 'url', width: Math.max(48, Math.round(shorter * 0.28)), foreground: '#000000', background: '#ffffff' };
    default: return null;
  }
}
/** How large new words start, or "big" and "small" ones. Wide capitals still fit into nine tenths of the photo. */
export function newTextSize(photo: Readonly<{ width: number; height: number }>, text: string | undefined, said?: 'big' | 'small'): number {
  const longest = Math.max(1, ...(text ?? '').split('\n').map(line => line.length));
  const size = Math.min(photo.height * (said === 'big' ? 0.2 : 0.1), photo.width * 0.9 / (longest * 0.75));
  return Math.max(6, Math.min(2000, Math.round(said === 'small' ? size / 2 : size)));
}
/** A command that needs these said, or its window has to ask for them. */
export const NEEDED: Readonly<Record<string, string>> = {
  'editor.filter.background-blur': 'blur', 'editor.image.rotate-by-angle': 'degrees', 'editor.select.replace-background': 'color', 'editor.edit.fill': 'color', 'editor.layer.rename-layer': 'name', 'editor.layer.new-layer': 'name', 'editor.layer.new-group': 'name',
  'editor.layer.change-text': 'text', 'editor.layer.add-text-layer': 'words', 'editor.layer.add-badge': 'words', 'editor.layer.add-qr-code': 'content',
};
