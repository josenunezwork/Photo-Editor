import { useEffect, useMemo, useRef, useState } from 'react';

import { encodeBarcode, type BarcodeKind } from '@/lib/codes/barcodes';
import { CODE_CONTRAST, type CodeFix, type CodeLook } from '@/lib/codes/codeProblem';
import { buildCode, codePlaceOf, type CodePlace } from '@/lib/codes/codeVector';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import { hasBrandKitLogo } from '@/lib/library/brandKitColors';
import { colorName } from '@/lib/shell/colorName';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import type { QrContentType, QrDotStyle, QrEyeStyle, VectorCodeKind, VectorCodeSpec } from '@/model/VectorCode';
import { useEditorStore } from '@/state/editorStore';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { QrCode } from '@/ui/icons/glyphs/layer';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { Dialog } from '@/ui/primitives/Dialog';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { Switch } from '@/ui/primitives/Switch';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { BUTTON_CHIP } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { useBrandKitColors } from '@/ui/primitives/useBrandKitColors';

import { CODE_COPY as COPY, CODE_EXAMPLE, QR_FIELDS, typeThis } from './codeCopy';
import { CodeOnPhoto, DRAWN } from './CodeOnPhoto';
import { codeCorners, codeWidth, sizedPlace, SMALLEST_CODE, startPlace } from './codePlace';
import { readBrandLogo, readCodeLogo } from './readCodeLogo';
import { useCodeProblem, useLayerOffPhoto, usePhotoWithout } from './useCodeCheck';

interface CodeDraft {
  readonly kind: VectorCodeKind;
  readonly holds: QrContentType;
  /** What was typed for each kind, so that nothing is lost by looking at another. */
  readonly typed: Readonly<Partial<Record<BarcodeKind | QrContentType, Readonly<Record<string, string>>>>>;
  readonly look: CodeLook;
}

const PLAIN_LOOK: CodeLook = { background: '#ffffff', backgroundEnabled: true, dotStyle: 'square', eyeStyle: 'square', foreground: '#000000' };
const UNIT: CodePlace = { x: 0, y: 0, w: DRAWN };
/** A group of segments across the whole window. */
const WIDE = '[&_.control-segment]:flex-1 [&_.control-segment]:px-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full';

function draftOf(kept: VectorCodeSpec | null): CodeDraft {
  if (!kept) return { kind: 'qr', holds: 'url', typed: {}, look: PLAIN_LOOK };
  const { fields, kind, qrType = 'url', ...look } = kept;
  return { kind, holds: qrType, typed: { [kind === 'qr' ? qrType : kind]: fields }, look: { ...PLAIN_LOOK, ...look } };
}

function specOf({ holds, kind, look }: CodeDraft, fields: Readonly<Record<string, string>>): VectorCodeSpec {
  const { background, backgroundEnabled, foreground } = look;
  return kind === 'qr' ? { ...look, fields, kind, qrType: holds } : { background, backgroundEnabled, fields, foreground, kind };
}

/** As large as a phone, or a shop's scanner, reads it with ease. */
function placeFor(kind: VectorCodeKind, document: Document): CodePlace {
  return kind === 'qr' ? startPlace(document, Math.max(160, Math.min(document.width, document.height) * 0.28), 1)
    : startPlace(document, Math.max(340, Math.min(document.width * 0.3, Math.min(document.width, document.height) * 0.45)), 0.45);
}

function DotMark({ round }: { readonly round: boolean }) {
  return (
    <svg aria-hidden="true" className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
      {[2, 6.5, 11].flatMap((y, row) => [2, 6.5, 11].map((x, column) => ((row * 3 + column) % 5 === 3 ? null : <rect height="3" key={`${x.toString()} ${y.toString()}`} rx={round ? 1.5 : 0} width="3" x={x} y={y} />)))}
    </svg>
  );
}

function CornerMark({ round }: { readonly round: number }) {
  return (
    <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 16 16">
      <rect fill="none" height="11" rx={5.5 * round} stroke="currentColor" strokeWidth="2" width="11" x="2.5" y="2.5" />
      <rect fill="currentColor" height="5" rx={2.5 * round} width="5" x="5.5" y="5.5" />
    </svg>
  );
}

