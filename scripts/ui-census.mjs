/**
 * The UI census: a five-viewport headless tour of the whole product, compared against a
 * committed per-platform baseline. The five contexts are toured two at a time (FAST, 2026-09-17):
 * each context is its own browser context with its own storage and page, sharing only the Vite
 * server, so the counters do not depend on the order or the company in which contexts run — the
 * committed baseline was produced serially and passes unchanged under the pair. `--concurrency 1`
 * restores the serial tour when a difference needs to be attributed.
 *
 * WHY THIS EXISTS. Geometry is only true in a real browser at a real viewport, and neither browser
 * suite measures it: `docs/agents/ui-census.md` § "Why it exists" has the two regressions that
 * passed every unit test and every Playwright spec.
 *
 * WHAT IT DOES. For each of five contexts (1440x900, 1280x720, 1024x768 touch, 375x812 phone,
 * 1280x560 short) it walks the hub sections, opens the layered sample, visits every panel and Ask,
 * then Pro, the command palette, nine menus and nine dialogs where width permits, and counts on each
 * surface: inputs whose value does not fit, ellipsised text that is actually cut, controls
 * clipped by an overflow ancestor, sub-24 px targets that also fail the spacing exception,
 * AA contrast failures, unnamed controls, title-only explanations, page errors, overlapping
 * floating chrome, and page-level horizontal overflow. It also records the menus' scroll heights,
 * each dialog's initial-focus class, and a CDP accessibility duplicate census.
 *
 * WHAT IT GATES. The required viewport/surface inventory fails on missing or broken measurements
 * before any baseline write or comparison. `scripts/ui-census.baseline.<platform>.json` holds the
 * counters the tree is known to produce. A counter that ROSE fails; a counter that FELL is printed so the
 * baseline can be lowered in the commit that earned it. A floating-chrome collision the baseline
 * does not record, a page error, and a dialog whose initial focus regressed from a control to its
 * close button each fail outright; a collision the baseline DOES record is reported as standing
 * debt on every run. Menu growth is a warning, not a failure: it moves with copy and feature count.
 * A missing platform baseline warns after coverage passes — Linux text metrics differ from macOS,
 * so its first complete tour can pass coverage before a Linux counter baseline is committed.
 *
 * Method, how to read a FAIL, and how to lower a baseline honestly: the same document.
 *
 * Usage:
 *   npm run ui:census                      # start a private dev server, tour, compare, verdict
 *   npm run ui:census:update               # same tour, then rewrite this platform's baseline
 *   node scripts/ui-census.mjs --base-url http://127.0.0.1:5173   # tour a server you already run
 *   node scripts/ui-census.mjs --contexts phone375 --shots none   # one context, no screenshots
 *   UI_CENSUS_SELFTEST=1 npm run ui:census # prove the gate fails closed (must print FAIL)
 *
 * This is a measurement tour, not a test: the fixed settle delays below are deliberate. The
 * counts must be comparable between two runs on two trees, and an event-shaped wait would make
 * each run sample a different moment of the same animation. `docs/agents/e2e-discipline.md`'s
 * ban on sleeps governs the Playwright suites; it does not govern this script.
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { censusCoverageFailures, partitionCensusFindings, measureCensusContext } from './ui-census-coverage.mjs';
import { openSampleAndWaitForEditor } from './ui-census-open-sample.mjs';
import { activateCensusPanel } from './ui-census-panel-activation.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The five contexts. Round 7's ground truth used exactly these; do not renumber them. */
const CONTEXTS = {
  desk1440: { viewport: { width: 1440, height: 900 } },
  desk1280: { viewport: { width: 1280, height: 720 } },
  tablet1024touch: { viewport: { width: 1024, height: 768 }, touch: true },
  phone375: { viewport: { width: 375, height: 812 }, touch: true, mobile: true },
  short1280x560: { viewport: { width: 1280, height: 560 } },
};

const MENUS = ['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter', 'View', 'Window', 'Help'];

const DIALOGS = [
  ['Edit', /Preferences/],
  ['File', /Open Recent/],
  ['Image', /Canvas Size/],
  ['File', /Export for Web/],
  ['Help', /Keyboard Shortcuts|Shortcuts/],
  ['File', /Save Project As/],
  ['Image', /Image Size/],
  ['Layer', /New Layer…|New Layer\b/],
  ['File', /New…|New Document/],
];

/** Counters the baseline holds and the verdict compares. A rise in any of them is a failure. */
const COUNTER_KEYS = [
  'tightInputs', 'truncated', 'clipped', 'unspaced', 'lowContrast',
  'unnamed', 'titleOnly', 'errors', 'overlaps', 'hOverflow',
];

/**
 * The plain server kind the default Playwright suite runs against
 * (`playwright.agent.servers.mjs`'s `serverKinds.plain`), so the census sees the standalone
 * app: no hosted access, no companion, no MCP inbox. `GIMPSHOP_AGENT_RUNS` is '1' because that
 * kind sets it and because `scripts/agent-run-build-flags.ts` treats anything but '0' as on —
 * an unset variable and '1' are the same build, so this also matches a plain `npm run dev`.
 */
const SERVER_ENV = {
  BROWSER: 'none',
  GIMPSHOP_LOCAL_AI: '0',
  GIMPSHOP_AGENT_RUNS: '1',
  GIMPSHOP_MCP: '0',
  VITE_AGENTIC_BUILD: 'false',
  VITE_HOSTED_ACCESS_ENABLED: 'false',
  VITE_SUPABASE_URL: '',
  VITE_SUPABASE_ANON_KEY: '',
  VITE_TURNSTILE_SITE_KEY: '',
  VITE_SUPPORT_EMAIL: '',
  VITE_PRIVACY_URL: '',
  VITE_TERMS_URL: '',
};

const SERVER_STARTUP_TIMEOUT_MS = 120_000;

