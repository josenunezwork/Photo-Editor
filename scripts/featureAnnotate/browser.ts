import type { Context, Contract, Draft, Mark, NativePoint } from './contract';
import type { Copy } from './copy';
import type { Region } from '../productFeatures/contract';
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
  type Tool = 'pan' | 'box' | 'anchor' | 'frame' | 'protection';
  let mode: Tool = 'pan';
  let gesture: { id: number; kind: Exclude<Tool, 'pan'>; start: NativePoint; end: NativePoint; clipped: boolean } | null = null;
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
  const edges = ['left', 'top', 'right', 'bottom'] as const;
  const layoutArea = () => row().layoutSelection === 'frame' ? row().heroFrame : row().heroKeepClear?.regions.find(r => r.id === row().layoutSelection);
  const layoutKind = () => row().layoutSelection === 'frame' ? 'frame' as const : 'protection' as const;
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
    const rect = (r: Region, cls: string) => element('rect', { x: x(r.left), y: y(r.top), width: (r.right - r.left) * p.scale,
      height: (r.bottom - r.top) * p.scale, class: cls }, overlay);
    const frame = gesture?.kind === 'frame' ? frameAt(gesture.end) : row().heroFrame?.bounds;
    if (frame) {
      for (const r of [{ left: 0, top: 0, right: i.width, bottom: frame.top }, { left: 0, top: frame.bottom, right: i.width, bottom: i.height },
        { left: 0, top: frame.top, right: frame.left, bottom: frame.bottom }, { left: frame.right, top: frame.top, right: i.width, bottom: frame.bottom }])
        if (r.right > r.left && r.bottom > r.top) rect(r, 'discarded');
      rect(frame, `hero-frame ${row().layoutSelection === 'frame' ? 'layout-selected' : ''}`);
    }
    for (const area of row().heroKeepClear?.regions ?? []) if (area.bounds) rect(area.bounds, `protected-area ${area.id === row().layoutSelection ? 'layout-selected' : ''}`);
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
    if (gesture?.kind === 'box' || gesture?.kind === 'protection') {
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
    setText('active', mode === 'frame' || mode === 'protection'
      ? copy.layoutDrawing(mode === 'frame' ? copy.layoutFrameTool : copy.layoutAreaTool, (mode === 'frame' ? copy.frame : copy.area(row().layoutSelection ?? '')) + ' · ' + get<HTMLSelectElement>('layout-edge').selectedOptions[0]!.text)
      : copy.active(mode === 'pan' ? copy.pan : mode === 'box' ? copy.mark : copy.anchor, draft.feature + 1, mark().label) + ' · ' + copy.direction(mode, Boolean(mark().region), Boolean(mark().anchor), Boolean(mark().confirmation)));
    layoutProgress();
  }
  function syncNumbers() { for (const key of numbers) get<HTMLInputElement>(key).value = mark().numbers[key]; }
  function modeTo(next: typeof mode) {
    cancelGesture(); get('message').hidden = true; mode = next; svg.classList.toggle('marking', mode !== 'pan');
    for (const tool of ['pan', 'box', 'anchor']) get(`tool-${tool}`).setAttribute('aria-pressed', String(tool === mode));
    get('layout-edit').setAttribute('aria-pressed', String(mode === 'frame' || mode === 'protection'));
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
    const reserve = get<HTMLDetailsElement>('layout').open ? get('layout-body').offsetHeight + Math.max(0, get('photo-feedback').offsetHeight - 48) + 12 : 0;
    const available = Math.max(100, window.innerHeight - top - 100 - reserve);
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
    syncNumbers(); syncLayout(); progress(); paint();
  }
  function changeGeometry(next: Pick<Mark, 'region' | 'anchor'>) {
    const candidate = structuredClone(row()); Object.assign(candidate.features[draft.feature]!, next);
    api.pair(candidate, item());
    const anchor = mark().anchor;
    if (api.sameBounds(mark().region, next.region) && (anchor === null || next.anchor === null ? anchor === next.anchor : anchor.x === next.anchor.x && anchor.y === next.anchor.y)
      && numbers.every(k => mark().numbers[k] === api.numbers(next)[k])) return;
    Object.assign(mark(), next); mark().numbers = api.numbers(mark());
    invalidate(); syncNumbers(); paint(); progress(); say(copy.applied);
  }
  function layoutProgress() {
    const r = row();
    setText('layout-state', mode === 'frame' || mode === 'protection' ? copy.layoutActive : copy.layoutInactive);
    get('frame-review').hidden = !r.heroFrame; get('protection-review').hidden = !r.heroKeepClear;
    get<HTMLInputElement>('confirm-frame').checked = Boolean(r.heroFrame?.confirmation);
    get<HTMLInputElement>('confirm-protection').checked = Boolean(r.heroKeepClear?.confirmation);
    setText('frame-approval', copy.frameApproval(copy.layoutBounds(r.heroFrame?.bounds ?? null)));
    setText('protection-approval', copy.protectionApproval(r.heroKeepClear?.regions.map(a => `${copy.area(a.id)} ${copy.layoutBounds(a.bounds)}`).join('; ') || copy.layoutEmptyProtection));
    setText('layout-source', r.heroFrame || r.heroKeepClear ? copy.layoutSource(r.id, r.sourceSha256) : '');
    setText('layout-empty', !r.heroFrame && !r.heroKeepClear ? copy.layoutNone : r.heroKeepClear?.regions.length === 0 ? copy.layoutEmptyProtection
      : r.heroKeepClear?.regions.length === 8 ? copy.layoutLimit : '');
    get<HTMLButtonElement>('add-frame').disabled = Boolean(r.heroFrame);
    get<HTMLButtonElement>('add-area').disabled = (r.heroKeepClear?.regions.length ?? 0) >= 8;
  }
  function syncLayout() {
    const select = get<HTMLSelectElement>('layout-target'); select.replaceChildren();
    const options = [...(row().heroFrame ? [{ id: 'frame', name: copy.frame }] : []),
      ...(row().heroKeepClear?.regions.map(r => ({ id: r.id, name: copy.area(r.id) })) ?? [])];
    for (const o of options) { const e = document.createElement('option'); e.value = o.id; e.textContent = o.name; select.append(e); }
    select.value = row().layoutSelection ?? '';
    get<HTMLSelectElement>('layout-edge').value = row().layoutEdge ?? 'top';
    get<HTMLSelectElement>('layout-edge').querySelector<HTMLOptionElement>('[value="move"]')!.disabled = layoutKind() === 'frame';
    const area = layoutArea(); get('layout-editor').hidden = !area;
    get<HTMLButtonElement>('layout-center').hidden = layoutKind() === 'frame';
    for (const k of edges) get<HTMLInputElement>('layout-' + k).value = area?.numbers[k] ?? '';
    layoutProgress();
  }
  function invalidateLayout(kind: 'frame' | 'protection') {
    const scope = kind === 'frame' ? row().heroFrame : row().heroKeepClear;
    if (scope) scope.confirmation = null;
    invalidate(false);
  }
  function selectRemaining() {
    const selection = row().heroFrame ? 'frame' : row().heroKeepClear?.regions[0]?.id;
    if (selection) row().layoutSelection = selection; else delete row().layoutSelection;
    if (!row().heroFrame && !row().heroKeepClear) delete row().layoutEdge;
    modeTo('pan'); syncLayout(); paint();
  }
  function changeLayout(bounds: Region) {
    const current = layoutArea(); api.need(current, copy.layoutSelect);
    const candidate = structuredClone(row());
    const next = layoutKind() === 'frame' ? candidate.heroFrame : candidate.heroKeepClear?.regions.find(r => r.id === candidate.layoutSelection);
    api.need(next, copy.layoutSelect); next.bounds = bounds; api.layoutGeometry(candidate, item());
    if (api.sameBounds(current.bounds, bounds) && api.sameNumbers(current.numbers, api.boundsNumbers(bounds))) return;
    current.bounds = bounds; current.numbers = api.boundsNumbers(bounds); invalidateLayout(layoutKind());
    syncLayout(); paint(); progress(); get('message').hidden = true;
  }
  function frameAt(p: NativePoint): Region {
    const frame = row().heroFrame; api.need(frame, copy.layoutSelect);
    const edge = get<HTMLSelectElement>('layout-edge').value;
    api.need(edge !== 'move', copy.layoutFrameMove);
    return { ...frame.bounds, [edge]: edge === 'left' ? p.floorX : edge === 'right' ? p.ceilX : edge === 'top' ? p.floorY : p.ceilY };
  }
  function editLayout(focus = true) {
    try {
      api.need(layoutArea(), copy.layoutSelect);
      if (layoutKind() === 'frame') api.need(get<HTMLSelectElement>('layout-edge').value !== 'move', copy.layoutFrameMove);
      modeTo(layoutKind()); if (focus) svg.focus({ preventScroll: true });
    } catch (error) { say(issue(error), get('layout-edit')); }
  }
  button('add-frame', () => {
    if (row().heroFrame) return;
    const bounds = { left: 0, top: 0, right: item().width, bottom: item().height };
    row().heroFrame = { sourceSha256: row().sourceSha256, bounds, numbers: api.boundsNumbers(bounds), confirmation: null };
    row().layoutSelection = 'frame'; row().layoutEdge = 'top'; invalidateLayout('frame'); syncLayout(); editLayout(); paint();
  });
  button('add-area', () => {
    try {
      api.need((row().heroKeepClear?.regions.length ?? 0) < 8, copy.layoutLimit);
      const g = row().heroKeepClear ?? { sourceSha256: row().sourceSha256, regions: [], nextId: 1, confirmation: null };
      api.need(g.nextId < 1000000, copy.layoutLimit);
      const id = `area-${g.nextId++}`; g.regions.push({ id, bounds: null, numbers: api.boundsNumbers(null) });
      row().heroKeepClear = g; row().layoutSelection = id; invalidateLayout('protection'); syncLayout(); modeTo('protection'); paint();
    } catch (error) { say(issue(error), get('add-area')); }
  });
  button('layout-remove', () => {
    if (!layoutArea()) return;
    const kind = layoutKind();
    if (kind === 'frame') delete row().heroFrame;
    else row().heroKeepClear!.regions = row().heroKeepClear!.regions.filter(r => r.id !== row().layoutSelection);
    invalidateLayout(kind); selectRemaining(); progress();
  });
  button('remove-protection', () => {
    if (!row().heroKeepClear) return;
    delete row().heroKeepClear; invalidate(false); selectRemaining(); progress();
  });
  button('layout-edit', editLayout);
  button('layout-center', () => {
    if (layoutKind() === 'frame' || !layoutArea()) return;
    const f = row().heroFrame?.bounds ?? { left: 0, top: 0, right: item().width, bottom: item().height };
    const w = Math.max(1, Math.floor((f.right - f.left) / 10)), h = Math.max(1, Math.floor((f.bottom - f.top) / 10));
    const left = Math.floor((f.left + f.right - w) / 2), top = Math.floor((f.top + f.bottom - h) / 2);
    try { changeLayout({ left, top, right: left + w, bottom: top + h }); editLayout(); }
    catch (error) { say(issue(error), get('layout-center')); }
  });
  get<HTMLSelectElement>('layout-target').addEventListener('change', () => {
    row().layoutSelection = get<HTMLSelectElement>('layout-target').value; revision++; dirty = true; saveState();
    if (layoutKind() === 'frame' && row().layoutEdge === 'move') row().layoutEdge = 'top';
    syncLayout(); editLayout(false); paint();
  });
  get<HTMLSelectElement>('layout-edge').addEventListener('change', () => {
    if (!layoutArea()) return;
    row().layoutEdge = get<HTMLSelectElement>('layout-edge').value as keyof Region | 'move'; revision++; dirty = true; saveState(); editLayout(false);
  });
  for (const k of edges) get<HTMLInputElement>('layout-' + k).addEventListener('input', () => {
    const area = layoutArea(); if (!area) return;
    area.numbers[k] = get<HTMLInputElement>('layout-' + k).value; invalidateLayout(layoutKind()); progress();
  });
  button('layout-apply', () => {
    try {
      const n = layoutArea()?.numbers; api.need(n && edges.every(k => /^\d+$/u.test(n[k]) && Number.isSafeInteger(Number(n[k]))), copy.layoutFour);
      changeLayout({ left: +n.left, top: +n.top, right: +n.right, bottom: +n.bottom });
    } catch (error) { say(copy.unsafe + issue(error), get('layout-apply')); }
  });
  button('layout-reset', () => {
    const area = layoutArea(); if (!area || api.sameNumbers(area.numbers, api.boundsNumbers(area.bounds))) return;
    area.numbers = api.boundsNumbers(area.bounds); invalidateLayout(layoutKind()); syncLayout(); progress();
  });
  for (const kind of ['frame', 'protection'] as const) get<HTMLInputElement>('confirm-' + kind).addEventListener('change', e => {
    const s = kind === 'frame' ? row().heroFrame : row().heroKeepClear;
    if (!s) { (e.target as HTMLInputElement).checked = false; return; }
    invalidateLayout(kind);
    try { if ((e.target as HTMLInputElement).checked) { api.readyScope(row(), item(), kind); s.confirmation = api.scope(data.context, row(), kind); } }
    catch (error) { say(issue(error), e.target as HTMLElement); }
    if (s.confirmation) modeTo('pan'); else progress();
  });
  get<HTMLDetailsElement>('layout').addEventListener('toggle', () => {
    // An opening toggle can arrive after an explicit layout selection; cancel only its pointer preview.
    if (get<HTMLDetailsElement>('layout').open && (mode === 'frame' || mode === 'protection')) cancelGesture();
    else modeTo('pan');
    sizeView();
  });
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
      } else if (g.kind === 'frame') changeLayout(frameAt(end));
      else if (g.kind === 'protection') changeLayout(api.box(g.start, end));
      else {
        changeGeometry({ region: api.box(g.start, end), anchor: null });
        modeTo('anchor');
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
    if (mode === 'frame' || mode === 'protection') {
      try {
        const r = layoutArea()?.bounds; api.need(r, copy.layoutSelect);
        const edge = get<HTMLSelectElement>('layout-edge').value, dx = vector[0] * (e.shiftKey ? 10 : 1), dy = vector[1] * (e.shiftKey ? 10 : 1);
        if (edge === 'move') {
          api.need(mode !== 'frame', copy.layoutFrameMove);
          changeLayout({ left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy });
        } else {
          const delta = edge === 'left' || edge === 'right' ? dx : dy;
          if (delta !== 0) changeLayout({ ...r, [edge]: r[edge as keyof Region] + delta });
        }
      } catch (error) { say(copy.unsafe + issue(error)); }
      return;
    }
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
  get('nudge').addEventListener('change', () => modeTo('pan'));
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
    if (mark().confirmation) modeTo('pan'); else progress();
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
  new ResizeObserver(() => {
    if (get<HTMLDetailsElement>('layout').open) { cancelGesture(); sizeView(); }
  }).observe(get('layout-body'));
  window.addEventListener('scroll', () => { if (gesture) { cancelGesture(); say(copy.cancelled); } });
  get('viewport').addEventListener('scroll', () => { if (gesture) { cancelGesture(); say(copy.cancelled); } });
  for (const i of data.context.items) {
    const option = document.createElement('option'); option.value = i.id; get<HTMLSelectElement>('products').append(option);
  }
  setText('attest-label', copy.attest(data.context.designer)); setText('license', copy.license(data.context.license));
  show();
}
