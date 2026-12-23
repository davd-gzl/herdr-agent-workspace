import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// The runner labels a batch judge:firstFile+extraFiles:count[-duplicate].
// A finder or angle can replace the count. Never count file matches as work.
export function judgeCounts(stages, sizes, log, candidates=[]) {
  const summaries=new Map(candidates.filter(c=>typeof c.summary==="string").map(c=>[
    JSON.stringify([c.file,c.line,createHash("sha256").update(c.summary).digest("hex")]),c.summary]));
  const judges=stages.filter(s=>s.kind==="judge");
  const remaining=new Map(), byLabel=new Map(judges.map(s=>[s.label,s]));
  const checkpoints=new Map();
  for(const line of log.split("\n")){
    const start=line.match(/^\d\d:\d\d:\d\d (?:start|cached|offline) (judge:\S+)/);
    if(start)checkpoints.delete(start[1].replace(/:$/,""));
    if(/^\d\d:\d\d:\d\d judge-progress /.test(line)){
      try{
        const p=JSON.parse(line.slice(24));
        if(!byLabel.has(p.label) || !/^(?:judge|second-judge|settle)-[a-z0-9-]+$/.test(p.name) ||
          !Number.isSafeInteger(p.total) || p.total<1 || !Array.isArray(p.done) ||
          !p.done.every(id=>Number.isSafeInteger(id)&&id>0))continue;
        const done=[...new Set(p.done)], c=p.current;
        if(done.length>p.total || (c && (done.length===p.total || done.includes(c.index) ||
          !Number.isSafeInteger(c.index) || c.index<1 || typeof c.file!=="string")))continue;
        const previous=checkpoints.get(p.label);
        const claims=previous?.name===p.name?previous.claims:p.claims;
        checkpoints.set(p.label,{...p,done,claims});
      }catch{ /* An event can be incomplete during a refresh. */ }
    }
    const m=line.match(/^\d\d:\d\d:\d\d (judge:\S+): (\d+) candidates? without a verdict; a continuation takes /);
    if(m){
      const list=remaining.get(m[1])??[];
      list.push(Number(m[2]));
      remaining.set(m[1],list);
    }
  }
  const primary=new Map(), seconds=[];
  for(const job of judges){
    const label=job.label.split("@")[0];
    const pass=label.match(/^(judge:[^:]+:.+):(second|settle|more)(?:-(\d+))?$/);
    const base=pass?.[1]??label;
    if(pass?.[2]==="settle"){job.assigned=1;continue;}
    if(pass?.[2]==="more"){
      const count=remaining.get(base)?.[Number(pass[3]??1)-1];
      if(count>0)job.assigned=count;
      continue;
    }
    const numeric=base.match(/^judge:[^:]+:([1-9]\d*)(?:-\d+)?$/);
    if(numeric && Number.isSafeInteger(Number(numeric[1])))job.assigned=Number(numeric[1]);
    if(pass)seconds.push([base,job]);
    else primary.set(base,job);
  }
  // Parallel starts can be reordered. Fill gaps only if the remaining sizes agree.
  if(Array.isArray(sizes) && sizes.length===primary.size && sizes.every(n=>Number.isSafeInteger(n)&&n>0)){
    const unused=[...sizes];
    for(const job of primary.values()){
      if(!job.assigned)continue;
      const i=unused.indexOf(job.assigned);
      if(i<0){unused.length=0;break;}
      unused.splice(i,1);
    }
    if(new Set(unused).size===1){
      for(const job of primary.values())job.assigned??=unused[0];
    }
  }
  for(const [base,job] of seconds)if(primary.get(base)?.assigned)job.assigned=primary.get(base).assigned;
  for(const [label,p] of checkpoints){
    const job=byLabel.get(label);
    job.assigned=p.total;
    job.batch=p.name;
    const claims=p.claims;
    if(Array.isArray(claims)&&claims.length===p.total&&new Set(claims.map(c=>c?.index)).size===p.total&&
      claims.every(c=>Number.isSafeInteger(c?.index)&&c.index>0&&typeof c.file==="string"&&
        (c.line==null||Number.isSafeInteger(c.line))&&typeof c.digest==="string")){
      job.claims=claims.map(({index,file,line,digest})=>({index,file,line,
        summary:summaries.get(JSON.stringify([file,line,digest]))}));
    }
    if(p.final || job.state==="running")job.completed=p.done;
    if(job.state==="running" && !p.final && p.current)job.current=p.current;
  }
}

