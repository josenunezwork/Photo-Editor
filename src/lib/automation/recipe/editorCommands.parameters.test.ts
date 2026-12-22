import { describe, expect, it, vi } from 'vitest';

import { COLOR_RANGE_CRITERION_OPTIONS, COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';

import {
  EDITOR_COMMAND_REFUSAL_CODES_V1,
  editorCommandAutomationMeta,
  type EditorCommandParamSpec,
  type EditorCommandSource,
  isEditorCommandParameters,
  parseEditorCommandParameters,
} from './editorCommands';
import {
  EDITOR_COMMAND_PARAMETERS_V1,
  editorCommandDescriptor,
  EditorCommandRefusalError,
  executePreparedEditorCommand,
  prepareEditorCommandExecution,
} from './editorCommandExecution';

/**
 * IMP18-E: structured parameters let a dialog command be *completed* by an
 * automation caller instead of merely opened. Two properties matter more than
 * any individual case here:
 *
 *  1. a command that declares no schema behaves byte-for-byte as it did before,
 *     including being invoked with zero arguments; and
 *  2. parameters satisfy the *input* gate and never the confirmation gate.
 */

const COLOR_RANGE_ID = 'editor.select.color-range';

const VALID_COLOR_RANGE = {
  antialias: true,
  color: '#3a7fd5',
  criterion: 'composite',
  feather: 0,
  mode: 'replace',
  threshold: 32,
};

function colorRangeSource(overrides: Partial<EditorCommandSource> = {}): EditorCommandSource {
  return {
    automation: editorCommandAutomationMeta('Select', 'Color Range…', {
      id: COLOR_RANGE_ID,
      requiresInput: true,
    }),
    enabled: true,
    group: 'Select',
    id: 'menu:Select:color-range',
    run: vi.fn(),
    title: 'Color Range…',
    ...overrides,
  };
}

function undeclaredDialogSource(overrides: Partial<EditorCommandSource> = {}): EditorCommandSource {
  return {
    automation: editorCommandAutomationMeta('Image', 'Canvas Size…', { requiresInput: true }),
    enabled: true,
    group: 'Image',
    id: 'menu:Image:canvas-size',
    run: vi.fn(),
    title: 'Canvas Size…',
    ...overrides,
  };
}

describe('editor command parameters — undeclared commands are unchanged', () => {
  it('exposes no parameters schema and still forces allowUi', () => {
    const source = undeclaredDialogSource();
    const descriptor = editorCommandDescriptor(source);

    expect(descriptor.parameters).toBeUndefined();
    expect(descriptor.requiresInput).toBe(true);

    const prepared = prepareEditorCommandExecution([source], { id: descriptor.id });

    expect(prepared.command).toBeNull();
    expect(prepared.parameters).toBeNull();
    expect(prepared.refusals).toEqual(['input-required']);
  });

  it('invokes run with zero arguments when it is allowed to open its dialog', async () => {
    const run = vi.fn();
    const source = undeclaredDialogSource({ run });
    const prepared = prepareEditorCommandExecution([source], {
      allowUi: true,
      id: editorCommandDescriptor(source).id,
    });

    expect(prepared.parameters).toBeNull();
    await executePreparedEditorCommand(prepared);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]).toEqual([]);
  });

  it('refuses parameters sent to a command that declares none', () => {
    const source = undeclaredDialogSource();
    const prepared = prepareEditorCommandExecution([source], {
      id: editorCommandDescriptor(source).id,
      parameters: { width: 100 },
    });

    expect(prepared.command).toBeNull();
    expect(prepared.refusals).toContain('params-not-declared');
  });
});

