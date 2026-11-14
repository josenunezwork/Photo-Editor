import { startProgramTiming, type ProgramTiming } from './programDiagnostics';

export type UniformValue =
  | number
  | readonly [number, number]
  | readonly [number, number, number]
  | readonly [number, number, number, number]
  | Float32Array
  | { kind: 'int' | 'sampler2D' | 'sampler3D'; value: number }
  | { kind: 'floatArray'; value: Float32Array };

export class Program {
  private readonly gl: WebGL2RenderingContext;
  readonly handle: WebGLProgram;
  private readonly uniformLocations = new Map<string, WebGLUniformLocation | null>();
  private readonly timing: ProgramTiming | undefined;

  constructor(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string, key = 'compositor') {
    this.timing = startProgramTiming(key);
    this.gl = gl;
    const vertexShader = this.compile(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = this.compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();

    if (!program) {
      throw new Error('Unable to create WebGL program.');
    }

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const infoLog = gl.getProgramInfoLog(program) ?? 'Unknown program link error.';
      gl.deleteProgram(program);
      throw new Error(`WebGL program link failed:\n${infoLog}`);
    }

    this.handle = program;
    if (this.timing) this.timing.issueMs = performance.now() - this.timing.issuedAt;
  }

  noteDraw(): void {
    if (this.timing && this.timing.firstDrawMs === null) this.timing.firstDrawMs = performance.now() - this.timing.issuedAt;
  }

  use(): void {
    this.gl.useProgram(this.handle);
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
    this.gl.deleteProgram(this.handle);
  }

  private getUniformLocation(name: string): WebGLUniformLocation | null {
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

    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      const infoLog = this.gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error.';
      this.gl.deleteShader(shader);
      throw new Error(`WebGL shader compile failed:\n${infoLog}\n\n${source}`);
    }

    return shader;
  }
}
