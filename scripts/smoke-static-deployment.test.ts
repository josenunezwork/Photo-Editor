import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { checkStaticDeployment, smokeStaticDeployment } from './smoke-static-deployment';
import { PAGE_ROOT, stampServiceWorker } from './sw-build';

const SITE = new URL('https://editor.test/');
const PAGE = '<html><head><script type="module" src="./assets/index-A.js"></script></head><body><div id="root"></div></body></html>';
const bytes = (text: string) => new TextEncoder().encode(text);
const WORKER = stampServiceWorker(
  readFileSync('public/sw.js', 'utf8'), 'gimpshop-a',
  new Map([['index.html', bytes(PAGE)], ['assets/index-A.js', bytes('app')]]), ['./', './index.html', './assets/index-A.js'],
);

function host(page: string | Response, worker = WORKER, type = 'text/javascript', script: () => Response = () => new Response('app')) {
  return vi.fn(async (url: URL, _init: RequestInit) => {
    if (url.pathname === '/sw.js') return new Response(worker, { headers: { 'Content-Type': type } });
    if (url.pathname === '/assets/index-A.js') return script();
    return typeof page === 'string' ? new Response(page) : page;
  });
}

describe('the live static deployment', () => {
  it('passes when the page is the one the worker was built with, asking as a browser would', async () => {
    const fetchPage = host(PAGE);
    expect(await checkStaticDeployment(SITE, fetchPage)).toBeNull();
    const headers = fetchPage.mock.calls.find(([url]) => url.pathname === '/')![1].headers as Record<string, string>;
    expect(headers['User-Agent']).toContain('Mozilla/5.0');
    expect(headers.Accept).toContain('text/html');
  });

  it.each<[string, ReturnType<typeof host>, RegExp]>([
    ['the host adds a script to the page', host(PAGE.replace('</body>', '<script src="/x.js"></script></body>')), /changes the page/],
    ['the page belongs to another build', host(PAGE.replace('index-A', 'index-B')), /not one sw\.js accepts/],
    ['the page names the scripts but has no app in it', host(PAGE.replace('id="root"', 'id="x"')), /not one sw\.js accepts/],
    ['the host minifies a script', host(PAGE, WORKER, undefined, () => new Response('a')), /index-A\.js is not the file/],
    ['a script is missing', host(PAGE, WORKER, undefined, () => new Response('', { status: 404 })), /index-A\.js answered HTTP 404/],
    ['the page and a script are both edited', host(PAGE.replace('</body>', ' </body>'), WORKER, undefined, () => new Response('a')), /no browser can install/],
    ['the page redirects', host(new Response(null, { status: 302, headers: { Location: '/login' } })), /HTTP 302/],
    ['the worker is an HTML page', host(PAGE, PAGE, 'text/html'), /not served as JavaScript/],
    ['the worker was never stamped', host(PAGE, readFileSync('public/sw.js', 'utf8')), /does not list/],
  ])('fails clearly when %s', async (_name, fetchPage, message) => {
    expect(await checkStaticDeployment(SITE, fetchPage)).toMatch(message);
    await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: fetchPage, attempts: 2, pauseMs: 0 })).rejects.toThrow(message);
  });

  it.each<[string, () => Response]>([
    ['drops the connection', () => { throw new TypeError('fetch failed'); }],
    ['answers with an error', () => new Response('', { status: 502 })],
    ['cuts the file short', () => new Response('ap')],
  ])('asks once more for a file when the host %s, without starting again', async (_name, fail) => {
    let asked = 0;
    const flaky = host(PAGE, WORKER, undefined, () => ++asked === 1 ? fail() : new Response('app'));
    await smokeStaticDeployment([SITE.href], { fetchImplementation: flaky, attempts: 1 });
    expect(flaky.mock.calls.map(([url]) => url.pathname).filter((path) => path !== '/assets/index-A.js')).toEqual(['/sw.js', '/']);

    const broken = host(PAGE, WORKER, undefined, fail);
    await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: broken, attempts: 1 })).rejects.toThrow();
    expect(broken.mock.calls.filter(([url]) => url.pathname === '/assets/index-A.js')).toHaveLength(2);
  });

  it('judges a page by the same root element as the worker does', () => {
    expect(readFileSync('public/sw.js', 'utf8')).toContain(`!${PAGE_ROOT.toString()}.test(text)`);
  });

  it('waits for the edges to agree, and refuses to pass without an address', async () => {
    let asked = 0;
    const settling = async (url: URL) => host(++asked <= 2 ? PAGE.replace('index-A', 'index-old') : PAGE)(url, {});
    await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: settling, attempts: 3, pauseMs: 0 })).resolves.toBeUndefined();
    await expect(smokeStaticDeployment([])).rejects.toThrow('address');
  });
});
