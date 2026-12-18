import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

const read=path=>readFileSync(new URL("../mods/"+path,import.meta.url),"utf8");
const src=read("workspace-plus/progress.js").replace(/^import .*;$/gm,"").replaceAll("export ","");
const state={"desk.fold.reviews":true}, calls=[];
const name="Review · owner/repo#283", ref="owner/repo#283";
const space={id:"one",tabs:[{id:"old",name}]};
const terminal={address:"t1",state:"live",status:"working"};
const api={
  run:(...args)=>calls.push(args), shared:key=>state[key], setShared:(key,v)=>{state[key]=v;},
  spaces:()=>[space],panes:()=>[{tab:"new",terminal:"t1"}],terminals:()=>[terminal]
};
const {followReview,pendingReviews,phase}=new Function(...Object.keys(api),
  src+"\nreturn {followReview,pendingReviews,phase}")( ...Object.values(api));
followReview(space,name,ref);
assert.equal(state["desk.fold.reviews"],true);
assert.deepEqual(state["workspace.reviewPanel"].refs,[ref]);
assert.deepEqual(calls,[["layout.show",{id:"review-progress"}]]);
assert.deepEqual(pendingReviews([]),[]);
space.tabs.push({id:"new",name});
assert.equal(pendingReviews([{time:0,name:ref}])[0].status,"Waiting for runner");
terminal.status="blocked";
assert.equal(pendingReviews([])[0].status,"Needs input");
assert.deepEqual(pendingReviews([{time:Date.now()/1000,name:ref}]),[]);
assert.deepEqual(pendingReviews([]),[]);
followReview(space,"Review · Batch","");
space.tabs.push({id:"batch",name:"Review · Batch"});
assert.equal(pendingReviews([])[0].id,"batch");
space.tabs.pop();
assert.deepEqual(pendingReviews([]),[]);
const running={stage:"Running",active:true};
assert.equal(phase({...running,phase:"judge"}),"Judging");
assert.equal(phase({...running,jobs:[{kind:"find"}]}),"Finding");
assert.equal(phase({...running,phase:"judge",stage:"Drafting"}),"Drafting");
assert.equal(phase({active:false,stage:"Stopped",phase:"find"}),"Stopped");

const chat=read("chat/main.js");
const request=new Function(chat.slice(chat.indexOf("function reviewRequest"),chat.indexOf("const gutter"))+";return reviewRequest")();
assert.equal(request("explain /ws:review owner/repo#283","t1",1),null);
assert.equal(request("/ws:review-extra","t1",1),null);
assert.deepEqual(request("/ws:review plan https://github.com/owner/repo/pull/283?foo=1 owner/other#13","t1",3),
  {refs:[ref,"owner/other#13"],terminal:"t1",start:3});
assert.deepEqual(request("/ws:review "+ref+" private notes","t1",1),{refs:[ref],terminal:"t1",start:1});

const load=path=>read("workspace-plus/"+path+".js").replace(/^import .*;$/gm,"").replaceAll("export ","");
const {elapsed}=new Function(src+";return {elapsed}")();
assert.equal(elapsed({started:"23:59:52",ended:"00:01:12"}),"1m 20s");
assert.equal(elapsed({state:"running",started:"02:03:04"},new Date("2026-01-02T02:03:25Z")),"21s");
assert.equal(elapsed({elapsed_ms:60020}),"1m 00s");
assert.equal(elapsed({state:"stopped",started:"02:03:04"}),"—");
const topic=new Function(chat.slice(chat.indexOf("function sessionTopic"),chat.indexOf("const gutter"))+";return sessionTopic")();
assert.equal(topic([{kind:"user",text:"Check another thing"},{kind:"user",text:"/ws:review "+ref}]),name);
assert.equal(topic([{kind:"user",text:"/ws:review "+ref},{kind:"user",text:"/ws:review plan owner/other#1"}]),"Plan · owner/other#1");
assert.equal(topic([{kind:"user",text:"/ws:review "+ref,from:"remote"}]),"");
const main=read("workspace-plus/main.js");
const chatRound=new Function("shared","spaces","panes",main.slice(main.indexOf("function chatRound"),main.indexOf("function action(key)"))+";return chatRound")(
  api.shared,()=>[{active:true,tabs:[{id:"chat",active:true}]}],()=>[{tab:"chat",terminal:"t1"}]);
