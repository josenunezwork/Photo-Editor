import type { PlannedCell, PixelPromotion } from '../layouts/index';
import type { ChannelId, EditionContext, Promotion, RenderedChannel } from '../types';
export interface LayoutSession { identity?: unknown;
  planCell?(channel: ChannelId, promotion: PixelPromotion, photo: Buffer): Promise<PlannedCell>;
  counters?(): { attempts: number; work: number; outputBytes: number; paints: number; encodes: number; reused: number };
  render(channel: ChannelId, promotion: Promotion, photo: Buffer): Promise<RenderedChannel>; close(): Promise<void> }
export interface LayoutModule { openLayouts(context: EditionContext): Promise<LayoutSession>; LayoutHold: new (message: string) => Error }
export interface SheetModule { buildLineSheet(context: EditionContext, promotions: readonly Promotion[], getPhoto: (p: Promotion) => Promise<Buffer>): Promise<{ bytes: Buffer; pages: { page: number; rowIds: string[] }[] }>;
  SheetHold: new (message: string, rowIds: readonly string[]) => Error & { readonly rowIds: readonly string[] } }
/** Fixed sibling modules are loaded only by prepare, never from a saved manifest. */
export async function producers(): Promise<{ layouts: LayoutModule; sheets: SheetModule }> {
  const layoutsPath = '../layouts/index', sheetsPath = '../sheets/index';
  return { layouts: await import(layoutsPath) as LayoutModule, sheets: await import(sheetsPath) as SheetModule };
}
