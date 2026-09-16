import { describe, expect, it } from 'vitest';

import {
  formatClosurePorts,
  measureClosurePorts,
  parseSeamArguments,
} from './measure-closure-ports';

/**
 * One fixture component carrying each of the four corrections the SHAPE2
 * lanes had to make to the scratch script, plus the owned-ref subtraction.
 * Line numbers are 1-based and the seam is lines 17–24.
 */
const FIXTURE = [
  'function Widget() {',                                                //  1
  '  const compositorRef = useRef(null);',                              //  2
  '  const [busy, setBusy] = useState(false);',                         //  3
  '  const summary = useSummary();',                                    //  4
  '  const showToast = useToast();',                                    //  5
  '  const flushPreview = usePreviewFlush();',                          //  6
  '  const busyLabel = useBusyLabel();',                                //  7
  '',                                                                   //  8
  '  // deferHeavyWork is named in this comment and nowhere else.',     //  9
  '',                                                                   // 10
  '  const previewDocument = usePreview();',                            // 11
  '  useEffect(() => {',                                                // 12
  '    compositorRef.current = null;',                                  // 13
  '    setBusy(summary.pending);',                                      // 14
  '  }, [summary]);',                                                   // 15
  '',                                                                   // 16
  '  const runSeam = useCallback(() => {',                              // 17
  '    const previewDocument = makeLocalPreview();',                    // 18
  "    const label = 'compositorRef and showToast in a string';",       // 19
  '    compositorRef.current?.flush();',                                // 20
  "    setBusy(summary.busyLabel !== '');",                             // 21
  '    flushPreview();',                                                // 22
  '    return previewDocument + label;',                                // 23
  '  }, []);',                                                          // 24
  '',                                                                   // 25
  '  return <button onClick={runSeam}>{previewDocument}{showToast}{busyLabel}</button>;',// 26
  '}',                                                                  // 27
].join('\n');

const measure = (): ReturnType<typeof measureClosurePorts> =>
  measureClosurePorts(FIXTURE, 'src/ui/Widget.tsx', { end: 26, start: 2 }, [
    { end: 24, name: 'seam', start: 17 },
  ]);

describe('closure ports measurement', () => {
  it('counts the object of a property access, not the property', () => {
    const [seam] = measure().seams;

    // `summary.busyLabel` is one read of `summary`. SHAPE2's scratch script
    // scored `busyLabel`, which made the CanvasView merge family look like it
    // read a value it never touches — and `busyLabel` is a real closure
    // binding here, so scoring the property name would make it a port.
    expect(seam?.ports).toContain('summary');
    expect(seam?.ports).not.toContain('busyLabel');
    expect(seam?.owned).not.toContain('busyLabel');
  });

  it('ignores a name that appears only in a comment or a string literal', () => {
    const [seam] = measure().seams;

    expect(seam?.ports).not.toContain('deferHeavyWork');
    expect(seam?.owned).not.toContain('deferHeavyWork');
    expect(seam?.owned).not.toContain('showToast');
    // `showToast` is a real closure binding named inside a string in the seam
    // and read only by the JSX, so the seam does not carry it.
    expect(seam?.ports).not.toContain('showToast');
  });

  it('honours a local declaration that shadows a closure binding', () => {
    const [seam] = measure().seams;

    // `const previewDocument` inside the seam is the seam's own, at any
    // indent, even though the component declares the same name above. It is
    // neither a port nor something the seam takes with it.
    expect(seam?.ports).not.toContain('previewDocument');
    expect(seam?.owned).not.toContain('previewDocument');
  });

  it('subtracts a binding only the seam reads and reports refs and setters apart', () => {
    const [seam] = measure().seams;

    expect(seam?.owned).toEqual(['flushPreview']);
    expect(seam?.ports).toEqual(['compositorRef', 'setBusy', 'summary']);
    expect(seam?.refs).toEqual(['compositorRef']);
    expect(seam?.setters).toEqual(['setBusy']);
    expect(seam?.values).toEqual(['summary']);
    expect(seam?.identifiersRead).toBe(4);
    expect(seam?.residual).toBe(3);
  });

  it('prints one row per seam and names the ports below it', () => {
    const report = formatClosurePorts(measure());

    expect(report).toContain('SEAM                      READ  REFS  SETTERS  OWNED  RESIDUAL');
    expect(report).toContain('seam ports (3): compositorRef, setBusy, summary');
    expect(report).toContain('seam owned: flushPreview');
  });

  it('parses the CLI form and refuses an incomplete one', () => {
    expect(parseSeamArguments(['src/A.tsx', '10', '900', 'merges=100-200', '--json'])).toEqual({
      closure: { end: 900, start: 10 },
      file: 'src/A.tsx',
      json: true,
      seams: [{ end: 200, name: 'merges', start: 100 }],
    });
    expect(() => parseSeamArguments(['src/A.tsx', '10', '900'])).toThrow(/usage/u);
    expect(() => parseSeamArguments(['src/A.tsx', '10', '900', 'merges'])).toThrow(/name=lo-hi/u);
  });
});
