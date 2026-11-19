/**
 * Browser opaque-origin sandboxed `iframe` + `Blob` Worker coordinator for `project-capability-v1`.
 *
 * Untrusted capability code runs inside a dedicated `Blob` Worker hosted by a hidden
 * `<iframe sandbox="allow-scripts" srcdoc="...">` WITHOUT `allow-same-origin`, giving the iframe
 * and its Worker an opaque `null` origin isolated from the app's `IndexedDB`, `CacheStorage`,
 * `localStorage`, and OPFS stores, and governed by an inner `<meta>` CSP (`default-src 'none';
 * connect-src 'none'; worker-src blob:; script-src 'sha256-...'`). By default each photo run spawns
 * a fresh Worker (`freshWorkerPerRun: true`); inputs and outputs cross a dedicated `MessageChannel`
 * as transferred `ArrayBuffer`s; deadlines and errors remove the `iframe` from the DOM immediately;
 * and every reply passes `validateWorkerReplyEnvelope` and `validateCapabilityOutput`.
 *
 * Fail direction: invalid definitions, bad raster dimensions, Worker/iframe crashes, timeouts,
 * malformed reply envelopes, or out-of-range outputs reject fail-closed and remove the `iframe`.
 *
 * Pointer: `scripts/catalogue/capabilityNodeSandbox.ts` mirrors these limits on the CLI using a
 * `--permission` child process and per-run `node:vm` contexts.
 */
import {
  CAPABILITY_HARD_CEILINGS,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  decodeCapabilityBinaryReplyFrame,
  effectiveCapabilityMemoryBytes,
  isCapabilityReadyBinaryFrame,
  parseCapabilityDefinition,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
  type CapabilitySandboxErrorCode,
  type CapabilityValidatedResult,
} from './capabilityProtocol';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

