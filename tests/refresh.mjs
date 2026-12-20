import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import fs from "node:fs";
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
