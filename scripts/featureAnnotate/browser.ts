import type { Context, Contract, Draft, Mark, NativePoint } from './contract';
import type { Copy } from './copy';
export interface BrowserData { context: Context; images: string[] }

/** The generated page receives data and closed pure functions, never paths or executable returns. */
export function start(data: BrowserData, api: Contract, copy: Copy, parseJson: (text: string) => unknown,
  format: { countNoun(count: number, singular: string): string; dimensionText(width: number, height: number): string }) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const button = (id: string, action: () => void) => get<HTMLButtonElement>(id).addEventListener('click', action);
  const svg = document.getElementById('surface') as unknown as SVGSVGElement;
  const overlay = document.getElementById('overlay') as unknown as SVGGElement;
  const picture = document.getElementById('picture') as unknown as SVGImageElement;
  const boundary = document.getElementById('boundary') as unknown as SVGRectElement;
  const viewport = get('viewport');
  let view: 'fit' | 'native' | 'zoom' = 'fit';
  const dialog = get<HTMLDialogElement>('replace-dialog');
  const ns = 'http://www.w3.org/2000/svg';
  let draft = api.initial(data.context), revision = 0, dirty = false, pending: Draft | null = null, loadToken = 0;
  let mode: 'pan' | 'box' | 'anchor' = 'pan';
  let gesture: { id: number; kind: 'box' | 'anchor'; start: NativePoint; end: NativePoint; clipped: boolean } | null = null;
  const index = () => data.context.items.findIndex(i => i.id === draft.selected);
  const item = () => data.context.items[index()]!;
  const row = () => draft.rows[index()]!;
  const mark = () => row().features[draft.feature]!;
  const say = (message: string, near?: HTMLElement) => {
    const feedback = get('message');
    if (near) (near.closest('.draft-tools') ?? near.closest('label') ?? near).after(feedback);
    else get('photo-feedback').append(feedback);
    feedback.hidden = false; feedback.textContent = message;
    if (near) { feedback.focus({ preventScroll: true }); feedback.scrollIntoView({ block: 'nearest' }); }
  };
  const saveState = () => { get('save-status').textContent = copy.unsaved; };
  const importIssue = (error: unknown) => issue(error) === 'Wrong or stale proof edition.' ? copy.stale : issue(error);
  const issue = (error: unknown) => error instanceof Error ? error.message : String(error);
  const numbers = ['left', 'top', 'right', 'bottom', 'x', 'y'] as const;
  const setText = (id: string, text: string) => { get(id).textContent = text; };
  function invalidate(feature = true) {
    if (feature) mark().confirmation = null;
    row().confirmation = null; draft.attestation = null; draft.finished = false; revision++; dirty = true; saveState();
  }
  function element<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: SVGElement): SVGElementTagNameMap[K] {
    const e = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) e.setAttribute(key, String(value));
    parent.append(e); return e;
  }
  function paint() {
    overlay.replaceChildren();
    const i = item(), p = i.placement;
    const x = (v: number) => p.translateX + v * p.scale, y = (v: number) => p.translateY + v * p.scale;
    for (const [n, f] of row().features.entries()) {
      if (f.region) {
        const r = f.region;
        element('rect', { x: x(r.left), y: y(r.top), width: (r.right - r.left) * p.scale, height: (r.bottom - r.top) * p.scale,
          class: `region ${n === 1 ? 'second' : ''} ${n === draft.feature ? 'selected' : ''}` }, overlay);
      }
      if (f.anchor) {
        element('circle', { cx: x(f.anchor.x + 0.5), cy: y(f.anchor.y + 0.5), r: 9, class: `marker ${n === 1 ? 'second' : ''}` }, overlay);
        const t = element('text', { x: x(f.anchor.x + 0.5) + 13, y: y(f.anchor.y + 0.5) - 9, class: 'mark-number' }, overlay); t.textContent = String(n + 1);
      }
      const detail = document.getElementById(`detail-${n}`) as unknown as SVGSVGElement;
      detail.replaceChildren(); get(`evidence-${n}`).hidden = !f.region;
      if (f.region) {
        const r = f.region;
        detail.setAttribute('viewBox', `${x(r.left)} ${y(r.top)} ${(r.right - r.left) * p.scale} ${(r.bottom - r.top) * p.scale}`);
        element('image', { href: data.images[index()]!, x: 0, y: 0, width: i.side, height: i.side }, detail);
      }
      setText(`detail-label-${n}`, copy.featureOption(n + 1, f.label));
    }
    if (gesture?.kind === 'box') {
      const r = api.box(gesture.start, gesture.end);
      element('rect', { x: x(r.left), y: y(r.top), width: (r.right - r.left) * p.scale, height: (r.bottom - r.top) * p.scale, class: 'draft-region' }, overlay);
    }
    setText('readout', mark().region ? copy.readout(mark().region, mark().anchor) : copy.noMark);
  }
  function progress() {
    setText('progress', copy.progress(draft.rows.filter(r => r.confirmation).length, format.countNoun(draft.rows.length, 'product')));
    const choices = get<HTMLSelectElement>('products').options;
    draft.rows.forEach((r, n) => { choices[n]!.textContent = copy.option(r.id, r.title, Boolean(r.confirmation)); });
    row().features.forEach((f, n) => { get<HTMLSelectElement>('features').options[n]!.textContent = copy.featureOption(n + 1, f.label); });
    get<HTMLInputElement>('confirm-feature').checked = Boolean(mark().confirmation);
    get<HTMLInputElement>('confirm-product').checked = Boolean(row().confirmation);
    get<HTMLInputElement>('attest').checked = Boolean(draft.attestation);
    setText('fact-label', copy.fact(mark().label));
    setText('active', copy.active(mode === 'pan' ? copy.pan : mode === 'box' ? copy.mark : copy.anchor, draft.feature + 1, mark().label) + ' · ' + copy.direction(mode, Boolean(mark().region), Boolean(mark().anchor), Boolean(mark().confirmation)));
  }
  function syncNumbers() { for (const key of numbers) get<HTMLInputElement>(key).value = mark().numbers[key]; }
  function modeTo(next: typeof mode) {
    cancelGesture(); get('message').hidden = true; mode = next; svg.classList.toggle('marking', mode !== 'pan');
    for (const tool of ['pan', 'box', 'anchor']) get(`tool-${tool}`).setAttribute('aria-pressed', String(tool === mode));
    progress();
  }
  function cancelGesture() {
    const id = gesture?.id; gesture = null;
    if (id !== undefined && svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
    paint();
  }
  function sizeView() {
    // Fit measures the available stage, leaving space for the adjacent direction and controls.
    const top = viewport.getBoundingClientRect().top + window.scrollY;
    const available = Math.max(44, window.innerHeight - top - 100);
    const side = Math.max(1, Math.floor(Math.min(viewport.clientWidth - 4, available - 4)));
    viewport.style.height = `${side + 6}px`;
    const painted = view === 'fit' ? side : view === 'native' ? item().side / item().placement.scale : item().side * 2;
    svg.style.width = `${painted}px`; svg.style.height = `${painted}px`;
    svg.style.marginTop = '2px';
    if (view === 'fit') { viewport.scrollLeft = 0; viewport.scrollTop = 0; }
  }
  function viewTo(next: typeof view) {
    modeTo('pan'); view = next;
    for (const id of ['fit', 'native', 'zoom']) get(id).setAttribute('aria-pressed', String(id === view));
    sizeView();
  }
  function show() {
    cancelGesture(); modeTo('pan');
    const i = item(), p = i.placement;
    svg.setAttribute('viewBox', `0 0 ${i.side} ${i.side}`); viewTo('fit');
    picture.setAttribute('href', data.images[index()]!); picture.setAttribute('width', String(i.side)); picture.setAttribute('height', String(i.side));
    for (const [key, value] of Object.entries({ x: p.left, y: p.top, width: p.right - p.left, height: p.bottom - p.top })) boundary.setAttribute(key, String(value));
    get<HTMLInputElement>('title').value = row().title; get<HTMLInputElement>('label').value = mark().label;
    get<HTMLSelectElement>('products').value = draft.selected; get<HTMLSelectElement>('features').value = String(draft.feature);
    setText('source', `${i.id} · ${i.photo} · ${format.dimensionText(i.width, i.height)}`);
    syncNumbers(); progress(); paint();
  }
  function changeGeometry(next: Pick<Mark, 'region' | 'anchor'>) {
    const candidate = structuredClone(row()); Object.assign(candidate.features[draft.feature]!, next);
    api.pair(candidate, item()); Object.assign(mark(), next); mark().numbers = api.numbers(mark());
    invalidate(); syncNumbers(); paint(); progress(); say(copy.applied);
  }
  function pointer(e: PointerEvent, clip: boolean) {
    const matrix = svg.getScreenCTM(); if (!matrix) return null;
    return api.fromClient(item(), e.clientX, e.clientY, matrix, clip);
  }
  svg.addEventListener('pointerdown', e => {
    if (mode === 'pan' || !e.isPrimary || e.button !== 0 || gesture) return;
    const p = pointer(e, false);
    if (!p) { say(copy.padding); return; }
    e.preventDefault(); svg.focus({ preventScroll: true });
    if (mode === 'anchor' && !mark().region) { say(copy.noBox); return; }
    gesture = { id: e.pointerId, kind: mode, start: p, end: p, clipped: false }; svg.setPointerCapture(e.pointerId); paint();
  });
  svg.addEventListener('pointermove', e => {
    if (gesture?.id !== e.pointerId) return;
    e.preventDefault(); const p = pointer(e, true); if (!p) return;
    gesture.end = p; gesture.clipped = !pointer(e, false); paint();
  });
  svg.addEventListener('pointerup', e => {
    if (gesture?.id !== e.pointerId) return;
    const g = gesture, end = pointer(e, true); gesture = null;
    if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    try {
      if (!end) throw new Error(copy.cancelled);
      if (g.kind === 'anchor') {
        const inside = pointer(e, false); api.need(inside, copy.padding);
        changeGeometry({ region: mark().region, anchor: { x: inside.floorX, y: inside.floorY } });
      } else {
        changeGeometry({ region: api.box(g.start, end), anchor: null });
        if (g.clipped || !pointer(e, false)) say(copy.clipped);
      }
    } catch (error) { paint(); say(issue(error)); }
  });
  for (const event of ['pointercancel', 'lostpointercapture']) svg.addEventListener(event, () => {
    if (gesture) { cancelGesture(); say(copy.cancelled); }
  });
  svg.addEventListener('keydown', e => {
    if (e.key === 'Escape') { cancelGesture(); modeTo('pan'); return; }
    const vectors: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const vector = vectors[e.key]; if (!vector) return; e.preventDefault();
    const r = mark().region, a = mark().anchor; if (!r) { say(copy.noBox); return; }
    const [dx, dy] = vector.map(v => v * (e.shiftKey ? 10 : 1)) as [number, number];
    const target = get<HTMLSelectElement>('nudge').value;
    try {
      if (target === 'move') changeGeometry({ region: { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy }, anchor: a ? { x: a.x + dx, y: a.y + dy } : null });
      else if (target === 'right') changeGeometry({ region: { ...r, right: r.right + dx }, anchor: a });
      else if (target === 'bottom') changeGeometry({ region: { ...r, bottom: r.bottom + dy }, anchor: a });
      else { api.need(a, copy.noBox); changeGeometry({ region: r, anchor: { x: a.x + dx, y: a.y + dy } }); }
    } catch (error) { say(copy.unsafe + issue(error)); }
  });
  button('tool-pan', () => modeTo('pan')); button('tool-box', () => modeTo('box')); button('tool-anchor', () => modeTo('anchor'));
  button('fit', () => viewTo('fit')); button('native', () => viewTo('native')); button('zoom', () => viewTo('zoom'));
  button('centered', () => {
    const i = item(), w = Math.max(24, Math.floor(i.width / 10)), h = Math.max(24, Math.floor(i.height / 10));
    const left = Math.floor(i.width * (draft.feature ? .65 : .25) - w / 2), top = Math.floor((i.height - h) / 2);
    try { changeGeometry({ region: { left, top, right: left + w, bottom: top + h }, anchor: { x: left + Math.floor(w / 2), y: top + Math.floor(h / 2) } }); svg.focus(); }
    catch (error) { say(issue(error)); }
  });
  button('reset', () => { changeGeometry({ region: null, anchor: null }); modeTo('pan'); });
  get<HTMLSelectElement>('products').addEventListener('change', e => {
    draft.selected = (e.target as HTMLSelectElement).value; revision++; dirty = true; saveState(); show();
  });
  get<HTMLSelectElement>('features').addEventListener('change', e => {
    draft.feature = Number((e.target as HTMLSelectElement).value); revision++; dirty = true; saveState(); show();
  });
  for (const id of ['title', 'label'] as const) get<HTMLInputElement>(id).addEventListener('input', () => {
    const value = get<HTMLInputElement>(id).value;
    if (id === 'title') row().title = value; else mark().label = value;
    invalidate(id === 'label'); progress(); paint();
  });
  for (const key of numbers) get<HTMLInputElement>(key).addEventListener('input', () => {
    mark().numbers[key] = get<HTMLInputElement>(key).value; invalidate(); progress(); say(copy.pending);
  });
  button('apply', () => {
    try {
      const n = mark().numbers;
      api.need(numbers.every(k => /^\d+$/u.test(n[k]) && Number.isSafeInteger(Number(n[k]))), copy.integers);
      changeGeometry({ region: { left: +n.left, top: +n.top, right: +n.right, bottom: +n.bottom }, anchor: { x: +n.x, y: +n.y } });
    } catch (error) { say(copy.unsafe + issue(error), get('apply')); }
  });
  get<HTMLInputElement>('confirm-feature').addEventListener('change', e => {
    get('message').hidden = true; invalidate();
    try { if ((e.target as HTMLInputElement).checked) { api.pair(row(), item()); api.readyFeature(mark()); mark().confirmation = api.fact(data.context, row(), mark()); } }
    catch (error) { say(issue(error), e.target as HTMLElement); }
    progress();
  });
  get<HTMLInputElement>('confirm-product').addEventListener('change', e => {
    get('message').hidden = true; invalidate(false);
    try { if ((e.target as HTMLInputElement).checked) { api.readyRow(row(), item()); row().confirmation = api.product(data.context, row()); } }
    catch (error) { say(issue(error), e.target as HTMLElement); }
    progress();
  });
  get<HTMLInputElement>('attest').addEventListener('change', e => {
    get('message').hidden = true; draft.attestation = null; draft.finished = false; revision++; dirty = true; saveState();
    try {
      if ((e.target as HTMLInputElement).checked) {
        for (const [n, r] of draft.rows.entries()) { api.readyRow(r, data.context.items[n]!); api.need(r.confirmation, `${r.id}: ${copy.identity}`); }
        draft.attestation = api.author(data.context, draft);
      }
    } catch (error) { say(issue(error), e.target as HTMLElement); }
    progress();
  });
  function download(finish: boolean) {
    try {
      const candidate = structuredClone(draft); if (finish) candidate.finished = true;
      api.parse(candidate, data.context, finish);
      const text = JSON.stringify(candidate, null, 2) + '\n'; api.need(new TextEncoder().encode(text).length <= 1048576, 'Draft exceeds 1 MiB.');
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = `feature-draft-${data.context.edition.slice(0, 16)}.json`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      draft = candidate; dirty = false; setText('save-status', copy.download); if (finish) say(copy.finished, get('finish'));
    } catch (error) { say(issue(error), get(finish ? 'finish' : 'save')); }
  }
  button('save', () => download(false)); button('finish', () => download(true));
  get<HTMLInputElement>('load').addEventListener('change', async () => {
    const input = get<HTMLInputElement>('load'), file = input.files?.[0], token = ++loadToken, started = revision; pending = null;
    if (!file) return;
    try {
      api.need(file.size > 0 && file.size <= 1048576, 'Draft exceeds 1 MiB.');
      const value = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
      const checked = api.parse(value, data.context);
      if (token !== loadToken) return;
      pending = checked; setText('replace-body', copy.replaceBody); dialog.dataset.editsDuringRead = String(started !== revision); dialog.showModal();
      get('keep').focus();
    } catch (error) { if (token === loadToken) say(copy.invalid + importIssue(error), get('load')); }
    finally { if (token === loadToken) input.value = ''; }
  });
  button('replace', () => {
    if (!pending) return;
    try { draft = api.parse(pending, data.context); revision++; dirty = false; pending = null; dialog.close(); show(); setText('save-status', copy.loaded); get('load').focus(); }
    catch (error) { say(copy.invalid + importIssue(error), get('load')); }
  });
  button('keep', () => { pending = null; dialog.close(); get('load').focus(); });
  dialog.addEventListener('cancel', () => { pending = null; });
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  function resized() {
    const wasMarking = mode !== 'pan' || Boolean(gesture);
    modeTo('pan'); sizeView(); if (wasMarking) say(copy.cancelled);
  }
  window.addEventListener('resize', resized);
  let columnWidth = get('photo-feedback').clientWidth;
  new ResizeObserver(() => {
    const width = get('photo-feedback').clientWidth;
    if (width !== columnWidth) { columnWidth = width; resized(); }
  }).observe(get('photo-feedback'));
  window.addEventListener('scroll', () => { if (gesture) { cancelGesture(); say(copy.cancelled); } });
  get('viewport').addEventListener('scroll', () => { if (gesture) { cancelGesture(); say(copy.cancelled); } });
  for (const i of data.context.items) {
    const option = document.createElement('option'); option.value = i.id; get<HTMLSelectElement>('products').append(option);
  }
  setText('attest-label', copy.attest(data.context.designer)); setText('license', copy.license(data.context.license));
  show();
}