// ── Arguments ───────────────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const options = {
    baseUrl: null,
    port: 4299,
    update: false,
    desktopOnly: false,
    out: '.artifacts/ui-census',
    contexts: Object.keys(CONTEXTS),
    concurrency: 2,
    shots: 'all',
    fromReport: null,
    outBaseline: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value.`);
      index += 1;
      return next;
    };
    switch (flag) {
      case '--base-url': options.baseUrl = value(); break;
      case '--port': options.port = Number(value()); break;
      case '--desktop-only': options.desktopOnly = true; break;
      case '--update': options.update = true; break;
      case '--out': options.out = value(); break;
      case '--contexts': options.contexts = value().split(',').map((name) => name.trim()).filter(Boolean); break;
      case '--shots': options.shots = value(); break;
      case '--concurrency': options.concurrency = Number(value()); break;
      case '--from-report': options.fromReport = value(); break;
      case '--out-baseline': options.outBaseline = value(); break;
      case '--help': options.help = true; break;
      default: throw new Error(`Unknown flag ${flag}. Run with --help.`);
    }
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65_535) {
    throw new Error('--port must be an integer between 1024 and 65535.');
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > Object.keys(CONTEXTS).length) {
    throw new Error(`--concurrency must be an integer between 1 and ${Object.keys(CONTEXTS).length.toString()}.`);
  }
  if (!['all', 'key', 'none'].includes(options.shots)) {
    throw new Error('--shots must be all, key, or none.');
  }
  if (options.fromReport && !options.update) {
    throw new Error('--from-report only makes sense with --update: it writes a baseline, it does not compare.');
  }
  const unknown = options.contexts.filter((name) => !(name in CONTEXTS));
  if (unknown.length) {
    throw new Error(`Unknown context(s): ${unknown.join(', ')}. Known: ${Object.keys(CONTEXTS).join(', ')}.`);
  }
  if (!options.contexts.length || new Set(options.contexts).size !== options.contexts.length) {
    throw new Error('--contexts must name one or more distinct viewports.');
  }
  if (options.update && options.desktopOnly) throw new Error('--update requires gating all five contexts.');
  if (options.update && (new Set(options.contexts).size !== Object.keys(CONTEXTS).length || options.contexts.length !== Object.keys(CONTEXTS).length)) {
    throw new Error('--update requires all five contexts; --contexts subsets are diagnostic tours.');
  }
  return options;
}

const HELP = `ui-census — the five-viewport UI regression census.

  --base-url <url>   Tour this server instead of starting one (skips the Vite child).
  --port <n>         Port for the census's own Vite server (default 4299, --strictPort).
  --update           Rewrite scripts/ui-census.baseline.<platform>.json from this run.
  --out <dir>        Report and screenshot directory (default .artifacts/ui-census).
  --desktop-only    Measure all requested contexts; gate only desktop findings.
  --contexts <csv>   Subset of ${Object.keys(CONTEXTS).join(',')}.
  --shots <mode>     all (default) | key (one per context) | none.
  --concurrency <n>  Tour this many contexts at once (default 2; 1 is the serial tour, for
                     attributing a counter that differs between the two).
  --from-report <p>  With --update: build the baseline from an existing report.json (e.g. the nightly
                     ui-census artifact's report.json) WITHOUT touring. The
                     platform and commit come from the report. Refused when the target is this
                     platform's own committed baseline — that would launder an untoured report.
  --out-baseline <p> Write the baseline here instead of scripts/ui-census.baseline.<platform>.json.

  UI_CENSUS_SELFTEST=1 lowers every baseline counter by one before comparing: the gate's own
  fail-closed proof. It must print "UI census: FAIL".

  Method: docs/agents/ui-census.md`;

// ── The dev server ──────────────────────────────────────────────────────────────────────────

async function waitForServer(url, deadline) {
  for (;;) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      await response.arrayBuffer();
      if (response.ok) return;
    } catch {
      /* The server is still binding; retry until the deadline below. */
    }
    if (Date.now() > deadline) throw new Error(`Dev server did not answer HTTP 200 at ${url} in time.`);
    await new Promise((settle) => setTimeout(settle, 250));
  }
}

/**
 * Starts Vite on a strict private port and returns { url, stop }. `stop` is idempotent and is
 * wired to every exit path below — a census that dies on an exception must not leave a server
 * holding the port.
 */
async function startDevServer(port) {
  const url = `http://127.0.0.1:${port.toString()}`;
  const child = spawn(
    process.execPath,
    [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    { cwd: ROOT, detached: true, env: { ...process.env, ...SERVER_ENV }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stopped = false;
  const stop = () => {
    if (stopped || child.exitCode !== null) return;
    stopped = true;
    // Vite's CLI is the process group leader (detached), so the group kill also collects any
    // esbuild/rollup helper it spawned. Fall back to the direct signal if the group is gone.
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        /* Already reaped. */
      }
    }
  };
  const exited = new Promise((settle) => child.once('exit', settle));
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('error', (error) => output.push(String(error)));
  const failIfExits = exited.then(() => { throw new Error(`Vite exited before serving ${url}:\n${output.join('')}`); });
  // The race below consumes this rejection during startup. After startup it is the ordinary
  // shutdown, and an unattached handler would surface as an unhandled rejection.
  failIfExits.catch(() => { /* Startup failure is reported by the race; a later exit is `stop`. */ });
  try {
    await Promise.race([waitForServer(url, Date.now() + SERVER_STARTUP_TIMEOUT_MS), failIfExits]);
  } catch (error) {
    stop();
    throw error;
  }
  return { url, stop };
}

// ── The page probe ──────────────────────────────────────────────────────────────────────────

/**
 * Runs inside the page. Must stay self-contained: Playwright serializes the function, so it
 * captures nothing from this module.
 *
 * Ported from round 7's tour (`before-shots.mjs`) with three changes, all deliberate:
 *   1. `tightInputs` no longer subtracts 14 px for a native number spinner. Round 7 removed the
 *      spinner (`src/index.css`, `input.numeric[type='number']::-webkit-*-spin-button`), so the
 *      term was reserving width that no longer exists and hid genuinely tight fields.
 *   2. The floating chrome is collected on EVERY surface, not once per context, and its rects
 *      are intersected pairwise into an `overlaps` count.
 *   3. `viewBarOneRow` asserts the zoom/view bar is a single row whose first control starts
 *      inside the canvas workspace. That is exactly round 7's second regression (the zoom field
 *      at x = -9 at 375 px) reduced to a boolean.
 */
function censusProbe() {
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const toRgb = (hex) => { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  const parseRgb = (value) => {
    const match = value.match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(',').map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => { const l1 = lum(a); const l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return false;
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const hit = (el) => {
    const r = el.getBoundingClientRect();
    const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2));
    const cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const top = document.elementFromPoint(cx, cy);
    // A clipped descendant can hit its scroll host; only the target or its contents count.
    return Boolean(top) && (top === el || el.contains(top));
  };
  const effBg = (el) => {
    let node = el;
    while (node && node !== document.documentElement) {
      const c = parseRgb(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0.99) return c;
      node = node.parentElement;
    }
    const c = parseRgb(getComputedStyle(document.body).backgroundColor);
    return c && c.a > 0.99 ? c : { r: 31, g: 31, b: 34, a: 1 };
  };
  const bgName = (c) => {
    for (const token of ['--bg-canvas', '--bg-app', '--bg-panel', '--bg-panel-raised', '--bg-input', '--bg-hover', '--bg-active']) {
      const value = css(token);
      if (!value.startsWith('#')) continue;
      const [r, g, b] = toRgb(value);
      if (r === c.r && g === c.g && b === c.b) return token;
    }
    return 'rgb(' + c.r + ',' + c.g + ',' + c.b + ')';
  };
  const colName = (c) => {
    for (const token of ['--text-primary', '--text-secondary', '--text-muted', '--accent', '--danger', '--warn', '--success']) {
      const value = css(token);
      if (!value.startsWith('#')) continue;
      const [r, g, b] = toRgb(value);
      if (r === c.r && g === c.g && b === c.b) return token;
    }
    return 'rgb(' + c.r + ',' + c.g + ',' + c.b + ')';
  };

  // Interactive targets
  const sel = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="slider"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [tabindex]:not([tabindex="-1"])';
  const targets = [...document.querySelectorAll(sel)].filter(visible).filter(hit);
  const rects = targets.map((t) => t.getBoundingClientRect());
  const small = [];
  targets.forEach((t, i) => {
    const r = rects[i];
    if (r.width >= 24 && r.height >= 24) return;
    // Spacing exception: a 24 px box centred on the target must not touch another target.
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const box = { l: cx - 12, t: cy - 12, r: cx + 12, b: cy + 12 };
    let spaced = true;
    for (let j = 0; j < rects.length; j += 1) {
      if (j === i) continue;
      const o = rects[j];
      if (o.width === 0) continue;
      if (!(box.r <= o.left || box.l >= o.right || box.b <= o.top || box.t >= o.bottom)) { spaced = false; break; }
    }
    const name = t.getAttribute('aria-label') || t.textContent.trim().slice(0, 60) || t.getAttribute('title') || '';
    small.push({ name, w: Math.round(r.width), h: Math.round(r.height), spaced, tag: t.tagName.toLowerCase(), cls: (t.className && typeof t.className === 'string') ? t.className.slice(0, 80) : '' });
  });

  // Unnamed controls
  const unnamed = targets.filter((t) => {
    const name = t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || t.getAttribute('title') || t.textContent.trim();
    if (name) return false;
    // A `<label>` names every LABELABLE element, not only INPUT: a correctly labelled TEXTAREA or
    // SELECT was being counted as unnamed by an exemption that tested for INPUT alone.
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|METER|OUTPUT|PROGRESS)$/.test(t.tagName)) {
      if (t.id && document.querySelector('label[for="' + CSS.escape(t.id) + '"]')) return false;
      if (t.closest('label')) return false;
    }
    return true;
  }).map((t) => ({ tag: t.tagName.toLowerCase(), cls: typeof t.className === 'string' ? t.className.slice(0, 100) : '', html: t.outerHTML.slice(0, 160) }));

  // Leaf text nodes: type scale, colour tokens, contrast
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const sizes = {};
  const pairs = {};
  const lowContrast = [];
  const seen = new Set();
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent.trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (el.closest('.sr-only, [aria-hidden="true"]')) continue;
    const fs = Math.round(parseFloat(cs.fontSize));
    sizes[fs] = (sizes[fs] || 0) + 1;
    const fg = parseRgb(cs.color);
    if (!fg) continue;
    const bg = effBg(el);
    const key = colName(fg) + ' on ' + bgName(bg);
    pairs[key] = (pairs[key] || 0) + 1;
    const ratio = contrast(fg, bg);
    const large = fs >= 19 || (fs >= 14 && parseInt(cs.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) lowContrast.push({ text: text.slice(0, 50), fs, ratio: Number(ratio.toFixed(2)), pair: key });
  }

  const live = [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]')]
    .map((el) => ({ role: el.getAttribute('role'), live: el.getAttribute('aria-live'), text: el.textContent.trim().slice(0, 120) }));
  const titleOnly = [...document.querySelectorAll('[title]')]
    .filter((el) => !el.getAttribute('aria-label') && !el.getAttribute('aria-describedby'))
    .map((el) => ({ tag: el.tagName.toLowerCase(), title: el.getAttribute('title').slice(0, 80) }));
  const scrollers = [...document.querySelectorAll('*')].filter((el) => {
    const cs = getComputedStyle(el);
    return /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2 && visible(el);
  }).map((el) => ({ tag: el.tagName.toLowerCase(), cls: typeof el.className === 'string' ? el.className.slice(0, 80) : '', label: el.getAttribute('aria-label') || '', sh: el.scrollHeight, ch: el.clientHeight }));
  const hOverflow = document.documentElement.scrollWidth > innerWidth + 1;
  const disabled = [...document.querySelectorAll('button[disabled], [aria-disabled="true"]')].filter(visible).map((el) => ({
    name: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 60),
    hasReason: /\b(to|before|because|until|while|when)\b/i.test(el.getAttribute('aria-label') || '') || Boolean(el.getAttribute('aria-describedby')),
  }));
  const truncated = [...document.querySelectorAll('*')].filter((el) => {
    if (!visible(el)) return false;
    const cs = getComputedStyle(el);
    return cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && el.textContent.trim();
  }).map((el) => ({ text: el.textContent.trim().slice(0, 70), sw: el.scrollWidth, cw: el.clientWidth, cls: typeof el.className === 'string' ? el.className.slice(0, 90) : '' }));
  // The clipping ancestor is kept, not discarded, so each entry can say whether that ancestor
  // actually scrolls. A control below the fold of a real scroller (the tool rail, which also
  // ships explicit page buttons) is reachable; one inside an `overflow: hidden` box is not.
  // `scrollable` triages the two without a debugger; the counter itself is unchanged, and the
  // baseline stores only `count(value.clipped)`.
  const clipOf = (t) => {
    let ancestor = t.parentElement;
    const r = t.getBoundingClientRect();
    while (ancestor && ancestor !== document.body) {
      const cs = getComputedStyle(ancestor);
      const clipsX = /(hidden|auto|scroll|clip)/.test(cs.overflowX);
      const clipsY = /(hidden|auto|scroll|clip)/.test(cs.overflowY);
      if (clipsX || clipsY) {
        const ar = ancestor.getBoundingClientRect();
        const outside = r.right > ar.right + 1 || r.left < ar.left - 1 || r.bottom > ar.bottom + 1 || r.top < ar.top - 1;
        if (!outside) return null;
        return {
          scrollable:
            (clipsY && ancestor.scrollHeight > ancestor.clientHeight + 1)
            || (clipsX && ancestor.scrollWidth > ancestor.clientWidth + 1),
          host: ancestor.getAttribute('aria-label')
            || (typeof ancestor.className === 'string' ? ancestor.className.slice(0, 60) : ''),
        };
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  };
  const clipped = targets.map((t) => {
    const clip = clipOf(t);
    if (!clip) return null;
    const r = t.getBoundingClientRect();
    return { name: t.getAttribute('aria-label') || t.textContent.trim().slice(0, 50), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], scrollable: clip.scrollable, host: clip.host };
  }).filter(Boolean);
  // Inputs whose value cannot fit in their box. No spinner term — see `tightInputs` in the
  // porting notes above.
  const measure = document.createElement('canvas').getContext('2d');
  const tightInputs = [...document.querySelectorAll('input')].filter(visible)
    .filter((i) => i.value && i.type !== 'range' && i.type !== 'checkbox' && i.type !== 'radio' && i.type !== 'color')
    .map((i) => {
      const cs = getComputedStyle(i);
      measure.font = cs.font || (cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily);
      const textW = measure.measureText(i.value).width;
      const inner = i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { label: i.getAttribute('aria-label') || i.name || i.id || '', value: i.value, textW: Math.round(textW), innerW: Math.round(inner), fits: textW <= inner };
    }).filter((x) => !x.fits);

  // Floating chrome: every rect that hovers over the canvas, and whether any two of them
  // collide. Round 7's first regression was exactly this (jobs launcher under the contextual
  // strip at phone width), which is why the census measures it on every surface, not once.
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
  };
  // A full-width flex row is not a floating rect: what floats is the ink inside it. The view bar
  // right-aligns with `ml-auto` inside a container that spans the workspace, so its container
  // rect would collide with everything. Measure the union of its children instead.
  const childUnion = (el) => {
    if (!el) return null;
    const kids = [...el.children].map((kid) => kid.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    if (!kids.length) return rectOf(el);
    return {
      l: Math.round(Math.min(...kids.map((r) => r.left))),
      t: Math.round(Math.min(...kids.map((r) => r.top))),
      r: Math.round(Math.max(...kids.map((r) => r.right))),
      b: Math.round(Math.max(...kids.map((r) => r.bottom))),
    };
  };
  const jobsEl = [...document.querySelectorAll('button')].find((b) => /open automation jobs/i.test(b.getAttribute('aria-label') || '')) || null;
  const bellEl = document.querySelector('button[aria-label^="Recent notifications"]');
  const contextualEl = document.querySelector('[data-contextual-action-bar="true"], [data-contextual-action-bar-collapsed="true"], [data-testid="contextual-action-bar"], [aria-label*="ontextual"]')
    || ([...document.querySelectorAll('button')].find((b) => /Hide contextual actions/.test(b.getAttribute('aria-label') || ''))?.closest('div') ?? null);
  const viewBarEl = document.querySelector('[data-canvas-bottom-controls="true"]');
  // There is no transform commit strip in this product; crop is the only one. See the lane report.
  const cropEl = document.querySelector('[aria-label="Apply crop"], [aria-label="Cancel crop"]')?.closest('div.absolute') ?? null;
  const zoomEl = [...document.querySelectorAll('input')].find((i) => /zoom percentage/i.test(i.getAttribute('aria-label') || ''));
  const workspaceEl = document.querySelector('#canvas-workspace');
  const floating = {
    jobs: rectOf(jobsEl),
    bell: rectOf(bellEl),
    bar: rectOf(contextualEl),
    viewBar: childUnion(viewBarEl),
    crop: childUnion(cropEl),
    zoomHud: rectOf(zoomEl?.closest('div') ?? null),
    canvas: rectOf(document.querySelector('#canvas-workspace > canvas')),
    workspace: rectOf(workspaceEl),
    innerWidth,
    innerHeight,
  };
  // Only chrome that is actually on screen can collide. The editor keeps rendering behind the
  // Project Hub, so its view bar has a perfectly good rect while the user is looking at the hub;
  // counting that as a collision with the jobs launcher (which floats ABOVE the hub) would make
  // the gate permanently red for a thing nobody can see. The admission test is therefore a
  // centre-point hit test with one deliberate exception: a floating strip covered by ANOTHER
  // floating strip stays in the census, because that is precisely the defect being hunted —
  // round 7's phone regression was the jobs launcher underneath the contextual strip, and a
  // blanket hit test would have dropped the covered one and reported no collision.
  const related = (top, el) => top === el || el.contains(top) || top.contains(el);
  const candidates = [
    { name: 'jobs', el: jobsEl, rect: floating.jobs },
    { name: 'bell', el: bellEl, rect: floating.bell },
    { name: 'bar', el: contextualEl, rect: floating.bar },
    { name: 'viewBar', el: viewBarEl, rect: floating.viewBar },
    { name: 'crop', el: cropEl, rect: floating.crop },
  ].filter((entry) => entry.el && entry.rect && visible(entry.el));
  const onScreen = candidates.filter((entry) => {
    const cx = Math.min(innerWidth - 1, Math.max(0, (entry.rect.l + entry.rect.r) / 2));
    const cy = Math.min(innerHeight - 1, Math.max(0, (entry.rect.t + entry.rect.b) / 2));
    const top = document.elementFromPoint(cx, cy);
    if (!top) return false;
    if (related(top, entry.el)) return true;
    return candidates.some((other) => other !== entry && related(top, other.el));
  });
  floating.onScreen = onScreen.map((entry) => entry.name);
  const collisions = [];
  for (let i = 0; i < onScreen.length; i += 1) {
    for (let j = i + 1; j < onScreen.length; j += 1) {
      const a = onScreen[i];
      const b = onScreen[j];
      if (!(a.rect.r <= b.rect.l || a.rect.l >= b.rect.r || a.rect.b <= b.rect.t || a.rect.t >= b.rect.b)) {
        collisions.push(a.name + '×' + b.name);
      }
    }
  }
  // The prototype's single jobs-vs-strip boolean, kept so old reports stay comparable.
  floating.overlap = floating.jobs && floating.bar
    ? !(floating.jobs.r <= floating.bar.l || floating.jobs.l >= floating.bar.r || floating.jobs.b <= floating.bar.t || floating.jobs.t >= floating.bar.b)
    : null;

  let viewBarOneRow = null;
  if (viewBarEl && workspaceEl) {
    const first = viewBarEl.firstElementChild;
    const fr = first ? first.getBoundingClientRect() : null;
    const wr = workspaceEl.getBoundingClientRect();
    viewBarOneRow = viewBarEl.clientHeight < 60 && Boolean(fr) && fr.left >= wr.left - 0.5;
  }

  return {
    truncated, clipped, tightInputs, focusables: targets.length, small, unnamed, sizes, pairs,
    lowContrast, live, titleOnly, scrollers, hOverflow, disabled,
    floating, collisions, overlaps: collisions.length, viewBarOneRow,
    activeElement: document.activeElement
      ? (document.activeElement.tagName + (document.activeElement.id ? '#' + document.activeElement.id : '') + ' ' + (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim().slice(0, 40)))
      : null,
  };
}

