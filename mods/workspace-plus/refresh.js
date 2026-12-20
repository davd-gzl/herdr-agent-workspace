import {home,watchFolder,window as appWindow} from "herdr";

// The sidebar owns discovery. Only a visible detail view follows a specific
// review. Herdr persists shared values, so keep documents and drafts local.
export function visible(){
  return appWindow()?.visible!==false;
}
export function reviewFolder(path){
  const m=/^(projects\/[\w.-]+\/reviews\/[\w.-]+)\/\d+-[0-9a-f]{6,40}$/.exec(path);
  if(!m||m[1].split("/").some(s=>s==="."||s===".."))return null;
  // Include the PR overview, stored next to the round.
  return home()+"/Projects/agent-workspace/"+m[1];
}

// Each watch is one-shot. Rearm before loading, coalesce bursts and keep
// changes arriving during an in-flight read for the next pass.
export class Refresh {
  constructor(){
    this.last=0;
    this.dirty=false;
  }
  stop(){
    const prior=this.pending;
    this.pending=null;
    prior?.cancel();
    this.key=null;
  }
  due(key,folder,interval,now=Date.now()){
    if(!visible()){
      this.stop();
      return false;
    }
    const first=this.key!==key;
    if(first){
      this.stop();
      this.key=key;
      this.retry=0;
    }
    if(folder&&!this.pending&&now>=this.retry){
      try{
        const watch=this.pending=watchFolder(folder);
        watch.then(paths=>{
          if(this.pending!==watch)return;
          this.pending=null;
          if(paths.length)this.dirty=true;
          else this.retry=Date.now()+10000;
        },()=>{
          if(this.pending!==watch)return;
          this.pending=null;
          this.retry=Date.now()+30000;
        });
      }catch{this.retry=now+30000;}
    }
    if(!first&&!this.dirty&&now-this.last<interval)return false;
    this.dirty=false;
    this.last=now;
    return true;
  }
}