export const CAPABILITY_IFRAME_BRIDGE_SCRIPT = `"use strict";(()=>{if(self.origin!=="null"||window===window.top||!window.parent||window.parent===window)return;let b="",f=true,s=null,p=null;const te=new TextEncoder();const k=()=>{if(s){const w=s;s=null;w.terminate();}};const send=(hdr,buf,lim)=>{const hb=te.encode(JSON.stringify(hdr));if(hb.byteLength===0||hb.byteLength>4096){const fb=te.encode(JSON.stringify({id:hdr.id||0,ok:false,error:"capability-invalid-worker-message"}));const ab=new ArrayBuffer(8+fb.byteLength);const dv=new DataView(ab);dv.setUint32(0,fb.byteLength,false);dv.setUint32(4,0,false);new Uint8Array(ab,8).set(fb);p.postMessage(ab,[ab]);return;}const pl=buf instanceof ArrayBuffer?buf.byteLength:0;const cap=typeof lim==="number"&&lim>=0&&lim<=67108864?lim:67108864;if(pl>cap){const fb=te.encode(JSON.stringify({id:hdr.id||0,ok:false,error:"capability-reply-too-large"}));const ab=new ArrayBuffer(8+fb.byteLength);const dv=new DataView(ab);dv.setUint32(0,fb.byteLength,false);dv.setUint32(4,0,false);new Uint8Array(ab,8).set(fb);p.postMessage(ab,[ab]);return;}const ab=new ArrayBuffer(8+hb.byteLength+pl);const dv=new DataView(ab);dv.setUint32(0,hb.byteLength,false);dv.setUint32(4,pl,false);new Uint8Array(ab,8,hb.byteLength).set(hb);if(pl>0)new Uint8Array(ab,8+hb.byteLength,pl).set(new Uint8Array(buf));p.postMessage(ab,[ab]);};const r=(q)=>{const id=q&&typeof q.id==="number"?q.id:0;const lim=q&&typeof q.maxReplyBytes==="number"?q.maxReplyBytes:67108864;let w;try{w=f?new Worker(b):(s||(s=new Worker(b)));}catch(e){send({id,ok:false,error:e&&e.message?String(e.message).slice(0,512):"capability-worker-init-failed"},null,0);return;}let d=false;const fin=(hdr,buf,bad)=>{if(d)return;d=true;w.removeEventListener("message",onM);w.removeEventListener("error",onE);w.removeEventListener("messageerror",onME);if(f||bad){if(w===s)s=null;w.terminate();}send(hdr,buf,lim);};const onM=(ev)=>{const v=ev.data;if(v&&typeof v==="object"&&v.ok===true&&v.buffer instanceof ArrayBuffer&&typeof v.kind==="string"&&typeof v.usedBytes==="number"&&typeof v.fuelRemaining==="number"){fin({id:typeof v.id==="number"?v.id:0,ok:true,kind:v.kind,usedBytes:v.usedBytes,fuelRemaining:v.fuelRemaining},v.buffer,false);return;}const em=v&&typeof v==="object"&&typeof v.error==="string"?v.error.slice(0,512):"capability-invalid-worker-message";fin({id:v&&typeof v==="object"&&typeof v.id==="number"?v.id:id,ok:false,error:em},null,true);};const onE=(ev)=>{if(ev&&ev.preventDefault)ev.preventDefault();fin({id,ok:false,error:ev&&ev.message?String(ev.message).slice(0,512):"capability-worker-crashed"},null,true);};const onME=()=>{fin({id,ok:false,error:"capability-worker-message-error"},null,true);};w.addEventListener("message",onM);w.addEventListener("error",onE);w.addEventListener("messageerror",onME);const ix=[];if(q&&q.rgbaBuffer instanceof ArrayBuffer)ix.push(q.rgbaBuffer);if(q&&q.summaryBuffer instanceof ArrayBuffer)ix.push(q.summaryBuffer);w.postMessage(q,ix);};const onI=(ev)=>{if(ev.source!==window.parent)return;const d=ev.data;if(!d||d.op!=="init"||typeof d.workerSource!=="string"||!ev.ports||!ev.ports[0])return;window.removeEventListener("message",onI);f=d.freshWorkerPerRun!==false;b=URL.createObjectURL(new Blob([d.workerSource],{type:"text/javascript"}));p=ev.ports[0];p.onmessage=(pev)=>{const c=pev.data;if(c&&c.op==="close"){k();if(b){URL.revokeObjectURL(b);b="";}p.close();return;}r(c);};const rb=new Uint8Array([67,65,80,82]).buffer;p.postMessage(rb,[rb]);};window.addEventListener("message",onI);})();`;

export const CAPABILITY_IFRAME_BRIDGE_SHA256 = "'sha256-Vvme5LKlDjkBQKcIt4eQeFffwbLrNs2bITw+nJssg60='" as const;

export const CAPABILITY_IFRAME_CSP_META =
  `default-src 'none'; script-src ${CAPABILITY_IFRAME_BRIDGE_SHA256}; worker-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` as const;

export const CAPABILITY_IFRAME_SRCDOC =
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CAPABILITY_IFRAME_CSP_META}"></head><body><script>${CAPABILITY_IFRAME_BRIDGE_SCRIPT}</script></body></html>` as const;

