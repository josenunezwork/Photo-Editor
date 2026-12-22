import ts from 'typescript';

function scriptKind(fileName: string): ts.ScriptKind {
  return fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

/** The inventory reads one file through two parsers in a row; only that last tree is kept, so memory stays flat. */
let lastParse: { readonly fileName: string; readonly source: string; readonly sourceFile: ts.SourceFile } | null = null;

export function parseSourceFile(source: string, fileName: string): ts.SourceFile {
  if (lastParse?.fileName === fileName && lastParse.source === source) return lastParse.sourceFile;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(fileName),
  );
  lastParse = { fileName, source, sourceFile };
  return sourceFile;
}

/** `parseSourceFile`, refusing a text with a syntax error. */
export function parseSourceFileStrict(source: string, fileName: string): ts.SourceFile {
  const sourceFile = parseSourceFile(source, fileName);
  const diagnostics = (sourceFile as ts.SourceFile & {
    readonly parseDiagnostics: readonly ts.Diagnostic[];
  }).parseDiagnostics;
  if (diagnostics.length === 0) return sourceFile;
  const diagnostic = diagnostics[0]!;
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  throw new Error(`source pins: could not parse ${fileName}: ${message}`);
}
