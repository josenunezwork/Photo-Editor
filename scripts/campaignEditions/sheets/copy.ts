export const copy = {
  title: 'Product Collection',
  sku: (sku: string): string => `SKU ${sku}`,
  offer: (id: string): string => `Offer ${id}`,
  page: (page: number, total: number): string => `Page ${page} of ${total}`,
  range: (first: number, last: number, total: number): string => `${first}-${last} / ${total}`,
};