describe('editor command parameters — a declared command completes without UI', () => {
  it('publishes the declared schema on the descriptor', () => {
    const descriptor = editorCommandDescriptor(colorRangeSource());

    expect(descriptor.id).toBe(COLOR_RANGE_ID);
    expect(descriptor.parameters?.map((spec) => spec.name)).toEqual([
      'antialias', 'color', 'criterion', 'feather', 'mode', 'threshold',
    ]);
  });

  it('accepts a valid record with no allowUi and passes it to run', async () => {
    const run = vi.fn((_parameters?: unknown) => ({ sideEffect: 'document', documentRevisionBefore: 1, documentRevisionAfter: 2 }));
    const source = colorRangeSource({ run });
    const prepared = prepareEditorCommandExecution([source], {
      id: COLOR_RANGE_ID,
      parameters: { ...VALID_COLOR_RANGE },
    });

    expect(prepared.errors).toEqual([]);
    expect(prepared.refusals).toEqual([]);
    expect(prepared.parameters).toEqual(VALID_COLOR_RANGE);
    expect(Object.isFrozen(prepared.parameters)).toBe(true);

    await executePreparedEditorCommand(prepared);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toEqual(VALID_COLOR_RANGE);
  });

  it('still opens the dialog when no parameters are supplied', () => {
    const prepared = prepareEditorCommandExecution([colorRangeSource()], {
      allowUi: true,
      id: COLOR_RANGE_ID,
    });

    expect(prepared.parameters).toBeNull();
    expect(prepared.errors).toEqual([]);
  });

  it.each([undefined, false, {}, { status: 'applied' }, { sideEffect: 'document', documentRevisionBefore: 2, documentRevisionAfter: 1 }])('refuses an unwitnessed parameterized result: %j', async (result) => {
    const prepared = prepareEditorCommandExecution([colorRangeSource({ run: () => result })], { id: COLOR_RANGE_ID, parameters: VALID_COLOR_RANGE });
    await expect(executePreparedEditorCommand(prepared)).rejects.toMatchObject({ code: 'run-result-unverified' });
  });

  it('keeps confirmation a separate gate from input', () => {
    const source = colorRangeSource({
      automation: editorCommandAutomationMeta('Select', 'Color Range…', {
        id: COLOR_RANGE_ID,
        requiresInput: true,
        sideEffect: 'destructive',
      }),
    });
    const withParameters = prepareEditorCommandExecution([source], {
      id: COLOR_RANGE_ID,
      parameters: { ...VALID_COLOR_RANGE },
    });

    expect(withParameters.command).toBeNull();
    expect(withParameters.refusals).toEqual(['confirmation-required']);

    const confirmed = prepareEditorCommandExecution([source], {
      confirmed: true,
      id: COLOR_RANGE_ID,
      parameters: { ...VALID_COLOR_RANGE },
    });

    expect(confirmed.refusals).toEqual([]);
    expect(confirmed.parameters).not.toBeNull();
  });

  it('never returns parameters alongside another refusal', () => {
    const source = colorRangeSource({ disabledReason: 'Open a document first', enabled: false });
    const prepared = prepareEditorCommandExecution([source], {
      id: COLOR_RANGE_ID,
      parameters: { ...VALID_COLOR_RANGE },
    });

    expect(prepared.refusals).toEqual(['command-disabled']);
    expect(prepared.parameters).toBeNull();
  });
});

describe('parseEditorCommandParameters — every refusal is coded and nothing is repaired', () => {
  const specs = EDITOR_COMMAND_PARAMETERS_V1[COLOR_RANGE_ID] as readonly EditorCommandParamSpec[];

  it('refuses a non-object, an array, and null', () => {
    for (const input of [undefined, null, 3, 'x', [1, 2], new Map()]) {
      expect(parseEditorCommandParameters(specs, input)).toEqual({ code: 'params-not-an-object', ok: false });
    }
  });

  it('refuses an unknown key', () => {
    expect(parseEditorCommandParameters(specs, { ...VALID_COLOR_RANGE, tolerance: 5 }))
      .toEqual({ code: 'params-unknown-key', ok: false });
  });

  it('refuses a missing declared key rather than defaulting it', () => {
    const { threshold: _threshold, ...partial } = VALID_COLOR_RANGE;

    expect(parseEditorCommandParameters(specs, partial)).toEqual({ code: 'params-missing', ok: false });
  });

  it('refuses a wrong-typed, non-canonical, or off-list value', () => {
    const invalid = [
      { ...VALID_COLOR_RANGE, antialias: 'true' },
      { ...VALID_COLOR_RANGE, color: '#ABC' },
      { ...VALID_COLOR_RANGE, color: '#3A7FD5' },
      { ...VALID_COLOR_RANGE, criterion: 'luminance' },
      { ...VALID_COLOR_RANGE, mode: 'difference' },
      { ...VALID_COLOR_RANGE, threshold: 32.5 },
      { ...VALID_COLOR_RANGE, threshold: Number.NaN },
    ];

    for (const input of invalid) {
      expect(parseEditorCommandParameters(specs, input)).toEqual({ code: 'params-invalid', ok: false });
    }
  });

  it('refuses an out-of-range number instead of clamping it', () => {
    for (const input of [
      { ...VALID_COLOR_RANGE, threshold: 256 },
      { ...VALID_COLOR_RANGE, threshold: -1 },
      { ...VALID_COLOR_RANGE, feather: 257 },
    ]) {
      expect(parseEditorCommandParameters(specs, input)).toEqual({ code: 'params-out-of-bounds', ok: false });
    }
  });

  it('accepts the exact declared bounds', () => {
    const edges = { ...VALID_COLOR_RANGE, feather: 256, threshold: 255 };

    expect(parseEditorCommandParameters(specs, edges)).toEqual({ ok: true, value: edges });
  });

  it('refuses a getter-bearing or prototype-polluted record', () => {
    const withGetter: Record<string, unknown> = { ...VALID_COLOR_RANGE };
    Object.defineProperty(withGetter, 'threshold', { enumerable: true, get: () => 32 });

    expect(parseEditorCommandParameters(specs, withGetter)).toEqual({ code: 'params-not-an-object', ok: false });

    const inherited = Object.create({ ...VALID_COLOR_RANGE }) as Record<string, unknown>;

    expect(parseEditorCommandParameters(specs, inherited)).toEqual({ code: 'params-not-an-object', ok: false });

    const symbolBearing: Record<string, unknown> = { ...VALID_COLOR_RANGE };
    symbolBearing[Symbol('extra') as unknown as string] = 1;

    expect(parseEditorCommandParameters(specs, symbolBearing)).toEqual({ code: 'params-not-an-object', ok: false });
  });
});

