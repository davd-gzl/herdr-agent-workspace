import { findings, judgeCounts, attributeFindings } from "./findings.mjs";
// Reuse the existing local Paseo reader, without the daemon or GitHub lookup.
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
const root = process.env.WS_REVIEW_TREE || process.cwd();
const localReader=new URL("./review-reader/rounds.ts",import.meta.url);
const reader=process.env.WS_REVIEW_READER?pathToFileURL(process.env.WS_REVIEW_READER):
  fs.existsSync(localReader)?localReader:pathToFileURL(path.join(process.cwd(),"tools/paseo-plugin/server/rounds.ts"));
const {findRounds, summarise, readRoundFile} = await import(reader);
const [key, file] = process.argv.slice(2);
// Vibe can report $0 and omit usage in models.json. Join only a unique
// matching export. Its input count already includes the cache hits.
function vibeUsage(dir,charges,rates) {
  // USD per million, https://docs.mistral.ai/inference/pricing (2026-12-21).
  // Use the workspace's exact model rate first, never a family-wide guess.
  const list={"mistral-large-4-0":{in:0.70,read:0.07,out:2.10},"mistral-5-0-flash":{in:0.21,read:0.025,out:0.60}};
  const jobs=new Map();
  for(const m of charges){
    if(m.harness!=="vibe")continue;
    if(m.cost===0)delete m.cost;
    if(m.session)jobs.set(m.session,jobs.has(m.session)?null:m);
  }

  const folder=path.join(dir,"vibe"), exports=new Map();
  try {
    if(jobs.size&&fs.lstatSync(folder).isDirectory())
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      if(!entry.isDirectory())continue;
      try{
        const file=path.join(folder,entry.name,"export.json"), stat=fs.lstatSync(file);
        if(!stat.isFile()||stat.size>1048576)continue;
        const {session_id:id,config,usage,cost_usd}=JSON.parse(fs.readFileSync(file,"utf8"));
        const job=jobs.get(id);
        if(job && job.model===config?.active_model)exports.set(job,exports.has(job)?null:{usage,cost_usd});
      }catch{ /* incomplete export */ }
    }
  }catch{ /* archived rounds may omit exports */ }
  for(const [job,data] of exports){
    if(!data)continue;
    if(job.cost==null&&Number.isFinite(data.cost_usd)&&data.cost_usd>0)job.cost=data.cost_usd;
    const {input_tokens:total,cached_input_tokens:read,output_tokens:out}=data.usage??{};
    if(![total,read,out].every(n=>Number.isSafeInteger(n)&&n>=0)||total<read)continue;
    const fresh=total-read;
    job.usage={input_tokens:fresh,cache_read_input_tokens:read,output_tokens:out};
  }
  for(const job of charges){
    if(job.cached||job.cost!=null||!job.usage)continue;
    const rate=rates[job.model]??(job.harness==="vibe"?list[job.model]:null);
    if(!rate)continue;
    const u=job.usage;
    const read=u.cache_read_input_tokens??u.cached_input_tokens??0;
    const write=u.cache_creation_input_tokens??u.cache_write_input_tokens??0;
    const input=u.input_tokens-(job.harness==="codex"&&u.cached_input_tokens!=null?read:0);
    const output=u.output_tokens;
    if(![input,read,write,output].every(n=>Number.isSafeInteger(n)&&n>=0)||input+read+write+output===0)continue;
    const hour=u.cache_creation?.ephemeral_1h_input_tokens;
    const short=u.cache_creation?.ephemeral_5m_input_tokens;
    const split=[hour,short].every(n=>Number.isSafeInteger(n)&&n>=0)&&hour+short===write&&rate.write==null;
    const writes=split?[[hour,rate.write_1h],[short,rate.write_5m]]:[[write,rate.write]];
    const parts=[[input,rate.in],[read,rate.read],...writes,[output,rate.out]].filter(([n])=>n);
    if(!parts.every(([,rate])=>Number.isFinite(rate)&&rate>=0))continue;
    job.cost=parts.reduce((sum,[n,rate])=>sum+n*rate,0)/1e6;
    job.estimate={input:rate.in,read:rate.read,write:rate.write,output:rate.out,source:rates[job.model]?"workspace":"Mistral list"};
  }
}
// Only discovery needs to walk the archive. Match findRounds' directory
// rules for a known round, including rejecting symlinks and missing logs.
function singleRound(key) {
  const parts=key.split("/");
  const [projects,project,reviews,slug,round]=parts;
  if(parts.length!==5||projects!=="projects"||reviews!=="reviews"||
      !/^\d+-[0-9a-f]{6,40}$/.test(round)||
      parts.some(x=>!x||x==="."||x===".."))return null;
  let dir=root;
  try{
    for(const name of parts){
      dir=path.join(dir,name);
      if(!fs.lstatSync(dir).isDirectory())return null;
    }
    const log=fs.lstatSync(path.join(dir,"run-local.log"));
    if(!log.isFile())return null;
    return {root,project,slug,round,dir,updated:log.mtimeMs};
  }catch{return null;}
}
const rows = !key||["active-logs","stats","history"].includes(key)?findRounds([root]):[];
const relative = row => path.relative(root, row.dir);
if (key==="active-logs") {
  // Some runners write only the round log. A running CLI emits a heartbeat
  // every minute. Ignore old open stages if the runner stopped reporting.
  const now=Date.now(), live=[];
  for(const row of rows) {
    const recent=now-row.updated<=150000;
    const loop=fs.existsSync(path.join(row.dir,"loop"));
    if(!recent&&!loop)continue;
    try {
      const r=summarise(row,now);
      // The own-PR workflow has no review-start scratch lock. Keep the
      // saved round reachable after its final heartbeat.
      if(loop&&r.target&&r.status!=="running"){
        live.push({path:relative(row),name:r.target.repo+"#"+r.target.number,title:r.title,
          stage:r.status==="finished"?"Finished":r.status,active:false,time:row.updated/1000});
        continue;
      }
      if(!recent)continue;
      if(r.status!=="running" || r.files.includes("report.md"))continue;
      const name=r.target?r.target.repo+"#"+r.target.number:row.project+"/"+row.slug;
      const jobs=r.stages.filter(s=>s.state==="running");
      const kinds=[...new Set(jobs.map(s=>s.kind))];
      const stat=fs.statSync(path.join(row.dir,"run-local.log"));
      live.push({path:relative(row),name,title:r.title,stage:"Running",active:true,
        time:row.updated/1000,logStart:stat.birthtimeMs||null,
        phase:kinds.length===1?kinds[0]:r.phase,jobs,count:r.stages.length,
        done:r.stages.filter(s=>["cached","done"].includes(s.state)).length,
        failed:r.stages.filter(s=>s.state==="died").length,
        detail:"Live runner log"});
    } catch { /* A round can move during a refresh. */ }
  }
  console.log(JSON.stringify(live));
} else if (key==="stats") {
  const days=Number(file||0);
  if(!Number.isInteger(days)||days<0)throw Error("Expected days");
  const since=days?Date.now()-days*86400000:0;
  const query=(process.argv[4]||"").toLowerCase().replaceAll("-"," ");
  const list=[];
  const now=Date.now();
  for(const row of rows){
    if(row.updated<since)continue;
    const info=summarise(row,now);
    const id=info.target?info.target.repo+"#"+info.target.number:row.project+"/"+row.slug;
    if(/^#\d+$/.test(query)?!id.endsWith(query):![id,relative(row),info.title].join(" ").toLowerCase().replaceAll("-"," ").includes(query))continue;
    const record=name=>{try{return JSON.parse(fs.readFileSync(path.join(row.dir,name),"utf8"));}catch{return null;}};
    const result=record("result.json");
    const items=findings(row.dir,record,info.stages,result).filter(x=>x.state!=="NOT IN FINAL");
    const confirmed=items.filter(x=>x.state==="CONFIRMED").length;
    const refuted=items.filter(x=>x.state==="REFUTED").length;
    list.push({id,path:relative(row),project:row.project,slug:row.slug,round:row.round,updated:row.updated,title:info.title,
      status:result?.stopped?"stopped":info.files.includes("report.md")?"report":info.status,
      minutes:info.span,findings:items.length,confirmed,refuted});
  }
  const sum=k=>list.reduce((n,row)=>n+row[k],0);
  console.log(JSON.stringify({list,rounds:list.length,targets:new Set(list.map(x=>x.id)).size,
    minutes:sum("minutes"),findings:sum("findings"),confirmed:sum("confirmed"),refuted:sum("refuted"),
    withFindings:list.filter(r=>r.findings).length}));
} else if (!key||key==="history") {
  console.log(JSON.stringify(rows.map(r=>({path:relative(r),project:r.project,slug:r.slug,round:r.round}))));
} else {
  const row = singleRound(key);
  if (!row) throw Error("This round has no local runner log yet");
  if (file) console.log(JSON.stringify(readRoundFile([root],row.dir,file)));
  else {
    const r = summarise(row,Date.now());
    function record(file) {
      try { return JSON.parse(fs.readFileSync(path.join(row.dir,file),"utf8")); } catch { return null; }
    }
    const result=record("result.json");
    const models=record("models.json")??{};
    // A launch profile describes intent. Prefer measured calls, then runner events.
    const leads={plan:record("plan.metrics.json"),draft:record("draft.metrics.json")};
    const charges=[...Object.values(models),...Object.values(leads)].filter(m=>m&&!m.cached);
    // Expose only attributed activity and measured usage, never CLI sessions or prompts.
    const events=new Map(), waves=new Map(), excluded=new Set();
    let wave="finder";
    const locations=new Map();
    const usage=new Map(), finished=new Map();
    const log=fs.readFileSync(path.join(row.dir,"run-local.log"),"utf8");
    for(const line of log.split("\n")){
      if(/^\d\d:\d\d:\d\d usage-progress /.test(line)){
        try{
          const p=JSON.parse(line.slice(24));
          const counts=metrics({usage:p});
          if(typeof p.label==="string" && events.has(p.label) && Object.keys(counts).length)
            usage.set(p.label,counts);
        }catch{ /* A write can straddle refreshes. */ }
        continue;
      }
      if(/^\d\d:\d\d:\d\d reflect: \d+ candidates? from /.test(line))wave="reflect";
      if(/^\d\d:\d\d:\d\d other bugs: \d+ /.test(line))wave="followup";
      const context=line.match(/^\d\d:\d\d:\d\d (?:reflect: \d+ candidates? from |other bugs: \d+ ).*?: (.+)$/);
      if(context)locations.set(wave,context[1].split(", "));
      const skipped=line.match(/^\d\d:\d\d:\d\d reflect: (.+:\d+) not judged,/);
      if(skipped)excluded.add(skipped[1]);
      const ev=line.match(/^(\d\d:\d\d:\d\d) (start|running|done|cached|offline|died) (\S+)/);
      if(!ev)continue;
      const label=["died","offline"].includes(ev[2])?ev[3].replace(/:$/,""):ev[3];
      if(["start","cached","offline"].includes(ev[2])){
        usage.delete(label);
        finished.delete(label);
      }
      if(ev[2]==="done")finished.set(label,line.slice(ev[0].length).trim());
      if(!events.has(label))events.set(label,[]);
      if(label.startsWith("judge:") && (ev[2]==="start" || ev[2]==="cached"))waves.set(label,wave);
      events.get(label).push({at:ev[1],event:ev[2]});
    }
    function metrics(m) {
      const out={};
      for(const k of ["input_tokens","output_tokens","cache_read_input_tokens","cache_creation_input_tokens"])
        if(Number.isSafeInteger(m.usage?.[k])&&m.usage[k]>=0)out[k]=m.usage[k];
      if(Number.isSafeInteger(m.usage?.cache_write_input_tokens)&&m.usage.cache_write_input_tokens>0)
        out.cache_creation_input_tokens=m.usage.cache_write_input_tokens;
      const cached=m.usage?.cached_input_tokens;
      if(m.harness==="codex"&&Number.isSafeInteger(cached)&&cached>=0&&cached<=out.input_tokens){
        out.cache_read_input_tokens=cached;
        out.input_tokens-=cached;
      }
      if(Number.isFinite(m.cost))out.cost=m.cost;
      if(m.estimate)out.estimate=m.estimate;
      if(Number.isFinite(m.elapsed_ms))out.elapsed_ms=m.elapsed_ms;
      return out;
    }
    // A Vibe export can be ready while the remaining jobs are still running.
    const pending=r.stages.filter(s=>s.state==="done"&&!models[s.label]&&finished.get(s.label))
      .map(s=>({label:s.label,model:s.model,harness:"vibe",session:finished.get(s.label)}));
    vibeUsage(row.dir,[...charges,...pending],JSON.parse(process.env.WS_REVIEW_RATES||"{}"));
    for(const m of pending)if(m.usage){models[m.label]=m;charges.push(m);}
    const priced=charges.filter(m=>Number.isFinite(m.cost)&&m.cost>=0);
    if(priced.length)r.recordedUSD={amount:priced.reduce((sum,m)=>sum+m.cost,0),priced:priced.length,total:charges.length};
    if(priced.some(m=>m.estimate))r.recordedUSD.estimated=priced.filter(m=>m.estimate).length;
    const packing=record("packing.json");
    if(Array.isArray(packing?.finders)&&(!r.target||packing.target===r.target.repo+"#"+r.target.number)
        &&typeof packing.sha==="string"&&packing.sha.startsWith(path.basename(row.dir).split("-").pop())){
      r.adrs=[...new Set(packing.finders.flatMap(job=>Array.isArray(job?.files)?job.files:[])
        .filter(f=>typeof f==="string"&&/(?:^|\/)(?:adrs?\/|adr[-_])[^/]*\.(?:mdx?|rst|adoc)$/i.test(f)))];
    }
    // A judge label identifies only the first basename. These are related
    // candidates, not proof that the judge received any particular one.
    r.candidateContext=[];
    function addContext(items,source,origin){
      if(!Array.isArray(items))return;
      for(const c of items) {
        if(typeof c?.file!=="string" || typeof c.summary!=="string" || !c.summary.trim())continue;
        if(origin==="reflect" && excluded.has(c.file+":"+c.line))continue;
        const item={file:c.file,line:Number.isInteger(c.line)?c.line:null,summary:c.summary,
          finder:source,origin};
        if([1,2,3].includes(c.effort))item.effort=c.effort;
        for(const [key,value] of Object.entries({check:c.verify_by||c.check,angle:c.angle,band:c.band,
            scenario:c.failure_scenario,mechanism:c.mechanism,trigger:c.trigger,evidence:c.evidence,
            quote:c.quote,proof:c.repro_path,checked:c.checked})){
          if(typeof value==="string" && value.trim())item[key]=value;
        }
        r.candidateContext.push(item);
      }
    }
    const candidatesDir=path.join(row.dir,"candidates");
    if(fs.existsSync(candidatesDir)){
      for(const file of fs.readdirSync(candidatesDir,{withFileTypes:true})){
        if(!file.isFile() || !/^find-\d+\.json$/.test(file.name))continue;
        const data=record("candidates/"+file.name);
        addContext(data?.candidates,file.name.slice(0,-5),"finder");
      }
    }
    const verdictDir=path.join(row.dir,"verdicts");
    if(fs.existsSync(verdictDir)) {
      for(const file of fs.readdirSync(verdictDir,{withFileTypes:true})){
        if(!file.isFile() || !/^(?:reflect|(?:second-)?judge-.+|settle-.+)\.json$/.test(file.name))continue;
        addContext(record("verdicts/"+file.name)?.other_bugs,file.name.slice(0,-5),
          file.name==="reflect.json"?"reflect":"followup");
      }
    }
    const logged = new Set();
    for (const s of r.stages) {
      let key=s.label;
      for (let n=2; models[s.label+"#"+n];n++) key=s.label+"#"+n;
      const m=models[key];
      logged.add(key);
      s.events=events.get(s.label)??[];
      if(s.state!=="cached" && (s.state==="running"||!m?.usage) && !m?.cached)
        Object.assign(s,usage.get(s.label));
      if(waves.has(s.label)){
        s.wave=waves.get(s.label);
        s.locations=locations.get(s.wave);
      }
      const finder=Array.isArray(packing?.finders) && packing.finders.find(f=>f?.label===s.label.split("@")[0]);
      if(finder && Array.isArray(finder.files))s.files=finder.files.filter(f=>typeof f==="string");
      if (m && s.state!=="running") {
        Object.assign(s,metrics(m));
        if(Number.isInteger(m.attempts))s.attempts=Math.max(m.attempts,s.attempts??1);
        s.model=m.model || s.model;
        s.harness=m.harness;
        s.effort=m.effective_effort || m.effort || m.variant || s.effort;
        if (m.cached) s.state="cached";
      }
    }
    function measured(label,m,kind) {
      return {...metrics(m),label,kind,name:label,model:m.model,harness:m.harness,effort:m.effective_effort||m.effort,
        minutes:Number.isFinite(m.elapsed_ms)? Math.round(m.elapsed_ms/60000):null,
        state:m.cached?"cached":m.code?"died":"done",attempts:m.attempts??1};
    }
    for(const [label,m] of Object.entries(models)) {
      if (logged.has(label)||!m?.model) continue;
      const kind=label.split(/[:@#]/)[0];
      r.stages.push(measured(label,m,kind));
    }
    for (const kind of ["plan","draft"]) {
      const m=leads[kind];
      if (m?.model) {
        const stage=measured(kind==="plan"?"Planning":"Drafting",m,kind);
        const saved=fs.statSync(path.join(row.dir,kind+".metrics.json"),{throwIfNoEntry:false});
        if(saved)stage.saved=saved.mtimeMs/1000;
        if (kind==="plan") r.stages.unshift(stage); else r.stages.push(stage);
      }
    }
    if (result?.stopped) r.status="stopped";
    else if (result && r.files.includes("report.md") && r.status!=="failed") r.status="report";
    if (r.status!=="running") {
      for(const s of r.stages) if(s.state==="running") s.state="stopped";
    }
    r.totals = Object.fromEntries(["confirmed","plausible","refuted","unverified"].filter(k=>Number.isInteger(result?.[k])).map(k=>[k,result[k]]));
    r.bounds=Array.isArray(result?.bounds)?result.bounds:[];
    judgeCounts(r.stages,result?.group_sizes,log,r.candidateContext);
    if(/^\d\d:\d\d:\d\d (?:judge|usage)-progress /.test(r.last))r.last=null;
    r.findings=findings(row.dir,record,r.stages,result);
    attributeFindings(r,packing,record("verdicts/group.json")?.groups);
    if(r.findings.length) {
      r.totals={};
      for(const f of r.findings) {
        const k=String(f.state).toLowerCase();
        r.totals[k]=(r.totals[k]??0)+1;
      }
    }
    // A single stage can outlive a coarse "phase Find" log entry.
    const running=[...new Set(r.stages.filter(s=>s.state==="running").map(s=>s.kind))];
    if(running.length===1)r.phase=running[0];
    console.log(JSON.stringify(r));
  }
}
