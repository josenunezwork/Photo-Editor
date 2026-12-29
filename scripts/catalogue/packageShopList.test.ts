// @vitest-environment jsdom
/** The command and the app's Shop List window must write the same list for the same photos. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { ShopListDialog } from '@/ui/projects/destinations/window/ShopListDialog';
import { SHOP_LIST_COPY as COPY } from '@/ui/projects/destinations/window/shopListCopy';

const { saved } = vi.hoisted(() => ({ saved: [] as Blob[] }));
vi.mock('@/lib/export/exportFormats', () => ({ downloadBlob: (blob: Blob) => { saved.push(blob); } }));

const LIST = [
  'Handle,Title,Variant SKU,Image Src,Image Position,Image Alt Text,Variant Image,Status',
  'becher,"Becher ""Müller"", groß",B-ROT,https://old.example/f/becher-1.jpg?v=3,1,,https://old.example/f/becher-1.jpg?v=9,active',
  'becher,,B-BLAU,https://old.example/f/becher-2.jpg,2,Blau,,',
  'vase,=Vase,V-1,,,,,draft',
].join('\r\n') + '\r\n';
const ADDRESS = 'https://shop.example/files/becher-1.png?v=1';
const SOURCES = ['becher-2.jpg', 'becher-1.jpg', 'vase-2.jpg', 'vase-1.jpg', 'fremd.jpg'];

let root = '';
afterEach(async () => { cleanup(); await rm(root, { recursive: true, force: true }); });

it('writes byte for byte the list that the app saves for the same photos', async () => {
  await mkdir('.tmp', { recursive: true });
  root = resolve(await mkdtemp('.tmp/package-shop-list-'));
  await mkdir(join(root, 'release'));
  const outputs = await Promise.all(SOURCES.map(async (source, index) => {
    await writeFile(join(root, 'release', `${index}.png`), source);
    return [{ path: `${index}.png`, sha256: createHash('sha256').update(source).digest('hex') }];
  }));
  await writeFile(join(root, 'release', 'report.json'), JSON.stringify({ schema: 'catalogue-release-v1', complete: true, skippedPhotos: 0,
    rows: SOURCES.map((source, index) => ({ source, status: 'released', route: 'method', reasons: [], sourceSha256: 'a'.repeat(64), outputs: outputs[index] })) }));
  await writeFile(join(root, 'shop.csv'), LIST);
  // A process of its own: what is loaded into a jsdom test is prepared for a browser, and the command is not made for one.
  const code = await new Promise(done => {
    execFile(process.execPath, ['./node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cataloguePackageCli.ts', '--release', join(root, 'release'),
      '--dir', join(root, 'package'), '--products', join(root, 'shop.csv'), '--shop-list', join(root, 'new.csv'), '--picture-address', ADDRESS, '--title-as-alt'],
    error => { done(error?.code ?? 0); });
  });
  // 2: one photo is on no product.
  expect(code).toBe(2);

  render(createElement(ShopListDialog, { projectName: 'Set', onClose: () => undefined, documents: SOURCES.map(title => ({ id: title, title }) as LibraryDocumentRef),
    section: { destinationId: 'shop', name: 'Shop', recipe: '', rows: SOURCES.map(source => ({ photo: source, photoId: source, outcome: 'exported' as const, file: source.replace('.jpg', '.png') })) } }));
  const shop = new Uint8Array(await readFile(join(root, 'shop.csv'))).buffer;
  fireEvent.change(document.querySelector('[data-shop-list-file]')!, { target: { files: [{ name: 'shop.csv', size: shop.byteLength, arrayBuffer: () => Promise.resolve(shop) }] } });
  await waitFor(() => { expect(screen.getByText('shop.csv')).toBeTruthy(); });
  fireEvent.change(screen.getByLabelText(COPY.address.label), { target: { value: ADDRESS } });
  fireEvent.click(screen.getByLabelText(COPY.titleAsAlt));
  fireEvent.click(screen.getByText(COPY.save));
  const app = await new Promise(done => { const reader = new FileReader(); reader.onload = () => { done(reader.result); }; reader.readAsText(saved[0]!); });
  expect(app).toContain('https://shop.example/files/becher-2.png');
  expect(await readFile(join(root, 'new.csv'), 'utf8')).toBe(app);
});
