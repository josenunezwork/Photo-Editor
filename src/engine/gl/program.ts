import { startProgramTiming, type ProgramTiming } from './programDiagnostics';

export type UniformValue =
  | number
  | readonly [number, number]
  | readonly [number, number, number]
  | readonly [number, number, number, number]
  | Float32Array
  | { kind: 'int' | 'sampler2D' | 'sampler3D'; value: number }
  | { kind: 'floatArray'; value: Float32Array }
  | { kind: 'vec4Array'; value: Float32Array };

export type ProgramState = 'issued' | 'ready' | 'failed' | 'lost' | 'disposed';

let deferDepth = 0;
const issuedPrograms = new Set<Program>();

/**
 * Programs constructed inside `fn` are issued without reading their link status, so a driver with
 * KHR_parallel_shader_compile links them off the main thread. The first `use()` still settles
 * synchronously; without the extension construction checks the link as before.
 */
export function deferProgramLinks<T>(fn: () => T): T {
  const end = beginDeferredProgramLinks();
  try { return fn(); } finally { end(); }
}

/** `deferProgramLinks` for constructors that assign readonly fields: call the returned function in a `finally`. */
export function beginDeferredProgramLinks(): () => void {
  deferDepth += 1;
  let ended = false;
  return () => { if (!ended) { ended = true; deferDepth -= 1; } };
}

/** Settles deferred programs whose parallel link has finished; returns how many are still linking. */
export function pollIssuedPrograms(gl: WebGL2RenderingContext): number {
  let pending = 0;
  for (const program of issuedPrograms) {
    if (!program.ownedBy(gl)) continue;
    if (program.poll() === 'issued') pending += 1;
  }
  return pending;
}

/** A driver that never reports a link done is asked the old way after this long: the draw then waits for it. */
const LINK_PATIENCE_MS = 4_000;

/**
 * Resolves once the card has linked every program issued so far; the page goes on until then, where a draw that meets an
 * unlinked one holds it. Programs issued later are not waited for, or idle preparation could keep this going for seconds.
 * A hidden window does not wait: its timers run once a second or less, and nobody sees it stand.
 */
export async function whenIssuedProgramsLinked(gl: WebGL2RenderingContext, signal?: AbortSignal): Promise<void> {
  const waiting = [...issuedPrograms].filter((program) => program.ownedBy(gl));
  const until = performance.now() + LINK_PATIENCE_MS;
  while (!signal?.aborted && !globalThis.document?.hidden && performance.now() < until && waiting.some((program) => program.poll() === 'issued')) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 4); });
  }
}

export class Program {
  private readonly gl: WebGL2RenderingContext;
  readonly handle: WebGLProgram;
  private readonly uniformLocations = new Map<string, WebGLUniformLocation | null>();
  private readonly timing: ProgramTiming | undefined;
  private readonly completion: number | undefined;
  private shaders: { handle: WebGLShader; source: string }[] = [];
  private status: ProgramState = 'issued';
  private failure: Error | null = null;
  private deleted = false;

