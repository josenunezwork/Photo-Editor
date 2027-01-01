/** A list in Excel, read as the person sees it. The files are made here, part by part. */
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';

import { numberSeen } from './excelNumber';
import { readExcel } from './excelReading';
import { csvText, excelTable, UnreadTable } from './excelTable';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
interface Book { readonly sheets?: readonly (readonly [name: string, xml: string, state?: string])[]; readonly words?: string; readonly formats?: readonly string[]; readonly is1904?: boolean; readonly looks?: string; /** As Excel writes it; else each part lies there as it is, so that nothing stops a slow one before it is read. */ readonly isPacked?: boolean; readonly more?: Readonly<Record<string, Uint8Array>> }
/** `formats`: style 1 is the first of them, and so on. */
function excelFile({ formats = [], is1904 = false, isPacked = false, looks = '', more = {}, sheets = [], words = '' }: Book): Uint8Array {
  const link = (id: string, type: string, to: string): string => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${to}"/>`;
  return zipSync({
    '_rels/.rels': strToU8(`<Relationships>${link('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook ${MAIN} xmlns:r="${OFFICE}"><workbookPr${is1904 ? ' date1904="1"' : ''}/><sheets>${sheets.map(([name, , state], n) => `<sheet name="${name}" sheetId="${n + 1}"${state ? ` state="${state}"` : ''} r:id="s${n + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${sheets.map((_, n) => link(`s${n + 1}`, 'worksheet', `worksheets/sheet${n + 1}.xml`)).join('')}${link('w', 'sharedStrings', 'sharedStrings.xml')}${link('f', 'styles', '/xl/styles.xml')}</Relationships>`),
    'xl/sharedStrings.xml': strToU8(`<sst ${MAIN}>${words}</sst>`),
    'xl/styles.xml': strToU8(`<styleSheet ${MAIN}><numFmts>${formats.map((one, n) => `<numFmt numFmtId="${200 + n}" formatCode="${one.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"/>`).join('')}</numFmts><fonts><font/><font><color rgb="FFFFFFFF"/></font><font><color theme="0"/></font><font><sz val="1"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A8A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="0"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill></fills><cellStyleXfs><xf numFmtId="9"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${formats.map((_, n) => `<xf numFmtId="${200 + n}"/>`).join('')}<xf numFmtId="14"/>${looks}</cellXfs></styleSheet>`),
    ...Object.fromEntries(sheets.map(([, xml], n) => [`xl/worksheets/sheet${n + 1}.xml`, strToU8(`<worksheet ${MAIN}>${xml}</worksheet>`)])),
    ...more,
  }, { level: isPacked ? 6 : 0 });
}

const seen = (value: number, format: string, locale = 'en-US', is1904 = false): string => numberSeen(value, format, { is1904, locale }).text;

describe('numbers as Excel shows them', () => {
  it.each([
    [19.9, '"$"#,##0.00', '$19.90'], [1234.5, '#,##0.00 [$€-407]', '1,234.50 €'], [-12.5, '#,##0.00_);[Red]\\(#,##0.00\\)', '(12.50)'], [-12.5, '0.0', '-12.5'], [0, '0.00;-0.00;"free"', 'free'],
    [0.195, '0%', '20%'], [0.075, '0.0%', '7.5%'], [42, '00000', '00042'], [1234567, '000-000-000', '001-234-567'], [4006381333931, 'General', '4006381333931'], [0.1 + 0.2, 'General', '0.3'], [1.005, '0.00', '1.01'],
    [5.5, '0.##', '5.5'], [1234567, '0.0,,"M"', '1.2M'], [12.5, '.00', '12.50'], [12300, '0.00E+00', '1.23E+04'], [1000000, '#,##0', '1,000,000'], [-0.001, '0.00', '0.00'], [7, '0" pcs"', '7 pcs'], [5, ';;;', ''],
    [46386, 'yyyy-mm-dd', '2026-12-30'], [46386, 'd. mmmm yyyy', '30. December 2026'], [46386, 'dd/mm/yy', '30/12/26'], [46386, 'ddd d mmm', 'Wed 30 Dec'], [46386.75, 'm/d/yyyy h:mm AM/PM', '12/30/2026 6:00 PM'], [0.5 + 5 / 1440, 'hh:mm:ss', '12:05:00'], [1.25, '[h]:mm', '30:00'], [1, 'yyyy-mm-dd', '1900-01-01'], [61, 'yyyy-mm-dd', '1900-03-01'],
  ])('%s with %s is %s', (value, format, text) => { expect(seen(value, format)).toBe(text); });

  it('takes the comma, the short date and the names of the months from the Mac', () => {
    expect(seen(1234.5, '#,##0.00 "€"', 'de-DE')).toBe('1.234,50 €');
    expect(seen(19.9, 'General', 'de-DE')).toBe('19,9');
    expect([seen(46386, '[$-SHORT]d', 'de-DE'), seen(46386, '[$-SHORT]d', 'en-US'), seen(46386.5, '[$-SHORT]d h:mm', 'en-GB')]).toEqual(['30.12.2026', '12/30/2026', '30/12/2026 12:00']);
    expect([seen(46386, 'd mmmm', 'de-DE'), seen(46386, '[$-409]d mmmm', 'de-DE')]).toEqual(['30 Dezember', '30 December']);
    expect(seen(46386 - 1462, 'yyyy-mm-dd', 'en-US', true)).toBe('2026-12-30');
  });

  it('says where it does not follow a format', () => {
    for (const format of ['# ?/?', '##0.0E+0', `0.${'0'.repeat(200)}`]) expect(numberSeen(1.5, format, { is1904: false, locale: 'en-US' })).toEqual({ text: '1.5', isPlain: true, color: null });
    expect(numberSeen(-5, 'yyyy', { is1904: false, locale: 'en-US' })).toEqual({ text: '-5', isPlain: true, color: null });
  });

  it('takes the section whose condition is true', () => {
    expect([seen(150, '[>100]0.0;0'), seen(-7, '[<0]0.0;0'), seen(5, '[Red][<9]"";0')]).toEqual(['150.0', '-7.0', '']);
  });
});

describe('the first sheet of an Excel file', () => {
  it('is the table that the person sees: values and no formulas, prices and dates in their format, words of any kind', () => {
    const { rows, sheet, without } = excelTable(excelFile({
      words: '<si><t>name</t></si><si><r><t>Mug </t></r><r><rPr><b/></rPr><t xml:space="preserve">&quot;Blue&quot; &amp; </t></r><r><t>white</t></r><rPh sb="0" eb="1"><t>sound</t></rPh></si>', formats: ['"$"#,##0.00', '00000', '"Art. "@'],
      sheets: [['Products &amp; prices', `<sheetData>
        <row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><t>price</t></is></c><c r="D2" t="inlineStr"><is><t>article</t></is></c><c r="E2" t="inlineStr"><is><t>since</t></is></c><c r="F2" t="inlineStr"><is><t>photo</t></is></c></row>
        <row r="3"><c r="B3" t="s"><v>1</v></c><c r="C3" s="1"><f>10*1.99</f><v>19.899999999999999</v></c><c r="D3" s="2"><v>42</v></c><c r="E3" s="4"><v>46386</v></c><c r="F3" t="str"><f>"mug"&amp;".jpg"</f><v>mug.jpg</v></c></row>
        <row r="9"><c r="B9" t="b"><v>1</v></c><c r="C9" t="e"><v>#N/A</v></c><c r="D9" s="3" t="inlineStr"><is><t>7</t></is></c><c r="F9" t="inlineStr"><is><t>two
lines, one_x0009_tab</t></is></c></row></sheetData>`]],
    }), 'en-US');
    expect(sheet).toBe('Products & prices');
    expect(rows).toEqual([['name', 'price', 'article', 'since', 'photo'], ['Mug "Blue" & white', '$19.90', '00042', '12/30/2026', 'mug.jpg'], ['TRUE', '#N/A', 'Art. 7', '', 'two\nlines, one\ttab']]);
    expect(without).toEqual([]);
    expect(csvText(rows.slice(1))).toBe('"Mug ""Blue"" & white",$19.90,00042,12/30/2026,mug.jpg\nTRUE,#N/A,Art. 7,,"two\nlines, one\ttab"\n');
  });

  it('leaves out what is hidden in it, and tells that and all else that is missing', () => {
    const cell = (at: string, text: string): string => `<c r="${at}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const { notes, rows, sheet, without } = excelTable(excelFile({ formats: ['# ?/?'], sheets: [
      ['Old', `<sheetData><row>${cell('A1', 'old')}</row></sheetData>`, 'hidden'],
      ['Now', `<cols><col min="2" max="2" hidden="1"/></cols><sheetData><row r="1">${cell('A1', 'mug')}${cell('B1', 'what we pay')}<c r="C1"><f>A2*2</f></c><c r="D1" s="1"><v>1.5</v></c></row><row r="2" hidden="1">${cell('A2', 'secret')}</row></sheetData><drawing r:id="d"/>`],
    ] }), 'en-US');
    expect({ rows, sheet }).toEqual({ sheet: 'Now', rows: [['mug', '1.5']] });
    expect(without.join('; ')).toMatch(/^1 other sheet; 1 hidden column; 1 hidden row; the pictures and charts on the sheet; 1 cell with a formula that has no value/u);
    expect(notes).toEqual(['1 number stands there without its format.']);
  });

  it('says why a file cannot be read', () => {
    const why = (bytes: Uint8Array): string => { try { excelTable(bytes, 'en-US'); return 'read'; } catch (error) { if (!(error instanceof UnreadTable)) throw error; return error.message; } };
    expect(why(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toContain('locked with a password');
    expect(why(strToU8('name,price'))).toContain('no Excel file');
    expect(why(excelFile({ sheets: [['Empty', '<sheetData/>']] }))).toContain('“Empty”, has nothing');
    expect(why(excelFile({ sheets: [['A', '<sheetData/>']], more: { 'xl/workbook.xml': strToU8('<!DOCTYPE a [<!ENTITY b "bbbb">]><workbook/>') } }))).toContain('no Excel file');
  });

  const cell = (at: string, text: string, style = 0): string => `<c r="${at}" s="${style}" t="inlineStr"><is><t>${text}</t></is></c>`, sheetOf = (xml: string, more: Book = {}): Uint8Array => excelFile({ ...more, sheets: [['A', xml]] });

  it('holds nothing that nobody can see in the sheet, and tells how much that was', () => {
    const { rows, without } = excelTable(sheetOf(`<cols><col min="4" max="5" width="0"/></cols><sheetData>
      <row r="1">${cell('A1', 'mug')}${cell('B1', 'hidden by its format', 1)}${cell('C1', 'white on white', 4)}${cell('D1', 'narrow')}<c r="F1" s="1"><v>5</v></c></row>
      <row r="2" ht="0">${cell('A2', 'flat')}</row>
      <row r="3"><c r="A3" t="s"><v>0</v></c>${cell('B3', 'on blue', 6)}${cell('C3', 'theme', 5)}<c r="F3" s="2"><v>7</v></c></row>
      <row r="4">${cell('A4', 'over two')}${cell('B4', 'under it')}</row></sheetData><mergeCells><mergeCell ref="A4:C4"/></mergeCells>`, {
      formats: [';;;', '[White]0'], words: '<si><r><t>seen</t></r><r><rPr><color rgb="FFFEFEFE"/></rPr><t> unseen</t></r></si>', looks: '<xf numFmtId="0" fontId="1"/><xf numFmtId="0" fontId="2"/><xf numFmtId="0" fontId="1" fillId="2"/>',
    }), 'en-US');
    expect(rows).toEqual([['mug', ''], ['seen', 'on blue'], ['over two', '']]);
    expect(without).toEqual(['1 hidden column', '1 hidden row', 'what 7 cells hold that cannot be seen in the sheet']);
  });

  it('says how merged fields are read, and lets no cell or name do anything to a terminal', () => {
    const { notes, rows, sheet } = excelTable(excelFile({ sheets: [['Pri&#27;[31mces', `<sheetData><row>${cell('A1', 'red&#27;[2J_x001b_]0;x&#x202e; mug')}</row></sheetData><mergeCells><mergeCell ref="A1:A2"/></mergeCells>`]] }), 'en-US');
    expect(rows).toEqual([['red[2J]0;x mug']]);
    expect(sheet).not.toMatch(/\p{Cc}/u);
    expect(notes).toEqual(['What stands in a merged field stands in its first cell, and its other cells are empty (1 field).']);
  });

  it('holds each cell just as the sheet shows it, whatever it begins with', () => {
    const all = ['@mugshop', '- 100% cotton', '-20°C', '-R$ 5.00', '+49 170', '=1+1'], { notes, rows } = excelTable(sheetOf(`<sheetData><row>${all.map((text) => `<c t="inlineStr"><is><t>${text}</t></is></c>`).join('')}<c s="1"><v>-12500</v></c></row></sheetData>`, { formats: ['0.00E+00'] }), 'en-US');
    expect([rows, notes]).toEqual([[[...all, '-1.25E+04']], []]);
  });

  it('keeps white words wherever their ground is not known for sure, and says so', () => {
    const white = '<xf numFmtId="0" fontId="1"/><xf numFmtId="0" fontId="1" fillId="3"/><xf numFmtId="0" fontId="1" fillId="4"/>', list = `<sheetData><row r="1">${cell('A1', 'name', 2)}${cell('B1', 'price', 2)}</row><row r="2">${cell('A2', 'mug')}${cell('B2', 'hidden', 4)}</row></sheetData>`;
    const rels = { 'xl/worksheets/_rels/sheet1.xml.rels': strToU8(`<Relationships><Relationship Id="t" Type="${OFFICE}/pivotTable" Target="p.xml"/></Relationships>`) };
    const read = (xml: string, more: Book = {}) => excelTable(sheetOf(xml, { looks: white, ...more }), 'en-US');
    // The band of a table, of a pivot table, and a picture behind the sheet.
    for (const one of [read(`${list}<tableParts count="1"><tablePart r:id="t"/></tableParts>`), read(list, { more: rels }), read(`${list}<picture r:id="p"/>`)]) {
      expect(one.rows).toEqual([['name', 'price'], ['mug', '']]);
      expect(one.notes).toEqual([expect.stringMatching(/^2 cells with words that may not be seen were read/u)]);
    }
    // A rule goes before the color that a cell has of its own.
    const ruled = read(`${list}<conditionalFormatting sqref="A1"><cfRule type="expression"/></conditionalFormatting>`);
    expect(ruled.rows).toEqual([['name', 'price'], ['mug', 'hidden']]);
    expect(ruled.notes[0]).toMatch(/conditional formats.*What only such a rule hides was read/u);
    // A ground out of the theme.
    expect(read(`<sheetData><row>${cell('A1', 'name', 3)}</row></sheetData>`).rows).toEqual([['name']]);
    expect(read(list).rows).toEqual([['mug']]);
    // The same color of the theme for both is seen in no theme. In another shade, or as a white of its own, the words stay, and that is told.
    const themed = (font: number, xml = ''): ReturnType<typeof read> => read(`<sheetData><row>${cell('A1', 'mug')}${cell('B1', 'what we pay', 5)}</row></sheetData>${xml}`, { looks: `${white}<xf numFmtId="0" fontId="${font}" fillId="3"/>` });
    expect(themed(2)).toMatchObject({ rows: [['mug']], without: ['what 1 cell holds that cannot be seen in the sheet'], notes: [] });
    expect(themed(1)).toMatchObject({ rows: [['mug', 'what we pay']], without: [], notes: [expect.stringMatching(/^1 cell with words that may not be seen was read/u)] });
  });

  it('leaves out letters that are too small to be seen, and does not count cells that are empty', () => {
    expect(excelTable(sheetOf(`<sheetData><row>${cell('A1', 'mug')}${cell('B1', 'tiny', 2)}<c r="C1" t="s"><v>0</v></c></row></sheetData>`, { looks: '<xf numFmtId="0" fontId="3"/>', words: '<si><r><t>seen</t></r><r><rPr><sz val="1"/></rPr><t> unseen</t></r></si>' }), 'en-US')).toMatchObject({ rows: [['mug', 'seen']], without: ['what 2 cells hold that cannot be seen in the sheet'] });
    expect(excelTable(sheetOf(`<sheetData>${`<row>${'<c s="1"/>'.repeat(10)}</row>`.repeat(60_000)}<row>${cell('A60001', 'mug')}</row></sheetData>`), 'en-US').rows).toEqual([['mug']]);
  });

  it('reads the rows that a sheet lists, where all that it does not list are hidden', () => {
    expect(excelTable(sheetOf(`<sheetFormatPr zeroHeight="1"/><sheetData><row r="1">${cell('A1', 'mug')}</row><row r="2" hidden="1">${cell('A2', 'secret')}</row></sheetData>`), 'en-US')).toMatchObject({ rows: [['mug']], without: ['1 hidden row'] });
  });

  const never = new AbortController().signal, whyNot = async (file: Uint8Array, mostMs = 15_000): Promise<string> => { const read = await readExcel(new Uint8Array(file), never, { locale: 'en-US', mostMs }); return 'why' in read ? read.why : 'read'; };
  it('reads a file that was made to be slow in one pass', async () => {
    for (const xml of [`<a${' b'.repeat(750_000)}`, `<a ${'b'.repeat(90_000)}>`.repeat(20), '<!--'.repeat(400_000), '<![CDATA['.repeat(200_000), `<a b="${'<'.repeat(1_000_000)}`, '<'.repeat(1_000_000), `<a>${' '.repeat(1_000_000)}`]) expect(await whyNot(sheetOf(xml))).toMatch(/damaged|nothing in it/u);
  });

  it('ends when its time is over, and at once when somebody stops it', async () => {
    const many = sheetOf(`<sheetData>${Array.from({ length: 2000 }, (_, n) => `<row r="${n + 1}"><c r="A${n + 1}"><v>1</v></c></row>`).join('')}</sheetData>${'<mergeCell ref="B1:C1048576"/>'.repeat(400_000)}`), stop = new AbortController();
    expect(await whyNot(many, 400)).toMatch(/took too long/u);
    setTimeout(() => { stop.abort(new Error('Stopped.')); }, 100);
    await expect(readExcel(new Uint8Array(many), stop.signal)).rejects.toThrow('Stopped.');
  });

  it('unpacks only the parts that it reads, and no part that grows too much', async () => {
    const named = (file: Uint8Array, name: string, size: number): Uint8Array => { const all = Buffer.from(file); all.writeUInt32LE(size, all.lastIndexOf(name) - 22); return all; };
    const list = `<sheetData><row>${cell('A1', 'mug')}</row></sheetData>`, beside = Object.fromEntries(Array.from({ length: 25 }, (_, n) => [`xl/other${n}.xml`, new Uint8Array(10)]));
    let file = sheetOf(list, { more: beside });
    for (const name of Object.keys(beside)) file = named(file, name, 4_000_000_000);
    expect(await whyNot(file)).toBe('read');
    expect(await whyNot(named(sheetOf(list), 'xl/worksheets/sheet1.xml', 64_000_001))).toContain('too large');
    expect(await whyNot(sheetOf(`${list}${' '.repeat(3_000_000)}`, { isPacked: true }))).toContain('too large');
    const long = `<si><t>${'a'.repeat(30_000)}</t></si>`;
    expect(await whyNot(sheetOf(`<sheetData><row>${'<c t="s"><v>0</v></c>'.repeat(400)}</row></sheetData>`, { words: long }))).toContain('too large');
  });
});