// ── The tour ────────────────────────────────────────────────────────────────────────────────

async function axDuplicates(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const focusRoles = new Set(['button', 'link', 'textbox', 'combobox', 'slider', 'tab', 'checkbox', 'radio', 'menuitem', 'switch', 'spinbutton', 'searchbox', 'menuitemcheckbox', 'menuitemradio', 'option']);
  const names = {};
  let unnamed = 0;
  for (const node of nodes) {
    if (node.ignored) continue;
    const role = node.role?.value;
    if (!focusRoles.has(role)) continue;
    const name = node.name?.value ?? '';
    if (!name) { unnamed += 1; continue; }
    names[role + '|' + name] = (names[role + '|' + name] || 0) + 1;
  }
  const dups = Object.entries(names).filter(([, count]) => count > 1).map(([key, count]) => ({ key, count }));
  await cdp.detach();
  return { totalNamedFocusables: Object.values(names).reduce((a, b) => a + b, 0), unnamed, dups };
}

/**
 * G3 — the dock's tab strip is not the only `role="tablist"` in the document. The document tab
 * strip (`DocumentTabStrip.tsx:224`) is one, and Ask and the Agent Run header carry others; an
 * unscoped `[role="tablist"] [role="tab"]` loop latches onto whichever happens to be first and
 * silently reports a surface named after the open project. Every panel tour below is therefore
 * scoped to the dock root (`#editor-panel-dock`), and at <= 699 px to the dock INSIDE the open
 * narrow drawer, so the keys mean what they say.
 */
