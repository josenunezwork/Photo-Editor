/** The command and the app's Shop List window must write the same list for the same photos. */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { builtinEnvironments } from 'vitest/environments';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { SHOP_LIST_COPY as COPY } from '@/ui/projects/destinations/window/shopListCopy';
import { packageCatalogueRelease, parseCataloguePackageArgs, type PackagedFileEntry } from './cataloguePackage';
import { hash } from './identity';

const { saved } = vi.hoisted(() => ({ saved: [] as Blob[] }));
vi.mock('@/lib/export/exportFormats', async importOriginal => ({ ...await importOriginal<object>(), downloadBlob: (blob: Blob) => { saved.push(blob); } }));

const LIST = [
  'Handle,Title,Variant SKU,Image Src,Image Position,Image Alt Text,Variant Image,Status',
  'becher,"Becher ""Müller"", groß",B-ROT,https://old.example/f/becher-1.jpg?v=3,1,,https://old.example/f/becher-1.jpg?v=9,active',
  'becher,,B-BLAU,https://old.example/f/becher-2.jpg,2,Blau,,',
  'vase,=Vase,V-1,,,,,draft',
].join('\r\n') + '\r\n';
const ADDRESS = 'https://shop.example/files/becher-1.png?v=1';

let root = '';
beforeEach(async () => {
  await mkdir('.tmp', { recursive: true });
  root = resolve(await mkdtemp('.tmp/package-shop-list-'));
  await writeFile(join(root, 'shop.csv'), LIST);
});
afterEach(async () => { saved.length = 0; await rm(root, { recursive: true, force: true }); });

async function release(sources: readonly string[]) {
  const out = join(root, 'release');
  await mkdir(join(out, 'method'), { recursive: true });
  const rows = [];
  for (const [index, source] of sources.entries()) {
    const path = `method/${index}.png`, bytes = Buffer.from(source);
    await writeFile(join(out, path), bytes);
    rows.push({ source, status: 'released', route: 'method', reasons: [], sourceSha256: 'a'.repeat(64), outputs: [{ path, sha256: hash(bytes) }] });
  }
  await writeFile(join(out, 'report.json'), JSON.stringify({ schema: 'catalogue-release-v1', complete: true, skippedPhotos: 0, rows }));
  return out;
}

/** What the window saves for an export that wrote these files. */
async function listFromApp(files: readonly PackagedFileEntry[], address: string, titleAsAlt: boolean) {
  const shop = new Uint8Array(await readFile(join(root, 'shop.csv'))).buffer;
  const { fireEvent, render, waitFor } = await import('@testing-library/react');
  const { ShopListDialog } = await import('@/ui/projects/destinations/window/ShopListDialog');
  const rows = files.map(file => ({ photo: file.source, photoId: file.source, outcome: 'exported' as const, file: file.name }));
  const documents = files.map(file => ({ id: file.source, title: posix.basename(file.source) }) as LibraryDocumentRef);
  const view = render(createElement(ShopListDialog, { section: { destinationId: 'shop', name: 'Shop', recipe: '', rows }, projectName: 'Set', documents, onClose: () => undefined }));
  fireEvent.change(document.querySelector('[data-shop-list-file]')!, { target: { files: [{ name: 'shop.csv', size: LIST.length, arrayBuffer: () => Promise.resolve(shop) }] } });
  await waitFor(() => { expect(view.getByText('shop.csv')).toBeTruthy(); });
  if (address) fireEvent.change(view.getByLabelText(COPY.address.label), { target: { value: address } });
  if (titleAsAlt) fireEvent.click(view.getByLabelText(COPY.titleAsAlt));
  fireEvent.click(view.getByText(COPY.save));
  const blob = saved.pop()!;
  // jsdom's Blob has no arrayBuffer().
  const bytes = await new Promise<ArrayBuffer>(done => { const reader = new FileReader(); reader.onload = () => { done(reader.result as ArrayBuffer); }; reader.readAsArrayBuffer(blob); });
  view.unmount();
  return Buffer.from(new Uint8Array(bytes));
}

it('writes byte for byte the list that the app saves for the same photos', async () => {
  const out = await release(['becher-2.jpg', 'becher-1.jpg', 'vase-2.jpg', 'vase-1.jpg', 'fremd.jpg']);
  const made: { readonly files: readonly PackagedFileEntry[]; readonly address: string; readonly written: Buffer }[] = [];
  for (const [index, address] of ['', ADDRESS].entries()) {
    const file = join(root, `new-${index}.csv`);
    const result = await packageCatalogueRelease({ release: out, dir: join(root, `package-${index}`),
      shopList: { file, products: join(root, 'shop.csv'), ...(address ? { pictureAddress: address } : {}), titleAsAltText: index === 1 } });
    expect(result).toMatchObject({ exitCode: 2, shopList: { products: 2, replaced: 2, added: 2, unplaced: ['fremd.jpg'] } });
    expect(result.shopList).not.toHaveProperty('otherName');
    const written = await readFile(file);
    expect(written.toString()).toContain('Becher ""Müller"", groß');
    made.push({ files: result.files, address, written });
  }
  // The page comes after the command: a file that runs in jsdom as a whole gets browser builds of every import, and the
  // command does not load that way.
  const page = await builtinEnvironments.jsdom.setup(globalThis, {});
  try {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    for (const { files, address, written } of made) expect((await listFromApp(files, address, address !== '')).toString()).toBe(written.toString());
  } finally { vi.unstubAllGlobals(); await page.teardown(globalThis); }
});

it('finds a product by the code and number in a --sku-map name', async () => {
  const out = await release(['IMG_9.jpg', 'IMG_4.jpg']);
  await writeFile(join(root, 'names.json'), JSON.stringify({ 'IMG_9.jpg': 'V-1-1', 'IMG_4.jpg': 'V-1-2' }));
  const { exitCode } = await packageCatalogueRelease({ release: out, dir: join(root, 'package'), skuMap: join(root, 'names.json'),
    shopList: { file: join(root, 'new.csv'), products: join(root, 'shop.csv'), pictureAddress: ADDRESS } });
  expect(exitCode).toBe(0);
  expect((await readFile(join(root, 'new.csv'), 'utf8')).split('\r\n').slice(3, 5)).toEqual([
    'vase,=Vase,V-1,https://shop.example/files/V-1-1.png,1,,,draft', 'vase,,,https://shop.example/files/V-1-2.png,2,,,']);
});

it('refuses before it writes anything: a list that exists, two pictures of one name, nothing that fits', async () => {
  const out = await release(['a/vase.jpg', 'b/vase.jpg', 'c/fremd.jpg']), dir = join(root, 'package'), file = join(root, 'new.csv');
  const run = (shopList: { file: string; products: string }) => packageCatalogueRelease({ release: out, dir, shopList });
  await writeFile(file, 'mine');
  await expect(run({ file, products: join(root, 'shop.csv') })).rejects.toThrow('never overwritten');
  expect(await readFile(file, 'utf8')).toBe('mine');
  await expect(run({ file: join(root, 'other.csv'), products: join(root, 'shop.csv') })).rejects.toThrow('"a/vase.png", "b/vase.png"');
  await writeFile(join(root, 'else.csv'), 'Handle,Title\nhut,Hut\n');
  await expect(run({ file: join(root, 'other.csv'), products: join(root, 'else.csv') })).rejects.toThrow('No picture can go into the shop list');
  for (const path of [dir, join(root, 'other.csv')]) await expect(stat(path)).rejects.toThrow('ENOENT');
  expect(() => parseCataloguePackageArgs(['--release', out, '--dir', dir, '--shop-list', file])).toThrow('go together');
});