state["workspace.activeReviews"]=[{name:ref,path:"one"}];
state["workspace.info.t1"]={topic:"Ordinary chat"};
assert.equal(chatRound(),null);
state["workspace.info.t1"]={topic:name};
assert.equal(chatRound(),"one");
state["workspace.activeReviews"].push({name:ref,path:"two"});
assert.equal(chatRound(),null);
state["workspace.activeReviews"]=[];
assert.equal(chatRound(),null);

const panel=load("review-panel");
let reads=[],round,task;
const readRound=async key=>{reads.push(key);return key==="live"?{reviews:round} : {status:"running",path:key};};
const {matching,ReviewPanel}=new Function("shared","readRound","setShared",panel+";return {matching,ReviewPanel}")(api.shared,readRound,api.setShared);
const row={time:2,name:ref,path:"projects/example"}, req={refs:[ref],start:1000};
round=[{...row,time:0},{...row,name:"other/repo#283"},row];
assert.deepEqual(matching(round,req),[row]);
assert.deepEqual(matching([{...row,logStart:10}],req),[]);
assert.equal(matching([{name:"owner-repo-283",time:2}],req).length,1);
const cx={spawn:fn=>{task=fn(cx);},notify:()=>{}};
const pane=Object.create(ReviewPanel.prototype);
let hidden=true;
pane.node=()=>({hidden,active:"review-progress"});
state["workspace.reviewPanel"]=req;
pane.refresh(cx);
assert.equal(reads.length,0);
hidden=false;
pane.refresh(cx);
await task;
assert.deepEqual(reads,["live",row.path]);
assert.equal(state["workspace.reviewPanel"].path,row.path);
pane.refresh(cx);
await task;
assert.deepEqual(reads,["live",row.path,row.path]);
state["workspace.reviewPanel"]={refs:[],start:1000};
pane.refresh(cx);
await task;
assert.equal(pane.options.length,2);
assert.equal(pane.detail,null);
state["workspace.reviewPanel"]=req;
pane.refresh(cx);
state["workspace.reviewPanel"]={refs:["other/repo#2"],start:3000};
await task;
assert.equal(pane.detail,null);
const dialog=load("dialog");
const {Dialog,judgeInfo,scanTitle}=new Function(dialog+";return {Dialog,judgeInfo,scanTitle}")();
const {judgeCounts}=await import("../adapters/findings.mjs");
const jobs=["first.ts+1:6","next.ts+1:2-2","next.ts+1:2-2:second","first.ts+1:6:settle","first.ts+1:6:more","third.ts:A-lines"]
  .map(label=>({kind:"judge",label:"judge:"+label+"@example",name:label}));
judgeCounts(jobs,[6,2,4],"12:00:10 judge:first.ts+1:6: 3 candidates without a verdict; a continuation takes them");
assert.deepEqual(jobs.map(s=>s.assigned),[6,2,2,1,3,4]);
const ambiguous=["foo.ts:A-reach","bar.ts:fields","bar.ts:fields:more"].map(name=>({kind:"judge",label:"judge:"+name,name}));
judgeCounts(ambiguous,[2,4],"");
assert.ok(ambiguous.every(job=>job.assigned==null));
assert.equal(judgeInfo(jobs[0],{}).workload,"—/6 judged");
assert.equal(judgeInfo(jobs[3],{}).workload,"—/1 judged");
assert.equal(scanTitle("Retry signal lost.   Evidence follows."),"Retry signal lost.");
assert.ok(scanTitle("A long summary ".repeat(20)).length<=104);
const batch={name:"main.ts+1:2-2",label:"judge:main.ts+1:2-2",wave:"followup",locations:["src/dep.ts:22"]};
const related={file:"src/main.ts",line:1,summary:"Timeout expires",origin:"followup"};
const match=judgeInfo(batch,{candidateContext:[related,related,{...related,origin:"finder",summary:"Different job"},
  {...related,file:"src/dep.ts",line:22},{...related,file:"src/other.ts"}],
  findings:[{judges:[{label:"judge:main.ts+1:2"}]}]});
