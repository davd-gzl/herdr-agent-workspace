// Optional local runner extension. Checkpoints are display-only. They never
// become verdicts, change a cache key, or supply file names to the runner.
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";

export function progressCall(call, body, scratch, opts, log) {
  const batch=opts.judgeBatch;
  if(!batch)return call(body);
  const {name,cs}=batch;
  const byId=new Map(cs.map(c=>[c.index,c]));
  const file=path.join(scratch,".judge-"+randomUUID()+".json");
  let last;
  function emit(done,current){
    const c=byId.get(current);
    const event=JSON.stringify({label:opts.label,name,total:cs.length,done,
      current:c?{index:c.index,file:c.file,line:c.line}:null});
    if(event!==last)log("judge-progress "+event);
    last=event;
  }
  function read(){
    let fd;
    try{
      fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
      const stat=fs.fstatSync(fd);
      if(!stat.isFile() || stat.size>8192)return;
      const bytes=Buffer.alloc(stat.size);
      if(fs.readSync(fd,bytes)!==bytes.length)return;
      const {done,current}=JSON.parse(bytes.toString());
      if(!Array.isArray(done) || done.some(id=>!byId.has(id)) ||
        (current!==null && (!byId.has(current) || done.includes(current))))return;
      emit([...new Set(done)],current);
    }catch{ /* Missing or mid-write. Keep the last complete checkpoint. */ }
    finally{if(fd!==undefined)fs.closeSync(fd);}
  }
  const note="After the disk check passes, when starting or switching candidates, overwrite "+file+
    ' with JSON {"current":N,"done":[]} using the actual active candidate index N and all completed indices in done. '+
    "Combine this with other tool calls. Skip on error. Keep verdicts separate.\n";
  const timer=setInterval(read,1000);
  return (async()=>{
    try{
      const result=call(note+body);
      emit([],null);
      return await result;
    }
    finally{clearInterval(timer);read();}
  })();
}

export function progressResult(opts,answer,log){
  if(!opts.judgeBatch)return;
  const {name,cs}=opts.judgeBatch;
  const ids=new Set(cs.map(c=>c.index));
  const rows=Array.isArray(answer?.verdicts)?answer.verdicts:[];
  const done=[...new Set(rows.filter(v=>v?.state && ids.has(v.index)).map(v=>v.index))];
  log("judge-progress "+JSON.stringify({label:opts.label,name,total:cs.length,done,current:null,final:true}));
}