// A verdict's judge may be different from the person who raised it. A grouped
// verdict keeps just the first source in confirmed_by and joins the angles.
export function attributeFindings(r,packing,groups) {
  const base=label=>label?.split("@")[0];
  const packed=Array.isArray(packing?.finders)?packing.finders:[];
  const jobs=new Map(packed.map(f=>["find-"+f.job,base(f.label)]));
  const slots=new Map(packed.map(f=>[base(f.label),f.slot]));
  const members=new Map();
  for(const group of Array.isArray(groups)?groups:[]){
    if(!Array.isArray(group)||!group.length||group.some(c=>!Number.isInteger(c?.index)))continue;
    members.set(String(Math.min(...group.map(c=>c.index))),group);
  }
  const same=(a,b)=>a.file===b.file && Number.isInteger(a.line) && a.line===b.line;
  const reflected=r.candidateContext.filter(c=>c.origin==="reflect");
  const offsets=new Set();
  for(const f of r.findings){
    if(f.finder!=="reflect")continue;
    const i=reflected.findIndex(c=>same(c,f));
    if(i>=0 && reflected.filter(c=>same(c,f)).length===1)offsets.add(Number(f.index)-i);
  }
  for(const s of r.stages){
    if(s.kind!=="find")continue;
    const slot=slots.get(base(s.label))??r.config?.finders?.find(f=>base(f.label)===base(s.label))?.slot;
    if(/^(A|B|AB)(:|$)/.test(slot))s.slot=slot.split(":")[0];
  }
  for(const f of r.findings){
    const sources=new Set([f.finder].flat().filter(x=>typeof x==="string"));
    const group=members.get(f.index);
    const positions=group?.some(c=>same(c,f))?group:[f];
    const checks=new Set(f.judges.map(j=>j.verify).filter(Boolean));
    const matches=new Map();
    const ratings=[];
    for(const c of r.candidateContext){
      const angle=" + "+f.angle+" + ";
      const joined=c.angle&&(angle.includes(" + "+c.angle+" + ")||angle.includes(" + "+c.angle+" at "+c.file+":"+c.line+" + "));
      // Judges sometimes move the anchor to the line that needs the fix.
      if(!positions.some(p=>same(p,c))&&!(c.file===f.file&&joined&&checks.has(c.check)))continue;
      if(!joined&&!checks.has(c.check))continue;
      if([1,2,3].includes(c.effort))ratings.push(c.effort);
      if(c.origin!=="finder"||!jobs.has(c.finder))continue;
      const key=JSON.stringify([c.file,c.line,c.angle]);
      if(!matches.has(key))matches.set(key,new Set());
      matches.get(key).add(jobs.get(c.finder));
    }
    if(ratings.length)f.difficulty=Math.max(...ratings);
    else delete f.difficulty;
    if(!sources.size||[...sources].some(x=>x.startsWith("find:"))){
      for(const ids of matches.values())if(ids.size===1)sources.add([...ids][0]);
    }
    // A master amendment can omit confirmed_by. Require both the position
    // within an anchored reflection batch and its exact source location.
    const ref=offsets.size===1&&reflected[Number(f.index)-[...offsets][0]];
    if(!sources.size&&ref&&same(f,ref))sources.add("reflect");
    const reporters=[];
    for(const id of sources){
      if(!id)continue;
      const label=base(id.replace(/^other:/,""));
      const stages=r.stages.filter(s=>base(s.label)===label);
      if(!stages.length||new Set(stages.map(s=>s.model)).size!==1)continue;
      const s=stages[0];
      if(s.model)reporters.push({model:s.model,role:s.kind,slot:s.slot});
    }
    if(reporters.length)f.reporters=reporters;
  }
}