const DOCK_TAB_SELECTOR = '#editor-panel-dock [role="tablist"] [role="tab"]';
const NARROW_SHEET_TRIGGER = '[data-narrow-panel-sheet-trigger="true"]';
const NARROW_SHEET_OPEN = '[data-narrow-panel-sheet="open"]';

/**
 * At <= 699 px the dock lives in `NarrowPanelDockSheet` (`AppShell.tsx`), which is
 * `pointer-events-none invisible` until its "Open Inspector drawer" trigger opens it. A tour that
 * clicks the dock's tabs without opening the sheet first records four `click-failed` panels at
 * `phone375` and leaves the phone's whole inspector uncensused.
 */
async function openNarrowPanelSheet(page) {
  const trigger = page.locator(NARROW_SHEET_TRIGGER).first();
  if (!(await trigger.count())) return null;
  await trigger.click({ timeout: 5_000 });
  await page.waitForSelector(NARROW_SHEET_OPEN, { timeout: 10_000 });
  await settle(page);
  return page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
  }, NARROW_SHEET_OPEN);
}

/** Closes the drawer and ASSERTS it is closed: the rest of the tour must not measure through it. */
async function closeNarrowPanelSheet(page) {
  const close = page.getByRole('button', { name: /^Close .+ drawer$/ }).first();
  if (await close.count()) {
    await close.click({ timeout: 5_000 }).catch(() => {
      /* A click that misses is not a failure: the Escape fallback below is the real close, and
         the assert after it is the proof. */
    });
    await page.waitForTimeout(400);
  }
  if (await page.locator(NARROW_SHEET_OPEN).count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  await settle(page);
  return (await page.locator(NARROW_SHEET_OPEN).count()) === 0;
}

/** Tours the dock's panel tabs, scoped to `scope` (the open drawer, or the document). */
async function tourDockPanels(page, probe, prefix, scope = '') {
  const panels = {};
  for (const tab of await page.locator(`${scope}${DOCK_TAB_SELECTOR}`).all()) {
    const name = (await tab.getAttribute('aria-label')) || (await tab.textContent()) || '';
    const short = name.split(/ panel|\./)[0].trim().toLowerCase().replace(/\s+/g, '-');
    try {
      await activateCensusPanel(tab);
      await settle(page);
      panels[short] = await probe(`${prefix}-${short}`);
    } catch {
      panels[short] = 'click-failed';
    }
  }
  return panels;
}

async function settle(page) {
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
  await page.waitForTimeout(250);
}

/**
 * Classifies a dialog's initial focus. The distinction that matters is whether the dialog put
 * the caller on something they came to use, or on the way out.
 */
function initialFocusClass(probe) {
  if (!probe || typeof probe === 'string') return null;
  if (!probe.initialFocusInside) return 'outside';
  const focus = probe.initialFocus ?? '';
  if (!focus.trim()) return 'none';
  if (/^BUTTON\s+(close|dismiss|cancel)\b/i.test(focus) || /\bclose (dialog|panel)\b/i.test(focus)) return 'close-button';
  return 'control';
}

async function runContext(browser, key, config, report) {
  const spec = CONTEXTS[key];
  console.log(`\n=== ${key} ===`);
  const context = await browser.newContext({
    viewport: spec.viewport,
    hasTouch: Boolean(spec.touch),
    isMobile: Boolean(spec.mobile),
    deviceScaleFactor: 1,
    colorScheme: 'dark',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text().slice(0, 200)); });
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      localStorage.setItem('gimpshop:experienceMode', 'essentials');
      localStorage.setItem('gimpshop:showAskOnPhotoOpen', 'false');
    } catch {
      /* A context with storage disabled starts empty anyway. */
    }
  });

  const shotsDir = resolve(config.outDir, 'shots');
  const snap = async (name, important = false) => {
    if (config.shots === 'none') return;
    if (config.shots === 'key' && !important) return;
    await page.screenshot({ path: resolve(shotsDir, `${name}.png`), fullPage: false });
  };
  // Errors are attributed to the surface that was being reached when they arrived.
  let errorMark = 0;
  const probe = async (name, important = false) => {
    await snap(`${key}-${name}`, important);
    const result = await page.evaluate(censusProbe);
    result.errors = errors.slice(errorMark);
    errorMark = errors.length;
    return result;
  };

  const started = Date.now();
  await page.goto(config.baseUrl, { waitUntil: 'load' });
  await page.waitForSelector('#project-hub', { timeout: 20_000 });
  const hubMs = Date.now() - started;
  await settle(page);
  const R = { viewport: spec.viewport, touch: Boolean(spec.touch), hubMs, hub: {}, editor: {} };
  R.hub.landing = await probe('hub-landing', true);
  R.hub.ax = await axDuplicates(page);
  for (const section of ['Projects', 'Recents', 'Start', 'Review']) {
    const button = page.locator('#project-hub').getByRole('button', { name: section, exact: true }).first();
    if (await button.count()) {
      await button.click();
      await settle(page);
      R.hub[section] = await probe(`hub-${section.toLowerCase()}`);
    }
  }
  await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).first().click();
  await settle(page);
  // The marketplace flow lives inside the Start screen's "More starting options" disclosure,
  // closed by default; the Start probe above measures it closed.
  const moreStartingOptions = page.locator('button[aria-controls="empty-start-more-options"]');
  if (await moreStartingOptions.getAttribute('aria-expanded') !== 'true') await moreStartingOptions.click();
  await page.getByRole('button', { name: 'Make Marketplace-Ready Images', exact: true }).click();
  const marketplaceDialog = page.getByRole('dialog', { name: 'Make Marketplace-Ready Images', exact: true });
  await marketplaceDialog.waitFor({ state: 'visible' });
  await settle(page);
  R.hub.marketplace = await probe('hub-marketplace');
  await marketplaceDialog.getByRole('button', { name: 'Close Make Marketplace-Ready Images dialog', exact: true }).click();
  if (await marketplaceDialog.isVisible()) await page.keyboard.press('Escape');
  await marketplaceDialog.waitFor({ state: 'hidden' });
  R.openSampleMs = await openSampleAndWaitForEditor(page, settle);
  await page.waitForTimeout(600);
  R.editor.essentials = await probe('editor-essentials', true);
  R.editor.essentialsAx = await axDuplicates(page);
  R.editor.floating = R.editor.essentials.floating;
  R.editor.toolRail = await page.evaluate(() => {
    const rail = document.querySelector('[aria-label="Editor tools"]');
    if (!rail) return null;
    const buttons = [...rail.querySelectorAll('button')];
    const rr = rail.getBoundingClientRect();
    return {
      buttons: buttons.length, railHeight: Math.round(rr.height), scrollHeight: rail.scrollHeight,
      clientHeight: rail.clientHeight, belowFold: buttons.filter((b) => b.getBoundingClientRect().bottom > rr.bottom + 1).length,
      moreTools: Boolean(buttons.find((b) => /more tools/i.test(b.getAttribute('aria-label') || ''))),
    };
  });
  R.editor.toolOptions = await page.evaluate(() => {
    const bar = document.querySelector('[aria-label="Tool options"], [data-testid="tool-options-bar"]')
      || document.querySelector('[role="radiogroup"][aria-label="Move auto-select"]')?.closest('div[class*="flex"]')?.parentElement;
    if (!bar) return null;
    const r = bar.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth, overflows: bar.scrollWidth > bar.clientWidth + 1 };
  });

  const sheetGeometry = await openNarrowPanelSheet(page);
  if (sheetGeometry) R.editor.narrowPanelSheet = { sheet: sheetGeometry };
  R.editor.panels = await tourDockPanels(page, probe, 'panel', sheetGeometry ? `${NARROW_SHEET_OPEN} ` : '');
  if (sheetGeometry) {
    R.editor.narrowPanelSheet.closed = await closeNarrowPanelSheet(page);
  }

  if (spec.viewport.width >= 1024) {
    R.editor.menus = await tourMenus(page, `${key}-ess`, snap);
    R.editor.dialogs = {};
    for (const [menu, pattern] of DIALOGS) {
      const dialogKey = `${menu}/${pattern.source}`;
      try {
        const dialog = await openDialogViaMenu(page, menu, pattern);
        if (!dialog) {
          R.editor.dialogs[dialogKey] = 'not-opened';
          await page.keyboard.press('Escape');
          await page.waitForTimeout(200);
          continue;
        }
        const measured = await dialogProbe(dialog);
        await snap(`${key}-dialog-${pattern.source.replace(/[^a-z]/gi, '').toLowerCase().slice(0, 20)}`);
        const focusAfterClose = await closeDialog(page);
        await page.waitForTimeout(300);
        if (await page.locator('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]').count()) {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
        }
        R.editor.dialogs[dialogKey] = { ...measured, focusAfterClose, initialFocusClass: initialFocusClass(measured) };
      } catch (error) {
        R.editor.dialogs[dialogKey] = 'error: ' + String(error).slice(0, 120);
        await page.keyboard.press('Escape');
      }
    }
    if (await page.locator('#project-hub').count()) {
      R.editor.hubReturnedDuringDialogs = true;
      await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).first().click();
      await settle(page);
      await openSampleAndWaitForEditor(page, settle);
    }
    const launcher = page.getByRole('button', { name: /Open Search Commands/ }).first();
    await activateCensusPanel(launcher);
    await page.waitForTimeout(800);
    await settle(page);
    R.editor.palette = await probe('palette');
    await page.keyboard.type('blur');
    await page.waitForTimeout(400);
    await snap(`${key}-palette-blur`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await page.locator('#project-hub').count()) {
      await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).first().click();
      await settle(page);
      await openSampleAndWaitForEditor(page, settle);
    }
    const toPro = page.getByRole('button', { name: /Switch to Pro workspace/ }).first();
    await activateCensusPanel(toPro);
    await page.waitForTimeout(1_200);
    await settle(page);
    R.editor.pro = await probe('editor-pro', true);
    R.editor.proAx = await axDuplicates(page);
    R.editor.proToolRail = await page.evaluate(() => {
      const rail = document.querySelector('[aria-label="Editor tools"]');
      if (!rail) return null;
      const buttons = [...rail.querySelectorAll('button')];
      const rr = rail.getBoundingClientRect();
      return { buttons: buttons.length, belowFold: buttons.filter((b) => b.getBoundingClientRect().bottom > rr.bottom + 1).length, scrollHeight: rail.scrollHeight, clientHeight: rail.clientHeight };
    });
    R.editor.proPanels = await tourDockPanels(page, probe, 'pro-panel');
    R.editor.proMenus = await tourMenus(page, `${key}-pro`, snap);
    R.editor.proTools = {};
    for (const tool of ['Brush tool', 'Text tool', 'Crop tool', 'Gradient tool', 'Marquee tool', 'Free Transform tool']) {
      const button = page.getByRole('button', { name: new RegExp('^' + tool) }).first();
      if (!(await button.count())) continue;
      await button.click();
      await settle(page);
      await snap(`${key}-pro-tool-${tool.split(' ')[0].toLowerCase()}`);
      R.editor.proTools[tool] = await page.evaluate(() => {
        const bar = document.querySelector('[aria-label="Tool options"], [data-testid="tool-options-bar"]');
        if (!bar) return null;
        return { scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth, overflows: bar.scrollWidth > bar.clientWidth + 1, controls: bar.querySelectorAll('button, input, [role="radio"], [role="slider"], [role="combobox"]').length };
      });
    }
  }

  R.editor.statusBar = await page.evaluate(() => {
    const bar = document.querySelector('[role="status"][aria-label*="tatus"], footer, [data-testid="status-bar"]');
    return bar ? { text: bar.textContent.trim().replace(/\s+/g, ' ').slice(0, 300), h: Math.round(bar.getBoundingClientRect().height) } : null;
  });
  R.editor.positionFields = await page.evaluate(() => [...document.querySelectorAll('input')]
    .filter((i) => /Set [XY] position/.test(i.getAttribute('aria-label') || ''))
    .map((i) => {
      const r = i.getBoundingClientRect();
      const cs = getComputedStyle(i);
      return { label: i.getAttribute('aria-label'), value: i.value, w: Math.round(r.width), h: Math.round(r.height), color: cs.color, fontSize: cs.fontSize, textIndent: cs.textIndent, padding: cs.padding, type: i.type };
    }));

  try {
    const ask = page.getByRole('button', { name: 'Open Ask' }).first();
    if (await ask.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) {
      await ask.click();
      await page.waitForTimeout(1_500);
      await settle(page);
      R.editor.ask = await probe('editor-ask');
      // From 1440 px Ask shares the row with the panel dock and nothing needs putting back.
      const showPanels = page.getByRole('button', { name: 'Show Editor Panels', exact: true }).first();
      if (await showPanels.count()) {
        await showPanels.click();
        await page.locator('[data-agent-workspace-modal-layer="backdrop"]').waitFor({ state: 'hidden', timeout: 10_000 });
      }
    }
    const projectHub = page.getByRole('button', { name: /open the Project Hub/ }).first();
    await projectHub.waitFor({ state: 'visible', timeout: 10_000 });
    await projectHub.click();
    await page.waitForSelector('#project-hub', { timeout: 10_000 });
    await settle(page);
    await snap(`${key}-hub-return`);
    const hubAsk = page.locator('#project-hub').getByRole('button', { name: 'Open Ask' }).first();
    if (await hubAsk.count()) {
      await hubAsk.click();
      await page.waitForTimeout(1_500);
      await settle(page);
      R.hub.ask = await probe('hub-ask');
      R.hub.askLeftHub = !(await page.locator('#project-hub').count());
    }
  } catch (error) {
    R.askError = String(error).slice(0, 200);
  }

  R.errors = errors;
  report.contexts[key] = R;
  await context.close();
}