  constructor(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string, key = 'compositor', defer = false) {
    this.gl = gl;
    this.timing = startProgramTiming(key);
    this.completion = (defer || deferDepth > 0) && typeof gl.getExtension === 'function'
      ? gl.getExtension('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR : undefined;
    let program: WebGLProgram | null = null;
    try {
      const vertex = this.compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = this.compile(gl.FRAGMENT_SHADER, fragmentSource);
      program = gl.createProgram();
      if (!program) throw new Error('Unable to create WebGL program.');
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      this.handle = program;
      if (this.timing) this.timing.issueMs = performance.now() - this.timing.issuedAt;
      if (this.completion === undefined) this.ensureReady();
      else issuedPrograms.add(this);
    } catch (error) {
      this.releaseShaders();
      if (program && !this.deleted) gl.deleteProgram(program);
      throw error;
    }
  }

  get state(): ProgramState { return this.status; }

  ownedBy(gl: WebGL2RenderingContext): boolean { return this.gl === gl; }

  /** Completion becomes true on context loss too; check the context before the extension. */
  poll(): ProgramState {
    if (this.status !== 'issued') return this.status;
    if (this.gl.isContextLost()) { this.status = 'lost'; issuedPrograms.delete(this); return this.status; }
    if (this.completion !== undefined && !this.gl.getProgramParameter(this.handle, this.completion)) return this.status;
    this.settle();
    return this.status;
  }

  /** A caller that needs the program now retains the synchronous correctness boundary. */
  ensureReady(): void {
    if (this.status !== 'failed' && this.status !== 'disposed' && this.gl.isContextLost()) { this.status = 'lost'; issuedPrograms.delete(this); }
    if (this.status === 'issued') this.settle();
    if (this.status === 'failed') throw this.failure;
    if (this.status !== 'ready') throw new Error(`WebGL program is ${this.status}; its context or owner is unavailable.`);
  }

  use(): void {
    this.ensureReady();
    this.gl.useProgram(this.handle);
  }

  noteDraw(): void {
    if (this.timing && this.timing.firstDrawMs === null) this.timing.firstDrawMs = performance.now() - this.timing.issuedAt;
  }

  private settle(): void {
    issuedPrograms.delete(this);
    const start = this.timing ? performance.now() : 0;
    const gl = this.gl;
    try {
      if (!gl.getProgramParameter(this.handle, gl.LINK_STATUS)) {
        for (const shader of this.shaders) {
          if (!gl.getShaderParameter(shader.handle, gl.COMPILE_STATUS)) {
            throw new Error(`WebGL shader compile failed:\n${gl.getShaderInfoLog(shader.handle) ?? 'Unknown shader compile error.'}\n\n${shader.source}`);
          }
        }
        throw new Error(`WebGL program link failed:\n${gl.getProgramInfoLog(this.handle) ?? 'Unknown program link error.'}`);
      }
      this.status = 'ready';
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error));
      this.status = 'failed';
      gl.deleteProgram(this.handle);
      this.deleted = true;
    } finally {
      this.releaseShaders();
      if (this.timing) this.timing.statusMs += performance.now() - start;
    }
  }

  private releaseShaders(): void {
    for (const shader of this.shaders) this.gl.deleteShader(shader.handle);
    this.shaders = [];
  }

  setUniform(name: string, value: UniformValue): void {
    const location = this.getUniformLocation(name);

    if (location === null) {
      return;
    }

    if (typeof value === 'number') {
      this.gl.uniform1f(location, value);
      return;
    }

    if (value instanceof Float32Array) {
      if (value.length === 9) {
        this.gl.uniformMatrix3fv(location, false, value);
        return;
      }

      if (value.length === 16) {
        this.gl.uniformMatrix4fv(location, false, value);
        return;
      }

      throw new Error(`Unsupported Float32Array uniform length for "${name}": ${value.length}`);
    }

    if (!Array.isArray(value) && 'kind' in value) {
      if (value.kind === 'floatArray') {
        this.gl.uniform1fv(location, value.value);
        return;
      }

      if (value.kind === 'vec4Array') {
        this.gl.uniform4fv(location, value.value);
        return;
      }

      this.gl.uniform1i(location, value.value);
      return;
    }

    switch (value.length) {
      case 2:
        this.gl.uniform2f(location, value[0], value[1]);
        break;
      case 3:
        this.gl.uniform3f(location, value[0], value[1], value[2]);
        break;
      case 4:
        this.gl.uniform4f(location, value[0], value[1], value[2], value[3]);
        break;
      default:
        throw new Error(`Unsupported uniform tuple length for "${name}": ${value.length}`);
    }
  }

  destroy(): void {
    issuedPrograms.delete(this);
    this.releaseShaders();
    if (!this.deleted) this.gl.deleteProgram(this.handle);
    this.deleted = true;
    this.status = 'disposed';
  }

  private getUniformLocation(name: string): WebGLUniformLocation | null {
    this.ensureReady();
    if (this.uniformLocations.has(name)) {
      return this.uniformLocations.get(name) ?? null;
    }

    const location = this.gl.getUniformLocation(this.handle, name);
    this.uniformLocations.set(name, location);

    return location;
  }

  private compile(type: number, source: string): WebGLShader {
    const shader = this.gl.createShader(type);

    if (!shader) {
      throw new Error('Unable to create WebGL shader.');
    }

    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);

    this.shaders.push({ handle: shader, source });

    return shader;
  }
}
