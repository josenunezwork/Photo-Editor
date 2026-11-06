// Extracted from campaignEditions/core PDF structural validator.
import { requireThat } from '../dataMerge/core.mjs';
import { PdfCursor, dictionary, name, reference } from './pdfSyntax.mjs';
/** Validate Chromium's classic cross-reference PDF and its page tree without executing PDF content. */
export function checkPdf(bytes, expectedPages) {
    const content = bytes.toString('latin1');
    requireThat(/^%PDF-1\.[4-7]/u.test(content), 'invalid-pdf-header');
    const end = content.slice(-128).match(/startxref\s+(\d+)\s+%%EOF\s*$/u);
    requireThat(end && Number(end[1]) < bytes.length, 'invalid-pdf-closure');
    const xrefOffset = Number(end[1]), xref = content.slice(xrefOffset), header = xref.match(/^xref\r?\n0 (\d+)\r?\n/u);
    requireThat(header, 'unsupported-pdf-xref');
    const count = Number(header[1]);
    requireThat(count >= 4 && count <= 20_000, 'pdf-object-count-cap');
    const entries = xref.slice(header[0].length, header[0].length + count * 20);
    requireThat(entries.length === count * 20, 'pdf-xref-truncated');
    const positions = [];
    for (let i = 0; i < count; i++) {
        const line = entries.slice(i * 20, i * 20 + 20);
        requireThat(/^\d{10} \d{5} [nf][ \r]\n$/u.test(line), 'invalid-pdf-xref-entry');
        if (i === 0) {
            requireThat(line === '0000000000 65535 f \n' || line === '0000000000 65535 f\r\n', 'invalid-pdf-free-head');
            continue;
        }
        requireThat(line.slice(11, 16) === '00000' && line[17] === 'n', 'unsupported-pdf-free-or-generation');
        const offset = Number(line.slice(0, 10));
        requireThat(offset > 8 && offset < xrefOffset, 'pdf-xref-offset-mismatch');
        positions.push({ id: i, offset });
    }
    const trailer = xref.slice(header[0].length + count * 20);
    requireThat(/^trailer\s/u.test(trailer), 'unsupported-pdf-trailer');
    const budget = { tokens: 0 };
    const cursor = new PdfCursor(trailer.slice(7), budget), trailerData = dictionary(cursor.value());
    requireThat(trailerData.entries.get('Size') === count && new RegExp(`^\\s*startxref\\s+${xrefOffset}\\s+%%EOF\\s*$`, 'u').test(cursor.input.slice(cursor.at)), 'invalid-pdf-trailer-closure');
    positions.sort((a, b) => a.offset - b.offset);
    const objects = new Map(), streams = new Map();
    for (const [i, item] of positions.entries()) {
        const raw = content.slice(item.offset, positions[i + 1]?.offset ?? xrefOffset), prefix = `${item.id} 0 obj`;
        requireThat(raw.startsWith(prefix) && /\s/u.test(raw[prefix.length] ?? ''), 'pdf-xref-offset-mismatch');
        const reader = new PdfCursor(raw, budget);
        reader.at = prefix.length;
        const value = reader.value();
        reader.space();
        objects.set(item.id, value);
        const stream = raw.slice(reader.at).match(/^stream\r?\n/u);
        if (stream) {
            dictionary(value);
            streams.set(item.id, { raw, start: reader.at + stream[0].length });
        }
        else
            requireThat(/^endobj\s*$/u.test(raw.slice(reader.at)), 'pdf-object-closure');
    }
    const object = (id) => { requireThat(objects.has(id), 'missing-pdf-object'); return objects.get(id); };
    const resolve = (value) => value && typeof value === 'object' && value.kind === 'ref' ? object(value.id) : value;
    function checkReferences(value) {
        if (!value || typeof value !== 'object')
            return;
        if (value.kind === 'ref')
            object(value.id);
        if (value.kind === 'array')
            value.items.forEach(checkReferences);
        if (value.kind === 'dict')
            value.entries.forEach(checkReferences);
    }
    objects.forEach(checkReferences);
    checkReferences(trailerData);
    for (const [id, stream] of streams) {
        const entries = dictionary(object(id)).entries, filter = resolve(entries.get('Filter'));
        requireThat(!entries.has('F') && !entries.has('FFilter') && !entries.has('FDecodeParms'), 'external-pdf-stream-refused');
        requireThat(filter === undefined || (filter && typeof filter === 'object' && filter.kind === 'name'
            && (filter.value === 'FlateDecode' || filter.value === 'DCTDecode')), 'unsupported-pdf-stream-filter');
        const length = resolve(entries.get('Length'));
        requireThat(typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 && length <= bytes.length
            && /^\r?\n?endstream\s+endobj\s*$/u.test(stream.raw.slice(stream.start + length)), 'pdf-stream-length-or-closure');
    }
    const catalog = dictionary(object(reference(trailerData.entries.get('Root'))));
    requireThat(name(catalog.entries.get('Type')) === 'Catalog', 'invalid-pdf-catalog');
    const visited = new Set(), leaves = [];
    function walk(id, parent, depth, inheritedBox) {
        requireThat(depth <= 8 && !visited.has(id), 'pdf-page-cycle-or-depth');
        visited.add(id);
        const node = dictionary(object(id)), entries = node.entries, type = name(entries.get('Type'));
        requireThat(parent === null ? !entries.has('Parent') : reference(entries.get('Parent')) === parent, 'pdf-page-parent-mismatch');
        requireThat(!entries.has('Rotate') && !entries.has('CropBox') && !entries.has('UserUnit'), 'pdf-letter-page-required');
        const box = resolve(entries.get('MediaBox')) ?? inheritedBox;
        if (type === 'Page') {
            requireThat(box && typeof box === 'object' && box.kind === 'array' && box.items.join(',') === '0,0,612,792', 'pdf-letter-page-required');
            dictionary(resolve(entries.get('Resources')));
            const contents = entries.get('Contents'), resolved = resolve(contents);
            const ids = resolved && typeof resolved === 'object' && resolved.kind === 'array' ? resolved.items.map(reference) : [reference(contents)];
            requireThat(ids.length > 0 && ids.every(item => streams.has(item)), 'pdf-page-content-required');
            leaves.push(id);
            return 1;
        }
        requireThat(type === 'Pages', 'invalid-pdf-page-node');
        const kids = resolve(entries.get('Kids'));
        requireThat(kids && typeof kids === 'object' && kids.kind === 'array' && kids.items.length > 0, 'invalid-pdf-page-kids');
        const actual = kids.items.reduce((n, item) => n + walk(reference(item), id, depth + 1, box), 0);
        requireThat(actual === entries.get('Count'), 'pdf-page-tree-count-mismatch');
        return actual;
    }
    const actual = walk(reference(catalog.entries.get('Pages')), null, 0);
    const declaredPages = [...objects.values()].filter(value => value && typeof value === 'object' && value.kind === 'dict'
        && value.entries.get('Type') && typeof value.entries.get('Type') === 'object'
        && value.entries.get('Type').kind === 'name' && value.entries.get('Type').value === 'Page').length;
    requireThat(actual === expectedPages && expectedPages > 0 && declaredPages === leaves.length, 'pdf-page-count-mismatch');
}
