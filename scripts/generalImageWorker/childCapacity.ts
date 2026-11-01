/** Cohorts and collections share two source-bearing item slots, independently of compute queues. */
export class GeneralImageChildCapacity {
  private readonly active=new Set<string>();
  acquire(taskId:string):(()=>void)|null {
    if(this.active.has(taskId) || this.active.size>=2) return null;
    this.active.add(taskId);let released=false;
    return ()=>{if(!released){released=true;this.active.delete(taskId);}};
  }
  get size():number {return this.active.size;}
}