const DOTS = (['square', 'round'] as const).map((value) => ({ value, label: COPY.dots[value], icon: <DotMark round={value === 'round'} />, iconOnly: true }));
const CORNERS = ([['square', 0], ['rounded', 0.5], ['circle', 1]] as const).map(([value, round]) => ({ value, label: COPY.corners[value], icon: <CornerMark round={round} />, iconOnly: true }));

function Row({ children, name }: { readonly children: React.ReactNode; readonly name: string }) {
  return (
    <div className="grid min-h-7 grid-cols-[72px_1fr] items-center gap-2">
      <span className="text-[12px] text-secondary">{name}</span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** Layer ▸ Add QR Code…, and what a double-click on a code opens. */
export function CodeDialog({ layerId, onClose }: { readonly layerId: string | null; readonly onClose: () => void }) {
  const document = useEditorStore((state) => state.document);
  const layer = (layerId && findLayerById(document?.layers, layerId)) || null;
  if (!document || (layerId && !layer?.vector?.code)) return null;
  return <CodeWindow document={document} layer={layer} onClose={onClose} />;
}

function CodeWindow({ document, layer, onClose }: { readonly document: Document; readonly layer: Layer | null; readonly onClose: () => void }) {
  const kept = layer?.vector?.code ?? null;
  const [draft, setDraft] = useState(() => draftOf(kept));
  const [place, setPlace] = useState(() => (layer?.vector ? codePlaceOf(layer.vector) : null) ?? placeFor(draft.kind, document));
  const [changed, setChanged] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [clamped, setClamped] = useState<HeldClampNotice | null>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const logoFile = useRef<HTMLInputElement>(null);
  const seat = usePhotoSheetOverPanels(true);
  const photo = usePhotoWithout(document, layer);
  useLayerOffPhoto(document, layer);

  const { holds, kind, look, typed } = draft;
  const isQr = kind === 'qr', sort = kind === 'qr' ? holds : kind;
  const fields = useMemo(() => typed[sort] ?? {}, [sort, typed]);
  const spec = useMemo(() => specOf(draft, fields), [draft, fields]);
  const made = useMemo(() => buildCode(spec, UNIT), [spec]);
  const drawing = useMemo(() => made
    ?? buildCode(specOf({ ...draft, holds: 'url' }, { [isQr ? 'url' : 'value']: CODE_EXAMPLE[kind] }), UNIT)!, [draft, isQr, kind, made]);
  const problem = useCodeProblem(made, spec, place, layer, document, photo);
  const width = codeWidth(codeCorners(place, drawing.tall, layer));

  const [photoColors, setPhotoColors] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!photo) return undefined;
    let live = true;
    void pictureMainColors(photo).then((colors) => { if (live) setPhotoColors(colors); }, () => undefined);
    return () => { live = false; };
  }, [photo]);
  const brandColors = useBrandKitColors();
  const [brandLogo, setBrandLogo] = useState(false);
  useEffect(() => { void hasBrandKitLogo().then(setBrandLogo); }, []);
  // Only colors that scan are offered; any other is one press away, and the window says when it does not.
  const inks = useMemo(() => {
    const scans = (hex: string) => colorContrastRatio(hex, look.background) >= CODE_CONTRAST;
    const few = (colors: readonly string[]) => [...new Set(colors.map((hex) => hex.toLowerCase()))].filter(scans).slice(0, 3);
    return [...new Set(['#000000', ...few(photoColors), ...few(brandColors.map(({ hex }) => hex))])];
  }, [brandColors, look.background, photoColors]);

  const change = (next: Partial<CodeDraft>) => { setChanged(true); setDraft((now) => ({ ...now, ...next })); };
  const restyle = (next: Partial<CodeLook>) => { setChanged(true); setLogoFailed(false); setDraft((now) => ({ ...now, look: { ...now.look, ...next } })); };
  const stand = (next: CodePlace) => { setChanged(true); setPlace(next); };
  const choose = (next: VectorCodeKind) => {
    change({ kind: next });
    if ((next === 'qr') !== isQr) stand(placeFor(next, document));
  };
  const type = (name: string, value: string) => change({ typed: { ...typed, [sort]: { ...fields, [name]: value } } });
  const mend = (fix: CodeFix) => {
    if (fix.look) restyle(fix.look);
    if (fix.width) stand(sizedPlace(place, drawing.tall, layer, fix.width, document));
  };
  const takeLogo = async (logo: ReturnType<typeof readCodeLogo>) => {
    const read = await logo;
    if (read) restyle({ logo: read });
    else setLogoFailed(true);
  };
  const keep = () => {
    const code = buildCode(spec, place);
    if (!code) return;
    const store = useEditorStore.getState();
    if (!layer) {
      // Without room on the graphics card nothing is added, and a notice says so.
      if (!store.addVectorLayer(code.content, isQr ? COPY.qr : COPY.barcode, isQr ? 'Add QR code' : 'Add barcode')) return;
      store.setActiveTool('move');
    } else if (changed) store.updateVectorContent(layer.id, code.content, isQr ? 'Edit QR code' : 'Edit barcode');
    onClose();
  };

  const barcode = isQr ? null : encodeBarcode(kind, fields.value ?? '');
  const isTyped = Object.values(fields).some((value) => value.trim());
  const hint = logoFailed ? COPY.logoFailed : !made ? typeThis(kind, holds, isTyped, Boolean(look.logo)) : barcode?.checkDigitWarning ?? null;
  const fix = hint ? null : problem?.fix;
  const asked = isQr ? QR_FIELDS[holds] : [{ name: 'value', label: COPY.kinds[kind], example: CODE_EXAMPLE[kind], wide: true }];

  return (
    <>
      <CodeOnPhoto document={document} drawing={drawing} faint={!made} layer={layer} onPlace={stand} place={place} />
      <Dialog
        dismissable={false}
        escapeDismissable
        footer={
          <div className="w-full space-y-3">
            <div aria-live="polite" className="flex min-h-7 items-center justify-between gap-3 text-[12px] text-primary" data-code-check={hint ? 'typing' : problem ? 'problem' : problem === null ? 'scans' : 'reading'}>
              <span>{hint ?? problem?.message ?? (problem === null ? COPY.scans : '')}</span>
              {fix ? <button className={BUTTON_CHIP} onClick={() => mend(fix)} type="button">{fix.label}</button> : null}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.cancel}</button>
              <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-dialog-form-submit disabled={!made} onClick={keep} type="button">{layer ? COPY.apply : COPY.add}</button>
            </div>
          </div>
        }
        icon={QrCode}
        initialFocusRef={firstField}
        onOpenChange={(open) => { if (!open) onClose(); }}
        open
        overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
        surfaceStyle={seat}
        surfaceWidthClass="w-[min(400px,calc(100vw-24px))]"
        title={layer ? (isQr ? COPY.editQr : COPY.editBarcode) : isQr ? COPY.qr : COPY.barcode}
        tone="tool"
      >
        <div className="space-y-3">
          <div className={`space-y-2 ${WIDE}`}>
            {layer ? null : (
              <ToggleGroup
                items={[{ value: 'qr', label: COPY.qr }, { value: 'ean13', label: COPY.barcode }]}
                label={COPY.whichCode}
                onValueChange={(value) => choose(value as VectorCodeKind)}
                value={isQr ? 'qr' : 'ean13'}
              />
            )}
            {isQr ? (
              <ToggleGroup
                items={(Object.keys(QR_FIELDS) as QrContentType[]).map((value) => ({ value, label: COPY.qrKinds[value] }))}
                label={COPY.whatKind}
                onValueChange={(value) => change({ holds: value as QrContentType })}
                value={holds}
              />
            ) : (
              <ToggleGroup
                items={(Object.keys(COPY.kinds) as BarcodeKind[]).map((value) => ({ value, label: COPY.kinds[value] }))}
                label={COPY.whatKind}
                onValueChange={(value) => choose(value as BarcodeKind)}
                value={kind}
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {asked.map(({ example, label, name, wide }, index) => (
              <label className={wide ? 'col-span-2 block space-y-1' : 'block space-y-1'} key={`${sort} ${name}`}>
                <span className={asked.length > 1 ? 'text-[11px] text-secondary' : 'sr-only'}>{label}</span>
                <input
                  className={isQr ? TEXT_FIELD_CLASS.dialog : `${TEXT_FIELD_CLASS.dialog} numeric`}
                  onChange={(event) => type(name, event.currentTarget.value)}
                  placeholder={example}
                  ref={index === 0 ? firstField : undefined}
                  value={fields[name] ?? ''}
                />
              </label>
            ))}
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            {isQr ? (
              <>
                <Row name={COPY.style}>
                  <ToggleGroup items={DOTS} label={COPY.style} onValueChange={(value) => restyle({ dotStyle: value as QrDotStyle })} value={look.dotStyle ?? 'square'} />
                  <ToggleGroup items={CORNERS} label={COPY.style} onValueChange={(value) => restyle({ eyeStyle: value as QrEyeStyle })} value={look.eyeStyle ?? 'square'} />
                </Row>
                <Row name={COPY.logo}>
                  <input accept="image/*" className="hidden" onChange={(event) => { const [file] = event.target.files ?? []; event.target.value = ''; if (file) void takeLogo(readCodeLogo(file)); }} ref={logoFile} type="file" />
                  <button className={BUTTON_CHIP} onClick={() => logoFile.current?.click()} type="button">{look.logo ? COPY.changeLogo : COPY.chooseLogo}</button>
                  {look.logo ? <button className={BUTTON_CHIP} onClick={() => restyle({ logo: undefined })} type="button">{COPY.removeLogo}</button>
                    : brandLogo ? <button className={BUTTON_CHIP} onClick={() => void takeLogo(readBrandLogo())} type="button">{COPY.brandLogo}</button> : null}
                </Row>
              </>
            ) : null}
            <Row name={COPY.color}>
              <ToggleGroup
                items={inks.map((hex) => ({ value: hex, label: hex === '#000000' ? COPY.black : colorName(hex), iconOnly: true, icon: <span aria-hidden="true" className="h-4 w-4 rounded-full ring-1 ring-inset ring-border" style={{ background: hex }} /> }))}
                label={COPY.color}
                onValueChange={(hex) => restyle({ foreground: hex })}
                value={look.foreground.toLowerCase()}
              />
              <ColorSwatch hideLabel label={COPY.otherColor} onChange={(hex) => restyle({ foreground: hex })} value={look.foreground} />
            </Row>
            <Row name={COPY.background}>
              <Switch aria-label={COPY.background} checked={look.backgroundEnabled} label="" onChange={(event) => restyle({ backgroundEnabled: event.target.checked })} />
              {look.backgroundEnabled ? <ColorSwatch hideLabel label={COPY.backgroundColor} onChange={(hex) => restyle({ background: hex })} value={look.background} /> : null}
            </Row>
            <Row name={COPY.width}>
              <DraftNumberInput
                aria-label={COPY.width}
                className="!h-7 w-28 !text-[12px]"
                label=""
                max={Math.floor(Math.min(document.width, document.height / drawing.tall))}
                min={SMALLEST_CODE}
                onClamp={(typed, kept) => setClamped(heldClampNotice(COPY.width, typed, kept, 'px'))}
                onCommit={(value) => stand(sizedPlace(place, drawing.tall, layer, value, document))}
                unit="px"
                value={Math.round(width)}
              />
              <span className="numeric text-[11px] text-secondary">{`${Math.round((width / document.dpi) * 25.4).toString()} mm at ${document.dpi.toString()} ppi`}</span>
            </Row>
            <ClampNotice text={heldClampText(clamped, { [COPY.width]: Math.round(width) })} />
          </div>
        </div>
      </Dialog>
    </>
  );
}