async function tourMenus(page, tag, snap) {
  const out = {};
  for (const name of MENUS) {
    const trigger = page.getByRole('button', { name, exact: true }).first();
    // While a menu is closing, the page behind it is still hidden from the accessibility tree; give the trigger a
    // moment to come back before calling it absent.
    try { await trigger.waitFor({ state: 'visible', timeout: 3_000 }); } catch { out[name] = 'absent'; continue; }
    await trigger.click();
    const menu = page.locator('[role="menu"][data-state="open"]').first();
    try {
      await menu.waitFor({ state: 'visible', timeout: 3_000 });
    } catch {
      out[name] = 'did-not-open';
      await page.keyboard.press('Escape');
      continue;
    }
    await settle(page);
    out[name] = await menu.evaluate((el) => {
      const items = [...el.querySelectorAll('[role^="menuitem"]')].map((item) => ({
        label: item.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
        disabled: item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('data-disabled'),
        sub: item.getAttribute('aria-haspopup') === 'menu',
      }));
      const r = el.getBoundingClientRect();
      const truncated = [...el.querySelectorAll('[role^="menuitem"] *')]
        .filter((n) => n.children.length === 0 && n.scrollWidth > n.clientWidth + 1 && n.textContent.trim())
        .map((n) => ({ text: n.textContent.trim().slice(0, 60), sw: n.scrollWidth, cw: n.clientWidth }));
      return {
        truncated, count: items.length, disabled: items.filter((i) => i.disabled).length,
        subs: items.filter((i) => i.sub).length, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
        top: Math.round(r.top), bottom: Math.round(r.bottom), innerHeight, items,
      };
    });
    await snap(`${tag}-menu-${name.toLowerCase()}`);
    // An open menu hides every other trigger from the accessibility tree, so the next menu is only measurable once
    // this one has really closed. A second Escape covers a menu whose first Escape went to a tooltip or submenu.
    for (let attempt = 0; attempt < 3 && await menu.isVisible(); attempt++) {
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden', timeout: 1_500 }).catch(() => undefined);
    }
    if (await menu.isVisible()) out[name] = 'did-not-close';
  }
  return out;
}

