// Optional local runner extension. Checkpoints are display-only. They never
// become verdicts, change a cache key, or supply file names to the runner.
import fs from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {homedir} from "node:os";
import {pathToFileURL} from "node:url";

const fields=["input_tokens","cache_read_input_tokens","cache_creation_input_tokens","output_tokens"];
function counts(usage){
  return Object.fromEntries(fields.filter(k=>Number.isSafeInteger(usage?.[k])&&usage[k]>=0).map(k=>[k,usage[k]]));
}

export function usageResult(label,h,usage,log){
  const values=counts(usage);
  if(!Object.keys(values).length)return;
  if(h==="codex" && Number.isSafeInteger(usage.cached_input_tokens) &&
      usage.cached_input_tokens>=0 && usage.cached_input_tokens<=values.input_tokens){
    values.cache_read_input_tokens=usage.cached_input_tokens;
    values.input_tokens-=usage.cached_input_tokens;
  }
  log("usage-progress "+JSON.stringify({label,...values}));
}

// Keep the CLI adapter's single JSON result. Don't log the verbose stream,
// assistant content, tool inputs, message ids or session ids.
export function usageStream(h,args,label,log){
  const i=args.indexOf("--output-format");
  if(h!=="claude"||!args.includes("-p")||i<0||args[i+1]!=="json")return;
  args[i+1]="stream-json";
  if(!args.includes("--verbose"))args.push("--verbose");
  return claudeReader(values=>usageResult(label,h,values,log));
}

function claudeReader(report){
  const seen=new Map(), totals={};
  let buffer="",result="";
  return chunk=>{
    const lines=(buffer+chunk).split("\n");
    buffer=lines.pop();
    for(const line of lines){
      let event;
      try{event=JSON.parse(line);}catch{continue;}
      if(event?.type==="result"){result=line;continue;}
      const msg=event?.message;
      if(result||event?.type!=="assistant"||typeof msg?.id!=="string"||!msg.id)continue;
      // Parallel tool calls can repeat one response. Count only its delta.
      const previous=seen.get(msg.id)??{};
      let changed=false;
      for(const [key,n] of Object.entries(counts(msg.usage))){
        if((previous[key]??-1)>=n)continue;
        totals[key]=(totals[key]??0)+n-(previous[key]??0);
        previous[key]=n;
        changed=true;
      }
      if(changed){seen.set(msg.id,previous);report(totals);}
    }
    return result;
  };
}

// Plan and draft have no job log. Keep only a temporary usage snapshot
// while the orchestrator owns the pipe, outside reviewed files.
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,phase,round,model]=process.argv;
  const dir=path.join(process.env.XDG_STATE_HOME||path.join(homedir(),".local/state"),"herdr-agent-workspace","usage");
  const id=createHash("sha256").update(path.resolve(round,phase==="planning"?"..":".")).digest("hex");
  const file=path.join(dir,id), temp=file+"."+randomUUID();
  const started=Date.now();
  function publish(usage){
    try{
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.writeFileSync(temp,JSON.stringify({phase,model,started,pid:process.pid,usage}),{flag:"wx",mode:0o600});
      fs.renameSync(temp,file);
    }catch{ /* Telemetry must never prevent a review. */ }
  }
  const read=claudeReader(publish);
  publish({});
  try{
    process.stdin.setEncoding("utf8");
    for await(const chunk of process.stdin)read(chunk);
    process.stdout.write(read("\n"));
  }finally{
    try{if(JSON.parse(fs.readFileSync(file,"utf8")).pid===process.pid)fs.unlinkSync(file);}catch{}
  }
}

export function progressCall(call, body, scratch, opts, log) {
  const batch=opts.judgeBatch;
  if(!batch)return call(body);
  const {name,cs}=batch;
  const byId=new Map(cs.map(c=>[c.index,c]));
  const file=path.join(scratch,".judge-"+randomUUID()+".json");
  // Link the private candidate text already on disk. Never copy it into the log.
  const claims=cs.map(({index,file,line,summary})=>({index,file,line,
    digest:createHash("sha256").update(String(summary||"")).digest("hex")}));
  let last;
  function emit(done,current){
    const c=byId.get(current);
    const event=JSON.stringify({label:opts.label,name,total:cs.length,done,
      ...(!last?{claims}:{}),current:c?{index:c.index,file:c.file,line:c.line}:null});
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
