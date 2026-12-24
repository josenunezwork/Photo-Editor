import { Download, Image, Layers, type LucideIcon } from 'lucide-react';

import type { RecentFileKind } from '@/lib/recent/recentFiles';

/** What a recent file shows when it has no thumbnail; the Recents page and Open Recent draw the same one. */
export const RECENT_FILE_KIND_ICON: Record<RecentFileKind, LucideIcon> = {
  image: Image,
  project: Layers,
  export: Download,
};
