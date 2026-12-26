import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { launchModuleBrowser } from '@/test/moduleBrowser';

import * as blend from './blend';
import * as blendIfParityHarness from './blendIfParityHarness';
import * as blendParityHarness from './blendParityHarness';
import * as common from './common';
import * as maskProperties from './maskProperties';
import * as areaCoverage from './ops/areaCoverage';
import * as areaLightness from './ops/areaLightness';
import * as blur from './ops/blur';
import * as color from './ops/color';
import * as composite from './ops/composite';
import * as distort from './ops/distort';
import * as edgeSafeDetail from './ops/edgeSafeDetail';
import * as maskedColorFill from './ops/maskedColorFill';
import * as maskedGaussianBlur from './ops/maskedGaussianBlur';
import * as noise from './ops/noise';
import * as pixel from './ops/pixel';
import * as regionalGaussianBlur from './ops/regionalGaussianBlur';
import * as shadowsHighlights from './ops/shadowsHighlights';
import * as shared from './ops/shared';
import * as smoothSkin from './ops/smoothSkin';
import * as stylize from './ops/stylize';
import * as tone from './ops/tone';

/**
 * Every GLSL program exported under `src/engine/shaders/**` compiles and links on a real WebGL2
 * context (native headless Chromium, ANGLE on Metal under `launchOptions.mjs`).
 *
 * The modules are imported statically on purpose: the landing gate selects units by import graph,
 * so editing any shader module selects this file. A shader module added without an import here
 * fails `covers every shader module` below rather than going unchecked.
 *
 * A complete program is an exported string that starts with `#version 300 es`, or the result of a
 * zero-argument `*FragmentShader` function. Each is linked against `fullscreenVertexShader`.
 * Exported snippets (no `#version`) are covered by containment when a program here embeds them;
 * a snippet only assembled elsewhere (for example `utilityGLSL`, which `Compositor.ts` splices in)
 * is compiled inside a minimal wrapper after `colorManagementGLSL`, so a broken snippet cannot hide.
 */
const MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'blend.ts': blend,
  'blendIfParityHarness.ts': blendIfParityHarness,
  'blendParityHarness.ts': blendParityHarness,
  'common.ts': common,
  'maskProperties.ts': maskProperties,
  'ops/areaCoverage.ts': areaCoverage,
  'ops/areaLightness.ts': areaLightness,
  'ops/blur.ts': blur,
  'ops/color.ts': color,
  'ops/composite.ts': composite,
  'ops/distort.ts': distort,
  'ops/edgeSafeDetail.ts': edgeSafeDetail,
  'ops/maskedColorFill.ts': maskedColorFill,
  'ops/maskedGaussianBlur.ts': maskedGaussianBlur,
  'ops/noise.ts': noise,
  'ops/pixel.ts': pixel,
  'ops/regionalGaussianBlur.ts': regionalGaussianBlur,
  'ops/shadowsHighlights.ts': shadowsHighlights,
  'ops/shared.ts': shared,
  'ops/smoothSkin.ts': smoothSkin,
  'ops/stylize.ts': stylize,
  'ops/tone.ts': tone,
};

const VERSION = '#version 300 es';
const SHADER_DIR = fileURLToPath(new URL('.', import.meta.url));

interface Program { readonly name: string; readonly source: string }

function shaderModuleFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return shaderModuleFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')
      ? [relative(SHADER_DIR, path).split('\\').join('/')]
      : [];
  });
}

function collect(): { programs: Program[]; snippets: Program[] } {
  const programs: Program[] = [];
  const snippets: Program[] = [];
  for (const [file, exports] of Object.entries(MODULES)) {
    for (const [key, value] of Object.entries(exports)) {
      const name = `${file}#${key}`;
      if (value === common.fullscreenVertexShader) continue;
      if (typeof value === 'function' && key.endsWith('FragmentShader') && value.length === 0) {
        const source: unknown = (value as () => unknown)();
        if (typeof source === 'string' && source.trimStart().startsWith(VERSION)) programs.push({ name: `${name}()`, source });
        continue;
      }
      if (typeof value !== 'string') continue;
      if (value.trimStart().startsWith(VERSION)) programs.push({ name, source: value });
      else if (/\b(?:void|float|vec[234]|uniform|#define)\b/.test(value)) snippets.push({ name, source: value });
    }
  }
  for (const snippet of snippets) {
    if (programs.some((program) => program.source.includes(snippet.source))) continue;
    const prelude = snippet.source === common.colorManagementGLSL ? '' : common.colorManagementGLSL;
    // The brush programs give these two to the blend code they splice in.
    const given = snippet.source === blend.paintBlendGLSL ? 'const float EPSILON = 1e-6;\nuniform int uBlendMode;\n' : '';
    programs.push({
      name: `${snippet.name} (wrapped)`,
      source: `${VERSION}\nprecision highp float;\n${prelude}\n${given}${snippet.source}\nout vec4 fragColor;\nvoid main() { fragColor = vec4(0.0); }\n`,
    });
  }
  return { programs, snippets };
}

interface Failure { readonly name: string; readonly stage: 'compile' | 'link'; readonly log: string }

describe('every exported GLSL program', () => {
  const { programs, snippets } = collect();
  let browser = null as Browser | null;

  beforeAll(async () => {
    browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  });
  afterAll(async () => { await browser?.close(); });

  it('covers every shader module', () => {
    expect(Object.keys(MODULES).sort()).toEqual(shaderModuleFiles(SHADER_DIR).sort());
    expect(programs.length).toBeGreaterThanOrEqual(70);
  });

  it('compiles every exported snippet as part of some program', () => {
    const orphans = snippets.filter(({ source }) => !programs.some((program) => program.source.includes(source)));
    expect(orphans.map(({ name }) => name)).toEqual([]);
  });

  it('compiles and links each program with the shared vertex shader', async () => {
    const page = await browser!.newPage();
    try {
      const result = await page.evaluate(({ vertex, list }) => {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) throw new Error('This check requires a real WebGL2 context.');
        const failures: { name: string; stage: 'compile' | 'link'; log: string }[] = [];
        const compile = (type: number, source: string) => {
          const shader = gl.createShader(type)!;
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true;
          return { shader, ok, log: gl.getShaderInfoLog(shader) ?? '' };
        };
        const vs = compile(gl.VERTEX_SHADER, vertex);
        if (!vs.ok) throw new Error(`fullscreenVertexShader failed to compile: ${vs.log}`);
        let linked = 0;
        for (const { name, source } of list) {
          const fs = compile(gl.FRAGMENT_SHADER, source);
          if (!fs.ok) { failures.push({ name, stage: 'compile', log: fs.log }); gl.deleteShader(fs.shader); continue; }
          const program = gl.createProgram()!;
          gl.attachShader(program, vs.shader);
          gl.attachShader(program, fs.shader);
          gl.linkProgram(program);
          if (gl.getProgramParameter(program, gl.LINK_STATUS) === true) linked += 1;
          else failures.push({ name, stage: 'link', log: gl.getProgramInfoLog(program) ?? '' });
          gl.deleteProgram(program);
          gl.deleteShader(fs.shader);
        }
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        return { failures, linked, renderer };
      }, { vertex: common.fullscreenVertexShader, list: programs });
      console.log(`[allShaders] linked ${result.linked}/${programs.length} programs on ${result.renderer}`);
      expect(result.failures satisfies Failure[]).toEqual([]);
      expect(result.linked).toBe(programs.length);
    } finally {
      await page.close();
    }
  });
});