/**
 * Review fix: a parameter-completed run can still fail on editor state the
 * parameters could not describe — no document, no renderer, an empty match. Those
 * used to arrive as a bare `Error` carrying an English sentence, indistinguishable
 * from an internal crash, which is exactly what the coded-refusal contract exists
 * to remove.
 */
describe('run-time refusals carry a code from the closed union', () => {
  async function refusalFrom(run: EditorCommandSource['run']): Promise<unknown> {
    const prepared = prepareEditorCommandExecution([colorRangeSource({ run })], {
      id: COLOR_RANGE_ID,
      parameters: { ...VALID_COLOR_RANGE },
    });

    expect(prepared.refusals).toEqual([]);

    return executePreparedEditorCommand(prepared).then(() => null, (error: unknown) => error);
  }

  it('codes each no-op the participant names', async () => {
    for (const [code, reason] of [
      ['run-document-missing', 'Color Range needs an open document.'],
      ['run-canvas-unavailable', 'Color Range needs a rendered document to sample.'],
      ['run-empty-result', 'Color Range matched no pixels at that reference color and tolerance.'],
    ] as const) {
      const error = await refusalFrom(() => ({ code, reason, status: 'no-op' }));

      expect(error).toBeInstanceOf(EditorCommandRefusalError);
      expect((error as EditorCommandRefusalError).code).toBe(code);
      expect(EDITOR_COMMAND_REFUSAL_CODES_V1).toContain((error as EditorCommandRefusalError).code);
      expect((error as Error).message).toContain(reason);
    }
  });

  it('collapses an unnamed or unrecognized cause to run-no-op rather than guessing', async () => {
    for (const result of [
      { reason: 'Something went sideways.', status: 'no-op' },
      { code: 'params-invented', reason: 'Something went sideways.', status: 'no-op' },
      { code: 7, reason: 'Something went sideways.', status: 'no-op' },
    ]) {
      const error = await refusalFrom(() => result);

      expect((error as EditorCommandRefusalError).code).toBe('run-no-op');
    }
  });

  it('codes an unchanged document even when the participant reports nothing', async () => {
    const error = await refusalFrom(() => ({
      documentRevisionAfter: 4,
      documentRevisionBefore: 4,
      sideEffect: 'document',
    }));

    expect((error as EditorCommandRefusalError).code).toBe('run-empty-result');
  });

  it('carries the prepare-time code on the throw as well', async () => {
    const prepared = prepareEditorCommandExecution([colorRangeSource()], { id: COLOR_RANGE_ID });
    const error = await executePreparedEditorCommand(prepared).then(() => null, (thrown: unknown) => thrown);

    expect((error as EditorCommandRefusalError).code).toBe('input-required');
  });
});