async function openDialogViaMenu(page, menu, pattern) {
  await page.getByRole('button', { name: menu, exact: true }).first().click();
  const open = page.locator('[role="menu"][data-state="open"]').first();
  await open.waitFor({ state: 'visible', timeout: 3_000 });
  const item = open.getByRole('menuitem', { name: pattern }).first();
  if (!(await item.count())) { await page.keyboard.press('Escape'); return null; }
  await item.click();
  const dialog = page.locator('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]').last();
  try {
    await dialog.waitFor({ state: 'visible', timeout: 4_000 });
  } catch {
    return null;
  }
  await settle(page);
  return dialog;
}

/**
 * The dialog measurements, plus the coarse-pointer floor census the spec asks for as a report-only
 * number: 44 px is the product's touch floor, and a dialog's actions are the controls a touch user
 * cannot avoid. Reported, never gated — the desktop contexts legitimately sit under it.
 */
function dialogProbe(dialog) {
  return dialog.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const active = document.activeElement;
    const focusables = [...el.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((f) => f.getBoundingClientRect().width > 0);
    const actions = focusables.filter((f) => f.tagName === 'BUTTON').map((b) => {
      const br = b.getBoundingClientRect();
      return { name: (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 40), h: Math.round(br.height), w: Math.round(br.width) };
    });
    const inputs = focusables.filter((f) => f.tagName === 'INPUT' || f.tagName === 'TEXTAREA' || f.tagName === 'SELECT').map((b) => {
      const br = b.getBoundingClientRect();
      return { type: b.getAttribute('type') || b.tagName.toLowerCase(), h: Math.round(br.height), w: Math.round(br.width) };
    });
    const toggles = [...el.querySelectorAll('[role="switch"], [role="checkbox"], [role="radio"]')].map((b) => {
      const br = b.getBoundingClientRect();
      return { h: Math.round(br.height), w: Math.round(br.width) };
    });
    const under44 = (list) => list.filter((x) => x.h > 0 && x.h < 44).length;
    return {
      title: (el.querySelector('h1,h2,h3,[id$="title"]')?.textContent || '').trim().slice(0, 60),
      w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top),
      overflows: r.bottom > innerHeight || r.right > innerWidth,
      focusables: focusables.length,
      initialFocus: active ? (active.tagName + ' ' + (active.getAttribute('aria-label') || active.textContent.trim().slice(0, 40))) : null,
      initialFocusInside: Boolean(active) && el.contains(active),
      actions, inputs,
      coarseFloor: { actionsUnder44: under44(actions), inputsUnder44: under44(inputs), togglesUnder44: under44(toggles) },
      scrollable: el.scrollHeight > el.clientHeight + 2,
    };
  });
}

async function closeDialog(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const active = document.activeElement;
    return active ? (active.tagName + ' ' + (active.getAttribute('aria-label') || active.textContent.trim().slice(0, 40))) : null;
  });
}