assert.equal(match.role,"Follow-up");
assert.equal(match.scope,"main.ts +1 file");
assert.equal(match.related.length,2);
assert.equal(match.linked.length,0);
assert.equal(match.count,"—");
const decision={label:batch.label,state:"REFUTED",summary:"Check passed"};
const linked=judgeInfo(batch,{findings:[{index:"1",state:"CONFIRMED",judges:[decision]}]});
assert.equal(linked.linked[0].verdict.state,"REFUTED");
assert.equal(linked.topic,"Check passed");
assert.equal(linked.count,"1 judged");
assert.equal(judgeInfo({...batch,name:"file.ts:3:second"},{}).role,"Second pass");
assert.equal(judgeInfo({...batch,name:"file.ts:3:settle"},{}).role,"Tie-break");
const {progressCall,progressResult}=await import("../adapters/judge-progress.mjs");
const {mkdtempSync,writeFileSync,rmSync}=await import("node:fs");
const {tmpdir}=await import("node:os");
const scratch=mkdtempSync(tmpdir()+"/judge-check-");
try{
  const job={...jobs[0],state:"running"}, log=[];
  const opts={label:job.label,judgeBatch:{name:"judge-g1",cs:[1,2,3,4,5,6].map(index=>({index,file:"src/first.ts",line:index*10}))}};
  const say=line=>log.push("10:00:00 "+line);
  function snapshot(state="running"){
    const row={...job,state};
    judgeCounts([row],null,log.join("\n"));
    return judgeInfo(row,{});
  }
  const run=progressCall(async body=>{
    say("start "+job.label+" on example");
    assert.ok(body.endsWith("\nInstructions"));
    const file=body.match(/overwrite (\S+) with JSON/)[1];
    assert.ok(file.startsWith(scratch+"/.judge-"));
    writeFileSync(file,JSON.stringify({done:[4,1,1],current:6}));
    await new Promise(resolve=>setTimeout(resolve,1150));
    assert.equal(snapshot().count,"2/6");
    assert.equal(snapshot().current,"#6 · first.ts:60");
    assert.equal(snapshot("stopped").current,null);
    writeFileSync(file,JSON.stringify({done:[2],current:7}));
  },"Instructions",scratch,opts,say);
  assert.equal(snapshot().count,"0/6");
  await run;
  assert.equal(snapshot().count,"2/6");
  say("start "+job.label+" on example");
  assert.equal(snapshot().current,null);
  assert.equal(snapshot().count,"—/6");
  progressResult(opts,{verdicts:[4,1,6,6,9].map(index=>({index,state:"REFUTED"}))},say);
  assert.equal(snapshot("done").count,"3/6");
  assert.equal(snapshot("done").current,null);
  assert.equal(progressCall(x=>x,"Original",scratch,{},say),"Original");
  const verdict={label:job.label,state:"REFUTED"};
  const rows=["2","2",3,undefined,"judge-g1-1"].map(index=>({index,judges:[verdict]}));
  assert.equal(judgeInfo(job,{findings:rows}).count,"2/6");
}finally{rmSync(scratch,{recursive:true,force:true});}
const dockCalls=[];
const Dock=new Function("openProgress","closeOverlay",dialog+";return Dialog")(
  req=>dockCalls.push(req),id=>dockCalls.push(id));
const dock=Object.create(Dock.prototype);
dock.p={overlay:2,historyOverlay:1};
dock.path="projects/example";
dock.dockReview();
assert.deepEqual(dockCalls,[{path:"projects/example"},2,1]);
const view=Object.create(Dialog.prototype);
const r={stages:[{kind:"find"},{kind:"reflect"},{kind:"judge"}],files:[]};
for(const stage of ["Find","Reflect","Judge"]){
  view.openStage(stage,r,cx,"specific");
  assert.equal(view.page,"Workflow");
  assert.equal(view.selected,"specific");
  assert.deepEqual(view.filter.kinds,[stage.toLowerCase()]);
}
view.openStage("Plan",r,cx);
assert.equal(view.page,"Plan");
assert.equal(view.filter,null);
view.openStage("Draft",r,cx);
assert.equal(view.page,"Artifacts");
assert.equal(view.filter.title,"Draft");
let opened;
view.readFile=f=>opened=f;
view.openStage("Draft",{...r,files:["report.md","comment_sample.md"]},cx);
assert.equal(opened,"comment_sample.md");
const composer=new Function("modelName","CLAUDE_EFFORTS",
  "return ({"+chat.slice(chat.indexOf("  composerModel() {"),chat.indexOf("  modelMenu(term, t) {"))+"})")(
  (_,m)=>m,["high"]);
for(const kind of ["claude","codex","vibe"]){
  composer.current=()=>({kind,model:"example",effort:"high",cat:kind==="codex"?{models:[{id:"example",efforts:["high"]}]}:null});
  composer.vibe=kind==="vibe";
  composer.width=332;
  assert.equal(composer.composerModel().split,false);
  composer.width=414;
  assert.equal(composer.composerModel().split,true);
}
console.log("Review launch, phase, chat ownership and responsive composer checks passed");
