import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { hash, TARGETS, type EditionRelease, type ReleaseRow } from './contract';

export async function fixtureRoot(): Promise<string> {
  const root = process.env.CAMPAIGN_CHANGES_EVIDENCE_DIR ?? await realpath(tmpdir());
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, 'changes-test-'));
}
export function row(id: string, position: number, overrides: Partial<ReleaseRow> = {}): ReleaseRow {
  return { row: position, id, sku: 'SAME-SKU', product: 'A literal product', price: '0019.90', status: 'included', reasons: [],
    cells: TARGETS.map(target => ({ target, status: 'ready' })), ...overrides };
}
export function pdf(content: string, date = '20261106120000', title = 'Buyer sheet'): Buffer {
  const bodies = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    `<< /Title (${title}) /Producer (Skia/PDF) /CreationDate (D:${date}+00'00') /ModDate (D:${date}+00'00') >>`];
  let output = '%PDF-1.4\n'; const offsets: number[] = [];
  bodies.forEach((body, index) => { offsets.push(Buffer.byteLength(output)); output += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}
export function deceptivePdf(date: string): Buffer {
  let output = '%PDF-1.4\n'; const offsets = [0];
  const add = (id: number, body: string): void => {
    offsets[id] = Buffer.byteLength(output); output += `${id} 0 obj\n${body}\nendobj\n`;
  };
  add(1, '<< /Type /Catalog /Pages 2 0 R >>');
  add(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>');
  const prefix = 'BT /F1 9 Tf 10 750 Td (', fakeEnd = 'endstream\nendobj\n';
  const info = `5 0 obj\n<< /CreationDate (D:${date}+00'00') /ModDate (D:${date}+00'00') >>\nendobj\n`;
  const suffix = ') Tj ET\n', embeddedStream = `6 0 obj\n<< /Length ${suffix.length} >>\nstream\n`;
  const content = prefix + fakeEnd + info + embeddedStream + suffix;
  const dictionary = `<< /Decoy (/Length ${prefix.length}) /Length ${content.length} >>\nstream\n`;
  offsets[4] = Buffer.byteLength(output);
  const start = Buffer.byteLength(output + '4 0 obj\n' + dictionary);
  offsets[5] = start + prefix.length + fakeEnd.length; offsets[6] = offsets[5] + info.length;
  output += '4 0 obj\n' + dictionary + content + 'endstream\nendobj\n';
  add(7, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const xref = Buffer.byteLength(output);
  output += 'xref\n0 8\n0000000000 65535 f \n';
  output += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  output += `trailer\n<< /Size 8 /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}
export async function release(root: string, rows: ReleaseRow[], options: { overrides?: Record<string, Buffer>; date?: string; brand?: EditionRelease['brand'] } = {}): Promise<EditionRelease> {
  await mkdir(join(root, 'public'), { recursive: true });
  await mkdir(join(root, 'private'));
  await writeFile(join(root, 'private', 'original-photo.txt'), 'DO NOT DELIVER PRIVATE SOURCE DATA');
  const files: EditionRelease['files'] = [];
  for (const item of rows) for (const cell of item.cells) if (cell.target !== 'line-sheet' && cell.status === 'ready') {
    const path = `${cell.target}/${item.id}.png`, bytes = options.overrides?.[path] ?? Buffer.from(`synthetic PNG bytes: ${path}`);
    await mkdir(dirname(join(root, 'public', path)), { recursive: true }); await writeFile(join(root, 'public', path), bytes);
    files.push({ path, sha256: hash(bytes), bytes: bytes.length, kind: 'channel', channel: cell.target, rowId: item.id });
  }
  const sheetRows = rows.filter(item => item.cells.some(cell => cell.target === 'line-sheet' && cell.status === 'ready'));
  if (sheetRows.length) {
    const path = 'buyer-line-sheet.pdf', bytes = options.overrides?.[path] ?? pdf(sheetRows.map(item => `${item.id} ${item.sku} ${item.product} ${item.price}`).join('\n'), options.date);
    await writeFile(join(root, 'public', path), bytes); files.push({ path, sha256: hash(bytes), bytes: bytes.length, kind: 'line-sheet' });
  }
  return { version: 1, approval: hash(root + '/approval'), catalogApproval: hash(root + '/catalog'),
    brand: options.brand ?? { name: 'Example Goods', accent: '#245fc7', priceLabel: 'Price' }, rows, files };
}
