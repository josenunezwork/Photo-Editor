import { ArrowLeft, Check, GripVertical, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react";

import { Dialog } from "@/ui/primitives";

type Stage = "brief" | "references" | "directions" | "refine" | "deliver";
type Reference = Readonly<{ id: string; name: string; type: "image/png" | "image/jpeg" | "image/webp"; url: string }>;
type ReferenceValidation = Readonly<{ ok: true; url: string }> | Readonly<{ ok: false; reason: "unsupported-type" | "signature-mismatch" | "decode-failed" }>;

const stages: ReadonlyArray<Readonly<{ id: Stage; label: string }>> = [
  { id: "brief", label: "Brief" }, { id: "references", label: "References" }, { id: "directions", label: "Directions" }, { id: "refine", label: "Refine" }, { id: "deliver", label: "Deliver" },
];
const directions = [
  { id: "editorial", title: "Editorial Clarity", body: "Shape a precise, considered visual direction." },
  { id: "cinematic", title: "Cinematic Atmosphere", body: "Prioritize light, depth, and an intentional mood." },
  { id: "graphic", title: "Graphic Impact", body: "Build a bold, legible composition with clear hierarchy." },
] as const;

const fingerprint = (brief: string, references: readonly Reference[], direction: string | null): string => JSON.stringify([brief, references.map((item) => [item.id, item.name, item.type]), direction]);

function focusableDescendants(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(isActuallyVisibleFocusable);
}

function isActuallyVisibleFocusable(element: HTMLElement): boolean {
  if (element.closest("[aria-hidden=true], [inert], [hidden]")) return false;
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
}

/** Closed local planner: no storage/provider/publish or handoff callback is available here. */
export function CreativeStudioRoot({ active, focusRequest, onClose }: { active: boolean; focusRequest: number; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>("brief");
  const [brief, setBrief] = useState("");
  const [references, setReferences] = useState<Reference[]>([]);
  const [direction, setDirection] = useState<string | null>(null);
  const [approvedFor, setApprovedFor] = useState<string | null>(null);
  const [review, setReview] = useState<Reference | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const reviewTriggerRef = useRef<HTMLElement | null>(null);
  const priorReferences = useRef<Reference[]>([]);
  const revision = fingerprint(brief, references, direction);
  const approved = approvedFor === revision;
  const stale = approvedFor !== null && !approved;
  const canContinue = stage === "brief" ? brief.trim().length > 0 : stage === "directions" ? direction !== null : true;

  useEffect(() => { if (active) window.requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true })); }, [active, focusRequest]);
  useEffect(() => {
    const live = new Set(references.map((item) => item.id));
    for (const reference of priorReferences.current) if (!live.has(reference.id)) URL.revokeObjectURL(reference.url);
    priorReferences.current = references;
  }, [references]);
  useEffect(() => () => { for (const reference of priorReferences.current) URL.revokeObjectURL(reference.url); }, []);

  const move = (delta: number): void => {
    const next = stages[stages.findIndex((item) => item.id === stage) + delta]?.id;
    if (next && (delta < 0 || canContinue)) setStage(next);
  };
  const containTab = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Tab" || !active) return;
    const root = sectionRef.current;
    if (!root) return;
    const focusable = focusableDescendants(root);
    const first = focusable[0]; const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus({ preventScroll: true }); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus({ preventScroll: true }); }
  };
  let body: ReactNode;
  if (stage === "brief") body = <label className="block text-[13px] text-secondary">What should this image communicate?<textarea className="focus-ring mt-2 min-h-36 w-full rounded border border-control bg-input p-3 text-primary" onChange={(event) => setBrief(event.target.value)} placeholder="Describe the audience, feeling, and non-negotiables" value={brief} /></label>;
  else if (stage === "references") body = <References references={references} setReferences={setReferences} onReview={(reference, trigger) => { reviewTriggerRef.current = trigger; setReview(reference); }} />;
  else if (stage === "directions") body = <fieldset><legend className="mb-3 text-[13px] text-secondary">Choose one direction to refine</legend><div className="grid gap-3 lg:grid-cols-3">{directions.map((item) => <label className="focus-within:ring-2 focus-within:ring-accent rounded border border-border bg-panel-raised p-4" key={item.id}><input checked={direction === item.id} className="mr-2" name="creative-direction" onChange={() => setDirection(item.id)} type="radio" value={item.id} /><span className="font-medium text-primary">{item.title}</span><span className="mt-2 block text-[12px] text-secondary">{item.body}</span></label>)}</div></fieldset>;
  else if (stage === "refine") body = <section><p className="text-[13px] text-secondary">Direction: <strong className="text-primary">{directions.find((item) => item.id === direction)?.title ?? "Not selected"}</strong></p><button className="focus-ring mt-4 min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={!direction} onClick={() => setApprovedFor(revision)} type="button">{approved ? "Direction Approved" : "Approve Direction"}</button>{stale ? <p className="mt-3 text-[12px] text-secondary" role="status">Your approved direction is stale because its brief, references, or selection changed. Approve it again before delivery.</p> : null}</section>;
  else body = <section><p className="text-[13px] text-secondary">Delivery stays locked until the exact selected direction is explicitly approved.</p><button className="focus-ring mt-4 min-h-11 rounded border border-border bg-input px-4 text-[13px] text-secondary" disabled type="button">Review Execution in Agent Run</button><p className="mt-3 text-[12px] text-secondary">Agent Run handoff is unavailable until a checked controller is integrated. Nothing has been sent or changed.</p></section>;

  return <section aria-hidden={!active} aria-label="Creative Studio" className={active ? "fixed inset-0 z-[60] flex min-h-0 flex-col bg-app" : "hidden"} data-creative-studio-root="true" onKeyDown={containTab} ref={sectionRef}>
    <header className="flex min-h-11 shrink-0 items-center border-b border-strong bg-panel px-2 sm:hidden"><button aria-label="Back to canvas" className="focus-ring min-h-11 min-w-11 rounded text-secondary hover:bg-hover" onClick={onClose} type="button"><ArrowLeft className="mx-auto h-4 w-4" /></button><span className="flex-1 text-center text-[13px] font-semibold text-primary">Creative Studio</span><button aria-label="Close Creative Studio" className="focus-ring min-h-11 min-w-11 rounded text-secondary hover:bg-hover" onClick={onClose} type="button"><X className="mx-auto h-4 w-4" /></button></header>
    <nav aria-label="Creative Studio stages" className="flex shrink-0 overflow-x-auto border-b border-strong bg-panel px-2 sm:hidden">{stages.map((item) => <button aria-current={stage === item.id ? "step" : undefined} className={(stage === item.id ? "border-accent text-primary " : "border-transparent text-secondary ") + "focus-ring min-h-11 shrink-0 border-b-2 px-3 text-[12px]"} key={item.id} onClick={() => setStage(item.id)} type="button">{item.label}</button>)}</nav>
    <div className="flex min-h-0 flex-1"><aside className="hidden w-52 shrink-0 flex-col border-r border-strong bg-panel p-3 sm:flex"><div className="mb-5 flex items-center justify-between"><span className="text-[13px] font-semibold text-primary">Creative Studio</span><button aria-label="Close Creative Studio" className="focus-ring min-h-11 min-w-11 rounded hover:bg-hover" onClick={onClose} type="button"><X className="mx-auto h-4 w-4" /></button></div><nav aria-label="Creative Studio stages">{stages.map((item) => <button aria-current={stage === item.id ? "step" : undefined} className={(stage === item.id ? "bg-active text-primary " : "text-secondary ") + "focus-ring mb-1 min-h-11 w-full rounded px-3 text-left text-[13px]"} key={item.id} onClick={() => setStage(item.id)} type="button">{item.label}{item.id === "deliver" && !approved ? " · Locked" : ""}</button>)}</nav><button className="focus-ring mt-auto min-h-11 rounded px-3 text-left text-[13px] text-secondary hover:bg-hover" onClick={onClose} type="button"><ArrowLeft className="mr-2 inline h-4 w-4" />Back to canvas</button></aside><main className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-creative-studio-scroll-owner="true"><div className="mx-auto max-w-5xl p-4 sm:p-8"><h1 className="text-xl font-semibold text-primary" ref={titleRef} tabIndex={-1}>{stages.find((item) => item.id === stage)?.label}</h1><p className="mt-2 text-[13px] text-secondary">A local planning workspace. It does not publish, upload, or edit your document.</p><div className="mt-6">{body}</div><footer className="mt-8 flex justify-between border-t border-border pt-4"><button className="focus-ring min-h-11 rounded px-4 text-[13px] text-secondary hover:bg-hover" disabled={stage === "brief"} onClick={() => move(-1)} type="button">Back</button><button className="focus-ring min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={!canContinue || stage === "deliver"} onClick={() => move(1)} type="button">Continue</button></footer></div></main></div>
    <ReferenceDialog reference={review} onOpenChange={(open) => { if (!open) { setReview(null); window.requestAnimationFrame(() => reviewTriggerRef.current?.focus({ preventScroll: true })); } }} />
  </section>;
}