export function findings(dir, record, stages, result) {
  const final=record("rows.json");
  const items=new Map();
  function add(v,id) {
    if(!v || typeof v!=="object")return;
    const key=String(v.index??id);
    if(!items.has(key))items.set(key,{index:key,state:v.state||"UNVERIFIED",band:v.band,file:v.file,line:v.line,angle:v.angle,judges:[]});
    return items.get(key);
  }
  if(Array.isArray(final))final.forEach((v,i)=>add(v,"row"+i));
  const location=path.join(dir,"verdicts");
  const files=fs.existsSync(location)?fs.readdirSync(location).filter(n=>n.endsWith(".json")).sort():[];
  for(const file of files) {
    const data=record("verdicts/"+file);
    const vs=Array.isArray(data)?data:data?.verdicts;
    if(!Array.isArray(vs))continue;
    const batch=file.slice(0,-5);
    const second=batch.startsWith("second-"),settle=batch.startsWith("settle-");
    const solo=batch.startsWith("solo");
    const master=/^(zz-|parent|master)/.test(batch);
    const pool=stages.filter(s=>solo?s.kind==="solo"&&s.label.startsWith("solo:judge"):s.kind==="judge" && s.label.includes(":second")===second && s.label.includes(":settle")===settle);
    // Batch labels encode the first filename and number of additional files.
    // Never assign the master's own additions to the runner's judges.
    const bases=[...new Set(vs.map(v=>path.basename(String(v?.file??""))))];
    const prefix="judge:"+bases[0]+(bases.length>1?"+"+(bases.length-1):"")+":";
    const followup=batch.includes("judge-other-") || batch.startsWith("settle-other-");
    const matches=solo?pool:pool.filter(s=>s.label.startsWith(prefix) &&
      (!s.wave || (s.wave==="followup")===followup) && s.label.includes(":more")===/-more\d*$/.test(batch));
    const models=[...new Set(pool.map(s=>s.model))];
    const exact=pool.filter(s=>s.batch===batch);
    // Saved runs can have several batches starting with the same file.
    const records=Array.isArray(result?.judges)?result.judges.filter(j=>j?.verdicts==="verdicts/"+file):[];
    const recorded=pool.filter(s=>records.length===1&&s.label.split("@")[0]===records[0].label);
    const job=exact.length===1?exact[0]:master?null:records.length?
      (recorded.length===1&&!recorded[0].batch?recorded[0]:null):
      matches.length===1&&!matches[0].batch?matches[0]:null;
    for(const [i,v] of vs.entries()) {
      const x=add(v,batch+"-"+i);
      if(!x)continue;
      if(Array.isArray(final) && !final.some(row=>String(row.index)===x.index)) x.state="NOT IN FINAL";
      if(!final && x.judges.some(j=>j.state && j.state!==v.state)) x.state="DISPUTED";
      const model=v.model||v.judge_model||(!master && (job?.model || (models.length===1 && models[0])))||null;
      x.judges.push({batch,model,source:v.model||v.judge_model?"verdict":job?"batch match":model?"single model for role":"unrecorded",
        label:job?.label,state:v.state,summary:v.tldr||v.summary||v.mechanism,details:v.details,
        verify:v.verify_by,evidence:v.evidence||v.check||v.verify_by,refuted:v.refuted_by,fix:v.fix,proof:v.repro_path});
    }
  }
  for (const v of Array.isArray(result?.confirmed_by)?result.confirmed_by:[]) {
    const x=items.get(String(v.index));
    if(x){x.finder=v.by;x.title=v.tldr;}
  }
  for(const x of items.values()) {
    const best=x.judges.find(j=>j.state===x.state && j.summary)??x.judges[0];
    x.title=x.title||best?.summary||x.angle||"Finding "+x.index;
  }
  return [...items.values()];
}
