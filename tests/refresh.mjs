import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import fs from "node:fs";
import {attributeFindings} from "../adapters/findings.mjs";
const moduleText=readFileSync(new URL("../mods/workspace-plus/refresh.js",import.meta.url),"utf8")
  .replace(/^import .*;$/gm,"").replaceAll("export ","");
let visible=true;
const requests=[];
function watch(folder){
  let resolve;
  const pending=new Promise(done=>{resolve=done;});
  const task={folder,resolve};
  pending.cancel=()=>{task.cancelled=true;resolve([]);};
  requests.push(task);
  return pending;
}
const {Refresh,reviewFolder}=new Function("home","appWindow","watchFolder",
  moduleText+";return {Refresh,reviewFolder}")(()=>"/home/test",()=>({visible}),watch);
const folder=reviewFolder("projects/web/reviews/7-add/1-abcdef0");
assert.equal(folder,"/home/test/Projects/agent-workspace/projects/web/reviews/7-add");
for(const invalid of ["early/a","tree/other/projects/web/reviews/7-add/1-abcdef0","projects/../reviews/7-add/1-abcdef0"]){
  assert.equal(reviewFolder(invalid),null);
}
const r=new Refresh();
assert(r.due("a",folder,30000,0));
for(let i=1;i<30;i++)assert(!r.due("a",folder,30000,1000*i));
assert.equal(requests.length,1);
requests[0].resolve([folder+"/run-local.log",folder+"/findings.md"]);
await Promise.resolve();
assert(r.due("a",folder,30000,29000));
assert(!r.due("a",folder,30000,30000));
assert.equal(requests.length,2);
assert(r.due("b",folder,30000,31000));
assert(requests[1].cancelled);
await Promise.resolve();
assert(!r.due("b",folder,30000,32000));
visible=false;
assert(!r.due("b",folder,30000,70000));
assert(requests[2].cancelled);
visible=true;
assert(r.due("b",folder,30000,71000));
assert(r.due("b",folder,30000,101000));
r.stop();
assert(requests.at(-1).cancelled);
console.log("Review watch, burst coalescing, fallback and visibility checks passed");

// A direct read has the same directory restrictions as a discovered round.
const reader=readFileSync(new URL("../adapters/round.mjs",import.meta.url),"utf8");
const tmp=mkdtempSync(path.join(tmpdir(),"round-read-"));
try{
  const exact=new Function("root","path","fs",
    reader.slice(reader.indexOf("function singleRound("),reader.indexOf("const rows ="))+
    ";return singleRound")(tmp,path,fs);
  const key="projects/demo/reviews/7-task/1-abcdef01";
  const dir=path.join(tmp,key);
  mkdirSync(dir,{recursive:true});
  const usage=new Function("fs","path",reader.slice(reader.indexOf("function vibeUsage("),reader.indexOf("function singleRound("))+";return vibeUsage")(fs,path);
  const model="mistral-large-4-0",job={model,harness:"vibe",session:"one",cost:0};
  const folder=path.join(dir,"vibe","job");
  mkdirSync(folder,{recursive:true});
  const save=read=>writeFileSync(path.join(folder,"export.json"),JSON.stringify({
    session_id:"one",config:{active_model:model},usage:{input_tokens:1000,cached_input_tokens:read,output_tokens:200}}));
  const rates={[model]:{in:2,read:1,out:3}};
  save(600);
  const missing={...job,session:"other"},paid={...job,cost:2.45};
  usage(dir,[missing,paid],rates);
  assert.equal(missing.cost,undefined);
  assert.equal(paid.cost,2.45);
  assert.equal(paid.estimate,undefined);
  const estimated={...job};
  usage(dir,[estimated],rates);
  assert.equal(estimated.cost,0.002);
  assert.equal(estimated.usage.input_tokens,400);
  assert.equal(estimated.estimate.source,"workspace");
  save(1200);
  usage(dir,[job],rates);
  assert.equal(job.cost,undefined);
  const codex={model:"fixture",harness:"codex",usage:{input_tokens:1000,cached_input_tokens:600,cache_write_input_tokens:100,output_tokens:200}};
  const mismatch={...codex,usage:{...codex.usage,cached_input_tokens:1100}};
  const charged={...codex,cost:3};
  usage(tmp,[codex,mismatch,charged],{fixture:{in:2,read:1,write:5,out:3}});
  assert.equal(codex.cost,0.0025);
  assert.equal(codex.usage.input_tokens,1000);
  assert.equal(mismatch.cost,undefined);
  assert.equal(charged.cost,3);
  const f={index:"1",file:"a.js",line:3,angle:"race + lock at a.js:4",judges:[{model:"judge"}],finder:"find:x"};
  const paired={findings:[f],stages:["x","y"].map(model=>({kind:"find",model,label:"find:"+model+"@"+model})),
    candidateContext:["race","lock"].map((angle,i)=>({file:"a.js",line:i+3,origin:"finder",finder:"find-"+(i+1),angle,effort:1+2*i}))};
  const pack={finders:[{job:1,label:"find:x",slot:"AB"},{job:2,label:"find:y",slot:"AB:xf"}]};
  attributeFindings(paired,pack,[[{index:1,file:"a.js",line:3},{index:2,file:"a.js",line:4}]]);
  assert.deepEqual(f.reporters.map(p=>[p.model,p.slot]),[["x","AB"],["y","AB"]]);
  assert.equal(f.difficulty,3);
  attributeFindings(paired,pack,[]);
  assert.equal(f.difficulty,1);
  assert.deepEqual(f.reporters.map(p=>p.model),["x"]);
  f.line=8;
  attributeFindings(paired,pack,[]);
  assert.equal(f.difficulty,undefined);
  f.judges[0].verify=paired.candidateContext[0].check="same targeted check";
  attributeFindings(paired,pack,[]);
  assert.equal(f.difficulty,1);
  assert.equal(exact(key),null);
  writeFileSync(path.join(dir,"run-local.log"),"");
  const found=exact(key);
  assert.equal(found.dir,dir);
  assert.equal(found.project,"demo");
  assert.equal(found.slug,"7-task");
  assert.equal(found.round,"1-abcdef01");
  assert.equal(found.updated,fs.statSync(path.join(dir,"run-local.log")).mtimeMs);
  symlinkSync(dir,path.join(dir,"../2-abcdef01"));
  assert.equal(exact(key.replace("1-","2-")),null);
  for(const bad of ["projects/../reviews/7-task/1-abcdef01",key+"/extra","/"+key,key+"-copy"])
    assert.equal(exact(bad),null);
}finally{rmSync(tmp,{recursive:true,force:true});}
console.log("Direct round lookup and directory checks passed");