async function validateReference(file: File): Promise<ReferenceValidation> {
  const allowedTypes = new Set<Reference["type"]>(["image/png", "image/jpeg", "image/webp"]);
  if (!allowedTypes.has(file.type as Reference["type"])) return { ok: false, reason: "unsupported-type" };
  const bytes = new Uint8Array(await readReferenceBytes(file));
  const png = bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10;
  const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  const signatureMatches = (file.type === "image/png" && png) || (file.type === "image/jpeg" && jpeg) || (file.type === "image/webp" && webp);
  if (!signatureMatches) return { ok: false, reason: "signature-mismatch" };
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(); image.onerror = () => reject(new Error("decode-failed")); image.src = url; });
    return { ok: true, url };
  } catch { URL.revokeObjectURL(url); return { ok: false, reason: "decode-failed" }; }
}

function readReferenceBytes(file: File): Promise<ArrayBuffer> {
  const blob = file.slice(0, 16);
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("reference-read-failed"));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
}

function referenceFeedback(name: string, reason: Extract<ReferenceValidation, { ok: false }>["reason"]): string {
  if (reason === "unsupported-type") return `“${name}” was not added because only PNG, JPEG, and WebP references are supported.`;
  if (reason === "signature-mismatch") return `“${name}” was not added because its file signature does not match its declared image type.`;
  return `“${name}” was not added because the browser could not decode it as an image.`;
}