export interface CapabilityPhotoInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface CapabilitySetRastersInput {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface CapabilityExecutionMetrics {
  readonly elapsedMs: number;
  readonly usedBytes: number;
  readonly fuelRemaining: number;
}

export interface CapabilityMaskRunOutput extends CapabilityExecutionMetrics {
  readonly mask: Uint8Array;
  readonly nonZeroPixels: number;
  readonly changedFraction: number;
}

export interface CapabilityBrowserSandboxOptions {
  /** Defaults to `true` (one fresh `Blob` Worker per photo run inside the opaque-origin iframe). */
  readonly freshWorkerPerRun?: boolean;
}

export interface CapabilityBrowserSession {
  reduceSet(rasters: CapabilitySetRastersInput): Promise<{
    readonly summary: Uint8Array;
    readonly elapsedMs: number;
    readonly usedBytes: number;
    readonly fuelRemaining: number;
  }>;
  executePhoto(
    photo: CapabilityPhotoInput,
    summary?: Uint8Array,
  ): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics>;
  runPhoto(photo: CapabilityPhotoInput, summary?: Uint8Array): Promise<CapabilityMaskRunOutput>;
  close(): void;
}

function assertValidPhotoInput(photo: CapabilityPhotoInput, summary?: Uint8Array): void {
  if (
    !Number.isSafeInteger(photo.width)
    || !Number.isSafeInteger(photo.height)
    || photo.width < 1
    || photo.height < 1
    || photo.width > CAPABILITY_HARD_CEILINGS.maxInputDimension
    || photo.height > CAPABILITY_HARD_CEILINGS.maxInputDimension
    || photo.width * photo.height > CAPABILITY_HARD_CEILINGS.maxInputPixels
  ) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-photo-dimensions');
  }
  if (!(photo.rgba instanceof Uint8Array) || photo.rgba.byteLength !== photo.width * photo.height * 4) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-photo-rgba');
  }
  if (summary !== undefined) {
    if (!(summary instanceof Uint8Array) || summary.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
      throw new CapabilitySandboxError('capability-invalid-set-summary', 'capability-invalid-set-summary');
    }
  }
}

function assertValidSetRastersInput(def: CapabilityDefinition, rasters: CapabilitySetRastersInput): void {
  if (def.inputKind !== 'photo-and-set-summary' || !def.setReducerSource) {
    throw new CapabilitySandboxError('capability-no-set-reducer');
  }
  if (
    !Number.isSafeInteger(rasters.count)
    || rasters.count < 1
    || rasters.count > 2_048
    || !Number.isSafeInteger(rasters.width)
    || !Number.isSafeInteger(rasters.height)
    || rasters.width < 1
    || rasters.height < 1
    || rasters.width > 256
    || rasters.height > 256
    || rasters.count * rasters.width * rasters.height > CAPABILITY_HARD_CEILINGS.maxInputPixels
  ) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-set-dimensions');
  }
  if (
    !(rasters.rgba instanceof Uint8Array)
    || rasters.rgba.byteLength !== rasters.count * rasters.width * rasters.height * 4
  ) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-set-rgba');
  }
}

interface MountedSandboxFrame {
  readonly iframe: HTMLIFrameElement;
  readonly port: MessagePort;
}

function randomRunId(): number {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const hi = (buf[0]! & 0x001f_ffff) * 0x1_0000_0000;
  const id = hi + buf[1]!;
  return id > 0 ? id : 1;
}

