import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { stripShaderTemplates, stripShaderText } from './strip-shader-comments';
import { presentFragmentShader } from '@/engine/Compositor.shaders';

const strip = (code: string) => stripShaderTemplates(code, parseAst(code));

describe('shader comments in a built app', () => {
  it('drops comments and indentation and keeps every line', () => {
    const [text] = stripShaderText(['#version 300 es\n  // why\n  float a = 1.0; // unit\n  /* two\n     lines */\n  float b = a / 2.0;\n']);
    expect(text).toBe('#version 300 es\n\nfloat a = 1.0;\n\n\nfloat b = a / 2.0;\n');
  });

  it('puts a space where an inline comment separated two tokens', () => {
    expect(stripShaderText(['float/* x */a;'])).toEqual(['float a;']);
  });

  it('keeps a comment that spans an inserted value, because the value could end it', () => {
    expect(stripShaderText(['float a;\n  // limit ', ' px\n  a = ', ';'])).toEqual(['float a;\n// limit ', ' px\na = ', ';']);
  });

  it('leaves text that is not a shader, and one-line templates, untouched', () => {
    expect(strip('const a = `see\n  // this`; const b = `float // x`;')).toBeNull();
  });

  it('strips a template nested in another one', () => {
    expect(strip('const s = `float a;\n  ${on ? `float b; // b\n  ` : ""}  // end\n`;')).toBe('const s = `float a;\n${on ? `float b;\n` : ""}\n`;');
  });

  it('leaves the same tokens in the real compositor shader', () => {
    const tokens = (glsl: string) => glsl.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ' ').split(/\s+/).filter(Boolean);
    const [stripped] = stripShaderText([presentFragmentShader]);
    expect(tokens(stripped!)).toEqual(tokens(presentFragmentShader));
    expect(stripped!.split('\n')).toHaveLength(presentFragmentShader.split('\n').length);
    expect(stripped).not.toContain('//');
  });
});
