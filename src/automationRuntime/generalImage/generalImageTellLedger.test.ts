import { describe, expect, it } from 'vitest';
import type { GeneralImageQualityBox, GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createTellLedger, formatGeneralImageTellLedgerFeedback, generalImageTellCategory, parseCompositeTellInventory, type GeneralImageTellItem } from './generalImageTellLedger';

const close = (box: GeneralImageQualityBox) => ({ x: expect.closeTo(box.x, 9), y: expect.closeTo(box.y, 9), width: expect.closeTo(box.width, 9), height: expect.closeTo(box.height, 9) });
const finding = (bbox: GeneralImageQualityBox, extra: Partial<GeneralImageQualityFinding> = {}): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds: ['v1'], bbox, category: 'matte-edge', sourceObservation: 'a', candidateObservation: 'b', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair', ...extra });
const item = (bbox: GeneralImageQualityBox, severity: GeneralImageTellItem['severity'] = 'major', category: GeneralImageTellItem['category'] = 'matte-edge'): GeneralImageTellItem => ({ bbox, severity, category });

describe('parseCompositeTellInventory', () => {
  it('reads "inventory: none" and a summary without an inventory as empty', () => {
    expect(parseCompositeTellInventory('Plan. inventory: none. Then clean the edge [1, 2, 3, 4].', 100, 100)).toEqual([]);
    expect(parseCompositeTellInventory('INVENTORY:   None', 100, 100)).toEqual([]);
    expect(parseCompositeTellInventory('Clean the halo at [10, 10, 20, 20].', 100, 100)).toEqual([]);
  });
  it('accepts spacing variants, a newline separator and the x=/w= form, normalizing to the frame', () => {
    const items = parseCompositeTellInventory('Composite-tell Inventory:pale halo [10,20,30,40]\n  floating base x=50, y=60, w=40, h=20 ;  colour cast [ 0 , 0 , 100 , 100 ]', 200, 100);
    expect(items).toEqual([
      { bbox: { x: 0.05, y: 0.2, width: 0.15, height: 0.4 }, severity: 'major', category: 'matte-edge' },
      { bbox: { x: 0.25, y: 0.6, width: 0.2, height: 0.2 }, severity: 'major', category: 'contact' },
      { bbox: { x: 0, y: 0, width: 0.5, height: 1 }, severity: 'minor', category: 'lighting' },
    ]);
  });
  it('keeps at most eight items, in listed order', () => {
    const summary = `inventory: ${Array.from({ length: 10 }, (_, index) => `fringe ${index} [${index * 10}, 0, 5, 5]`).join('; ')}`;
    const items = parseCompositeTellInventory(summary, 100, 100);
    expect(items).toHaveLength(8);
    expect(items.map(entry => entry.bbox.x)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
  });
  it('drops a box out of frame or under 2 px after clamping, and clamps a partly-out box', () => {
    const items = parseCompositeTellInventory('inventory: halo off frame [120, 10, 20, 20]; sliver [99, 10, 20, 20]; tiny [10, 10, 1, 10]; edge stair-step [-10, 90, 30, 30]', 100, 100);
    expect(items).toEqual([{ bbox: close({ x: 0, y: 0.9, width: 0.2, height: 0.1 }), severity: 'major', category: 'matte-edge' }]);
  });
  it('maps labels to categories and severities', () => {
    expect(['pale halo', 'colour fringe', 'matte remnant', 'jagged outline', 'aliasing', 'hard edge'].map(generalImageTellCategory)).toEqual(Array(6).fill('matte-edge'));
    expect(['missing contact shadow', 'floating chair', 'ground line'].map(generalImageTellCategory)).toEqual(Array(3).fill('contact'));
    expect(['lighting mismatch', 'warm color cast', 'exposure', 'white balance off'].map(generalImageTellCategory)).toEqual(Array(4).fill('lighting'));
    expect(generalImageTellCategory('duplicated logo')).toBe('other');
    const severities = parseCompositeTellInventory('inventory: halo [0,0,10,10]; shadow [0,0,10,10]; tone [0,0,10,10]; logo [0,0,10,10]', 100, 100).map(entry => [entry.category, entry.severity]);
    expect(severities).toEqual([['matte-edge', 'major'], ['contact', 'major'], ['lighting', 'minor'], ['other', 'minor']]);
  });
  it('takes every box in a segment, for comma-separated and numbered items', () => {
    const comma = parseCompositeTellInventory('Composite-tell inventory: pale halo [10,20,30,40], missing contact shadow [100,200,50,20], edge stair-step [300,300,20,20]. Then repair.', 400, 400);
    expect(comma.map(entry => entry.category)).toEqual(['matte-edge', 'contact', 'matte-edge']);
    expect(comma.map(entry => entry.bbox.x)).toEqual([0.025, 0.25, 0.75]);
    const numbered = parseCompositeTellInventory('composite tell inventory: (1) pale halo [10,20,30,40] (2) floating base, no contact shadow x=100, y=200, w=50, h=20', 400, 400);
    expect(numbered.map(entry => [entry.category, entry.severity])).toEqual([['matte-edge', 'major'], ['contact', 'major']]);
    const many = parseCompositeTellInventory(`inventory: ${Array.from({ length: 10 }, (_, index) => `fringe ${index} [${index * 10}, 0, 5, 5]`).join(', ')}`, 100, 100);
    expect(many).toHaveLength(8);
  });
  it('reads the composite-tell clause, never a preservation inventory or a "preserve" item', () => {
    const summary = 'Inventory: preserve the counter edge [0, 0, 50, 50], the mug [60, 60, 20, 20]. Composite-tell inventory: pale halo [10, 10, 20, 20]; preserve the rim [70, 70, 10, 10]. Inventory: preserve the label [80, 0, 10, 10].';
    expect(parseCompositeTellInventory(summary, 100, 100)).toEqual([{ bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, severity: 'major', category: 'matte-edge' }]);
    expect(parseCompositeTellInventory('Inventory: preserve the counter edge [0, 0, 50, 50]; keep the mug [60, 60, 20, 20].', 100, 100)).toEqual([]);
    expect(parseCompositeTellInventory('Inventory: halo [0, 0, 50, 50]; preserve the counter edge [60, 60, 20, 20].', 100, 100).map(entry => entry.bbox.x)).toEqual([0]);
  });
  it('round-trips the guidance wording within the frame, and never exceeds the unit square', () => {
    const items = parseCompositeTellInventory('inventory: pale halo along the right rim [1180, 0, 20, 800]', 1200, 800);
    expect(items[0]!.bbox.x + items[0]!.bbox.width).toBeLessThanOrEqual(1); expect(items[0]!.bbox.y + items[0]!.bbox.height).toBeLessThanOrEqual(1);
  });
});

describe('createTellLedger', () => {
  it('merges overlapping same-category boxes into the union with the larger severity', () => {
    const ledger = createTellLedger();
    ledger.addInventory([item({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, 'minor')]);
    ledger.recordReview('c1', 'revise', [finding({ x: 0.12, y: 0.1, width: 0.1, height: 0.1 }, { severity: 'critical' })]);
    expect(ledger.open()).toEqual([{ bbox: close({ x: 0.1, y: 0.1, width: 0.12, height: 0.1 }), severity: 'critical', category: 'matte-edge' }]);
  });
  it('keeps boxes separate when the union would exceed 1.5x the larger box, or the category differs', () => {
    const ledger = createTellLedger();
    ledger.addInventory([item({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 })]);
    ledger.recordReview('c1', 'revise', [finding({ x: 0.2, y: 0.2, width: 0.1, height: 0.1 }), finding({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, { category: 'contact' })]);
    expect(ledger.open()).toHaveLength(3);
  });
  it('closes an item only on an overlapping nonissue from an accepted or revise review', () => {
    const box = { x: 0.4, y: 0.4, width: 0.1, height: 0.1 };
    const ledger = createTellLedger();
    ledger.recordReview('c1', 'revise', [finding(box)]);
    ledger.recordReview('c2', 'rejected', [finding(box, { disposition: 'nonissue', severity: 'none' })]);
    ledger.recordReview('c3', 'uncertain', [finding(box, { disposition: 'nonissue', severity: 'none' })]);
    expect(ledger.open()).toHaveLength(1);
    ledger.recordReview('c4', 'accepted', [finding({ x: 0.7, y: 0.7, width: 0.1, height: 0.1 }, { disposition: 'nonissue', severity: 'none' })]);
    expect(ledger.open()).toHaveLength(1);
    ledger.recordReview('c5', 'revise', [finding({ x: 0.505, y: 0.45, width: 0.05, height: 0.05 }, { disposition: 'nonissue', severity: 'none' })]);
    expect(ledger.open()).toEqual([]);
    ledger.recordReview('c6', 'accepted', [finding(box, { disposition: 'nonissue', severity: 'none' }), finding(box, { severity: 'minor' })]);
    expect(ledger.open()).toEqual([item(box, 'minor')]);
  });
  it('closes an item only on a nonissue of its own category', () => {
    const box = { x: 0.4, y: 0.4, width: 0.1, height: 0.1 };
    const ledger = createTellLedger();
    ledger.addInventory([item(box)]);
    ledger.recordReview('c1', 'accepted', [finding(box, { category: 'lighting', disposition: 'nonissue', severity: 'none' })]);
    expect(ledger.open()).toEqual([item(box)]);
    ledger.recordReview('c2', 'accepted', [finding(box, { disposition: 'nonissue', severity: 'none' })]);
    expect(ledger.open()).toEqual([]);
  });
  it('filters open() by origin and tags openWithOrigin()', () => {
    const ledger = createTellLedger(), guessed = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, cited = { x: 0.6, y: 0.6, width: 0.1, height: 0.1 };
    ledger.addInventory([item(guessed)]);
    ledger.recordReview('c1', 'revise', [finding(cited)]);
    expect(ledger.open('critic')).toEqual([item(cited)]); expect(ledger.open('inventory')).toEqual([item(guessed)]);
    expect(ledger.openWithOrigin()).toEqual([{ ...item(guessed), origin: 'inventory' }, { ...item(cited), origin: 'critic' }]);
  });
  it('ignores none-severity findings and adds uncertain-disposition ones', () => {
    const ledger = createTellLedger();
    ledger.recordReview('c1', 'revise', [finding({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, { severity: 'none' }), finding({ x: 0.5, y: 0.5, width: 0.1, height: 0.1 }, { disposition: 'uncertain', severity: 'minor' })]);
    expect(ledger.open()).toEqual([item({ x: 0.5, y: 0.5, width: 0.1, height: 0.1 }, 'minor')]);
  });
  it('orders critical > major > minor, inventory before critic within a tier, and caps at twelve', () => {
    const ledger = createTellLedger();
    const at = (index: number) => ({ x: (index % 6) * 0.15, y: Math.floor(index / 6) * 0.3, width: 0.05, height: 0.05 });
    ledger.recordReview('c1', 'revise', [finding(at(0), { severity: 'minor' }), finding(at(1), { severity: 'major' }), finding(at(2), { severity: 'critical' })]);
    ledger.addInventory([item(at(3), 'major'), item(at(4), 'minor', 'lighting')]);
    expect(ledger.open().map(entry => entry.bbox)).toEqual([at(2), at(3), at(1), at(4), at(0)]);
    ledger.recordReview('c2', 'revise', Array.from({ length: 12 }, (_, index) => finding(at(index + 5), { severity: 'minor' })));
    const open = ledger.open();
    expect(open).toHaveLength(12);
    expect(open.slice(0, 3).map(entry => entry.severity)).toEqual(['critical', 'major', 'major']);
  });
  it('starts empty after reset', () => {
    const ledger = createTellLedger();
    ledger.addInventory([item({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 })]);
    ledger.reset();
    expect(ledger.open()).toEqual([]);
  });
});

describe('formatGeneralImageTellLedgerFeedback', () => {
  it('stays within 700 characters and lists whole items only', () => {
    expect(formatGeneralImageTellLedgerFeedback([])).toBe('');
    const many = Array.from({ length: 12 }, (_, index) => ({ ...item({ x: index / 20, y: 0.5, width: 0.04, height: 0.1 }), origin: index % 2 ? 'critic' as const : 'inventory' as const }));
    const text = formatGeneralImageTellLedgerFeedback(many);
    expect(text.length).toBeLessThanOrEqual(700);
    expect(text).toMatch(/^Open composite tells .*\] major matte-edge\. Address one tell class per step/);
    expect(text.length + 64).toBeGreaterThan(700);
  });
  it('names plan-inventory guesses apart from what earlier reviews cited', () => {
    const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
    expect(formatGeneralImageTellLedgerFeedback([{ ...item(box), origin: 'inventory' }, { ...item(box, 'minor', 'lighting'), origin: 'critic' }])).toBe("Open composite tells (normalized source boxes). From the plan inventory (the plan's own guesses, no review has cited them): [x 0.100, y 0.200, w 0.300, h 0.400] major matte-edge. Cited by earlier reviews: [x 0.100, y 0.200, w 0.300, h 0.400] minor lighting. Address one tell class per step, name the boxes it fixes, and do not finish while one stays open and work remains.");
    expect(formatGeneralImageTellLedgerFeedback([{ ...item(box), origin: 'critic' }])).not.toContain('plan inventory');
  });
});
