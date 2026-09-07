import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
const output = process.env.CP19_FINAL_ARTIFACTS ?? '/private/tmp/cp19-final-artifacts-output';
const mode = process.argv[2];
const ports = { standalone: 4239, hosted: 4240, agentic: 4241, agentDisabled: 4242 };
if (!Object.hasOwn(ports, mode)) throw new Error('Expected standalone, hosted, agentic, or agentDisabled mode');
const base = resolve(output, mode);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
createServer((request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  if (pathname === '/__matrix') { response.setHeader('Content-Type', 'application/json'); response.end(readFileSync(resolve(output, 'matrix.json'))); return; }
  let file = resolve(base, '.' + pathname);
  if (file !== base && !file.startsWith(base + sep)) { response.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = resolve(base, 'index.html');
  response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Vary', 'Origin');
  response.end(readFileSync(file));
}).listen(ports[mode], '127.0.0.1');
