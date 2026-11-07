import type { Comparison, Position, Side } from './model';
import type { Brand } from '../campaignEditions/types';
import type { COPY } from './copy';

/** Serialized into the private offline report; all campaign literals enter text nodes only. */
export function client(): void {
  const data = JSON.parse(document.getElementById('data')!.textContent!) as {
    report: Comparison; brands: Record<Side, Brand>; copy: typeof COPY; proofUrl: string;
  };
  const { report, brands, copy } = data;
  const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
    const e = document.createElement(tag); e.textContent = text; e.className = className; return e;
  };
  const link = (text: string, href: string) => { const e = node('a', text); e.href = href; e.target = '_blank'; e.rel = 'noopener noreferrer'; return e; };
  const filter = get<HTMLSelectElement>('filter'), search = get<HTMLInputElement>('search');
  let index = report.rows.findIndex(r => r.changedFields.includes('price')), channel = 'square';
  if (index < 0) index = Math.max(0, report.rows.findIndex(r => r.attention));
  const label = (row: Comparison['rows'][number]): string => [row.kind === 'same' ? 'Same row facts' : row.kind,
    row.recovery ? 'became ready' : '', row.becameHeld ? 'became held' : '', row.current?.reasons.length ? 'holds' : '',
    row.rowMoved ? 'row moved' : '', row.pageMoved ? 'page moved' : ''].filter(Boolean).join(' · ');
  const rank = (r: Comparison['rows'][number]): number => r.changedFields.includes('price') ? 0 : r.kind === 'changed' ? 1 : r.kind === 'added' ? 2 : r.kind === 'removed' ? 3 : 4;
  const visible = () => report.rows.filter(r => (filter.value === 'all' || (filter.value === 'attention' ? r.attention
    : filter.value === 'held' ? !!r.current?.reasons.length || r.kind === 'removed'
      : filter.value === 'matched' ? r.channels.some(c => c.equality === 'equal') : r.positionMoved || !r.previousPosition !== !r.currentPosition))
    && [r.id, r.previous?.sku, r.previous?.product, r.previous?.price, r.current?.sku, r.current?.product, r.current?.price].join(' ').toLowerCase().includes(search.value.toLowerCase()))
    .sort((a, b) => filter.value === 'attention' ? rank(a) - rank(b) : 0);
  const positionText = (p: Position): string => `Page ${p.page} · cell ${p.cell} (row ${p.gridRow}, column ${p.column}) · item ${p.ordinal}`;
  function position(side: Side, p: Position | null, id: string): HTMLElement {
    const pdf = report.pdfs.find(f => f.side === side)!;
    if (!p || !pdf.asset) return node('span', 'Not in this buyer PDF');
    const a = link(`${side === 'previous' ? 'Previous' : 'Current'} ${positionText(p)}`, `${pdf.asset}#page=${p.page}`);
    a.setAttribute('aria-label', `${side} ${id} buyer PDF ${positionText(p)}`); return a;
  }
  function queue(): void {
    const list = visible(), root = get('queue'); root.replaceChildren();
    get('queue-count').textContent = `${list.length} of ${report.rows.length} promotion identities`;
    for (const row of list) {
      const b = node('button', row.id); b.type = 'button'; b.setAttribute('aria-current', String(row.index === index));
      b.append(node('small', label(row))); b.onclick = () => select(row.index, true); root.append(b);
    }
    if (!list.length) root.append(node('p', copy.empty));
    const n = list.findIndex(r => r.index === index);
    get<HTMLButtonElement>('previous-row').disabled = n <= 0;
    get<HTMLButtonElement>('next-row').disabled = n < 0 || n >= list.length - 1;
  }
  function select(next: number, focus = false): void {
    index = next; const row = report.rows[index]!;
    const cell = row.channels.find(c => c.channel === channel)!;
    get('selection').textContent = `${row.id} · ${channel}`;
    get('row-state').textContent = label(row);
    get('pair-status').textContent = `PNG bytes: ${cell.equality} · Current production: ${cell.production ?? 'not recorded'}${row.changedFields.length ? ` · Fields: ${row.changedFields.join(', ')}` : ''}`;
    get('pair-status').className = cell.equality === 'equal' ? 'muted' : 'notice';
    const pair = get('pair'); pair.replaceChildren();
    for (const side of ['previous', 'current'] as const) {
      const r = row[side], other = side === 'previous' ? row.current : row.previous;
      const section = node('section', '', 'side'); section.append(node('h3', side === 'previous' ? 'Previous · approved release' : 'Current · prepared candidate'));
      const facts = node('dl', '', 'facts');
      if (r) {
        for (const [field, value] of [['Promotion ID', r.id], ['Source row', String(r.row)], ['Product', r.product], ['Price', r.price], ['SKU', r.sku], ['Status', r.status]] as const) {
          facts.append(node('dt', field)); const dd = node('dd');
          const key = ({ Product: 'product', Price: 'price', SKU: 'sku', Status: 'status', 'Source row': 'row', 'Promotion ID': 'id' } as const)[field];
          if (other && r[key] !== other[key]) dd.append(node('mark', value)); else dd.textContent = value;
          facts.append(dd);
        }
        section.append(facts);
      }
      const asset = side === 'previous' ? cell.previousAsset : cell.currentAsset;
      const status = side === 'previous' ? cell.previousStatus : cell.currentStatus;
      const file = side === 'previous' ? cell.previousFile : cell.currentFile;
      const name = `${side} ${row.id} ${channel} PNG · ${r?.product ?? ''} · price ${r?.price ?? ''} · SKU ${r?.sku ?? ''}`;
      if (asset) {
        const img = node('img', '', 'art'); img.alt = name; img.decoding = 'async'; img.src = asset;
        img.width = channel === 'banner' ? 1200 : 1080; img.height = channel === 'story' ? 1920 : channel === 'banner' ? 628 : 1080;
        section.append(img);
        const native = link(`Open ${side} native PNG ↗`, asset); native.className = 'native'; native.setAttribute('aria-label', `Open ${name}`); section.append(native);
      } else section.append(node('p', !r ? side === 'previous' ? copy.missingPrevious : copy.missingCurrent
        : status?.status === 'held' ? `${copy.held} ${status.reason}` : copy.noPreview, 'placeholder'));
      section.append(position(side, side === 'previous' ? row.previousPosition : row.currentPosition, row.id));
      if (r?.cells[3]?.status === 'held') section.append(node('p', `Line sheet held: ${r.cells[3].reason}`, 'muted'));
      if (file) { const d = node('details'); d.append(node('summary', 'Exact File')); d.append(node('code', `${file.path}\n${file.bytes} bytes\nSHA-256 ${file.sha256}`)); section.append(d); }
      pair.append(section);
    }
    document.querySelectorAll<HTMLButtonElement>('[data-channel]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.channel === channel)));
    history.replaceState(null, '', `#item-${index}-${channel}`); queue();
    if (focus) { get('selection').focus(); get('selection').scrollIntoView({ block: 'start', behavior: 'instant' }); }
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-channel]')) b.onclick = () => { channel = b.dataset.channel!; select(index); };
  for (const [id, step] of [['previous-row', -1], ['next-row', 1]] as const) get(id).onclick = () => {
    const list = visible(), next = list[list.findIndex(r => r.index === index) + step]; if (next) select(next.index, true);
  };
  search.oninput = queue; filter.onchange = queue;
  function table(body: HTMLElement, items: Comparison['rows']): void {
    for (const row of items) {
      const tr = node('tr'), id = node('td'), button = node('button', row.id);
      button.onclick = () => select(row.index, true); id.append(button); tr.append(id);
      const facts = node('td', label(row)); facts.append(node('p', `${row.previous?.price ?? '—'} → ${row.current?.price ?? '—'}`)); tr.append(facts);
      for (const side of ['previous', 'current'] as const) { const td = node('td'); td.append(position(side, side === 'previous' ? row.previousPosition : row.currentPosition, row.id)); tr.append(td); }
      tr.append(node('td', row.channels.map(c => `${c.channel}: ${c.equality}`).join(' · '))); body.append(tr);
    }
  }
  table(get('all-rows'), report.rows);
  table(get('position-rows'), [...report.rows].filter(r => r.previousPosition || r.currentPosition).sort((a, b) =>
    (a.currentPosition?.ordinal ?? 1000 + a.previousPosition!.ordinal) - (b.currentPosition?.ordinal ?? 1000 + b.previousPosition!.ordinal)));
  const pages = get('page-orders');
  for (let p = 1; p <= Math.max(...report.pdfs.map(f => f.pages.length)); p++) {
    const d = node('details');
    const old = report.pdfs[0]!.pages[p - 1]?.rowIds ?? [], current = report.pdfs[1]!.pages[p - 1]?.rowIds ?? [];
    d.append(node('summary', `Page ${p} · ${JSON.stringify(old) === JSON.stringify(current) ? 'same ID order; pixels not compared' : 'ID order changed'}`));
    const grid = node('div', '', 'page-grid');
    for (const pdf of report.pdfs) {
      const col = node('div'); col.append(node('h3', pdf.side === 'previous' ? 'Previous' : 'Current'));
      const ids = pdf.pages[p - 1]?.rowIds;
      if (ids && pdf.asset) {
        col.append(link(`Open ${pdf.side} PDF page ${p}`, `${pdf.asset}#page=${p}`)); const ol = node('ol');
        for (const id of ids) { const r = report.rows.find(row => row.id === id)!; const li = node('li'), b = node('button', `${id} · ${r[pdf.side]!.product}`); b.onclick = () => select(r.index, true); li.append(b); ol.append(li); } col.append(ol);
      } else col.append(node('p', 'Page absent')); grid.append(col);
    }
    d.append(grid); pages.append(d);
  }
  get<HTMLAnchorElement>('full-proof').href = data.proofUrl;
  const match = location.hash.match(/^#item-(\d+)-(square|story|banner)$/u);
  if (match && report.rows[Number(match[1])]) { index = Number(match[1]); channel = match[2]!; }
  window.addEventListener('hashchange', () => { const m = location.hash.match(/^#item-(\d+)-(square|story|banner)$/u); if (m && report.rows[Number(m[1])]) { channel = m[2]!; select(Number(m[1]), true); } });
  get('brand-facts').textContent = `Brand: ${brands.previous.name} → ${brands.current.name} · Price label: ${brands.previous.priceLabel} → ${brands.current.priceLabel} · Accent: ${brands.previous.accent} → ${brands.current.accent}`;
  select(index);
}
