import { SkeletonLabelBar } from '@/ui/primitives/SkeletonSheen';
import { WaitBlock, WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';
import { PROJECT_GRID_SIZES } from './projectGridViewState';

/** The project's photo tiles before they exist: same columns, gaps, picture height and name row as the real grid. */
function ProjectTilesWait({ size }: Readonly<{ size: Readonly<{ width: number; height: number }> }>) {
  return <div className="wait-quiet mt-1.5 grid items-start gap-2" data-project-tiles-wait="true"
    style={{ gridTemplateColumns: `repeat(auto-fill,minmax(${String(size.width)}px,1fr))` }}>
    {Array.from({ length: 12 }, (_, index) => <div aria-hidden="true" key={index}>
      <div style={{ height: size.height }}><WaitBlock className="h-full !rounded-lg" index={index} /></div>
      <div className="mt-2 h-7 px-1.5"><SkeletonLabelBar index={index} /></div>
    </div>)}
  </div>;
}

/** The grouped grid's seat while its code loads. */
export function ProjectGridWait({ size }: Readonly<{ size: Readonly<{ width: number; height: number }> }>) {
  return <div>
    <ProjectTilesWait size={size} />
    <WaitLine long={WAITING_COPY.longLoad('the photos')} status={WAITING_COPY.loading('the photos')} />
  </div>;
}

/** A project's page while its code loads: the title row, the toolbar row, then the photo grid. */
export function ProjectPageWait() {
  return <div className="min-h-0 flex-1 overflow-hidden p-4" data-project-detail-skeleton="true">
    <div aria-hidden="true" className="wait-quiet">
      <div className="flex h-9 items-center gap-2"><WaitBlock className="h-5 w-48" /><WaitBlock className="ml-auto h-8 w-24" index={1} /></div>
      <div className="mt-3 flex h-8 items-center gap-2"><WaitBlock className="h-7 w-64" index={1} /><WaitBlock className="ml-auto h-7 w-32" index={2} /></div>
    </div>
    <ProjectTilesWait size={PROJECT_GRID_SIZES[1]} />
    <WaitLine className="mt-3" long={WAITING_COPY.longLoad('this project')} status={WAITING_COPY.loading('this project')} />
  </div>;
}