function References({ references, setReferences, onReview }: { references: Reference[]; setReferences: Dispatch<SetStateAction<Reference[]>>; onReview: (reference: Reference, trigger: HTMLElement) => void }) {
  const [feedback, setFeedback] = useState<string[]>([]);
  const add = async (files: File[]): Promise<void> => {
    const additions: Reference[] = []; const messages: string[] = [];
    for (const file of files) {
      const result = await validateReference(file);
      if (!result.ok) { messages.push(referenceFeedback(file.name, result.reason)); continue; }
      additions.push({ id: crypto.randomUUID(), name: file.name, type: file.type as Reference["type"], url: result.url });
    }
    if (additions.length) setReferences((current) => [...current, ...additions]);
    setFeedback(messages);
  };
  return <section><label className="focus-within:ring-2 focus-within:ring-accent inline-flex min-h-11 cursor-pointer items-center rounded border border-control bg-input px-3 text-[13px] text-primary">Add Local Reference<input accept="image/png,image/jpeg,image/webp" className="sr-only" multiple onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} type="file" /></label><p className="mt-2 text-[12px] text-secondary">PNG, JPEG, or WebP metadata and local previews stay in this browser.</p>{feedback.length > 0 ? <ul className="mt-2 space-y-2" role="status">{feedback.map((message) => <li className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary" key={message}>{message}</li>)}</ul> : null}<ul className="mt-4 space-y-2">{references.map((reference, index) => <li className="flex min-h-11 items-center gap-2 rounded border border-border bg-panel-raised p-2" key={reference.id}><GripVertical aria-hidden="true" className="h-4 w-4 text-muted" /><img alt={`Reference preview: ${reference.name}`} className="h-10 w-10 shrink-0 rounded border border-border object-cover" src={reference.url} /><span className="min-w-0 flex-1 truncate text-[13px] text-primary">{reference.name}</span><button className="focus-ring min-h-11 px-2 text-[12px] text-secondary hover:bg-hover" onClick={(event) => onReview(reference, event.currentTarget)} type="button">Review</button><button aria-label={`Remove ${reference.name}`} className="focus-ring min-h-11 min-w-11 text-secondary hover:bg-hover" onClick={() => setReferences((current) => current.filter((item) => item.id !== reference.id))} type="button"><Trash2 className="mx-auto h-4 w-4" /></button><button aria-label={`Move ${reference.name} earlier`} className="focus-ring min-h-11 px-2 text-[12px] text-secondary disabled:opacity-40" disabled={index === 0} onClick={() => setReferences((current) => { const next = [...current]; [next[index - 1], next[index]] = [next[index], next[index -1]]; return next; })} type="button">Up</button></li>)}</ul></section>;
}

function ReferenceDialog({ reference, onOpenChange }: { reference: Reference | null; onOpenChange: (open: boolean) => void }) {
  const doneRef = useRef<HTMLButtonElement>(null);
  return <Dialog initialFocusRef={doneRef} onOpenChange={onOpenChange} open={reference !== null} title="Review Reference">{reference ? <img alt={`Reference preview: ${reference.name}`} className="max-h-[50vh] w-full rounded border border-border object-contain" src={reference.url} /> : null}<p className="mt-3 text-[13px] text-secondary">{reference?.name} is a local reference only. Its bytes are not sent anywhere.</p><div className="mt-5 flex justify-end"><button className="focus-ring min-h-11 rounded border border-control px-4 text-[13px] text-primary" onClick={() => onOpenChange(false)} ref={doneRef} type="button"><Check className="mr-2 inline h-4 w-4" />Done</button></div></Dialog>;
}
