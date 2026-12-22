import { countNoun } from '@/lib/shell/copyFormat';

export interface MissingProduct { readonly id: string; readonly name: string; readonly code: string | null; readonly variant: string | null; readonly shots: readonly string[] }

export function missingShotsCsv(missing: readonly MissingProduct[]): string[][] {
  return [['Name', 'Code', 'Colour', 'Shot'], ...missing.flatMap(product => product.shots.map(shot => [product.name, product.code ?? '', product.variant ?? '', shot]))];
}

/** A sheet to take to the shoot: one line per product, one box per shot. Built as elements, so no name is read as markup. */
export function printMissingShots(projectName: string, missing: readonly MissingProduct[]): boolean {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' });
  document.body.append(frame);
  const sheet = frame.contentDocument, view = frame.contentWindow;
  if (!sheet || !view || typeof view.print !== 'function') { frame.remove(); return false; }
  const add = (parent: HTMLElement, tag: string, text: string, style: Partial<CSSStyleDeclaration>) => {
    const node = sheet.createElement(tag);
    node.textContent = text;
    Object.assign(node.style, style);
    parent.append(node);
    return node;
  };
  sheet.title = `${projectName}: missing shots`;
  Object.assign(sheet.body.style, { font: '12px/1.5 system-ui, sans-serif', color: '#000', margin: '0' });
  add(sheet.body, 'h1', projectName, { font: '600 18px/1.3 system-ui, sans-serif', margin: '0 0 2px' });
  add(sheet.body, 'p', `Missing shots: ${countNoun(missing.reduce((sum, product) => sum + product.shots.length, 0), 'photo')} of ${countNoun(missing.length, 'product')}`, { margin: '0 0 12px' });
  for (const product of missing) {
    const line = add(sheet.body, 'div', '', { borderTop: '1px solid #bbb', padding: '6px 0', breakInside: 'avoid', display: 'flex', gap: '16px' });
    const about = add(line, 'div', '', { flex: '1' });
    add(about, 'div', product.name, { fontWeight: '600' });
    const details = [product.code, product.variant].filter(Boolean).join(' · ');
    if (details) add(about, 'div', details, { color: '#444' });
    const boxes = add(line, 'div', '', { display: 'flex', gap: '14px', flexWrap: 'wrap', maxWidth: '60%' });
    for (const shot of product.shots) add(boxes, 'span', `\u2610 ${shot}`, { whiteSpace: 'nowrap' });
  }
  view.addEventListener('afterprint', () => frame.remove(), { once: true });
  try { view.focus(); view.print(); } catch { frame.remove(); return false; }
  return true;
}