function createBrowserCapabilitySandboxSession(
  validated: CapabilityDefinition,
  workerSource: string,
  options?: CapabilityBrowserSandboxOptions,
): CapabilityBrowserSession {
  const freshWorkerPerRun = options?.freshWorkerPerRun ?? true;

  let mounted: MountedSandboxFrame | null = null;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const killFrame = (): void => {
    if (!mounted) return;
    const dead = mounted;
    mounted = null;
    try {
      dead.port.postMessage({ op: 'close' });
    } catch { /* teardown is best-effort: the target may already be gone */ }
    try {
      dead.port.close();
    } catch { /* teardown is best-effort: the target may already be gone */ }
    try {
      dead.iframe.remove();
    } catch { /* teardown is best-effort: the target may already be gone */ }
  };

  const ensureFrame = async (timeoutMs: number): Promise<MountedSandboxFrame> => {
    if (closed) throw new CapabilitySandboxError('capability-session-closed');
    if (mounted && mounted.iframe.isConnected) {
      return mounted;
    }
    killFrame();

    const hostParent = document.body ?? document.documentElement;
    if (!hostParent) {
      throw new CapabilitySandboxError('capability-frame-unavailable', 'capability-no-document-host');
    }

    const iframe = document.createElement('iframe');
    // Opaque unique nonce origin: `allow-scripts` WITHOUT `allow-same-origin`.
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.display = 'none';
    iframe.srcdoc = CAPABILITY_IFRAME_SRCDOC;

    const frameReady = new Promise<MountedSandboxFrame>((resolveReady, rejectReady) => {
      let settled = false;
      const failInit = (code: CapabilitySandboxErrorCode, debugDetail?: string | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        try {
          iframe.remove();
        } catch { /* teardown is best-effort: the target may already be gone */ }
        rejectReady(new CapabilitySandboxError(code, debugDetail));
      };

      const initTimer = setTimeout(() => {
        failInit('capability-frame-unavailable', 'capability-sandbox-frame-timeout');
      }, Math.max(2_000, timeoutMs * 4));

      iframe.addEventListener(
        'load',
        () => {
          if (settled) return;
          const win = iframe.contentWindow;
          if (!win) {
            failInit('capability-frame-unavailable', 'capability-sandbox-frame-detached');
            return;
          }
          const channel = new MessageChannel();
          channel.port1.onmessage = (ev: MessageEvent<unknown>) => {
            if (settled) return;
            if ((ev.ports && ev.ports.length > 0) || !isCapabilityReadyBinaryFrame(ev.data)) {
              channel.port1.close();
              failInit('capability-invalid-worker-message', 'invalid-ready-frame');
              return;
            }
            settled = true;
            clearTimeout(initTimer);
            channel.port1.onmessage = null;
            resolveReady({ iframe, port: channel.port1 });
          };
          win.postMessage(
            { op: 'init', workerSource, freshWorkerPerRun },
            '*',
            [channel.port2],
          );
        },
        { once: true },
      );

      iframe.addEventListener(
        'error',
        () => {
          failInit('capability-frame-unavailable', 'capability-sandbox-frame-error');
        },
        { once: true },
      );
    });

    hostParent.appendChild(iframe);
    mounted = await frameReady;
    if (closed) {
      killFrame();
      throw new CapabilitySandboxError('capability-session-closed');
    }
    return mounted;
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  const dispatchOnce = (
    payload: Record<string, unknown>,
    transfer: Transferable[],
    expectedKind: CapabilityOutputKind | 'set-summary',
    inputByteLength: number,
    inputPixels: number,
    maxExpectedReplyBytes: number,
    timeoutMs: number,
  ): Promise<{ readonly buffer: ArrayBuffer } & CapabilityExecutionMetrics> =>
    enqueue(async () => {
      const frame = await ensureFrame(timeoutMs);
      const id = randomRunId();
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(
        validated.limits.maxMemoryBytes,
        inputByteLength,
        inputPixels,
      );
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = (): void => {
          frame.port.onmessage = null;
          frame.port.onmessageerror = null;
        };
        const finishError = (code: CapabilitySandboxErrorCode, debugDetail?: string | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          // Hard terminate on error or deadline by removing the sandboxed iframe from DOM.
          killFrame();
          reject(new CapabilitySandboxError(code, debugDetail));
        };
        const timer = setTimeout(() => {
          finishError('capability-deadline-exceeded', `timeout:${timeoutMs}ms`);
        }, timeoutMs);

        frame.port.onmessage = (ev: MessageEvent<unknown>): void => {
          if (settled) return;
          if (ev.ports && ev.ports.length > 0) {
            finishError('capability-invalid-worker-message', 'unexpected-transferred-ports');
            return;
          }
          // Check that the message is a single ArrayBuffer within byteLength cap BEFORE deserialising.
          const decoded = decodeCapabilityBinaryReplyFrame(ev.data, maxExpectedReplyBytes);
          if (!decoded.ok) {
            finishError(decoded.code, decoded.detail);
            return;
          }
          let envelopeCandidate: unknown = decoded.header;
          if (
            decoded.header
            && typeof decoded.header === 'object'
            && !Array.isArray(decoded.header)
            && (decoded.header as { ok?: unknown }).ok === true
          ) {
            envelopeCandidate = {
              ...(decoded.header as Record<string, unknown>),
              buffer: decoded.payload,
            };
          }
          const env = validateWorkerReplyEnvelope(envelopeCandidate, id, expectedKind, maxAllowedMemoryBytes);
          if (!env.valid) {
            finishError(classifyCapabilityRuntimeError(env.error), env.error);
            return;
          }
          if (!env.ok) {
            finishError(classifyCapabilityRuntimeError(env.error), env.error);
            return;
          }
          settled = true;
          clearTimeout(timer);
          cleanup();
          const elapsedMs = performance.now() - t0;
          resolve({
            buffer: env.buffer,
            elapsedMs,
            usedBytes: env.usedBytes,
            fuelRemaining: env.fuelRemaining,
          });
        };

        frame.port.onmessageerror = (): void => {
          finishError('capability-invalid-worker-message', 'capability-worker-message-error');
        };

        frame.port.postMessage({ ...payload, id, maxReplyBytes: maxExpectedReplyBytes }, transfer);
      });
    });

  return {
    async reduceSet(rasters) {
      assertValidSetRastersInput(validated, rasters);
      const copy = new Uint8Array(rasters.rgba.length);
      copy.set(rasters.rgba);
      const res = await dispatchOnce(
        {
          op: 'reduceSet',
          count: rasters.count,
          width: rasters.width,
          height: rasters.height,
          rgbaBuffer: copy.buffer,
        },
        [copy.buffer],
        'set-summary',
        copy.byteLength,
        rasters.count * rasters.width * rasters.height,
        CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes,
        Math.min(4_000, Math.max(1_000, validated.limits.maxMilliseconds * 4)),
      );
      if (res.buffer.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
        killFrame();
        throw new CapabilitySandboxError('capability-invalid-set-summary', `summary-bytes:${res.buffer.byteLength}`);
      }
      return {
        summary: new Uint8Array(res.buffer),
        elapsedMs: res.elapsedMs,
        usedBytes: res.usedBytes,
        fuelRemaining: res.fuelRemaining,
      };
    },

    async executePhoto(photo, summary) {
      assertValidPhotoInput(photo, summary);
      const rgbaCopy = new Uint8Array(photo.rgba.length);
      rgbaCopy.set(photo.rgba);
      const transfers: Transferable[] = [rgbaCopy.buffer];
      let summaryBuffer: ArrayBuffer | undefined;
      let inputBytes = rgbaCopy.byteLength;
      if (summary && summary.length > 0) {
        const sCopy = new Uint8Array(summary.length);
        sCopy.set(summary);
        summaryBuffer = sCopy.buffer;
        transfers.push(summaryBuffer);
        inputBytes += sCopy.byteLength;
      }
      const inputPixels = photo.width * photo.height;
      const maxExpectedReplyBytes = Math.min(
        CAPABILITY_HARD_CEILINGS.maxMemoryBytesSmallInput,
        effectiveCapabilityMemoryBytes(
          validated.limits.maxMemoryBytes,
          inputBytes,
          inputPixels,
        ),
      );
      const res = await dispatchOnce(
        { op: 'run', width: photo.width, height: photo.height, rgbaBuffer: rgbaCopy.buffer, summaryBuffer },
        transfers,
        validated.outputKind,
        inputBytes,
        inputPixels,
        maxExpectedReplyBytes,
        validated.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(validated, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        killFrame();
        throw new CapabilitySandboxError(classifyCapabilityRuntimeError(checked.reason), checked.reason);
      }
      return {
        result: checked.value,
        elapsedMs: res.elapsedMs,
        usedBytes: res.usedBytes,
        fuelRemaining: res.fuelRemaining,
      };
    },

    async runPhoto(photo, summary) {
      const { result, elapsedMs, usedBytes, fuelRemaining } = await this.executePhoto(photo, summary);
      if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
        throw new Error(`Capability '${validated.capabilityId}' produces '${result.kind}', not a mask.`);
      }
      return {
        mask: result.mask,
        nonZeroPixels: result.nonZeroPixels,
        changedFraction: result.changedFraction,
        elapsedMs,
        usedBytes,
        fuelRemaining,
      };
    },

    close() {
      if (closed) return;
      closed = true;
      killFrame();
    },
  };
}