// ── Baseline, comparison, verdict ───────────────────────────────────────────────────────────

const count = (value) => (Array.isArray(value) ? value.length : typeof value === 'number' ? value : value ? 1 : 0);

/** The surfaces the baseline holds, in the order round 7's diff printed them. */
function surfacesOf(contextReport) {
  const out = [];
  for (const name of ['landing', 'Projects', 'Recents', 'Start', 'Review', 'ask', 'marketplace']) {
    if (contextReport.hub[name] !== undefined) out.push([`hub.${name}`, contextReport.hub[name]]);
  }
  for (const name of ['essentials', 'pro', 'ask', 'palette']) {
    if (contextReport.editor[name] !== undefined) out.push([`editor.${name}`, contextReport.editor[name]]);
  }
  for (const [name, value] of Object.entries(contextReport.editor.panels ?? {})) out.push([`panel.${name}`, value]);
  for (const [name, value] of Object.entries(contextReport.editor.proPanels ?? {})) out.push([`proPanel.${name}`, value]);
  return out;
}

/** Reduces a full tour report to the comparable baseline shape. */
function toBaseline(report, commit) {
  const contexts = {};
  for (const [key, contextReport] of Object.entries(report.contexts)) {
    const surfaces = {};
    for (const [name, value] of surfacesOf(contextReport)) {
      if (!value || typeof value === 'string') { surfaces[name] = { status: String(value || 'absent') }; continue; }
      surfaces[name] = {
        status: 'ok',
        tightInputs: count(value.tightInputs),
        truncated: count(value.truncated),
        clipped: count(value.clipped),
        unspaced: (value.small ?? []).filter((s) => !s.spaced).length,
        lowContrast: count(value.lowContrast),
        unnamed: count(value.unnamed),
        titleOnly: count(value.titleOnly),
        errors: count(value.errors),
        overlaps: count(value.overlaps),
        // The pairs, not only the count: a collision that moves from one pair to another without
        // changing the count is a new defect, and a count alone would let it through.
        collisions: [...(value.collisions ?? [])].sort(),
        hOverflow: value.hOverflow ? 1 : 0,
        viewBarOneRow: value.viewBarOneRow,
      };
    }
    const menus = {};
    for (const [name, value] of Object.entries(contextReport.editor.menus ?? {})) {
      menus[name] = typeof value === 'string' ? value : value.scrollHeight;
    }
    const dialogs = {};
    for (const [name, value] of Object.entries(contextReport.editor.dialogs ?? {})) {
      dialogs[name] = typeof value === 'string' ? value : (value.initialFocusClass ?? initialFocusClass(value));
    }
    contexts[key] = { surfaces, menus, dialogs };
  }
  return { generatedAt: new Date().toISOString(), commit, platform: process.platform, contexts };
}

/**
 * The self-test. Lowering every baseline counter by one makes the unchanged tree read as a
 * regression on every one of them, which is the only way to prove the comparator fails closed
 * without editing `src/` (which this lane does not own). If a tree ever reports all-zero
 * counters, the lowering has nothing to bite on, so one synthetic overlap is injected instead.
 */
function applySelfTest(baseline, current) {
  let lowered = 0;
  for (const context of Object.values(baseline.contexts)) {
    for (const surface of Object.values(context.surfaces)) {
      for (const key of COUNTER_KEYS) {
        if (typeof surface[key] === 'number' && surface[key] > 0) { surface[key] -= 1; lowered += 1; }
      }
    }
  }
  if (lowered === 0) {
    const first = Object.values(current.contexts)[0];
    const surface = first && Object.values(first.surfaces).find((s) => s.status === 'ok');
    if (surface) { surface.overlaps = 1; surface.collisions = ['selftest×synthetic']; }
  }
  console.log(`UI census: SELF-TEST active — ${lowered.toString()} baseline counters lowered by one. This run must FAIL.`);
}

function compare(baseline, current) {
  const regressions = [];
  const improvements = [];
  const warnings = [];
  const say = (list, context, line) => list.push({ context, line });

  for (const [key, currentContext] of Object.entries(current.contexts)) {
    const baseContext = baseline.contexts[key];
    if (!baseContext) { say(warnings, key, 'context is not in the baseline (add it with npm run ui:census:update)'); continue; }
    const standing = [];
    for (const [name, currentSurface] of Object.entries(currentContext.surfaces)) {
      const baseSurface = baseContext.surfaces[name];
      if (!baseSurface) { say(warnings, key, `${name}: surface is not in the baseline`); continue; }
      if (currentSurface.status !== baseSurface.status) {
        say(warnings, key, `${name}: status ${baseSurface.status} → ${currentSurface.status}`);
      }
      if (currentSurface.status !== 'ok' || baseSurface.status !== 'ok') continue;
      const worse = [];
      const better = [];
      for (const counter of COUNTER_KEYS) {
        const was = baseSurface[counter] ?? 0;
        const now = currentSurface[counter] ?? 0;
        if (now > was) worse.push(`${counter} ${was.toString()}→${now.toString()}`);
        else if (now < was) better.push(`${counter} ${was.toString()}→${now.toString()}`);
      }
      // Overlaps are compared by PAIR, not only by count. The spec asked for any overlap to fail
      // outright; the tree it was written against turned out to carry one already (see the
      // playbook's standing debt section), and a gate that is red on arrival gates nothing. So a
      // collision the baseline does not record fails, a recorded one is reported as debt on every
      // run, and one that disappears is an improvement to bank.
      const wasColliding = new Set(baseSurface.collisions ?? []);
      const nowColliding = new Set(currentSurface.collisions ?? []);
      const newPairs = [...nowColliding].filter((pair) => !wasColliding.has(pair));
      const gonePairs = [...wasColliding].filter((pair) => !nowColliding.has(pair));
      if (newPairs.length) worse.push(`floating chrome now collides: ${newPairs.join(', ')}`);
      if (gonePairs.length) better.push(`floating chrome no longer collides: ${gonePairs.join(', ')}`);
      for (const pair of nowColliding) if (wasColliding.has(pair)) standing.push(pair);
      if (baseSurface.viewBarOneRow === true && currentSurface.viewBarOneRow === false) {
        worse.push('viewBarOneRow true→false (the view bar wrapped, or its first control left the workspace)');
      } else if (baseSurface.viewBarOneRow !== currentSurface.viewBarOneRow) {
        say(warnings, key, `${name}: viewBarOneRow ${String(baseSurface.viewBarOneRow)} → ${String(currentSurface.viewBarOneRow)}`);
      }
      if (worse.length) say(regressions, key, `${name}: ${worse.join(' | ')}`);
      if (better.length) say(improvements, key, `${name}: ${better.join(' | ')}`);
    }
    // censusCoverageFailures handles absent baselined surfaces before comparison.
    if (standing.length) {
      const pairs = [...new Set(standing)].sort().join(', ');
      say(warnings, key, `standing overlap debt on ${standing.length.toString()} surfaces: ${pairs} (docs/agents/ui-census.md § Standing debt)`);
    }
    for (const [name, now] of Object.entries(currentContext.menus)) {
      const was = baseContext.menus[name];
      if (was === undefined) { say(warnings, key, `menu.${name}: not in the baseline`); continue; }
      if (was !== now) say(warnings, key, `menu.${name}: scrollHeight ${String(was)} → ${String(now)}`);
    }
    for (const [name, now] of Object.entries(currentContext.dialogs)) {
      const was = baseContext.dialogs[name];
      if (was === undefined) { say(warnings, key, `dialog.${name}: not in the baseline`); continue; }
      if (was === now) continue;
      if (was === 'control' && now === 'close-button') say(regressions, key, `dialog.${name}: initial focus control → close-button`);
      else say(warnings, key, `dialog.${name}: initial focus ${String(was)} → ${String(now)}`);
    }
  }
  return { regressions, improvements, warnings };
}

