import { afterEach, expect, it } from 'vitest';
import { rememberCatalogueCheckReturn, takeCatalogueCheckReturn } from './catalogueCheckSession';

afterEach(() => { rememberCatalogueCheckReturn('p', null); rememberCatalogueCheckReturn('q', null); });

it('returns and removes a remembered return for the same job', () => {
  rememberCatalogueCheckReturn('p', { jobId: 'job', refId: 'r1' });
  expect(takeCatalogueCheckReturn('p', 'job')).toEqual({ jobId: 'job', refId: 'r1' });
  expect(takeCatalogueCheckReturn('p', 'job')).toBeNull();
});

it('drops a return for another job and returns null', () => {
  rememberCatalogueCheckReturn('p', { jobId: 'job', refId: 'r1' });
  expect(takeCatalogueCheckReturn('p', 'other')).toBeNull();
  expect(takeCatalogueCheckReturn('p', 'job')).toBeNull();
});

it('keeps projects apart and clears on null', () => {
  rememberCatalogueCheckReturn('p', { jobId: 'job', refId: null });
  rememberCatalogueCheckReturn('q', { jobId: 'job', refId: 'r2' });
  rememberCatalogueCheckReturn('q', null);
  expect(takeCatalogueCheckReturn('q', 'job')).toBeNull();
  expect(takeCatalogueCheckReturn('p', undefined)).toBeNull();
});