export function openBrowserCapabilitySandbox(
  def: CapabilityDefinition,
  options?: CapabilityBrowserSandboxOptions,
): CapabilityBrowserSession {
  const validated = parseCapabilityDefinition(def);
  if (!validated) {
    throw new CapabilitySandboxError('capability-invalid-definition');
  }
  const workerSource = buildCapabilityWorkerSource(validated, 'browser');
  return createBrowserCapabilitySandboxSession(validated, workerSource, options);
}

/**
 * Internal test-only seam injecting a custom Worker script into the exact production browser
 * binary-frame session. Guarded by `capabilityCompiler.policy.test.ts`.
 */
export function openBrowserCapabilitySandboxWithWorkerSourceForTestOnly(
  def: CapabilityDefinition,
  workerSource: string,
  options?: CapabilityBrowserSandboxOptions,
): CapabilityBrowserSession {
  const validated = parseCapabilityDefinition(def);
  if (!validated) {
    throw new CapabilitySandboxError('capability-invalid-definition');
  }
  return createBrowserCapabilitySandboxSession(validated, workerSource, options);
}

export async function runBrowserCapabilityOnce(
  def: CapabilityDefinition,
  photo: CapabilityPhotoInput,
  summary?: Uint8Array,
): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics> {
  const session = openBrowserCapabilitySandbox(def, { freshWorkerPerRun: true });
  try {
    return await session.executePhoto(photo, summary);
  } finally {
    session.close();
  }
}

