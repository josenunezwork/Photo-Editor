import { useEffect, useMemo, useRef, useState, type ChangeEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, QrCode, Upload, X } from 'lucide-react';

import { defaultCodeLayerName, encodeBarcode, formatQrPayload } from '@/lib/codes/barcodes';
import {
  buildCodeVectorContent,
  sourceBoxFromCodeVector,
  type BuiltCodeResult,
  type CodeBox,
} from '@/lib/codes/codeVector';
import {
  scanCheckRenderSize,
  verifyRenderedCode,
  type RgbaImage,
  type ScanCheckResult,
  type ScanFixPatch,
} from '@/lib/codes/scanCheck';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { hasBrandKitLogo, loadBrandKitColors, type BrandKitColor } from '@/lib/library/brandKitColors';
import { svgPathData } from '@/lib/vector/svgPathData';
import {
  hasVectorCodeLogo,
  primeVectorCodeLogo,
  primeVectorCodeLogoAsync,
  renderVectorToPixels,
  vectorCodeLogoRect,
} from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import {
  MAX_CODE_LOGO_DATA_URL_LEN,
  validateVectorContent,
  type QrContentType,
  type QrDotStyle,
  type QrEyeStyle,
  type VectorCodeKind,
  type VectorCodeLogo,
  type VectorCodeSpec,
  type VectorPath,
} from '@/model/VectorContent';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import { isPhotoSheetBackdrop, PHOTO_SHEET_OVERLAY_CLASS, photoPointAt, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { Dialog } from '@/ui/primitives/Dialog';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BUTTON_SEGMENT } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { TEXT_AREA_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { useCodeDialogStore } from './codeDialogStore';

const SAMPLE_EDGE = 256;
const LOGO_FALLBACK_SIDES: readonly number[] = [256, 192, 160, 128, 96];

type BarcodeKind = Exclude<VectorCodeKind, 'qr'>;
type QrFieldsByType = Record<QrContentType, Record<string, string>>;

const QR_TYPE_ITEMS: ReadonlyArray<{ value: QrContentType; label: string }> = [
  { value: 'url', label: 'Link' },
  { value: 'text', label: 'Text' },
  { value: 'wifi', label: 'Wi-Fi' },
  { value: 'contact', label: 'Contact' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
];

const BARCODE_ITEMS: ReadonlyArray<{ value: BarcodeKind; label: string }> = [
  { value: 'ean13', label: 'EAN-13' },
  { value: 'upca', label: 'UPC-A' },
  { value: 'code128', label: 'Code 128' },
];

const DEFAULT_BARCODE_VALUES: Readonly<Record<BarcodeKind, string>> = {
  ean13: '400638133393',
  upca: '03600029145',
  code128: 'SKU-1042',
};

const DOT_ITEMS: ReadonlyArray<{ value: QrDotStyle; label: string }> = [
  { value: 'square', label: 'Square' },
  { value: 'round', label: 'Round' },
];

const EYE_ITEMS: ReadonlyArray<{ value: QrEyeStyle; label: string }> = [
  { value: 'square', label: 'Square' },
  { value: 'rounded', label: 'Rounded' },
  { value: 'circle', label: 'Circle' },
];

const DEFAULT_QR_SPEC: VectorCodeSpec = {
  kind: 'qr',
  qrType: 'url',
  fields: { url: 'https://example.com' },
  foreground: '#000000',
  background: '#ffffff',
  backgroundEnabled: true,
  ecLevel: 'M',
  dotStyle: 'square',
  eyeStyle: 'square',
  quietZone: 4,
};

function emptyQrFields(): QrFieldsByType {
  return {
    url: { url: 'https://example.com' },
    text: {},
    wifi: { security: 'WPA' },
    contact: {},
    email: {},
    phone: {},
  };
}

function boxesOverlap(a: CodeBox, b: CodeBox, gap: number): boolean {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

function existingCodeBoxes(doc: Document, excludeId?: string): CodeBox[] {
  const boxes: CodeBox[] = [];
  for (const layer of doc.layers) {
    if (layer.id === excludeId || !layer.vector?.code || !layerHasVisibleAncestry(doc, layer)) continue;
    const b = layerContentBounds(layer);
    if (b.w > 0 && b.h > 0) boxes.push(b);
  }
  return boxes;
}

function defaultBoxFor(kind: VectorCodeKind, doc: Document, excludeId?: string): CodeBox {
  const short = Math.min(doc.width, doc.height);
  const pad = Math.round(short * 0.05);
  let w: number;
  let h: number;
  if (kind === 'qr') {
    w = Math.max(120, Math.min(Math.round(short * 0.28), Math.round(short * 0.85)));
    h = w;
  } else {
    const maxW = doc.width <= 360 ? Math.round(doc.width * 0.92) : Math.round(doc.width * 0.88);
    w = Math.max(Math.min(276, maxW), Math.min(Math.round(doc.width * 0.42), maxW));
    h = Math.max(104, Math.min(Math.round(doc.height * 0.85), Math.round(w * 0.42)));
  }
  const rx = Math.max(0, doc.width - w - pad);
  const by = Math.max(0, doc.height - h - pad);
  const lx = Math.min(pad, rx);
  const ty = Math.min(pad, by);
  const candidates: CodeBox[] = [
    { x: rx, y: by, w, h },
    { x: lx, y: by, w, h },
    { x: rx, y: ty, w, h },
    { x: lx, y: ty, w, h },
    { x: Math.max(0, Math.round((doc.width - w) / 2)), y: Math.max(0, Math.round((doc.height - h) / 2)), w, h },
  ];
  const taken = existingCodeBoxes(doc, excludeId);
  const gap = Math.max(8, Math.round(short * 0.02));
  return candidates.find((c) => !taken.some((t) => boxesOverlap(c, t, gap))) ?? candidates[0]!;
}

function sourceToDoc(layer: Layer | null, pt: Point): Point {
  if (!layer) return pt;
  return trySourceToDocumentPoint(layer, pt) ?? { x: pt.x + layer.offset.x, y: pt.y + layer.offset.y };
}

function docToSource(layer: Layer | null, pt: Point): Point {
  if (!layer) return pt;
  return tryDocumentToSourcePoint(layer, pt) ?? { x: pt.x - layer.offset.x, y: pt.y - layer.offset.y };
}

/** Source pixels to document pixels as an SVG `matrix(...)` when affine (rotation, flip, scale); null for perspective. */
function layerSvgMatrix(layer: Layer): { readonly css: string; readonly scale: number } | null {
  const { w, h } = layerSourceSize(layer);
  if (!(w > 0) || !(h > 0)) return null;
  const origin = trySourceToDocumentPoint(layer, { x: 0, y: 0 });
  const right = trySourceToDocumentPoint(layer, { x: w, y: 0 });
  const down = trySourceToDocumentPoint(layer, { x: 0, y: h });
  const far = trySourceToDocumentPoint(layer, { x: w, y: h });
  if (!origin || !right || !down || !far) return null;
  if (Math.hypot(right.x + down.x - origin.x - far.x, right.y + down.y - origin.y - far.y) > 0.05) return null;
  const a = (right.x - origin.x) / w;
  const b = (right.y - origin.y) / w;
  const c = (down.x - origin.x) / h;
  const d = (down.y - origin.y) / h;
  const scale = Math.max(0.05, (Math.hypot(a, b) + Math.hypot(c, d)) / 2);
  const f = (v: number) => Number(v.toFixed(6)).toString();
  return { css: `matrix(${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(origin.x)} ${f(origin.y)})`, scale };
}

function mapPathToDocument(layer: Layer, path: VectorPath): VectorPath {
  return {
    subpaths: path.subpaths.map((sub) => ({
      closed: sub.closed,
      anchors: sub.anchors.map((a) => ({
        ...sourceToDoc(layer, a),
        ...(a.hIn ? { hIn: sourceToDoc(layer, a.hIn) } : {}),
        ...(a.hOut ? { hOut: sourceToDoc(layer, a.hOut) } : {}),
      })),
    })),
  };
}

interface DisplayedMetrics {
  readonly corners: readonly [Point, Point, Point, Point];
  readonly displayW: number;
  readonly displayH: number;
  readonly docBounds: CodeBox;
}

function displayedMetrics(layer: Layer | null, box: CodeBox): DisplayedMetrics {
  const tl = sourceToDoc(layer, { x: box.x, y: box.y });
  const tr = sourceToDoc(layer, { x: box.x + box.w, y: box.y });
  const br = sourceToDoc(layer, { x: box.x + box.w, y: box.y + box.h });
  const bl = sourceToDoc(layer, { x: box.x, y: box.y + box.h });
  const xs = [tl.x, tr.x, br.x, bl.x];
  const ys = [tl.y, tr.y, br.y, bl.y];
  const minX = Math.min(...xs), minY = Math.min(...ys);
  return {
    corners: [tl, tr, br, bl],
    displayW: Math.max(1, Math.hypot(tr.x - tl.x, tr.y - tl.y)),
    displayH: Math.max(1, Math.hypot(bl.x - tl.x, bl.y - tl.y)),
    docBounds: { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY },
  };
}

/** Decode an uploaded or brand-kit logo image and compress until within `MAX_CODE_LOGO_DATA_URL_LEN`. */
async function decodeLogoSource(blob: Blob): Promise<VectorCodeLogo | null> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    const maxNatural = Math.max(nw, nh);

    for (const maxSide of LOGO_FALLBACK_SIDES) {
      const scale = Math.min(1, maxSide / maxNatural);
      const cw = Math.max(1, Math.round(nw * scale));
      const ch = Math.max(1, Math.round(nh * scale));
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, cw, ch);

      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.startsWith('data:image/png;') && pngUrl.length <= MAX_CODE_LOGO_DATA_URL_LEN) {
        primeVectorCodeLogo(pngUrl, canvas);
        return { dataUrl: pngUrl, ratio: nw / nh, scale: 0.2 };
      }

      for (const quality of [0.9, 0.8, 0.68]) {
        const webpUrl = canvas.toDataURL('image/webp', quality);
        if (webpUrl.startsWith('data:image/webp;') && webpUrl.length <= MAX_CODE_LOGO_DATA_URL_LEN) {
          primeVectorCodeLogo(webpUrl, canvas);
          return { dataUrl: webpUrl, ratio: nw / nh, scale: 0.2 };
        }
      }

      if (maxSide <= 160) {
        const flat = globalThis.document.createElement('canvas');
        flat.width = cw;
        flat.height = ch;
        const fctx = flat.getContext('2d');
        if (fctx) {
          fctx.fillStyle = '#ffffff';
          fctx.fillRect(0, 0, cw, ch);
          fctx.drawImage(canvas, 0, 0);
          for (const quality of [0.85, 0.72]) {
            const jpgUrl = flat.toDataURL('image/jpeg', quality);
            if (jpgUrl.startsWith('data:image/jpeg;') && jpgUrl.length <= MAX_CODE_LOGO_DATA_URL_LEN) {
              primeVectorCodeLogo(jpgUrl, flat);
              return { dataUrl: jpgUrl, ratio: nw / nh, scale: 0.2 };
            }
          }
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Extract background photo pixels behind `box` (through `editLayer`'s transform when editing) from the composite sample. */
function cropPhotoPatch(
  sample: RgbaImage,
  doc: Pick<Document, 'width' | 'height'>,
  box: CodeBox,
  outW: number,
  outH: number,
  editLayer: Layer | null,
): RgbaImage {
  const data = new Uint8ClampedArray(outW * outH * 4);
  const sxScale = sample.width / Math.max(1, doc.width);
  const syScale = sample.height / Math.max(1, doc.height);
  for (let y = 0; y < outH; y += 1) {
    const localY = box.y + ((y + 0.5) / outH) * box.h;
    for (let x = 0; x < outW; x += 1) {
      const localX = box.x + ((x + 0.5) / outW) * box.w;
      const docPt = editLayer ? sourceToDoc(editLayer, { x: localX, y: localY }) : { x: localX, y: localY };
      const sx = Math.max(0, Math.min(sample.width - 1, Math.floor(docPt.x * sxScale)));
      const sy = Math.max(0, Math.min(sample.height - 1, Math.floor(docPt.y * syScale)));
      const src = (sy * sample.width + sx) * 4;
      const dst = (y * outW + x) * 4;
      data[dst] = sample.data[src]!;
      data[dst + 1] = sample.data[src + 1]!;
      data[dst + 2] = sample.data[src + 2]!;
      data[dst + 3] = 255;
    }
  }
  return { width: outW, height: outH, data };
}

/** Live draggable preview drawn directly on the photo workspace without mutating the document. */
function CodeOnPhoto({
  box,
  built,
  document,
  editLayer,
  onMove,
}: {
  box: CodeBox;
  built: BuiltCodeResult;
  document: Document;
  editLayer: Layer | null;
  onMove: (next: CodeBox) => void;
}) {
  const viewport = useEditorStore((state) => state.viewport);
  const workspace = globalThis.document.getElementById('canvas-workspace');
  const boxRef = useRef(box);
  boxRef.current = box;
  const editLayerRef = useRef(editLayer);
  editLayerRef.current = editLayer;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  // Let the person drag the live preview straight across the photo through the clear sheet backdrop.
  useEffect(() => {
    let drag: { startX: number; startY: number; startDoc: Point; orig: CodeBox } | null = null;
    let cursorNode: HTMLElement | null = null;
    const setCursor = (node: HTMLElement | null, value: string) => {
      if (cursorNode && cursorNode !== node) cursorNode.style.cursor = '';
      cursorNode = value ? node : null;
      if (node) node.style.cursor = value;
    };
    const isOverCode = (clientX: number, clientY: number): Point | null => {
      const pt = photoPointAt(clientX, clientY);
      if (!pt) return null;
      const cur = boxRef.current;
      const localPt = docToSource(editLayerRef.current, pt);
      return localPt.x >= cur.x && localPt.x <= cur.x + cur.w && localPt.y >= cur.y && localPt.y <= cur.y + cur.h ? pt : null;
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !isPhotoSheetBackdrop(event.target)) return;
      const pt = isOverCode(event.clientX, event.clientY);
      if (!pt) return;
      event.preventDefault();
      drag = { startX: event.clientX, startY: event.clientY, startDoc: pt, orig: boxRef.current };
      setCursor(event.target, 'grabbing');
    };
    const onMoveWin = (event: PointerEvent) => {
      if (!drag) {
        if (isPhotoSheetBackdrop(event.target)) {
          setCursor(event.target, isOverCode(event.clientX, event.clientY) ? 'grab' : '');
        } else if (cursorNode) {
          setCursor(cursorNode, '');
        }
        return;
      }
      const zoom = Math.max(0.05, useEditorStore.getState().viewport.zoom);
      const curDoc: Point = {
        x: drag.startDoc.x + (event.clientX - drag.startX) / zoom,
        y: drag.startDoc.y + (event.clientY - drag.startY) / zoom,
      };
      const layer = editLayerRef.current;
      const from = docToSource(layer, drag.startDoc);
      const to = docToSource(layer, curDoc);
      onMoveRef.current({
        ...drag.orig,
        x: Math.round(drag.orig.x + (to.x - from.x)),
        y: Math.round(drag.orig.y + (to.y - from.y)),
      });
    };
    const onUp = () => {
      if (!drag) return;
      drag = null;
      if (cursorNode) setCursor(cursorNode, 'grab');
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMoveWin);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      if (cursorNode) cursorNode.style.cursor = '';
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMoveWin);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  if (!workspace) return null;
  const { panX, panY, zoom } = viewport;
  const logo = built.content.code?.logo;
  const logoRect = logo ? vectorCodeLogoRect(built.content) : null;
  const matrix = editLayer ? layerSvgMatrix(editLayer) : null;
  const perspectiveEdit = editLayer && !matrix ? editLayer : null;
  const strokeScale = Math.max(0.2, zoom * (matrix?.scale ?? 1));
  const outlineCorners = perspectiveEdit ? displayedMetrics(perspectiveEdit, box).corners : null;

  const shapeNodes = built.content.shapes.map((shape) => (
    <path
      d={svgPathData(perspectiveEdit ? mapPathToDocument(perspectiveEdit, shape.path) : shape.path)}
      fill={shape.fill.enabled ? shape.fill.color : 'none'}
      fillOpacity={shape.fill.alpha}
      fillRule="nonzero"
      key={shape.id}
      stroke={shape.stroke.enabled ? shape.stroke.color : 'none'}
      strokeLinecap={shape.stroke.cap ?? 'round'}
      strokeLinejoin={shape.stroke.join ?? 'round'}
      strokeWidth={shape.stroke.enabled ? shape.stroke.width : 0}
    />
  ));

  const logoNode = logo && logoRect && !perspectiveEdit ? (
    <image
      height={logoRect.h}
      href={logo.dataUrl}
      preserveAspectRatio="xMidYMid meet"
      width={logoRect.w}
      x={logoRect.x}
      y={logoRect.y}
    />
  ) : null;

  // Calm dual-contrast hairline frame with subtle corner ticks, matching CanvasEdgesOnPhoto.
  const px = 1 / strokeScale;
  const tick = Math.min(10 * px, Math.min(box.w, box.h) * 0.2);
  const cornerD = !outlineCorners
    ? [
        `M ${box.x} ${box.y + tick} V ${box.y} H ${box.x + tick}`,
        `M ${box.x + box.w - tick} ${box.y} H ${box.x + box.w} V ${box.y + tick}`,
        `M ${box.x + box.w} ${box.y + box.h - tick} V ${box.y + box.h} H ${box.x + box.w - tick}`,
        `M ${box.x + tick} ${box.y + box.h} H ${box.x} V ${box.y + box.h - tick}`,
      ].join(' ')
    : '';
  const outlineNode = outlineCorners ? (
    <>
      <polygon fill="transparent" points={outlineCorners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} stroke="rgba(0,0,0,0.45)" strokeWidth={2.2 / Math.max(0.2, zoom)} />
      <polygon fill="transparent" points={outlineCorners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} stroke="rgba(255,255,255,0.9)" strokeWidth={1 / Math.max(0.2, zoom)} />
    </>
  ) : (
    <>
      <rect fill="transparent" height={box.h} stroke="rgba(0,0,0,0.42)" strokeWidth={2 * px} width={box.w} x={box.x} y={box.y} />
      <rect fill="transparent" height={box.h} stroke="rgba(255,255,255,0.9)" strokeWidth={px} width={box.w} x={box.x} y={box.y} />
      <path d={cornerD} fill="none" stroke="rgba(0,0,0,0.55)" strokeLinecap="square" strokeWidth={3.5 * px} />
      <path d={cornerD} fill="none" stroke="#ffffff" strokeLinecap="square" strokeWidth={1.8 * px} />
    </>
  );

  return createPortal(
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 z-10"
      data-code-preview=""
      height={document.height * zoom}
      style={{ transform: `translate(${panX.toString()}px, ${panY.toString()}px)` }}
      viewBox={`0 0 ${document.width.toString()} ${document.height.toString()}`}
      width={document.width * zoom}
    >
      {matrix ? (
        <g transform={matrix.css}>
          {shapeNodes}
          {logoNode}
          {outlineNode}
        </g>
      ) : (
        <>
          {shapeNodes}
          {logoNode}
          {outlineNode}
        </>
      )}
    </svg>,
    workspace,
  );
}

function CodeField({
  className,
  disabled,
  inputClassName,
  inputRef,
  label,
  onChange,
  placeholder,
  type = 'text',
  value,
}: {
  className?: string;
  disabled?: boolean;
  inputClassName?: string;
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'email' | 'tel';
  value: string;
}) {
  return (
    <label className={className ? `block space-y-1 ${className}` : 'block space-y-1'}>
      <span className="text-[11px] text-secondary">{label}</span>
      <input
        className={inputClassName ? `${TEXT_FIELD_CLASS.dialog} ${inputClassName}` : TEXT_FIELD_CLASS.dialog}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder={placeholder}
        ref={inputRef}
        type={type}
        value={value}
      />
    </label>
  );
}

function SwatchDot({ color, label, active, onClick }: { color: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <Tooltip content={label} side="bottom">
      <button
        aria-label={label}
        aria-pressed={active}
        className={active
          ? 'focus-ring h-5 w-5 rounded-full ring-2 ring-primary ring-offset-1 ring-offset-elevated'
          : 'focus-ring h-5 w-5 rounded-full ring-1 ring-inset ring-border transition-transform duration-150 hover:scale-110'}
        onClick={onClick}
        style={{ background: color }}
        type="button"
      />
    </Tooltip>
  );
}

interface QrDraft {
  readonly spec: VectorCodeSpec;
  readonly box: CodeBox | null;
}

interface BarcodeDraft {
  readonly kind: BarcodeKind;
  readonly values: Record<BarcodeKind, string>;
  readonly box: CodeBox | null;
}

export function CodeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const previewLeaseRef = useRef<{ ownerToken: string; leaseToken: string } | null>(null);
  const submittingRef = useRef(false);
  const userPlacedRef = useRef(false);
  const qrFieldsRef = useRef<QrFieldsByType>(emptyQrFields());
  const qrDraftRef = useRef<QrDraft>({ spec: DEFAULT_QR_SPEC, box: null });
  const barcodeDraftRef = useRef<BarcodeDraft>({ kind: 'ean13', values: { ...DEFAULT_BARCODE_VALUES }, box: null });

  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const editLayerId = useCodeDialogStore((state) => state.editLayerId);
  const sheetStyle = usePhotoSheetOverPanels(open);
  const readSource = actions?.smallPhotoSource;

  const editLayer: Layer | null = useMemo(
    () => (editLayerId && document ? findLayerById(document.layers, editLayerId) ?? null : null),
    [document, editLayerId],
  );

  const [spec, setSpec] = useState<VectorCodeSpec>(DEFAULT_QR_SPEC);
  const [box, setBox] = useState<CodeBox>({ x: 40, y: 40, w: 280, h: 280 });
  const [photoSample, setPhotoSample] = useState<RgbaImage | null>(null);
  const [photoColors, setPhotoColors] = useState<readonly string[]>([]);
  const [brandColors, setBrandColors] = useState<readonly BrandKitColor[]>([]);
  const [brandHasLogo, setBrandHasLogo] = useState(false);
  const [scanResult, setScanResult] = useState<ScanCheckResult | null>(null);
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Initialize fields, source-space edit box, per-type draft maps, and photo/brand colors on open.
  useEffect(() => {
    if (!open || !document) return undefined;
    let live = true;
    submittingRef.current = false;
    userPlacedRef.current = false;
    setClampNotice(null);
    setInlineError(null);
    qrFieldsRef.current = emptyQrFields();

    const existing = editLayer?.vector?.code;
    if (existing && editLayer?.vector) {
      const cloned: VectorCodeSpec = {
        ...existing,
        fields: { ...existing.fields },
        ...(existing.logo ? { logo: { ...existing.logo } } : {}),
      };
      const recovered = sourceBoxFromCodeVector(editLayer.vector);
      const fallback = defaultBoxFor(existing.kind, document, editLayer.id);
      const initialBox: CodeBox = recovered && recovered.w > 16 && recovered.h > 16
        ? recovered
        : { x: fallback.x - editLayer.offset.x, y: fallback.y - editLayer.offset.y, w: fallback.w, h: fallback.h };
      setSpec(cloned);
      setBox(initialBox);
      if (cloned.kind === 'qr') {
        const type = cloned.qrType ?? 'url';
        qrFieldsRef.current[type] = { ...cloned.fields };
        qrDraftRef.current = { spec: cloned, box: initialBox };
        barcodeDraftRef.current = { kind: 'ean13', values: { ...DEFAULT_BARCODE_VALUES }, box: null };
      } else {
        qrDraftRef.current = {
          spec: { ...DEFAULT_QR_SPEC, foreground: cloned.foreground, background: cloned.background, backgroundEnabled: cloned.backgroundEnabled },
          box: null,
        };
        barcodeDraftRef.current = {
          kind: cloned.kind,
          values: { ...DEFAULT_BARCODE_VALUES, [cloned.kind]: cloned.fields.value ?? DEFAULT_BARCODE_VALUES[cloned.kind] },
          box: initialBox,
        };
      }
      if (existing.logo) void primeVectorCodeLogoAsync(existing.logo.dataUrl);
    } else {
      const initialBox = defaultBoxFor('qr', document);
      setSpec(DEFAULT_QR_SPEC);
      setBox(initialBox);
      qrDraftRef.current = { spec: DEFAULT_QR_SPEC, box: initialBox };
      barcodeDraftRef.current = { kind: 'ean13', values: { ...DEFAULT_BARCODE_VALUES }, box: null };
    }

    let sampled: RgbaImage | null = null;
    try {
      const targetDoc = editLayer
        ? { ...document, layers: document.layers.filter((l) => l.id !== editLayer.id), revision: nextTransientRenderRevision(0) }
        : document;
      const cap = readSource?.()?.renderer.captureCompositeSample?.(targetDoc, SAMPLE_EDGE);
      if (cap) sampled = { width: cap.width, height: cap.height, data: Uint8ClampedArray.from(cap.data) };
    } catch {
      sampled = null;
    }
    setPhotoSample(sampled);

    if (sampled) {
      void pictureMainColors(sampled).catch(() => []).then((colors) => {
        if (live) setPhotoColors(colors.slice(0, 5));
      });
    } else {
      setPhotoColors([]);
    }
    void loadBrandKitColors().then((colors) => { if (live) setBrandColors(colors.slice(0, 5)); });
    void hasBrandKitLogo().then((has) => { if (live) setBrandHasLogo(has); });

    return () => { live = false; };
  }, [document, editLayer, open, readSource]);

  // Suppress the live committed layer on the WebGL canvas while editing it so preview never shows double vision.
  useEffect(() => {
    if (!open || !document || !editLayer || !editLayer.visible || !actions?.previewTransientDocument) {
      return undefined;
    }
    const ownerToken = createId('code-edit-preview');
    const previewDocument: Document = {
      ...document,
      layers: document.layers.map((layer) => (layer.id === editLayer.id ? { ...layer, visible: false } : layer)),
    };
    const result = actions.previewTransientDocument({
      kind: 'show',
      ownerToken,
      sourceDocument: document,
      previewDocument,
      affectedEffectNodeIds: [],
      presentation: { announceCleared: '', announceShown: '', visualLabel: '' },
    });
    if (result.code !== 'shown') return undefined;
    const lease = { ownerToken, leaseToken: result.leaseToken };
    previewLeaseRef.current = lease;
    return () => {
      if (previewLeaseRef.current === lease) previewLeaseRef.current = null;
      actions.previewTransientDocument?.({ kind: 'clear', ownerToken: lease.ownerToken, leaseToken: lease.leaseToken });
    };
  }, [actions, document, editLayer, open]);

  const built = useMemo(() => buildCodeVectorContent(spec, box), [spec, box]);
  const qrPayload = useMemo(
    () => (spec.kind === 'qr' ? formatQrPayload(spec.qrType ?? 'url', spec.fields) : ''),
    [spec.kind, spec.qrType, spec.fields],
  );
  const barcodeCheck = useMemo(
    () => (spec.kind === 'qr' ? null : encodeBarcode(spec.kind, spec.fields.value ?? '')),
    [spec.kind, spec.fields.value],
  );
  const metrics = useMemo(() => displayedMetrics(editLayer, box), [editLayer, box]);

  // Debounced self-scan verification over the finished rendered pixels composited onto the photo.
  useEffect(() => {
    if (!open || !document || !built) {
      setScanResult(null);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (!active) return;
        const logoUrl = spec.logo?.dataUrl;
        if (logoUrl && !hasVectorCodeLogo(logoUrl)) {
          await primeVectorCodeLogoAsync(logoUrl);
          if (!active) return;
        }
        const { width: rw, height: rh } = scanCheckRenderSize(built, metrics.displayW, metrics.displayH);
        const scaledBuilt = buildCodeVectorContent(spec, { x: 0, y: 0, w: rw, h: rh });
        if (!scaledBuilt) return;
        const pixels = renderVectorToPixels(scaledBuilt.content, rw, rh);
        const codePixels: RgbaImage = { width: rw, height: rh, data: pixels };
        const photoUnder = photoSample ? cropPhotoPatch(photoSample, document, box, rw, rh, editLayer) : null;
        const clippedAtEdge = metrics.docBounds.x < 0
          || metrics.docBounds.y < 0
          || metrics.docBounds.x + metrics.docBounds.w > document.width
          || metrics.docBounds.y + metrics.docBounds.h > document.height;
        const displayScale = metrics.displayW / Math.max(1, box.w);
        const verifyBuilt: BuiltCodeResult = editLayer ? { ...built, modulePx: built.modulePx * displayScale } : built;
        const verifyBox: CodeBox = editLayer
          ? { x: metrics.docBounds.x, y: metrics.docBounds.y, w: metrics.displayW, h: metrics.displayH }
          : box;
        const res = verifyRenderedCode({
          spec,
          built: verifyBuilt,
          box: verifyBox,
          documentSize: { width: document.width, height: document.height },
          dpi: document.dpi || 300,
          codePixels,
          photoUnder,
          clippedAtEdge,
        });
        if (active) setScanResult(res);
      })();
    }, 90);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [box, built, document, editLayer, metrics, open, photoSample, spec]);

  const setField = (key: string, value: string) => {
    setInlineError(null);
    setSpec((cur) => {
      const nextFields = { ...cur.fields, [key]: value };
      if (cur.kind === 'qr') qrFieldsRef.current[cur.qrType ?? 'url'] = nextFields;
      return { ...cur, fields: nextFields };
    });
  };

  const switchQrType = (nextType: QrContentType) => {
    setInlineError(null);
    setSpec((cur) => {
      if (cur.kind !== 'qr' || (cur.qrType ?? 'url') === nextType) return cur;
      qrFieldsRef.current[cur.qrType ?? 'url'] = { ...cur.fields };
      return { ...cur, qrType: nextType, fields: { ...qrFieldsRef.current[nextType] } };
    });
  };

  const switchMode = (nextMode: 'qr' | 'barcode') => {
    if (!document) return;
    setInlineError(null);
    if (nextMode === 'qr' && spec.kind !== 'qr') {
      barcodeDraftRef.current = {
        kind: spec.kind,
        values: { ...barcodeDraftRef.current.values, [spec.kind]: spec.fields.value ?? '' },
        box,
      };
      const saved = qrDraftRef.current;
      const qrType = saved.spec.qrType ?? 'url';
      setSpec({
        ...saved.spec,
        fields: { ...qrFieldsRef.current[qrType] },
        ...(saved.spec.logo ? { logo: { ...saved.spec.logo } } : {}),
        foreground: spec.foreground,
        background: spec.background,
        backgroundEnabled: spec.backgroundEnabled,
      });
      if (saved.box) {
        setBox(saved.box);
      } else {
        const side = Math.max(120, Math.min(Math.round(Math.min(document.width, document.height) * 0.28), box.w));
        setBox({ x: box.x, y: box.y, w: side, h: side });
      }
    } else if (nextMode === 'barcode' && spec.kind === 'qr') {
      qrFieldsRef.current[spec.qrType ?? 'url'] = { ...spec.fields };
      qrDraftRef.current = {
        spec: { ...spec, fields: { ...spec.fields }, ...(spec.logo ? { logo: { ...spec.logo } } : {}) },
        box,
      };
      const saved = barcodeDraftRef.current;
      setSpec({
        kind: saved.kind,
        fields: { value: saved.values[saved.kind] },
        foreground: spec.foreground,
        background: spec.background,
        backgroundEnabled: spec.backgroundEnabled,
      });
      if (saved.box) {
        setBox(saved.box);
      } else if (!editLayer && !userPlacedRef.current) {
        setBox(defaultBoxFor(saved.kind, document));
      } else {
        const def = defaultBoxFor(saved.kind, document, editLayer?.id);
        const pad = Math.round(Math.min(document.width, document.height) * 0.05);
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const x = editLayer ? Math.round(cx - def.w / 2) : Math.max(pad, Math.min(document.width - def.w - pad, Math.round(cx - def.w / 2)));
        const y = editLayer ? Math.round(cy - def.h / 2) : Math.max(pad, Math.min(document.height - def.h - pad, Math.round(cy - def.h / 2)));
        setBox({ x, y, w: def.w, h: def.h });
      }
    }
  };

  const switchBarcodeKind = (nextKind: BarcodeKind) => {
    setInlineError(null);
    if (spec.kind === 'qr' || spec.kind === nextKind) return;
    barcodeDraftRef.current = {
      ...barcodeDraftRef.current,
      kind: nextKind,
      values: { ...barcodeDraftRef.current.values, [spec.kind]: spec.fields.value ?? '' },
    };
    setSpec((cur) => ({ ...cur, kind: nextKind, fields: { value: barcodeDraftRef.current.values[nextKind] } }));
  };

  const applyFix = (patch: ScanFixPatch) => {
    setInlineError(null);
    if (patch.spec) setSpec((cur) => ({ ...cur, ...patch.spec }));
    if (!patch.box || !document) return;
    if (!editLayer) {
      setBox((cur) => ({ ...cur, ...patch.box }));
      return;
    }
    setBox((cur) => {
      let next = { ...cur };
      if (patch.box!.w !== undefined || patch.box!.h !== undefined) {
        const scaleW = patch.box!.w !== undefined ? patch.box!.w / Math.max(1, metrics.displayW) : 1;
        const scaleH = patch.box!.h !== undefined ? patch.box!.h / Math.max(1, metrics.displayH) : scaleW;
        const nextW = Math.max(16, cur.w * scaleW);
        const nextH = spec.kind === 'qr' ? nextW : Math.max(16, cur.h * scaleH);
        next = { x: cur.x + (cur.w - nextW) / 2, y: cur.y + (cur.h - nextH) / 2, w: nextW, h: nextH };
      }
      const db = displayedMetrics(editLayer, next).docBounds;
      const shiftX = db.x < 0 ? -db.x : db.x + db.w > document.width ? document.width - (db.x + db.w) : 0;
      const shiftY = db.y < 0 ? -db.y : db.y + db.h > document.height ? document.height - (db.y + db.h) : 0;
      if (shiftX !== 0 || shiftY !== 0) {
        const centerDoc = { x: db.x + db.w / 2, y: db.y + db.h / 2 };
        const fromSrc = docToSource(editLayer, centerDoc);
        const toSrc = docToSource(editLayer, { x: centerDoc.x + shiftX, y: centerDoc.y + shiftY });
        next = { ...next, x: next.x + (toSrc.x - fromSrc.x), y: next.y + (toSrc.y - fromSrc.y) };
      }
      return next;
    });
  };

  const handleLogoFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setInlineError(null);
    const logo = await decodeLogoSource(file);
    if (logo) setSpec((cur) => ({ ...cur, logo, ecLevel: 'H' }));
    else setInlineError('Could not use that image as a logo. Try a smaller PNG, WebP or JPEG.');
  };

  const handleBrandLogo = async () => {
    setInlineError(null);
    try {
      const [{ readBrandKits }, { createBrandKitLogoStore }] = await Promise.all([
        import('@/lib/library/brandKitStore'),
        import('@/lib/library/brandKitLogoStore'),
      ]);
      const read = readBrandKits();
      if (read.status !== 'ok') return;
      const ref = read.kits.map((k) => k.logo ?? k.logoDark).find(Boolean);
      const bytes = ref ? await createBrandKitLogoStore().read(ref) : null;
      const logo = bytes ? await decodeLogoSource(new Blob([bytes], { type: 'image/png' })) : null;
      if (logo) setSpec((cur) => ({ ...cur, logo, ecLevel: 'H' }));
      else setInlineError('Could not use the brand logo image.');
    } catch {
      setInlineError('Could not load the brand logo.');
    }
  };

  const handleSizeCommit = (nextDisplayW: number) => {
    userPlacedRef.current = true;
    setClampNotice(null);
    setInlineError(null);
    if (!document) return;
    const clampedW = Math.max(48, Math.min(document.width, Math.round(nextDisplayW)));
    if (!editLayer) {
      const h = spec.kind === 'qr' ? clampedW : Math.max(48, Math.min(document.height, Math.round(clampedW * 0.44)));
      setBox((cur) => ({
        x: Math.max(0, Math.min(document.width - clampedW, Math.round(cur.x + (cur.w - clampedW) / 2))),
        y: Math.max(0, Math.min(document.height - h, Math.round(cur.y + (cur.h - h) / 2))),
        w: clampedW,
        h,
      }));
      return;
    }
    const factor = clampedW / Math.max(1, metrics.displayW);
    setBox((cur) => {
      const nextW = Math.max(16, cur.w * factor);
      const nextH = spec.kind === 'qr' ? nextW : Math.max(16, cur.h * factor);
      return { x: cur.x + (cur.w - nextW) / 2, y: cur.y + (cur.h - nextH) / 2, w: nextW, h: nextH };
    });
  };

  const handleSubmit = async () => {
    if (submittingRef.current || !document || !built) return;
    submittingRef.current = true;
    setInlineError(null);
    try {
      if (spec.logo && !hasVectorCodeLogo(spec.logo.dataUrl)) {
        await primeVectorCodeLogoAsync(spec.logo.dataUrl);
      }
      const state = useEditorStore.getState();
      if (state.document !== document) return;
      const validated = validateVectorContent(built.content);
      if (!validated) {
        setInlineError('Could not save this code. Check the logo image or fields.');
        return;
      }
      if (editLayer) {
        const beforeDoc = state.document;
        state.updateVectorContent(editLayer.id, validated, spec.kind === 'qr' ? 'Edit QR code' : 'Edit barcode');
        if (useEditorStore.getState().document === beforeDoc) {
          setInlineError('Could not save changes to this layer.');
          return;
        }
        const lease = previewLeaseRef.current;
        if (lease) {
          previewLeaseRef.current = null;
          actions?.previewTransientDocument?.({ kind: 'clear', ownerToken: lease.ownerToken, leaseToken: lease.leaseToken });
        }
      } else {
        const ok = state.addVectorLayer(validated, defaultCodeLayerName(spec), spec.kind === 'qr' ? 'Add QR code' : 'Add barcode');
        if (!ok) {
          setInlineError('Could not add the code layer.');
          return;
        }
        state.setActiveTool('move');
      }
      onOpenChange(false);
    } finally {
      submittingRef.current = false;
    }
  };

  const isQr = spec.kind === 'qr';
  const qrType = spec.qrType ?? 'url';
  const dpi = document?.dpi || 300;
  const mmW = Math.round((metrics.displayW / dpi) * 25.4);
  const mmH = Math.round((metrics.displayH / dpi) * 25.4);
  const title = editLayer ? (isQr ? 'Edit QR Code' : 'Edit Barcode') : (isQr ? 'Add QR Code' : 'Add Barcode');
  const submitLabel = editLayer ? 'Save Changes' : (isQr ? 'Add QR Code' : 'Add Barcode');

  const qrOverflow = isQr && !built && qrPayload.length > 0;
  const missingHint = built
    ? null
    : qrOverflow
      ? (spec.logo ? 'Too much text with a logo. Shorten it or remove the logo.' : 'Too much text for a QR code. Shorten it so it fits.')
      : isQr
        ? 'Enter what the code should hold.'
        : spec.kind === 'ean13'
          ? 'Enter 12 digits (13 with check digit).'
          : spec.kind === 'upca'
            ? 'Enter 11 digits (12 with check digit).'
            : (spec.fields.value ?? '').length > 80
              ? 'Too long for Code 128 (up to 80 characters).'
              : (spec.fields.value ?? '').length > 0
                ? 'Use standard letters, digits or symbols.'
                : 'Enter the text for the barcode.';

  // Keep WEP selectable only when editing a saved WEP code; default new Wi-Fi cards to WPA or Open.
  const wifiSecurity = spec.fields.security || 'WPA';
  const wifiItems = wifiSecurity === 'WEP'
    ? [{ value: 'WPA', label: 'WPA' }, { value: 'WEP', label: 'WEP' }, { value: 'nopass', label: 'Open' }]
    : [{ value: 'WPA', label: 'WPA' }, { value: 'nopass', label: 'Open' }];

  const inkPalette = useMemo(() => {
    const seen = new Set<string>(['#000000']);
    const list: Array<{ hex: string; label: string }> = [{ hex: '#000000', label: 'Black' }];
    for (const hex of photoColors) {
      const key = hex.toLowerCase();
      if (!seen.has(key)) { seen.add(key); list.push({ hex, label: `Photo ${hex.toUpperCase()}` }); }
    }
    for (const { hex, kit } of brandColors) {
      const key = hex.toLowerCase();
      if (!seen.has(key)) { seen.add(key); list.push({ hex, label: `${kit} ${hex.toUpperCase()}` }); }
    }
    return list.slice(0, 7);
  }, [brandColors, photoColors]);

  const footer = (
    <div className="flex w-full items-center justify-between gap-2">
      <span className="min-w-0 truncate text-[11px] text-secondary">{missingHint ?? ''}</span>
      <div className="flex shrink-0 items-center gap-2">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">Cancel</button>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          data-dialog-form-submit
          disabled={!built}
          onClick={() => void handleSubmit()}
          type="button"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {open && document && built ? (
        <CodeOnPhoto box={box} built={built} document={document} editLayer={editLayer} onMove={(next) => { userPlacedRef.current = true; setBox(next); }} />
      ) : null}
      <Dialog
        dismissable={false}
        escapeDismissable
        footer={footer}
        icon={QrCode}
        initialFocusRef={firstInputRef}
        onOpenChange={onOpenChange}
        open={open}
        overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
        scrollHint
        subtitle="Made on this device · Never expires"
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(420px,calc(100vw-24px))]"
        title={title}
        tone="tool"
      >
        <div className="space-y-3">
          <div className="[&_.control-segment]:flex-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full">
            <ToggleGroup
              items={[{ value: 'qr', label: 'QR Code' }, { value: 'barcode', label: 'Barcode' }]}
              label="Code kind"
              onValueChange={(value) => switchMode(value as 'qr' | 'barcode')}
              value={isQr ? 'qr' : 'barcode'}
            />
          </div>

          {isQr ? (
            <>
              <div className="control-segmented grid w-full grid-cols-3 gap-0.5 rounded bg-control-fill p-0.5">
                {QR_TYPE_ITEMS.map((item) => {
                  const active = qrType === item.value;
                  return (
                    <button
                      aria-pressed={active}
                      className={`${BUTTON_SEGMENT} w-full`}
                      data-state={active ? 'on' : 'off'}
                      key={item.value}
                      onClick={() => switchQrType(item.value)}
                      type="button"
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {qrType === 'url' ? (
                <CodeField inputRef={firstInputRef} label="Link address" onChange={(v) => setField('url', v)} placeholder="https://example.com" value={spec.fields.url ?? ''} />
              ) : null}

              {qrType === 'text' ? (
                <label className="block space-y-1">
                  <span className="text-[11px] text-secondary">Text</span>
                  <textarea
                    className={`${TEXT_AREA_CLASS.dialog} h-16 resize-none`}
                    onChange={(e) => setField('text', e.currentTarget.value)}
                    placeholder="Write the message"
                    value={spec.fields.text ?? ''}
                  />
                </label>
              ) : null}

              {qrType === 'wifi' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <CodeField inputRef={firstInputRef} label="Network name" onChange={(v) => setField('ssid', v)} placeholder="Cafe Wi-Fi" value={spec.fields.ssid ?? ''} />
                    <CodeField disabled={wifiSecurity === 'nopass'} label="Password" onChange={(v) => setField('password', v)} placeholder="Optional" value={spec.fields.password ?? ''} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <ToggleGroup items={wifiItems} label="Wi-Fi security" onValueChange={(v) => setField('security', v)} value={wifiSecurity} />
                    <label className="flex items-center gap-1.5 text-[12px] text-secondary">
                      <input
                        checked={spec.fields.hidden === 'true'}
                        className="accent-[var(--text-primary)]"
                        onChange={(e) => setField('hidden', e.currentTarget.checked ? 'true' : 'false')}
                        type="checkbox"
                      />
                      Hidden
                    </label>
                  </div>
                </div>
              ) : null}

              {qrType === 'contact' ? (
                <div className="grid grid-cols-2 gap-2">
                  <CodeField className="col-span-2" inputRef={firstInputRef} label="Full name" onChange={(v) => setField('name', v)} placeholder="Alex Rivera" value={spec.fields.name ?? ''} />
                  <CodeField label="Phone" onChange={(v) => setField('phone', v)} placeholder="+1 555 0100" value={spec.fields.phone ?? ''} />
                  <CodeField label="Email" onChange={(v) => setField('email', v)} placeholder="hello@example.com" value={spec.fields.email ?? ''} />
                  <CodeField label="Company" onChange={(v) => setField('org', v)} placeholder="Optional" value={spec.fields.org ?? ''} />
                  <CodeField label="Website" onChange={(v) => setField('url', v)} placeholder="Optional" value={spec.fields.url ?? ''} />
                </div>
              ) : null}

              {qrType === 'email' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <CodeField inputRef={firstInputRef} label="Email address" onChange={(v) => setField('to', v)} placeholder="hello@example.com" type="email" value={spec.fields.to ?? ''} />
                    <CodeField label="Subject" onChange={(v) => setField('subject', v)} placeholder="Optional" value={spec.fields.subject ?? ''} />
                  </div>
                  <CodeField label="Message" onChange={(v) => setField('body', v)} placeholder="Optional" value={spec.fields.body ?? ''} />
                </div>
              ) : null}

              {qrType === 'phone' ? (
                <CodeField inputRef={firstInputRef} label="Phone number" onChange={(v) => setField('phone', v)} placeholder="+1 555 010 9900" type="tel" value={spec.fields.phone ?? ''} />
              ) : null}

              <div className="grid grid-cols-[72px_1fr] items-center gap-x-2 gap-y-2">
                <span className="text-[12px] text-secondary">Dots</span>
                <ToggleGroup
                  items={DOT_ITEMS.map((i) => ({ ...i }))}
                  label="Dot style"
                  onValueChange={(v) => setSpec((cur) => ({ ...cur, dotStyle: v as QrDotStyle }))}
                  value={spec.dotStyle ?? 'square'}
                />
                <span className="text-[12px] text-secondary">Corners</span>
                <ToggleGroup
                  items={EYE_ITEMS.map((i) => ({ ...i }))}
                  label="Corner style"
                  onValueChange={(v) => setSpec((cur) => ({ ...cur, eyeStyle: v as QrEyeStyle }))}
                  value={spec.eyeStyle ?? 'square'}
                />
                <span className="text-[12px] text-secondary">Logo</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={(e) => void handleLogoFile(e)}
                    ref={fileInputRef}
                    type="file"
                  />
                  <button
                    className="focus-ring inline-flex h-7 items-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] text-primary hover:bg-control-fill-hover"
                    onClick={() => fileInputRef.current?.click()}
                    type="button"
                  >
                    <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                    {spec.logo ? 'Change…' : 'Choose image…'}
                  </button>
                  {brandHasLogo ? (
                    <button
                      className="focus-ring inline-flex h-7 items-center rounded bg-control-fill px-2.5 text-[12px] text-primary hover:bg-control-fill-hover"
                      onClick={() => void handleBrandLogo()}
                      type="button"
                    >
                      Brand logo
                    </button>
                  ) : null}
                  {spec.logo ? (
                    <button
                      aria-label="Remove logo"
                      className="focus-ring inline-flex h-7 items-center gap-1 rounded bg-control-fill px-2 text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary"
                      onClick={() => setSpec((cur) => ({ ...cur, logo: undefined }))}
                      type="button"
                    >
                      <X aria-hidden="true" className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="[&_.control-segment]:flex-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full">
                <ToggleGroup
                  items={BARCODE_ITEMS.map((i) => ({ ...i }))}
                  label="Barcode format"
                  onValueChange={(value) => switchBarcodeKind(value as BarcodeKind)}
                  value={spec.kind}
                />
              </div>

              <CodeField
                inputClassName="font-mono tabular-nums"
                inputRef={firstInputRef}
                label={spec.kind === 'ean13' ? 'EAN-13 digits' : spec.kind === 'upca' ? 'UPC-A digits' : 'Code 128 value'}
                onChange={(v) => setField('value', v)}
                placeholder={spec.kind === 'qr' ? '' : DEFAULT_BARCODE_VALUES[spec.kind]}
                value={spec.fields.value ?? ''}
              />

              {barcodeCheck && barcodeCheck.kind !== 'code128' ? (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={barcodeCheck.checkDigitWarning ? 'text-[var(--door)]' : 'font-mono tabular-nums text-secondary'}>
                    {barcodeCheck.checkDigitWarning ?? `Check digit ${barcodeCheck.checkDigit} · ${barcodeCheck.displayText}`}
                  </span>
                  {barcodeCheck.checkDigitWarning ? (
                    <button
                      className="focus-ring shrink-0 rounded bg-control-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-control-fill-hover"
                      onClick={() => setField('value', barcodeCheck.displayText)}
                      type="button"
                    >
                      Use {barcodeCheck.checkDigit}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}

          {/* Colors and size */}
          <div className="space-y-2 border-t border-border pt-2.5">
            <div className="grid grid-cols-[72px_1fr] items-center gap-2">
              <span className="text-[12px] text-secondary">Ink</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <ColorSwatch
                  hideLabel
                  label="Code ink color"
                  onChange={(color) => setSpec((cur) => ({ ...cur, foreground: color }))}
                  value={spec.foreground}
                />
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
                {inkPalette.map(({ hex, label }) => (
                  <SwatchDot
                    active={spec.foreground.toLowerCase() === hex.toLowerCase()}
                    color={hex}
                    key={hex}
                    label={label}
                    onClick={() => setSpec((cur) => ({ ...cur, foreground: hex }))}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-[72px_1fr] items-center gap-2">
              <span className="text-[12px] text-secondary">Border</span>
              <div className="flex h-7 items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 text-[12px] text-primary">
                  <input
                    checked={spec.backgroundEnabled}
                    className="accent-[var(--text-primary)]"
                    onChange={(e) => setSpec((cur) => ({ ...cur, backgroundEnabled: e.currentTarget.checked }))}
                    type="checkbox"
                  />
                  Clear border
                </label>
                {spec.backgroundEnabled ? (
                  <ColorSwatch
                    hideLabel
                    label="Border color"
                    onChange={(color) => setSpec((cur) => ({ ...cur, background: color, backgroundEnabled: true }))}
                    value={spec.background}
                  />
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-[72px_1fr] items-center gap-2">
              <span className="text-[12px] text-secondary">Width</span>
              <div className="flex items-center gap-2">
                <div className="w-28">
                  <DraftNumberInput
                    aria-label="Code width"
                    className="!h-7 !text-[12px]"
                    label=""
                    max={document?.width ?? 4096}
                    min={48}
                    onClamp={(typed, committed) => setClampNotice(`Width stays between 48 and ${document?.width ?? 4096} px (${typed} changed to ${committed} px).`)}
                    onCommit={handleSizeCommit}
                    onEnterCommit={handleSizeCommit}
                    scrub={false}
                    step={8}
                    unit="px"
                    value={Math.round(metrics.displayW)}
                  />
                </div>
                <span className="numeric text-[11px] text-secondary tabular-nums">
                  {mmW} × {mmH} mm at {Math.round(dpi)} ppi
                </span>
              </div>
            </div>
            {clampNotice ? (
              <p aria-atomic="true" aria-live="polite" className="numeric text-[11px] leading-4 text-secondary" role="status">
                {clampNotice}
              </p>
            ) : null}
          </div>

          {inlineError || qrOverflow ? (
            <div className="flex items-start gap-1.5 rounded bg-inset p-2.5 text-[12px] leading-4 text-primary ring-1 ring-inset ring-border" role="alert">
              <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--door)]" />
              <span>{inlineError ?? missingHint}</span>
            </div>
          ) : null}

          {scanResult ? (
            <div
              className="rounded bg-inset p-2.5 text-[12px] ring-1 ring-inset ring-border"
              data-code-scan-status={scanResult.ok ? 'ok' : 'issues'}
            >
              {scanResult.ok ? (
                <div className="flex items-center gap-2 text-primary">
                  <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
                  <span>Scans cleanly · Checked with blur and tilt</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {scanResult.issues.map((issue) => (
                    <div className="flex items-start justify-between gap-2" data-scan-issue={issue.kind} key={issue.kind}>
                      <div className="flex min-w-0 items-start gap-1.5">
                        <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--door)]" />
                        <span className="text-[12px] leading-4 text-primary">{issue.message}</span>
                      </div>
                      {issue.fixLabel ? (
                        <button
                          className="focus-ring shrink-0 rounded bg-control-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-control-fill-hover"
                          onClick={() => applyFix(issue.patch)}
                          type="button"
                        >
                          {issue.fixLabel}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
