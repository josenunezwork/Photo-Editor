import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';

import { copyProcedureRoleBindingValuesV2, ProcedureRoleBindingsV2, type ProcedureRoleBindingRoleV2, type ProcedureRoleBindingsV2Props } from './ProcedureRoleBindingsV2';

const props: ProcedureRoleBindingsV2Props = {
  roles: [{
    roleKey: 'hero-layer',
    label: 'Hero Layer',
    accepts: ['raster'],
    candidates: [
      { candidateToken: 'candidate-1', layerName: 'Hero', layerType: 'raster', reviewPath: 'Root', ordinal: 1, locked: false },
      { candidateToken: 'candidate-2', layerName: 'Hero', layerType: 'raster', reviewPath: 'Root / Group', ordinal: 2, locked: true },
      { candidateToken: 'candidate-3', layerName: 'Caption', layerType: 'text', reviewPath: 'Root', ordinal: 1, locked: false, unavailableReason: 'Does not accept raster changes' },
    ],
  }, {
    roleKey: 'caption-layer',
    label: 'Caption Layer',
    accepts: ['text'],
    candidates: [{ candidateToken: 'candidate-4', layerName: 'Caption', layerType: 'text', reviewPath: 'Root', ordinal: 1, locked: false }],
  }],
  selections: { 'hero-layer': 'candidate-1' },
  onSelect: () => undefined,
  onConfirm: () => undefined,
  onChangeBindings: () => undefined,
};

