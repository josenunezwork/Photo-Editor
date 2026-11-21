import { GENERAL_IMAGE_COLLECTION_LIMITS } from '@/lib/automation/generalImage/collection/collectionTypes';

/** Collection children share a bounded number of source-bearing item slots, independently of compute queues. */
export class GeneralImageChildCapacity {
  private readonly active=new Set<string>();
  constructor(private readonly limit: number = GENERAL_IMAGE_COLLECTION_LIMITS.activeItems) {}

  acquire(taskId:string):(()=>void)|null {
    if(this.active.has(taskId) || this.active.size>=this.limit) return null;
    this.active.add(taskId);let released=false;
    return ()=>{if(!released){released=true;this.active.delete(taskId);}};
  }
  get size():number {return this.active.size;}
}