export async function runCapabilitySelfTestsInBrowser(def: CapabilityDefinition): Promise<void> {
  const session = openBrowserCapabilitySandbox(def);
  try {
    for (let i = 0; i < def.selfTests.length; i += 1) {
      const test = def.selfTests[i]!;
      const rgba = new Uint8Array(test.rgba);
      const summary = test.setSummary ? new Uint8Array(test.setSummary) : undefined;
      const { result } = await session.executePhoto({ width: test.width, height: test.height, rgba }, summary);

      if ('expectNonZeroMin' in test) {
        if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
          throw new Error(`Self-test '${test.name}' expected mask output.`);
        }
        if (result.nonZeroPixels < test.expectNonZeroMin || result.nonZeroPixels > test.expectNonZeroMax) {
          throw new Error(
            `Self-test '${test.name}' failed nonZero bounds: got ${result.nonZeroPixels}, expected [${test.expectNonZeroMin}..${test.expectNonZeroMax}].`,
          );
        }
        for (const idx of test.mustStayZeroIndices ?? []) {
          if (result.mask[idx] !== 0) {
            throw new Error(`Self-test '${test.name}' masked protected pixel ${idx}.`);
          }
        }
        for (const idx of test.mustMaskIndices ?? []) {
          if (result.mask[idx] === 0) {
            throw new Error(`Self-test '${test.name}' missed mark pixel ${idx}.`);
          }
        }
      } else if ('expectMin' in test) {
        if (result.kind !== 'measurement') {
          throw new Error(`Self-test '${test.name}' expected measurement output.`);
        }
        for (let k = 0; k < test.expectMin.length; k += 1) {
          const val = result.values[k]!;
          if (val < test.expectMin[k]! || val > test.expectMax[k]!) {
            throw new Error(`Self-test '${test.name}' measurement[${k}]=${val} outside expected bounds.`);
          }
        }
      } else {
        if (result.kind !== 'verdict') {
          throw new Error(`Self-test '${test.name}' expected verdict output.`);
        }
        if ((result.pass ? 1 : 0) !== test.expectPass) {
          throw new Error(`Self-test '${test.name}' verdict pass=${result.pass} did not match ${test.expectPass}.`);
        }
        if (test.expectReasonCode !== undefined && result.reasonCode !== test.expectReasonCode) {
          throw new Error(
            `Self-test '${test.name}' verdict reasonCode=${result.reasonCode} did not match ${test.expectReasonCode}.`,
          );
        }
      }
    }
  } finally {
    session.close();
  }
}