describe('ProcedureRoleBindingsV2', () => {
  it('renders the explicit, accessible reviewer binding fieldset', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, props));
    expect(html).toContain('<fieldset');
    expect(html).toContain('<legend class="font-medium text-primary">Bind Layer Roles</legend>');
    expect(html).toContain('Choose each layer yourself. Layer names are shown only for review and are never matched automatically.');
    expect(html).toContain('Layer for “Hero Layer” role');
    expect(html).toContain('Choose a layer');
    expect(html).toContain('Hero — Raster; Root; candidate 1; Available');
    expect(html).toContain('Hero — Raster; Root / Group; candidate 2; Locked');
    expect(html).toContain('Caption — Text; Root; candidate 1; Incompatible with this role');
    expect(html).toContain('Selected layer: Hero — Raster; Root; candidate 1; Available');
    expect(html).toContain('1 of 2 roles bound. Choose a layer for every role before confirming.');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('min-h-11');
  });

  it('uses opaque candidate tokens as the only option values and omits editor identities', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, props));
    expect(html).toContain('value="candidate-1"');
    expect(html).toContain('value="candidate-4"');
    expect(html).not.toMatch(/layerId|handle|digest|bindingDigest|documentId|projectId/i);
    expect(html).not.toContain('hero-layer');
    expect(html).not.toContain('caption-layer');
    expect(html).not.toMatch(/layerId|handle|digest|bindingDigest|documentId|projectId/i);
  });

  it('renders stale status persistently, keeps layer choices operable, and offers recovery whether or not bindings were confirmed', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      confirmed: true,
      stale: true,
      selections: { 'hero-layer': 'candidate-1', 'caption-layer': 'candidate-4' },
    }));
    expect(html).toContain('2 of 2 roles bound. Bindings are stale. Choose each layer again before confirming.');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('Rebind Layer Roles');
    expect(html).not.toMatch(/<select[^>]*\sdisabled(?:=|\s|>)/);
    expect(html).not.toContain('Confirm Role Bindings</button>');

    const unconfirmed = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      stale: true,
      confirmed: false,
    }));
    expect(unconfirmed).toContain('Rebind Layer Roles');
    expect(unconfirmed).not.toMatch(/<select[^>]*\sdisabled(?:=|\s|>)/);
    expect(unconfirmed).not.toContain('Confirm Role Bindings</button>');
  });

  it('leaves a live review checkpoint under parent control and prevents rebinding from clearing it', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      confirmed: true,
      liveReviewCheckpoint: true,
      selections: { 'hero-layer': 'candidate-1', 'caption-layer': 'candidate-4' },
    }));
    expect(html).toContain('A live review checkpoint must be completed or stopped before changing role bindings.');
    expect(html).toMatch(/<button aria-describedby="procedure-role-binding-:R\d+:-checkpoint-lock"[^>]*disabled[^>]*>Change Role Bindings<\/button>/);
    expect(html).toMatch(/<select[^>]*\sdisabled(?:=|\s|>)/);
  });

  it.each([
    ['missing', { 'hero-layer': 'candidate-1' }, 'Choose a layer for every role before confirming.'],
    ['unknown', { 'hero-layer': 'candidate-99', 'caption-layer': 'candidate-4' }, 'A selected layer is no longer a reviewed candidate. Choose it again before confirming.'],
    ['duplicate', { 'hero-layer': 'candidate-1', 'caption-layer': 'candidate-1' }, 'Each role must use a different layer before confirming.'],
    ['locked', { 'hero-layer': 'candidate-2', 'caption-layer': 'candidate-4' }, 'A selected layer is locked. Choose an unlocked layer before confirming.'],
    ['unavailable', { 'hero-layer': 'candidate-3', 'caption-layer': 'candidate-4' }, 'A selected layer is unavailable. Choose another layer before confirming.'],
    ['incompatible', { 'hero-layer': 'candidate-4', 'caption-layer': 'candidate-4' }, 'A selected layer is incompatible with its role. Choose a compatible layer before confirming.'],
  ] as const)('keeps confirmation disabled for a %s selection', (kind, selections, reason) => {
    const roles: readonly ProcedureRoleBindingRoleV2[] = kind === 'duplicate'
      ? [{ ...props.roles[0] }, { ...props.roles[1], accepts: ['text', 'raster'] as const, candidates: [...props.roles[1].candidates, props.roles[0].candidates[0]] }]
      : kind === 'incompatible'
        ? [{ ...props.roles[0], candidates: [...props.roles[0].candidates, props.roles[1].candidates[0]] }, { ...props.roles[1] }]
        : props.roles;
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, { ...props, roles, selections }));
    expect(html).toContain(reason);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Confirm Role Bindings<\/button>/);
  });

  it('filters malformed candidate values and keeps the callback boundary symbolic and opaque', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      roles: [{
        ...props.roles[0],
        candidates: [
          ...props.roles[0].candidates,
          { candidateToken: 'layer-42', layerName: 'Unsafe', layerType: 'raster', reviewPath: 'Root', ordinal: 42, locked: false },
          { candidateToken: 'candidate-257', layerName: 'Over cap', layerType: 'raster', reviewPath: 'Root', ordinal: 257, locked: false },
        ],
      }],
      selections: { 'hero-layer': 'candidate-1' },
    }));
    expect(html).toContain('value="candidate-1"');
    expect(html).not.toContain('value="layer-42"');
    expect(html).not.toContain('value="candidate-257"');
    // The DOM exposes only labels and opaque candidate-N values. It never
    // serializes the role callback argument or editor authority.
    expect(html).not.toMatch(/onSelect|roleKey|layerId|handle|digest|bindingDigest|documentId|projectId/i);
  });

  it('uses generated, instance-safe label and description identifiers plus an accessible action contrast pairing', () => {
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, props));
    expect(html).toMatch(/id="procedure-role-binding-:R\d+:-select-1"/);
    expect(html).toMatch(/aria-describedby="procedure-role-binding-:R\d+:-description-1"/);
    expect(html).toContain('bg-accent-muted');
    expect(html).toContain('text-primary');
    expect(html).toContain('hover:bg-active');
  });

  it('keeps an import or rebind focus request pending until an unresolved select accepted focus', () => {
    // The focused browser probe needs a mounted DOM, which this server-render
    // suite intentionally does not install. Assert the leaf's safety order:
    // pending requests survive missing/disabled refs and are consumed only
    // after the browser reports that focus reached that exact element.
    const source = readFileSync(new URL('./ProcedureRoleBindingsV2.tsx', import.meta.url), 'utf8');
    const missingControl = source.indexOf('if (!select || select.disabled) return;');
    const focusAccepted = source.indexOf('if (select.ownerDocument.activeElement !== select) return;');
    const consumeImport = source.indexOf('focusedImportSignal.current = initialImportSignal;');
    expect(missingControl).toBeGreaterThan(-1);
    expect(focusAccepted).toBeGreaterThan(missingControl);
    expect(consumeImport).toBeGreaterThan(focusAccepted);
    expect(source).toContain('rebindFocusPending.current = true;');
    expect(source).toContain('onClick={handleChangeBindings}');
  });

  it('renders exact approval copy despite poisoned caller arrays and an inherited numeric setter', () => {
    const candidates = [{ candidateToken: 'candidate-1', layerName: 'Hero', layerType: 'raster' as const, reviewPath: 'Root', ordinal: 1, locked: false }, { candidateToken: 'candidate-2', layerName: 'Caption', layerType: 'text' as const, reviewPath: 'Root', ordinal: 2, locked: false }];
    const accepts = ['raster'] as ('raster' | 'text' | 'group' | 'adjustment')[];
    const roles = [{ roleKey: 'hero-layer', label: 'Hero Layer', accepts, candidates }];
    let hookCalls = 0, setterCalls = 0;
    const methods = ['map', 'filter', 'find', 'every', 'includes', 'reduce'] as const;
    const restore: Array<readonly [object, string, PropertyDescriptor | undefined]> = [];
    const poison = (target: object, key: string) => {
      restore.push([target, key, Object.getOwnPropertyDescriptor(target, key)]);
      Object.defineProperty(target, key, { configurable: true, value: () => { hookCalls += 1; throw new Error(`poisoned ${key}`); } });
    };
    for (const target of [roles, accepts, candidates]) for (const method of methods) poison(target, method);
    try {
      const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
        ...props,
        roles,
        selections: { 'hero-layer': 'candidate-1' },
      }));
      expect(html).toContain('Hero — Raster; Root; candidate 1; Available');
      expect(html).toContain('Caption — Text; Root; candidate 2; Incompatible with this role');
      expect(html).toContain('Selected layer: Hero — Raster; Root; candidate 1; Available');
      expect(html).toMatch(/<button[^>]*type="button">Confirm Role Bindings<\/button>/);
      expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm Role Bindings<\/button>/);
      expect(hookCalls).toBe(0);
    } finally {
      for (let index = restore.length - 1; index >= 0; index -= 1) {
        const [target, key, descriptor] = restore[index]!;
        if (descriptor) Object.defineProperty(target, key, descriptor);
        else Reflect.deleteProperty(target, key);
      }
    }
    const priorZero = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    Object.defineProperty(Array.prototype, '0', { configurable: true, set: () => { setterCalls += 1; } });
    try {
      const copied = copyProcedureRoleBindingValuesV2(['reviewed']);
      expect(copied[0]).toBe('reviewed');
      expect(setterCalls).toBe(0);
    } finally {
      if (priorZero) Object.defineProperty(Array.prototype, '0', priorZero);
      else Reflect.deleteProperty(Array.prototype, '0');
    }
  });

  it('renders wrapping selected-layer summaries for long, duplicate names outside native option clipping', () => {
    const longName = 'Product launch photo with a deliberately very long descriptive layer name that remains reviewable at narrow width';
    const roles: readonly ProcedureRoleBindingRoleV2[] = [{
      roleKey: 'primary-image',
      label: 'Primary Image',
      accepts: ['raster'],
      candidates: [
        { candidateToken: 'candidate-1', layerName: longName, layerType: 'raster', reviewPath: 'Root / Campaign / Hero', ordinal: 1, locked: false },
        { candidateToken: 'candidate-2', layerName: longName, layerType: 'raster', reviewPath: 'Root / Campaign / Alternate', ordinal: 2, locked: false },
      ],
    }, {
      roleKey: 'alternate-image',
      label: 'Alternate Image',
      accepts: ['raster'],
      candidates: [{ candidateToken: 'candidate-2', layerName: longName, layerType: 'raster', reviewPath: 'Root / Campaign / Alternate', ordinal: 2, locked: false }],
    }];
    const html = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      roles,
      selections: { 'primary-image': 'candidate-1', 'alternate-image': 'candidate-2' },
    }));
    expect(html).toContain(`Selected layer: ${longName} — Raster; Root / Campaign / Hero; candidate 1; Available`);
    expect(html).toContain(`Selected layer: ${longName} — Raster; Root / Campaign / Alternate; candidate 2; Available`);
    expect(html).toContain('min-w-0');
    expect(html).toContain('[overflow-wrap:anywhere]');
    expect(html).not.toMatch(/layerId|handle|digest|bindingDigest|documentId|projectId/i);
  });

  it('associates explicit zero-candidate and no-compatible-candidate reasons with the select', () => {
    const noCandidates = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      roles: [{ roleKey: 'empty-layer', label: 'Empty Layer', accepts: ['raster'], candidates: [] }],
      selections: {},
    }));
    expect(noCandidates).toContain('Open or create a document before binding layer roles.');
    expect(noCandidates).toMatch(/aria-describedby="procedure-role-binding-:R\d+:-description-1 procedure-role-binding-:R\d+:-availability-1"/);
    expect(noCandidates).toMatch(/<select[^>]*\sdisabled(?:=|\s|>)/);

    const noCompatible = renderToStaticMarkup(createElement(ProcedureRoleBindingsV2, {
      ...props,
      roles: [{
        roleKey: 'raster-layer',
        label: 'Raster Layer',
        accepts: ['raster'],
        candidates: [{ candidateToken: 'candidate-1', layerName: 'Words', layerType: 'text', reviewPath: 'Root', ordinal: 1, locked: false }],
      }],
      selections: {},
    }));
    expect(noCompatible).toContain('No compatible reviewed layer candidates are available for this role.');
    expect(noCompatible).toContain('Words — Text; Root; candidate 1; Incompatible with this role');
    expect(noCompatible).toMatch(/<option disabled="" value="candidate-1">/);
  });
});
