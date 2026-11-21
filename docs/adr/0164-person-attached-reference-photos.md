# ADR 0164 — Person-Attached Reference Photos for Engine Edits

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-20.

## Decision

A person may attach one or more of their own reference photos to an engine request so the image
service can match a real interior, material or lighting look instead of inventing one. Five rules
govern how reference photos enter, travel and leave the device:

1. **Local sources only — nothing is fetched.** Reference photos come only from files the person
   picks on this device or photos already stored in their project. URLs, remote assets and
   model-chosen files are never admitted.
2. **Explicit per-request send tick, unticked by default.** Attaching a reference photo keeps it
   off the image service until the person ticks its own box on the Send card
   (“Send this reference to the image service (<service>)”) for that request. Unticked references
   send zero reference bytes to the image service. Protocol parsing, the worker and the image
   service fail closed if `disclosed !== true`.
3. **One disclosure source names what goes where.** The Send card names the exact recipients and
   photos from a single disclosure builder (for example,
   “The marked area and 1 reference photo go to the image service (Gemini).”) and lists the ticked
   reference names. The paid-hold line stays unchanged.
4. **Nothing is remembered across requests unless the person ticks “Use for this project”.** By
   default, attached references belong to that one request only. When the person ticks “Use for
   this project”, only the local attachment is remembered on this device for that project; the
   per-reference image-service send tick still starts unticked on every new request so no
   reference bytes leave without a fresh visible choice.
5. **Planner preview gate, bounded size, and digest recording.** References are never sent to the
   planner unless the existing preview-sharing choice is on. Before reaching the image service,
   every ticked reference is bounded on this device to at most 2048 px on the long edge and
   2,000,000 pixels (and within the request byte cap). Every image-edit request records the
   pixel SHA-256 digests of the reference photos sent. When a reference is attached, planner
   guidance directs image-edit prompts to take visual cues (interior look, lighting, materials)
   from the reference and never copy its layout or logo.

## Why

On real warehouse photographs asking for realistic locker interiors behind glass, the image model
invents implausible contents because it has never seen the real locker interior. The person often
has a real photograph of the same product or material on disk or in the same project. The worker’s
Gemini full-frame service already accepts a disclosed read-only `approvedReference` and fails closed
when `disclosed !== true`; wiring an explicit, unticked-by-default Send card path preserves the
kept rules on consent and local-first privacy while giving the image model grounded visual
evidence.

## Consequences

- `GeneralImageSendCard` adds “Add a Reference Photo” (from a file or the current project),
  thumbnails of attached references, a per-reference image-service send tick, optional
  project-local attachment memory (“Use for this project”), and unified recipient disclosure copy.
- `GeneralImageServiceRequest` and `parseGeneralImageServiceRequest` validate disclosed
  `approvedReference` / `approvedReferences` (up to four bounded references) and verify
  `approvedReferenceDigests` fail-closed before any outbound provider call. The worker permits
  Gemini and the standalone OpenAI `openai-image-png-v6` revision to accept reference photos.
  Other service revisions refuse before dispatch. See [ADR 0167](0167-configure-the-image-service-and-benchmark-judge-independently.md).
- `GeneralImageTaskController` computes and records the sent reference pixel SHA-256 digests on
  the request and task view, and never attaches reference bytes when unticked.
- Planner guidance in `modelContract.ts` instructs image-edit prompts to take interior look,
  lighting and materials from attached references without copying their layout or logo.
