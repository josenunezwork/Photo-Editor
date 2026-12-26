import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, QrCode, Upload, X } from 'lucide-react';

import { defaultCodeLayerName, encodeBarcode, formatQrPayload } from '@/lib/codes/barcodes';
import {
  buildCodeVectorContent,
  effectiveQrEcLevel,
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
import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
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
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { TEXT_AREA_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { useCodeDialogStore } from './codeDialogStore';

const SAMPLE_EDGE = 256;
const LOGO_MAX_SIDE = 256;
const LOGO_FALLBACK_SIDES: readonly number[] = [LOGO_MAX_SIDE, 192, 160, 128, 96];

type BarcodeKind = Exclude<VectorCodeKind, 'qr'>;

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

const WIFI_SEC_ITEMS = [
  { value: 'WPA', label: 'WPA' },
  { value: 'WEP', label: 'WEP' },
  { value: 'nopass', label: 'Open' },
] as const;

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

function defaultBoxFor(kind: VectorCodeKind, doc: Pick<Document, 'width' | 'height'>): CodeBox {
  const short = Math.min(doc.width, doc.height);
  if (kind === 'qr') {
    const side = Math.max(120, Math.min(Math.round(short * 0.28), Math.round(short * 0.85)));
    const pad = Math.round(short * 0.05);
    return {
      x: Math.max(0, doc.width - side - pad),
      y: Math.max(0, doc.height - side - pad),
      w: side,
      h: side,
    };
  }
  const w = Math.max(240, Math.min(Math.round(doc.width * 0.42), Math.round(doc.width * 0.88)));
  const h = Math.max(108, Math.round(w * 0.42));
  const pad = Math.round(short * 0.05);
  return {
    x: Math.max(0, doc.width - w - pad),
    y: Math.max(0, doc.height - h - pad),
    w,
    h,
  };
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
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    corners: [tl, tr, br, bl],
    displayW: Math.max(1, Math.hypot(tr.x - tl.x, tr.y - tl.y)),
    displayH: Math.max(1, Math.hypot(bl.x - tl.x, bl.y - tl.y)),
    docBounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
  };
}

/**
 * Decode an uploaded or brand-kit logo image and fit it within
 * `MAX_CODE_LOGO_DATA_URL_LEN` (trying lossless PNG, then alpha-preserving WebP,
 * then progressively smaller sizes / JPEG) so validation never rejects it.
 */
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

/** Extract the background photo pixels behind `box` (through `editLayer`'s transform when editing) from the composite sample. */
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

/** Live draggable preview drawn straight on the photo workspace without mutating the document. */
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
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (!isPhotoSheetBackdrop(event.target)) return;
      const pt = photoPointAt(event.clientX, event.clientY);
      if (!pt) return;
      const cur = boxRef.current;
      const localPt = docToSource(editLayerRef.current, pt);
      if (localPt.x < cur.x || localPt.x > cur.x + cur.w || localPt.y < cur.y || localPt.y > cur.y + cur.h) return;
      event.preventDefault();
      drag = { startX: event.clientX, startY: event.clientY, startDoc: pt, orig: cur };
    };
    const onMoveWin = (event: PointerEvent) => {
      if (!drag) return;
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
    const onUp = () => { drag = null; };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMoveWin);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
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

  const outlineNode = outlineCorners ? (
    <polygon
      fill="transparent"
      points={outlineCorners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
      stroke="var(--door)"
      strokeDasharray={`${(4 / Math.max(0.2, zoom)).toFixed(1)} ${(3 / Math.max(0.2, zoom)).toFixed(1)}`}
      strokeWidth={1.25 / Math.max(0.2, zoom)}
    />
  ) : (
    <rect
      fill="transparent"
      height={box.h}
      stroke="var(--door)"
      strokeDasharray={`${(4 / strokeScale).toFixed(1)} ${(3 / strokeScale).toFixed(1)}`}
      strokeWidth={1.25 / strokeScale}
      width={box.w}
      x={box.x}
      y={box.y}
    />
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

function SwatchDot({ color, label, active, onClick }: { color: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <Tooltip content={label} side="bottom">
      <button
        aria-label={label}
        aria-pressed={active}
        className={active
          ? 'focus-ring h-5 w-5 rounded-full ring-2 ring-[var(--door)] ring-offset-1 ring-offset-elevated'
          : 'focus-ring h-5 w-5 rounded-full ring-1 ring-inset ring-border hover:scale-110 transition-transform duration-150'}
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
  const formId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const previewLeaseRef = useRef<{ ownerToken: string; leaseToken: string } | null>(null);
  const submittingRef = useRef(false);
  const qrDraftRef = useRef<QrDraft>({ spec: DEFAULT_QR_SPEC, box: null });
  const barcodeDraftRef = useRef<BarcodeDraft>({
    kind: 'ean13',
    values: { ...DEFAULT_BARCODE_VALUES },
    box: null,
  });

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

  // Initialize fields, source-space edit box, draft snapshots, photo colors, and brand kit colors on open.
  useEffect(() => {
    if (!open || !document) return undefined;
    let live = true;
    submittingRef.current = false;
    setClampNotice(null);
    setInlineError(null);

    const existing = editLayer?.vector?.code;
    if (existing && editLayer?.vector) {
      const cloned: VectorCodeSpec = {
        ...existing,
        fields: { ...existing.fields },
        ...(existing.logo ? { logo: { ...existing.logo } } : {}),
      };
      const recovered = sourceBoxFromCodeVector(editLayer.vector);
      const fallback = defaultBoxFor(existing.kind, document);
      const initialBox: CodeBox = recovered && recovered.w > 16 && recovered.h > 16
        ? recovered
        : { x: fallback.x - editLayer.offset.x, y: fallback.y - editLayer.offset.y, w: fallback.w, h: fallback.h };
      setSpec(cloned);
      setBox(initialBox);
      if (cloned.kind === 'qr') {
        qrDraftRef.current = { spec: cloned, box: initialBox };
        barcodeDraftRef.current = { kind: 'ean13', values: { ...DEFAULT_BARCODE_VALUES }, box: null };
      } else {
        qrDraftRef.current = { spec: { ...DEFAULT_QR_SPEC, foreground: cloned.foreground, background: cloned.background, backgroundEnabled: cloned.backgroundEnabled }, box: null };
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
    void loadBrandKitColors().then((colors) => { if (live) setBrandColors(colors.slice(0, 6)); });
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
        const verifyBuilt: BuiltCodeResult = editLayer
          ? { ...built, modulePx: built.modulePx * displayScale }
          : built;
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
    setSpec((cur) => ({ ...cur, fields: { ...cur.fields, [key]: value } }));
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
      setSpec({
        ...saved.spec,
        fields: { ...saved.spec.fields },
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
      } else {
        const def = defaultBoxFor(saved.kind, document);
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const x = editLayer ? Math.round(cx - def.w / 2) : Math.max(0, Math.min(document.width - def.w, Math.round(cx - def.w / 2)));
        const y = editLayer ? Math.round(cy - def.h / 2) : Math.max(0, Math.min(document.height - def.h, Math.round(cy - def.h / 2)));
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
    setSpec((cur) => ({
      ...cur,
      kind: nextKind,
      fields: { value: barcodeDraftRef.current.values[nextKind] },
    }));
  };

  const applyFix = (patch: ScanFixPatch) => {
    setInlineError(null);
    if (patch.spec) setSpec((cur) => ({ ...cur, ...patch.spec }));
    if (patch.box && document) {
      if (!editLayer) {
        setBox((cur) => ({ ...cur, ...patch.box }));
      } else {
        setBox((cur) => {
          let next = { ...cur };
          if (patch.box!.w !== undefined || patch.box!.h !== undefined) {
            const scaleW = patch.box!.w !== undefined ? patch.box!.w / Math.max(1, metrics.displayW) : 1;
            const scaleH = patch.box!.h !== undefined ? patch.box!.h / Math.max(1, metrics.displayH) : scaleW;
            const nextW = Math.max(16, cur.w * scaleW);
            const nextH = spec.kind === 'qr' ? nextW : Math.max(16, cur.h * scaleH);
            next = {
              x: cur.x + (cur.w - nextW) / 2,
              y: cur.y + (cur.h - nextH) / 2,
              w: nextW,
              h: nextH,
            };
          }
          const nextMetrics = displayedMetrics(editLayer, next);
          const db = nextMetrics.docBounds;
          let shiftX = 0;
          let shiftY = 0;
          if (db.x < 0) shiftX = -db.x;
          else if (db.x + db.w > document.width) shiftX = document.width - (db.x + db.w);
          if (db.y < 0) shiftY = -db.y;
          else if (db.y + db.h > document.height) shiftY = document.height - (db.y + db.h);
          if (shiftX !== 0 || shiftY !== 0) {
            const centerDoc = { x: db.x + db.w / 2, y: db.y + db.h / 2 };
            const fromSrc = docToSource(editLayer, centerDoc);
            const toSrc = docToSource(editLayer, { x: centerDoc.x + shiftX, y: centerDoc.y + shiftY });
            next = { ...next, x: next.x + (toSrc.x - fromSrc.x), y: next.y + (toSrc.y - fromSrc.y) };
          }
          return next;
        });
      }
    }
  };

  const handleLogoFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setInlineError(null);
    const logo = await decodeLogoSource(file);
    if (logo) {
      setSpec((cur) => ({ ...cur, logo, ecLevel: 'H' }));
    } else {
      setInlineError('Could not use that image as a logo. Try a smaller PNG, WebP or JPEG.');
    }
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
      if (!ref) return;
      const bytes = await createBrandKitLogoStore().read(ref);
      if (!bytes) return;
      const logo = await decodeLogoSource(new Blob([bytes], { type: 'image/png' }));
      if (logo) {
        setSpec((cur) => ({ ...cur, logo, ecLevel: 'H' }));
      } else {
        setInlineError('Could not use the brand logo image.');
      }
    } catch {
      setInlineError('Could not load the brand logo.');
    }
  };

  const handleSizeCommit = (nextDisplayW: number) => {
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
      return {
        x: cur.x + (cur.w - nextW) / 2,
        y: cur.y + (cur.h - nextH) / 2,
        w: nextW,
        h: nextH,
      };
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
        const ok = state.addVectorLayer(
          validated,
          defaultCodeLayerName(spec),
          spec.kind === 'qr' ? 'Add QR code' : 'Add barcode',
        );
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
  const title = editLayer
    ? (isQr ? 'Edit QR Code' : 'Edit Barcode')
    : (isQr ? 'Add QR Code' : 'Add Barcode');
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
                ? 'Use standard letters, digits or symbols (ASCII only).'
                : 'Enter the text for the barcode.';

  const footer = (
    <div className="flex w-full items-center justify-between gap-2">
      <span className="min-w-0 truncate text-[11px] text-secondary">
        {missingHint ?? (isQr && built?.qr ? `Version ${built.qr.version} · ${effectiveQrEcLevel(spec)} recovery` : `${mmW} × ${mmH} mm`)}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">
          Cancel
        </button>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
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
        <CodeOnPhoto box={box} built={built} document={document} editLayer={editLayer} onMove={setBox} />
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
        <div className="space-y-3" id={formId}>
          <div className="[&_.control-segment]:flex-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full">
            <ToggleGroup
              items={[
                { value: 'qr', label: 'QR Code' },
                { value: 'barcode', label: 'Barcode' },
              ]}
              label="Code kind"
              onValueChange={(value) => switchMode(value as 'qr' | 'barcode')}
              value={isQr ? 'qr' : 'barcode'}
            />
          </div>

          {isQr ? (
            <>
              <div className="grid grid-cols-3 gap-1">
                {QR_TYPE_ITEMS.map((item) => {
                  const active = qrType === item.value;
                  return (
                    <button
                      aria-pressed={active}
                      className={active
                        ? 'focus-ring h-7 rounded bg-active px-2 text-[12px] font-medium text-primary'
                        : 'focus-ring h-7 rounded bg-control-fill px-2 text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary'}
                      key={item.value}
                      onClick={() => setSpec((cur) => ({ ...cur, qrType: item.value }))}
                      type="button"
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {qrType === 'url' ? (
                <label className="block space-y-1">
                  <span className="text-[11px] text-secondary">Link address</span>
                  <input
                    className={TEXT_FIELD_CLASS.dialog}
                    onChange={(e) => setField('url', e.currentTarget.value)}
                    placeholder="https://example.com"
                    ref={firstInputRef}
                    type="text"
                    value={spec.fields.url ?? ''}
                  />
                </label>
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
                    <label className="block space-y-1">
                      <span className="text-[11px] text-secondary">Network name</span>
                      <input
                        className={TEXT_FIELD_CLASS.dialog}
                        onChange={(e) => setField('ssid', e.currentTarget.value)}
                        placeholder="Cafe Wi-Fi"
                        ref={firstInputRef}
                        type="text"
                        value={spec.fields.ssid ?? ''}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-secondary">Password</span>
                      <input
                        className={TEXT_FIELD_CLASS.dialog}
                        disabled={(spec.fields.security ?? 'WPA') === 'nopass'}
                        onChange={(e) => setField('password', e.currentTarget.value)}
                        placeholder="Optional"
                        type="text"
                        value={spec.fields.password ?? ''}
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <ToggleGroup
                      items={WIFI_SEC_ITEMS.map((item) => ({ ...item }))}
                      label="Wi-Fi security"
                      onValueChange={(v) => setField('security', v)}
                      value={spec.fields.security || 'WPA'}
                    />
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
                  <label className="col-span-2 block space-y-1">
                    <span className="text-[11px] text-secondary">Full name</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('name', e.currentTarget.value)}
                      placeholder="Alex Rivera"
                      ref={firstInputRef}
                      type="text"
                      value={spec.fields.name ?? ''}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-secondary">Phone</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('phone', e.currentTarget.value)}
                      placeholder="+1 555 0100"
                      type="text"
                      value={spec.fields.phone ?? ''}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-secondary">Email</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('email', e.currentTarget.value)}
                      placeholder="hello@example.com"
                      type="text"
                      value={spec.fields.email ?? ''}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-secondary">Company</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('org', e.currentTarget.value)}
                      placeholder="Optional"
                      type="text"
                      value={spec.fields.org ?? ''}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-secondary">Website</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('url', e.currentTarget.value)}
                      placeholder="Optional"
                      type="text"
                      value={spec.fields.url ?? ''}
                    />
                  </label>
                </div>
              ) : null}

              {qrType === 'email' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-secondary">Email address</span>
                      <input
                        className={TEXT_FIELD_CLASS.dialog}
                        onChange={(e) => setField('to', e.currentTarget.value)}
                        placeholder="hello@example.com"
                        ref={firstInputRef}
                        type="email"
                        value={spec.fields.to ?? ''}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-secondary">Subject</span>
                      <input
                        className={TEXT_FIELD_CLASS.dialog}
                        onChange={(e) => setField('subject', e.currentTarget.value)}
                        placeholder="Optional"
                        type="text"
                        value={spec.fields.subject ?? ''}
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-secondary">Message</span>
                    <input
                      className={TEXT_FIELD_CLASS.dialog}
                      onChange={(e) => setField('body', e.currentTarget.value)}
                      placeholder="Optional"
                      type="text"
                      value={spec.fields.body ?? ''}
                    />
                  </label>
                </div>
              ) : null}

              {qrType === 'phone' ? (
                <label className="block space-y-1">
                  <span className="text-[11px] text-secondary">Phone number</span>
                  <input
                    className={TEXT_FIELD_CLASS.dialog}
                    onChange={(e) => setField('phone', e.currentTarget.value)}
                    placeholder="+1 555 010 9900"
                    ref={firstInputRef}
                    type="tel"
                    value={spec.fields.phone ?? ''}
                  />
                </label>
              ) : null}

              {/* Dots and corner eyes */}
              <div className="grid grid-cols-[72px_1fr] items-center gap-y-2 gap-x-2">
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
              {spec.logo ? (
                <p className="text-[11px] text-secondary">High error recovery is on automatically for the center logo.</p>
              ) : null}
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

              <label className="block space-y-1">
                <span className="text-[11px] text-secondary">
                  {spec.kind === 'ean13' ? 'EAN-13 digits' : spec.kind === 'upca' ? 'UPC-A digits' : 'Code 128 value'}
                </span>
                <input
                  className={`${TEXT_FIELD_CLASS.dialog} font-mono tabular-nums`}
                  onChange={(e) => setField('value', e.currentTarget.value)}
                  placeholder={spec.kind === 'qr' ? '' : DEFAULT_BARCODE_VALUES[spec.kind]}
                  ref={firstInputRef}
                  type="text"
                  value={spec.fields.value ?? ''}
                />
              </label>

              {barcodeCheck ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-secondary">
                  <span className="font-mono tabular-nums">
                    {barcodeCheck.kind === 'code128'
                      ? `Check value: ${barcodeCheck.checkDigit}`
                      : `Check digit: ${barcodeCheck.checkDigit} · ${barcodeCheck.displayText}`}
                  </span>
                  {barcodeCheck.checkDigitWarning ? (
                    <button
                      className="focus-ring shrink-0 rounded bg-control-fill px-2 py-0.5 text-[11px] text-primary hover:bg-control-fill-hover"
                      onClick={() => setField('value', barcodeCheck.displayText)}
                      type="button"
                    >
                      Use {barcodeCheck.checkDigit}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {barcodeCheck?.checkDigitWarning ? (
                <p className="text-[11px] text-[var(--door)]">{barcodeCheck.checkDigitWarning}</p>
              ) : null}
            </>
          )}

          {/* Colors (ink, background/border, and quick swatches from photo and brand) */}
          <div className="space-y-2 border-t border-border pt-2.5">
            <div className="grid grid-cols-[72px_1fr] items-center gap-2">
              <span className="text-[12px] text-secondary">Colors</span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-[12px] text-secondary">
                  <ColorSwatch
                    hideLabel
                    label="Code ink color"
                    onChange={(color) => setSpec((cur) => ({ ...cur, foreground: color }))}
                    value={spec.foreground}
                  />
                  Ink
                </span>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-secondary">
                  <ColorSwatch
                    hideLabel
                    label="Border color"
                    onChange={(color) => setSpec((cur) => ({ ...cur, background: color, backgroundEnabled: true }))}
                    value={spec.background}
                  />
                  <label className="inline-flex items-center gap-1">
                    <input
                      checked={spec.backgroundEnabled}
                      className="accent-[var(--text-primary)]"
                      onChange={(e) => setSpec((cur) => ({ ...cur, backgroundEnabled: e.currentTarget.checked }))}
                      type="checkbox"
                    />
                    Border
                  </label>
                </span>
              </div>
            </div>

            {photoColors.length > 0 || brandColors.length > 0 ? (
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="text-[11px] text-secondary">Pick ink</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <SwatchDot
                    active={spec.foreground === '#000000'}
                    color="#000000"
                    label="Black"
                    onClick={() => setSpec((cur) => ({ ...cur, foreground: '#000000' }))}
                  />
                  {photoColors.map((hex) => (
                    <SwatchDot
                      active={spec.foreground === hex}
                      color={hex}
                      key={`photo-${hex}`}
                      label={`Photo ${hex.toUpperCase()}`}
                      onClick={() => setSpec((cur) => ({ ...cur, foreground: hex }))}
                    />
                  ))}
                  {brandColors.map(({ hex, kit }) => (
                    <SwatchDot
                      active={spec.foreground === hex}
                      color={hex}
                      key={`brand-${kit}-${hex}`}
                      label={`${kit} ${hex.toUpperCase()}`}
                      onClick={() => setSpec((cur) => ({ ...cur, foreground: hex }))}
                    />
                  ))}
                </div>
              </div>
            ) : null}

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
                  {mmW} × {mmH} mm at {Math.round(dpi)} DPI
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

          {/* Live scan verification readout */}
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
                      <button
                        className="focus-ring shrink-0 rounded bg-control-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-control-fill-hover"
                        onClick={() => applyFix(issue.patch)}
                        type="button"
                      >
                        {issue.fixLabel}
                      </button>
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
