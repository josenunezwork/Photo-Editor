import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
const output = process.env.CP19_ARTIFACTS ?? '/private/tmp/cp19-rollback-artifacts';
const manifest = JSON.parse(readFileSync(resolve(output, 'manifest.json'), 'utf8'));
let active = 'candidate';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  response.setHeader('Cache-Control', 'no-store');
  if (path.startsWith('/__switch/') && request.method === 'POST') {
    const next = path.slice('/__switch/'.length);
    if (!Object.hasOwn(manifest, next)) { response.writeHead(400).end(); return; }
    active = next; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(manifest[active])); return;
  }
  if (path === '/__artifact') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ active, ...manifest[active] })); return; }
  if (path === '/__seed.html') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>CP19 Native Storage Fixture</title>'); return; }
  const probe = path.startsWith('/__probe/');
  const base = manifest[active][probe ? 'probe' : 'app'];
  let file = resolve(base, '.' + (probe ? path.slice('/__probe'.length) : path));
  if (file !== base && !file.startsWith(base + sep)) { response.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = resolve(base, 'index.html');
  if (!existsSync(file)) { response.writeHead(404).end(); return; }
  response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream'); response.end(readFileSync(file));
}).listen(4238, '127.0.0.1');
