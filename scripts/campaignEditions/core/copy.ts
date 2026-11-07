import type { EditionRelease } from '../types';

type ReviewRow = EditionRelease['rows'][number];
export const promotionName = (row: ReviewRow): string =>
  `Promotion ${row.id}, row ${row.row} · ${row.product} · SKU ${row.sku} · Price ${row.price}`;
export const promotionLinkName = (row: ReviewRow): string =>
  `${promotionName(row)}${row.reasons.length ? ` · Held: ${row.reasons.join('; ')}` : ''}`;
export const nativeLinkName = (row: ReviewRow, target: string): string =>
  `Inspect native ${target} · ${promotionName(row)}`;

export const COPY = {
  reuseTitle: 'Exact PNG Reuse',
  reuseIntro: 'Current sources and fit were checked for every eligible cell. Reused PNGs retain exact previous bytes. The buyer PDF is rebuilt. Review every output before granting a new approval.',
  title: 'Campaign Editions Approval Review',
  intro: 'Inspect every promotion in all three layouts, then open every page of the buyer PDF. Compare the visible product, price and SKU with the literal fields below. The approval covers these exact bytes.',
  holds: 'Held cells have no deliverable. Correct the catalog, choose shorter approved wording or a larger original photo as the reason requires, then prepare a new edition. Qualified sibling cells are included only when partial publication was explicitly allowed.',
  frozen: 'Verification checks recorded provenance and reviewed bytes. It does not recognize product identity or authenticate a wholesale replacement of all local evidence.',
  approve: 'After visual inspection, run review to obtain the approval digest; supply that exact digest to publish. Publish copies this PDF without rendering it again.',
  local: 'Local processing only. Provider calls: 0. Provider billing: 0.',
  none: 'No held cells.',
  skip: 'Skip to exceptions',
  exceptions: 'Exceptions First',
  gallery: 'All Promotions',
  sheet: 'Buyer Line Sheet',
  top: 'Back to navigation',
  literal: 'Intended literal fields',
} as const;
