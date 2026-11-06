import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, validateTemplate, planRows, LIMITS } from './core.mjs';
import { decodePng, encodePng } from './files.mjs';
import { verifyPixels, composeField } from './render.mjs';
import { inspectFont } from './font.mjs';

const template = () => ({ version:1,name:'Test',width:200,height:100,background:'art.png',font:'font.ttf',slots:[{field:'price',x:10,y:10,width:150,height:70,padding:4,fontSize:24,color:'#123456'}],prohibited:[] });
test('CSV preserves money, zeros, quotes, comma, accents and literal syntax', () => {
  assert.deepEqual(parseCsv(Buffer.from('\ufeffid,price\r\n001,"€08,90"\r\n002,"Café ""oui"""\r\n003,${offer}\r\n')), [['id','price'],['001','€08,90'],['002','Café "oui"'],['003','${offer}']]);
  assert.deepEqual(parseCsv(Buffer.from('id,price\n001,"first\nsecond"')), [['id','price'],['001','first\nsecond']]);
});
test('CSV grammar and bounded input refuse ambiguous input', () => {
  for (const csv of ['id,price\n1,"a"b', 'id,price\n1,a"b', 'id,price\n1,"a', 'id,price\n1,' + 'x'.repeat(257)]) assert.throws(() => parseCsv(Buffer.from(csv)));
  assert.throws(() => parseCsv(Buffer.from([0xff])));
  assert.throws(() => parseCsv(Buffer.alloc(LIMITS.csvBytes + 1)));
  assert.throws(() => parseCsv(Buffer.from('id,price\n' + '1,a\n'.repeat(1001))));
});
test('row mapping refuses unsafe and case/confusable duplicate IDs without coercion', () => {
  const rows = planRows(Buffer.from('price,id\n$001.00,AbC\n$2,abc\n$3,../escape\n$4,CON\n$5,ＡＢＣ\n,okay\n$7,007'), template());
  assert.deepEqual(rows.slice(0,2).map(r => r.reasons[0].code), ['duplicate-id','duplicate-id']);
  assert.equal(rows[2].filename, null); assert.equal(rows[3].filename, null); assert.equal(rows[4].filename, null);
  assert.equal(rows[5].reasons[0].code, 'blank-required'); assert.equal(rows[6].filename, 'row-0007-007.png');
  assert.equal(rows[0].fields.price, '$001.00');
  assert.throws(() => planRows(Buffer.from('id,price,path\n1,$2,file'), template()));
  assert.throws(() => planRows(Buffer.from('id,id\n1,2'), template()));
  assert.equal(planRows(Buffer.from('id,price\n1,$2,extra'), template())[0].reasons[0].code, 'column-count');
});
test('template rejects overlapping slots and protected art, unknown authority and clipping', () => {
  assert.doesNotThrow(() => validateTemplate(template()));
  const overlap = template(); overlap.slots.push({ ...overlap.slots[0], field:'offer', x:20 }); assert.throws(() => validateTemplate(overlap), /separation/);
  const art = template(); art.prohibited.push({x:20,y:20,width:20,height:20}); assert.throws(() => validateTemplate(art), /prohibited/);
  const edge = template(); edge.slots[0].x = 80; assert.throws(() => validateTemplate(edge), /bounds/);
  const authority = template(); authority.slots[0].expression = 'evil'; assert.throws(() => validateTemplate(authority), /keys/);
  const tiny = template(); tiny.slots[0].padding = 0; assert.throws(() => validateTemplate(tiny), /padding/);
});
test('PNG predecode guard rejects dimensions and profile ambiguity', () => {
  const png = encodePng(2,2,Buffer.alloc(16,255)); assert.equal(decodePng(png).width,2);
  const huge = Buffer.from(png); huge.writeUInt32BE(100_000,16); assert.throws(() => decodePng(huge), /dimensions/);
  const wrong = Buffer.from(png); wrong[24] = 16; assert.throws(() => decodePng(wrong), /8-bit/);
});
test('output verification catches intended-raster and protected-pixel mutations', () => {
  const t = template(), before = Buffer.alloc(200 * 100 * 4,255), expected = Buffer.from(before), decoded = {width:200,height:100,data:Buffer.from(expected)};
  verifyPixels(decoded, expected, before, t);
  decoded.data[0] = 1; assert.throws(() => verifyPixels(decoded, expected, before, t), /intended/);
  expected[0] = 1; assert.throws(() => verifyPixels(decoded, expected, before, t), /Protected/);
});
test('raster admission refuses alpha outside padded slot', () => {
  const t = template(), output = Buffer.alloc(200 * 100 * 4,255), mask = {width:1,height:1,data:Buffer.from([0,0,0,255])};
  assert.throws(() => composeField(output,200,100,t.slots[0],mask,{x:9,y:9}), /outside/);
});
test('unsupported fonts fail closed', () => { assert.throws(() => inspectFont(Buffer.alloc(64)), /TrueType/); });
test('nominal glyph coverage rejects unmapped and empty glyphs', () => {
  const head = Buffer.alloc(54), maxp = Buffer.alloc(6), loca = Buffer.alloc(6), glyf = Buffer.alloc(12), cmap = Buffer.alloc(44);
  maxp.writeUInt16BE(2,4); loca.writeUInt16BE(6,4); glyf.writeInt16BE(1,0);
  cmap.writeUInt16BE(1,2); cmap.writeUInt16BE(3,4); cmap.writeUInt16BE(1,6); cmap.writeUInt32BE(12,8);
  const sub = cmap.subarray(12); sub.writeUInt16BE(4,0); sub.writeUInt16BE(32,2); sub.writeUInt16BE(4,6);
  sub.writeUInt16BE(36,14); sub.writeUInt16BE(65535,16); sub.writeUInt16BE(36,20); sub.writeUInt16BE(65535,22); sub.writeInt16BE(-35,24); sub.writeInt16BE(1,26);
  const tables = { head,maxp,loca,glyf,cmap,hhea:Buffer.alloc(36),hmtx:Buffer.alloc(8) };
  const names = Object.keys(tables), header = Buffer.alloc(12 + names.length * 16); header.writeUInt32BE(65536,0); header.writeUInt16BE(names.length,4);
  let offset = header.length;
  names.forEach((name,i) => { const p = 12 + i * 16; header.write(name,p); header.writeUInt32BE(offset,p + 8); header.writeUInt32BE(tables[name].length,p + 12); offset += tables[name].length; });
  const bytes = () => { let at = header.length; names.forEach((name,i) => { header.writeUInt32BE(at,12 + i * 16 + 8); header.writeUInt32BE(tables[name].length,12 + i * 16 + 12); at += tables[name].length; }); return Buffer.concat([header,...Object.values(tables)]); };
  assert.deepEqual(inspectFont(bytes()).coverage('$'),[1]);
  assert.throws(() => inspectFont(bytes()).coverage('A'),/missing-glyph/);
  glyf.writeInt16BE(0,0); assert.throws(() => inspectFont(bytes()).coverage('$'),/empty-glyph/);
  const competing = Buffer.alloc(84); competing.writeUInt16BE(2,2);
  competing.writeUInt16BE(3,4); competing.writeUInt16BE(1,6); competing.writeUInt32BE(20,8);
  competing.writeUInt16BE(0,12); competing.writeUInt16BE(3,14); competing.writeUInt32BE(52,16);
  sub.copy(competing,20); sub.copy(competing,52); tables.cmap = competing;
  assert.doesNotThrow(() => inspectFont(bytes()));
  competing.writeInt16BE(-34,52 + 24); assert.throws(() => inspectFont(bytes()),/Divergent/);
  competing.writeUInt16BE(12,52); assert.throws(() => inspectFont(bytes()),/competing/);
});
test('PNG duplicate header cannot bypass predecode dimension limits', () => {
  const first = encodePng(2,2,Buffer.alloc(16,255));
  const second = encodePng(2401,1,Buffer.alloc(2401 * 4,255));
  const bypass = Buffer.concat([first.subarray(0,33),second.subarray(8)]);
  assert.throws(() => decodePng(bypass), /initial IHDR/);
});
test('trailing blank terminators are ignored but real blank records remain', () => {
  assert.deepEqual(parseCsv(Buffer.from('id,price\r\n1,$1\r\n\r\n\n')), [['id','price'],['1','$1']]);
  assert.deepEqual(parseCsv(Buffer.from('id,price\n1,$1\n\n2,$2\n')), [['id','price'],['1','$1'],[''],['2','$2']]);
  assert.equal(parseCsv(Buffer.from('id,price\n1,$1\n""\n')).length,3);
  assert.equal(parseCsv(Buffer.from('id,price\n1,$1\n,\n')).length,3);
});
test('half-covered white composes in linear light to sRGB 188', () => {
  const t = template(), s = { ...t.slots[0], color:'#ffffff' }, pixels = Buffer.alloc(200 * 100 * 4);
  for (let p = 3; p < pixels.length; p += 4) pixels[p] = 255;
  composeField(pixels,200,100,s,{width:1,height:1,data:Buffer.from([0,0,0,128])},{x:20,y:20});
  assert.deepEqual([...pixels.subarray((20 * 200 + 20) * 4,(20 * 200 + 20) * 4 + 4)],[188,188,188,255]);
});
test('uniform contrast gate catches invisible fields and single hidden digit patches', () => {
  const t = template(), s = { ...t.slots[0],color:'#000000' }, white = Buffer.alloc(200 * 100 * 4,255), mask = {width:2,height:1,data:Buffer.from([0,0,0,255,0,0,0,255])};
  const invisible = Buffer.from(white); for (let p = 0; p < invisible.length; p += 4) invisible.fill(0,p,p + 3);
  assert.throws(() => composeField(invisible,200,100,s,mask,{x:20,y:20}),/contrast/);
  const patched = Buffer.from(white); patched.fill(0,(20 * 200 + 21) * 4,(20 * 200 + 21) * 4 + 3);
  assert.throws(() => composeField(patched,200,100,s,mask,{x:20,y:20}),/uniform/);
  const unrelated = Buffer.from(white); unrelated.fill(0,0,3);
  assert.doesNotThrow(() => composeField(unrelated,200,100,s,mask,{x:20,y:20}));
  assert.throws(() => composeField(Buffer.from(white),200,100,{...s,color:'#aaaaaa'},mask,{x:20,y:20}),/contrast/);
  assert.doesNotThrow(() => composeField(Buffer.from(white),200,100,{...s,color:'#666666'},mask,{x:20,y:20}));
});
test('accepted sRGB gamma and physical metadata survive encoding and require valid CRC', async () => {
  const { default: crc } = await import('pngjs/lib/crc.js');
  const chunk = (type,data) => { const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); out.write(type,4); data.copy(out,8); out.writeUInt32BE(crc.crc32(out.subarray(4,-4)) >>> 0,out.length - 4); return out; };
  const phys = Buffer.alloc(9); phys.writeUInt32BE(11811,0); phys.writeUInt32BE(11811,4); phys[8] = 1;
  const gamma = Buffer.alloc(4); gamma.writeUInt32BE(45455);
  const metadata = [chunk('sRGB',Buffer.from([0])),chunk('gAMA',gamma),chunk('pHYs',phys)];
  const original = encodePng(2,2,Buffer.alloc(16,255),metadata), decoded = decodePng(original);
  assert.deepEqual(decoded.metadata,metadata);
  const roundtrip = decodePng(encodePng(2,2,decoded.data,decoded.metadata)); assert.deepEqual(roundtrip.metadata,metadata); assert.deepEqual(roundtrip.data,decoded.data);
  const bad = Buffer.from(original); bad[45] ^= 1; assert.throws(() => decodePng(bad),/CRC/);
});
test('Latin and both default script tags refuse possible contextual substitution', async () => {
  const { substitutionGuard } = await import('./shaping.mjs');
  for (const tag of ['latn','DFLT','dflt']) {
    const b = Buffer.alloc(70), u = (p,v) => b.writeUInt16BE(v,p);
    b.writeUInt32BE(0x10000); u(4,10); u(6,30); u(8,44);
    u(10,1); b.write(tag,12); u(16,8); u(18,4); u(20,0);
    u(22,0); u(24,0xffff); u(26,1); u(28,0);
    u(30,1); b.write('calt',32); u(36,8); u(38,0); u(40,1); u(42,0);
    u(44,1); u(46,4); u(48,1); u(50,0); u(52,1); u(54,8);
    u(56,2); u(58,8); u(60,1); u(62,1); u(64,1); u(66,1); u(68,2);
    const check = substitutionGuard(b,5);
    assert.doesNotThrow(() => check([3,4])); assert.throws(() => check([2,3,4]),/unsupported-font-shaping/);
    u(68,99); assert.throws(() => substitutionGuard(b,5)([2,3,4]),/coverage glyphs/);
  }
});
