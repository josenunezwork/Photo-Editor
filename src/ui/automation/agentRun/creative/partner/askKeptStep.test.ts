import { describe, expect, it, vi } from 'vitest';
import { askKeptStep, type AskKeptOffer, type AskKeptOffers } from './askKeptStep';

const offer = (label: string): AskKeptOffer => ({ label, onPress: vi.fn() });
const save = (next: boolean): AskKeptOffers['save'] => ({ sentence: 'Not saved to “Shop” yet.', saveAndNext: next ? offer('Save & Next Photo') : null, save: offer('Save') });
const run = (repeat: boolean): AskKeptOffers['run'] => ({ sentence: '3 more photos need you for size.', repeat: repeat ? offer('Try the Same on 3 Photos') : null, back: offer('Back to Project') });
const kinds = (step: ReturnType<typeof askKeptStep>) => [step.primary?.kind ?? null, step.secondary?.kind ?? null, step.note];

describe('askKeptStep', () => {
  it('saves an unsaved project photo first, with Save beside Save & Next Photo, and holds the repeat offer until then', () => {
    expect(kinds(askKeptStep({ offers: { save: save(true), run: run(true) }, exportOffered: true, applyOffered: true, editOffered: true })))
      .toEqual(['save-and-next', 'save', 'Not saved to “Shop” yet.']);
    expect(kinds(askKeptStep({ offers: { save: save(false), run: run(true) }, exportOffered: true, applyOffered: false, editOffered: false })))
      .toEqual(['save', 'export', 'Not saved to “Shop” yet.']);
  });

  it('offers the repeat on a saved project photo, with Export beside it and the offer\'s sentence', () => {
    expect(kinds(askKeptStep({ offers: { run: run(true) }, exportOffered: true, applyOffered: true, editOffered: true })))
      .toEqual(['repeat', 'export', '3 more photos need you for size.']);
  });

  it('exports a lone photo, with Apply to Other Photos… beside it when offered, else the one edit chip', () => {
    expect(kinds(askKeptStep({ offers: {}, exportOffered: true, applyOffered: true, editOffered: true }))).toEqual(['export', 'apply-to-others', null]);
    expect(kinds(askKeptStep({ offers: {}, exportOffered: true, applyOffered: false, editOffered: true }))).toEqual(['export', 'edit', null]);
  });

  it('hands the components\' own offers through untouched', () => {
    const offers = { save: save(true) };
    const step = askKeptStep({ offers, exportOffered: true, applyOffered: false, editOffered: false });
    expect(step.primary && 'offer' in step.primary ? step.primary.offer : null).toBe(offers.save!.saveAndNext);
    expect(step.secondary && 'offer' in step.secondary ? step.secondary.offer : null).toBe(offers.save!.save);
  });
});
