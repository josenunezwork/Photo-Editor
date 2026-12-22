import type { Plugin } from 'vite';

/** Joins the literal parts of one template; it cannot occur in shader source, so a match that holds it spans `${}`. */
const HOLE = '\u0000';
const SHADER_TEXT = /\b(?:void main|vec[234]|sampler2D|float)\b/;

/**
 * GLSL with its comments and indentation removed. Every newline stays, so a driver's line numbers and the source map
 * still point at the right source line, and each `#` directive keeps its own line. A comment that contains a `${}` hole
 * is kept whole: dropping half of one would turn the rest of the comment into code.
 */
export function stripShaderText(parts: readonly string[]): string[] {
  const text = parts.join(HOLE);
  return text
    .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, comment => comment.includes(HOLE) ? comment
      : comment.startsWith('//') ? '' : comment.replace(/[^\n]+/g, '') || ' ')
    .replace(/[ \t]+(?=\n)/g, '')
    .replace(/(?<=\n)[ \t]+/g, '')
    .split(HOLE);
}

interface SyntaxNode { readonly type: string; readonly start: number; readonly end: number }
const isNode = (value: unknown): value is SyntaxNode => typeof value === 'object' && value !== null && 'type' in value;

function templatesIn(node: SyntaxNode, found: SyntaxNode[][]): SyntaxNode[][] {
  if (node.type === 'TemplateLiteral') found.push((node as SyntaxNode & { quasis: SyntaxNode[] }).quasis);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) templatesIn(child, found);
  }
  return found;
}

/** Strips every multi-line shader template of one parsed module; `null` when it has none. */
export function stripShaderTemplates(code: string, program: unknown): string | null {
  if (!isNode(program)) return null;
  const edits = templatesIn(program, []).flatMap(quasis => {
    const parts = quasis.map(quasi => code.slice(quasi.start, quasi.end));
    if (!parts.some(part => part.includes('\n')) || !SHADER_TEXT.test(parts.join(' '))) return [];
    const stripped = stripShaderText(parts);
    return quasis.map((quasi, index) => ({ start: quasi.start, end: quasi.end, text: stripped[index]! }));
  }).sort((a, b) => a.start - b.start);
  if (edits.length === 0) return null;
  let output = '';
  let from = 0;
  for (const edit of edits) {
    // A template nested in another's `${}` sits between that template's parts, so edits never overlap.
    output += code.slice(from, edit.start) + edit.text;
    from = edit.end;
  }
  return output + code.slice(from);
}

/** Terser leaves template text alone, so shader comments used to be installed on every device: about 16 kB gzip. */
export function stripShaderComments(): Plugin {
  return {
    name: 'strip-shader-comments',
    apply: 'build',
    transform(code, id) {
      if (!/\/src\/engine\/[^?]+\.ts$/.test(id)) return null;
      const stripped = stripShaderTemplates(code, this.parse(code));
      return stripped === null ? null : { code: stripped, map: null };
    },
  };
}