describe('isEditorCommandParameters — a DOM event is not a parameter record', () => {
  it('is true only for a minted record', () => {
    const parsed = parseEditorCommandParameters(
      EDITOR_COMMAND_PARAMETERS_V1[COLOR_RANGE_ID] as readonly EditorCommandParamSpec[],
      { ...VALID_COLOR_RANGE },
    );

    expect(parsed.ok).toBe(true);
    expect(isEditorCommandParameters(parsed.ok ? parsed.value : null)).toBe(true);
  });

  it('is false for an Event, a plain object literal, and a frozen literal', () => {
    expect(isEditorCommandParameters(new Event('select'))).toBe(false);
    expect(isEditorCommandParameters({ ...VALID_COLOR_RANGE })).toBe(false);
    expect(isEditorCommandParameters(Object.freeze({ ...VALID_COLOR_RANGE }))).toBe(false);
    expect(isEditorCommandParameters(undefined)).toBe(false);
  });
});

describe('the declared-parameters table stays closed', () => {
  /**
   * This assertion is a gate, not a fact. Every id in this table is a command a caller may complete
   * WITHOUT its dialog and without a human, so growing the set is an authority decision and has to
   * be made deliberately rather than noticed later.
   *
   * It grew once, in IMP32, from 1 to 22. Colour Range was the original entry. The other 21 are the
   * parameterised photo actions, and they are here to PRESERVE an existing capability rather than
   * grant a new one: those commands could always be run headlessly, and giving them a parameter
   * dialog made them `requiresInput`, which without an entry here would have silently started
   * demanding `allowUi` and a human. The authority actually available is unchanged — the same
   * filters, on the same layer, through the same verified whole-layer transaction — and the values
   * are bounded by the same descriptors the dialog renders, refused rather than clamped.
   *
   * Note what is still NOT here: the `apply-photo-action` recipe step schema is untouched, so a
   * provider-authored plan still cannot carry parameters. That remains an ADR-sized change.
   */
  it('declares Color Range, the 21 parameterised photo actions and three mask commands, and nothing else', () => {
    const ids = Object.keys(EDITOR_COMMAND_PARAMETERS_V1);
    expect(ids).toContain(COLOR_RANGE_ID);
    // Three bounded layer-mask commands (feather, density, copy to a named layer) joined the table
    // when mask gestures became commands (ADR 0144). Each is one reversible History command.
    const maskIds = ['editor.layer.mask-copy-to-layer', 'editor.layer.mask-density', 'editor.layer.mask-feather'];
    expect(ids).toHaveLength(25);
    expect(ids.filter((id) => id.startsWith('editor.layer.')).sort()).toEqual(maskIds);
    // Every other non-Color-Range entry is an Image-menu photo action; nothing else has been slipped in.
    for (const id of ids.filter((candidate) => candidate !== COLOR_RANGE_ID && !maskIds.includes(candidate))) {
      expect(id.startsWith('editor.image.'), `${id} is an Image command`).toBe(true);
    }
    expect(Object.isFrozen(EDITOR_COMMAND_PARAMETERS_V1)).toBe(true);
  });

  /**
   * Review fix: the criterion and mode enums used to be hand-copied literals,
   * so the automation surface and the dialog could drift in either direction
   * without a compile error or a red test. They are now read from the dialog's
   * own option lists; this is the assertion that keeps them read from there.
   */
  it('derives the Color Range enums from the dialog option lists', () => {
    const specs = EDITOR_COMMAND_PARAMETERS_V1[COLOR_RANGE_ID] as readonly EditorCommandParamSpec[];
    const enumOptions = (name: string) => {
      const spec = specs.find((candidate) => candidate.name === name);

      return spec?.kind === 'enum' ? spec.options : null;
    };

    expect(enumOptions('criterion')).toEqual(COLOR_RANGE_CRITERION_OPTIONS.map((option) => option.value));
    expect(enumOptions('mode')).toEqual(COLOR_RANGE_MODE_OPTIONS.map((option) => option.value));
  });

  it('admits only scalar kinds, with explicit bounds on every number', () => {
    for (const specs of Object.values(EDITOR_COMMAND_PARAMETERS_V1)) {
      for (const spec of specs) {
        expect(['boolean', 'color', 'enum', 'number']).toContain(spec.kind);

        if (spec.kind === 'number') {
          expect(Number.isFinite(spec.min)).toBe(true);
          expect(Number.isFinite(spec.max)).toBe(true);
          expect(spec.max).toBeGreaterThan(spec.min);
        }
        if (spec.kind === 'enum') {
          expect(spec.options.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