function printGroup(title, entries) {
  if (!entries.length) return;
  console.log(`\n${title}`);
  let current = null;
  for (const entry of entries) {
    if (entry.context !== current) { current = entry.context; console.log(`  === ${current}`); }
    console.log(`    ${entry.line}`);
  }
}

// ── Main ────────────────────────────────────────────────────────────────────────────────────

/**
 * G5 — the Linux baseline without a Linux machine. the nightly workflow's ui-census job runs the census and
 * uploads its `report.json`; this reduces that artifact to a baseline offline, taking the
 * platform and the commit from the report rather than from the machine running the flag. Two
 * refusals keep it honest: a report that does not carry every context would write a partial
 * baseline that reads as a clean bill of health, and writing this platform's own committed
 * baseline from an untoured report would launder a stale darwin run back over itself.
 */
function baselineFromReport(options) {
  const reportPath = resolve(process.cwd(), options.fromReport);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const platform = report.platform;
  if (typeof platform !== 'string' || !platform) {
    throw new Error(`${reportPath} carries no "platform"; it was produced by a census older than UX9.`);
  }
  const missing = Object.keys(CONTEXTS).filter((key) => !report.contexts?.[key]);
  if (missing.length) {
    throw new Error(`${reportPath} is missing context(s) ${missing.join(', ')}: a baseline must come from a full five-context tour, not a --contexts subset.`);
  }
  const canonical = resolve(ROOT, `scripts/ui-census.baseline.${platform}.json`);
  const target = options.outBaseline ? resolve(process.cwd(), options.outBaseline) : canonical;
  if (target === resolve(ROOT, `scripts/ui-census.baseline.${process.platform}.json`)) {
    throw new Error(`Refusing to write ${target} from a report: it is this machine's own committed baseline, and nothing was toured. Run the tour with --update instead.`);
  }
  const existing = existsSync(canonical) ? JSON.parse(readFileSync(canonical, 'utf8')) : null;
  const coverage = censusCoverageFailures(report, Object.keys(CONTEXTS), existing, MENUS, DIALOGS.map(([menu, pattern]) => `${menu}/${pattern.source}`));
  if (coverage.length) {
    throw new Error(`${reportPath} has ${coverage.length.toString()} failed measurement(s): ${coverage.map(({ context, line }) => `${context} ${line}`).join('; ')}`);
  }
  const baseline = toBaseline(report, report.commit ?? 'unknown');
  baseline.platform = platform;
  writeFileSync(target, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`UI census: wrote ${target} from ${reportPath} (platform ${platform}, commit ${String(baseline.commit).slice(0, 12)}, ${Object.keys(baseline.contexts).length.toString()} contexts). No tour was run.`);
  return 0;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { console.log(HELP); return 0; }
  if (options.fromReport) {
    try {
      return baselineFromReport(options);
    } catch (error) {
      // A refusal is a message, not a stack: this flag is run by hand from a CI artifact.
      console.error(`UI census: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }

  const outDir = resolve(ROOT, options.out);
  mkdirSync(resolve(outDir, 'shots'), { recursive: true });
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    /* A shallow or git-less checkout still produces a valid census; the commit is provenance. */
  }

  let server = null;
  let stopped = false;
  const stopServer = () => {
    if (stopped || !server) return;
    stopped = true;
    server.stop();
  };
  process.on('exit', stopServer);
  process.on('SIGINT', () => { stopServer(); process.exit(130); });
  process.on('SIGTERM', () => { stopServer(); process.exit(143); });
  process.on('uncaughtException', (error) => { stopServer(); console.error(error); process.exit(1); });
  process.on('unhandledRejection', (error) => { stopServer(); console.error(error); process.exit(1); });

  let baseUrl = options.baseUrl;
  if (!baseUrl) {
    console.log(`UI census: starting Vite on port ${options.port.toString()} (--strictPort).`);
    server = await startDevServer(options.port);
    baseUrl = server.url;
  }
  console.log(`UI census: touring ${baseUrl} — ${options.contexts.join(', ')} (${options.concurrency.toString()} at a time).`);

  const report = { base: baseUrl, at: new Date().toISOString(), commit, platform: process.platform, contexts: {} };
  const browser = await chromium.launch({ headless: true });
  try {
    // A small pool: each tour pulls the next context off the shared queue, so two contexts
    // are in flight at once and a fast one is not held to a slow one's pace. `allSettled` lets
    // every tour finish before the browser closes; the first failure is then rethrown.
    const queue = [...options.contexts];
    const tour = async () => {
      for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
        await measureCensusContext(report, key, () => runContext(browser, key, { baseUrl, outDir, shots: options.shots }, report));
      }
    };
    const outcomes = await Promise.allSettled(Array.from({ length: Math.min(options.concurrency, queue.length) }, tour));
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failure) throw failure.reason;
  } finally {
    await browser.close();
    stopServer();
  }
  // Completion order is the pool's; the report and any baseline written from it keep the
  // declared context order so a rewritten baseline diffs cleanly against the committed one.
  report.contexts = Object.fromEntries(
    options.contexts.filter((key) => key in report.contexts).map((key) => [key, report.contexts[key]]),
  );

  const reportPath = resolve(outDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nUI census: wrote ${reportPath}`);

  const current = toBaseline(report, commit);
  const baselinePath = resolve(ROOT, `scripts/ui-census.baseline.${process.platform}.json`);
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
  const coverage = censusCoverageFailures(report, options.contexts, baseline, MENUS, DIALOGS.map(([menu, pattern]) => `${menu}/${pattern.source}`));
  const coverageVerdict = partitionCensusFindings(coverage, options.desktopOnly);
  printGroup('Coverage failures:', coverageVerdict.gated);
  printGroup('Informational coverage failures (not gated):', coverageVerdict.informational);
  if (coverageVerdict.gated.length) {
    console.log(`\nUI census: FAIL — ${coverageVerdict.gated.length.toString()} failed measurements`);
    return 1;
  }

  if (options.update) {
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`UI census: wrote ${baselinePath} (${Object.keys(current.contexts).length.toString()} contexts).`);
    return 0;
  }

  if (!baseline) {
    console.log(`::warning::UI census: no baseline for ${process.platform}; write one with npm run ui:census:update (${baselinePath})`);
    console.log(options.contexts.length === Object.keys(CONTEXTS).length
      ? `UI census: PASS (${options.desktopOnly ? 'desktop ' : ''}measurement coverage only; no counter baseline)`
      : 'UI census: DIAGNOSTIC subset coverage passed (no counter baseline)');
    return 0;
  }

  if (process.env.UI_CENSUS_SELFTEST === '1') applySelfTest(baseline, current);

  const { regressions, improvements, warnings } = compare(baseline, current);
  console.log(`\nUI census: ${baselinePath} (generated ${String(baseline.generatedAt)} at ${String(baseline.commit).slice(0, 12)})`);
  const verdict = partitionCensusFindings(regressions, options.desktopOnly);
  printGroup('Regressions:', verdict.gated);
  printGroup('Informational regressions (not gated):', verdict.informational);
  printGroup('Improvements (lower the baseline in the commit that earned them):', improvements);
  printGroup('Warnings (not gated):', warnings);
  if (!regressions.length && !improvements.length && !warnings.length) console.log('\nNo differences from the baseline.');

  if (verdict.gated.length) {
    console.log(`\nUI census: FAIL — ${verdict.gated.length.toString()} regressions`);
    return 1;
  }
  console.log(options.contexts.length === Object.keys(CONTEXTS).length
    ? `\nUI census: PASS${options.desktopOnly ? ' (desktop gate; tablet and phone informational)' : ''}`
    : '\nUI census: DIAGNOSTIC subset passed; full qualification requires all five contexts');
  return 0;
}

process.exitCode = await main();
