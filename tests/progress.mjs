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
const reviewChats=new Function("shared","panes",main.slice(main.indexOf("function reviewChats"),main.indexOf("function chatRound"))+";return reviewChats")(api.shared,api.panes);
state["workspace.info.t1"]={topic:name};
assert.deepEqual(reviewChats([],[]),[]);
state["workspace.sandboxes"]={t1:{ready:true}};
assert.equal(reviewChats([],[])[0].ref,ref);
assert.deepEqual(reviewChats([{name:ref}],[]),[]);
assert.deepEqual(reviewChats([],[{id:"new"}]),[]);
delete state["workspace.sandboxes"];
{
  const split=[{tab:"split",terminal:"r",app:"claude-code"},{tab:"split",terminal:"n",app:"codex"}];
  const kv={"workspace.info.r":{topic:name},"workspace.info.n":{topic:"Measure rendering time"}};
  const tabs=[{id:"split",name,named:true}];
  const testApi={panes:()=>split,spaces:()=>[{tabs}],shared:k=>kv[k],setShared:(k,v)=>{kv[k]=v;}};
  const {reviewEntries,publishReviews}=new Function(...Object.keys(testApi),
    main.slice(main.indexOf("function reviewChats"),main.indexOf("function chatRound"))+
    ";return {reviewEntries,publishReviews}")(...Object.values(testApi));
  const first={name:ref,title:"fix(ui): keep the scroll position",active:true,path:"one"};
  const second={...first,path:"two"};
  const list=reviewEntries([first,second,{...first,active:false}],[],[{ref}]);
  assert.equal(list.length,1);
  assert.equal(list[0].rounds,2);
  assert.equal(list[0].path,"one");
  publishReviews([first],[]);
  assert.deepEqual(kv["workspace.reviewOwners"],{r:"split"});
  assert.equal(kv["workspace.reviewLinks"].r.path,"one");
  publishReviews([first,second],[]);
  assert.deepEqual(kv["workspace.reviewLinks"],{});
  publishReviews([{...first,active:false,time:1},{...second,active:false,time:2}],[]);
  assert.equal(kv["workspace.reviewLinks"].r.path,"two");
  assert.equal(kv["workspace.reviewLinks"].n,undefined);
  const tabsJS=read("workspace-tabs/main.js");
  const label=new Function("shared",tabsJS.slice(tabsJS.indexOf("const clean ="),tabsJS.indexOf("function inkOn"))+
    ";return label")(testApi.shared);
  assert.equal(label(tabs[0],split[0]),"#283 keep the scroll position");
  assert.equal(label({named:false},split[1]),"Measure rendering time");
  assert.equal(label({named:true,name:"Perf report"},split[1]),"Perf report");
  assert.equal(label({named:false},{title:"Agent workspace",terminal:"t2",program:{agent:true,name:"Codex"}}),"Codex · t2");
  delete kv["workspace.info.r"];
  publishReviews([first],[]);
  assert.deepEqual(kv["workspace.reviewOwners"],{});
  split.pop();
  tabs[0].name="repo#283 · keep the scroll position";
  publishReviews([first],[]);
  assert.deepEqual(kv["workspace.reviewOwners"],{r:"split"});
  assert.equal(label(tabs[0],split[0]),"#283 keep the scroll position");
}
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
state["workspace.reviewLinks"]={t1:{tab:"chat",ref,path:"completed"}};
assert.equal(chatRound(),"completed");
state["workspace.reviewReturn.chat.t1"]={path:"selected-round",ref};
assert.equal(chatRound(),"selected-round");
assert.equal(chatRound({owner_tab:"chat",terminal:"t2"}),null);
state["workspace.info.t1"]={topic:"Fix · owner/repo#99"};
assert.equal(chatRound(),null);
delete state["workspace.reviewReturn.chat.t1"];
delete state["workspace.reviewLinks"];
state["workspace.info.t1"]={topic:name};

const panel=load("review-panel");
let reads=[],round,task;
const readRound=async key=>{
  reads.push(key);
  if(key.startsWith("early/")){
    const row=round.find(r=>r.run===key.slice(6));
    return row.path?{next:row.path}:row;
  }
  return key==="live"?{reviews:round} : {status:"running",path:key};
};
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
const early={name:ref,run:"linked",active:true,stage:"Design judge",time:5};
round=[early,{...early,run:"main"}];
state["workspace.reviewPanel"]={run:"linked",refs:[ref]};
pane.refresh(cx);
await task;
assert.equal(pane.row.run,"linked");
assert.equal(pane.detail,null);
round[0]={...early,path:"tree/linked/projects/example"};
pane.refresh(cx);
await task;
assert.equal(pane.detail.path,round[0].path);
assert.equal(state["workspace.reviewPanel"].path,round[0].path);
assert.equal(matching(round,{run:"removed"}).length,0);
const dialog=load("coverage")+"\n"+load("dialog");
{
  const {findingReport,taskName,foundBy}=new Function(dialog+";return {findingReport,taskName,foundBy}")();
  const header="# Findings in posting order, from round assemble: 3 findings";
  const issue="State: CONFIRMED, band: Warning, angle: \nTL;DR: Data is stale\nCheck: Retry\nEvidence: how: trace";
  const raw=header+"\n\n## Body\n- Warning: one.js:2\n  "+issue.replaceAll("\n","\n  ")+
    "\n\n## lib/two.ts:28 [gh](https://github.com/demo/example/blob/main/lib/two.ts#L28)\n"+issue+"\n\n"+issue+"\nArtifact: tests/log.txt";
  const report=findingReport(raw);
  assert.deepEqual(report.records.map(f=>[f.file,f.line,f.placement]),[["one.js",2,"Body"],["lib/two.ts",28,"Inline"],["lib/two.ts",28,"Inline"]]);
  assert.deepEqual(report.records[2].fields.at(-1),["Artifact","tests/log.txt"]);
  assert.equal(findingReport(raw.replace("TL;DR:","Other:")),null);
  assert.equal(findingReport("## Manual notes\nText"),null);
  for(const [slot,name] of [["A","A"],["B","B"],["AB:xf","A+B"]]){
    assert.equal(taskName({kind:"find",slot,topicTitle:"Retry"},{}),name+" · Retry");
  }
  assert.deepEqual(foundBy({reporters:[{model:"x",role:"find",slot:"AB"},{model:"y",role:"reflect"}]}),["x · Finder A+B","y · Reflect"]);
}
const {Dialog,judgeInfo,scanTitle}=new Function(dialog+";return {Dialog,judgeInfo,scanTitle}")();
// A review can exist before the runner log and before a Herdr space exists.
const clicks=new Map(),openedPages=[],copy=[];
const widget=()=>{
  let id;
  const obj=new Proxy({},{get:(_,name)=>(value,callback)=>{
    if(name==="when" && value)callback(obj);
    if(name==="child"&&typeof value==="string")copy.push(value);
    if(name==="id")id=value;
    if(name==="on_click")clicks.set(id,value);
    return obj;
  }});
  return obj;
};
{
  const urls=[];
  const {prLink,activeChange,checkAuthor,yourPR}=new Function("theme","h_flex","panes","terminals","shared",dialog+
    ";return {prLink,activeChange,checkAuthor,yourPR}")(()=>({}),widget,()=>[{tab:"a",terminal:"t1",app:"claude"}],
      ()=>[{address:"t1",state:"live"}],()=>({key:"demo/task",pr:"example/project#45",terminal:"t1"}));
  const checked=[];
  const lookup=async (op,key)=>{checked.push([op,key]);return {own:key.endsWith("#45")};};
  for(const key of ["example/project#45","Example/project#45","example/project#46","branch"]){
    checkAuthor(key,cx,lookup);
    await task;
  }
  assert.deepEqual(checked,[["author","example/project#45"],["author","example/project#46"]]);
  assert.equal(yourPR("example/project#46"),false);
  prLink("example/project#45");
  assert.ok(copy.includes("Open your PR · example/project#45"));
  clicks.get("open-pr")(null,{open_url:url=>urls.push(url)});
  assert.deepEqual(urls,["https://github.com/example/project/pull/45"]);
  assert.equal(activeChange("demo/task","").tab,"a");
  assert.equal(activeChange("","https://github.com/example/project/pull/45").tab,"a");
  assert.equal(activeChange("demo/other","generic title"),undefined);
}
const terminalClicks=[];
const ui={...api,yourPR:()=>false,chatTip:()=>"Open",openReviewTerminal:(_,path)=>terminalClicks.push(path),sessionDetails:new Function(dialog+";return sessionDetails")(),layout:()=>null,View:class {},spaces:()=>[],show:(...args)=>openedPages.push(args),
  h_flex:widget,v_flex:widget,div:widget,svg:widget,settings:()=>({}),phase};
const Desk=new Function(...Object.keys(ui),load("main").replace("default class","class")+";return Desk")(...Object.values(ui));
// The button belongs to the linked pane. The terminal view uses the same
// action in the toolbar, without a second copy while chat is visible.
{
  const linked={tab:"split",terminal:"a",pane:"left",app:"claude-code",status:"idle",focused:true};
  const neighbor={tab:"split",terminal:"b",pane:"right",app:"codex",status:"idle"};
  const paths=[],kv={"workspace.reviewLinks":{a:{tab:"split",ref,path:"completed"}}};
  let chat=true;
  const local={...ui,shared:k=>kv[k],panes:()=>[linked,neighbor],spaces:()=>[{active:true,tabs:[{id:"split",active:true}]}],
    theme:()=>({}),standalone:()=>false,observeTab:()=>({chat,available:true}),image:widget,show:(...args)=>paths.push(args)};
  const locks=[];
  local.svg=path=>{if(path==="mods/workspace-plus/lock.svg")locks.push(path);return widget();};
  kv["workspace.sandboxes"]={a:{app:"claude-code",ready:true}};
  local.header=new Function(...Object.keys(local),load("split")+";return header")(...Object.values(local));
  const View=new Function(...Object.keys(local),load("main").replace("default class","class")+";return Desk")(...Object.values(local));
  for(const p of [neighbor,linked]){
    Object.assign(new View(),{header:{owner_tab:p.tab,owner_pane:p.pane,terminal:p.terminal}}).content({});
  }
  assert.equal(locks.length,1);
  delete kv["workspace.sandboxes"];
  local.header({owner_tab:"split",owner_pane:"left",terminal:"a"},{},{});
  assert.equal(locks.length,1);
  assert(!clicks.has("open-review-right"));
  clicks.get("open-review-left")({},{stop_propagation(){}});
  new View().toolbar({},{});
  assert(!clicks.has("tool-open-review"));
  chat=false;
  new View().toolbar({},{});
  clicks.get("tool-open-review")();
  assert.deepEqual(paths,[["detail","completed"],["detail","completed"]]);
}
new Desk().reviewRows({},[{...early,title:"fix(core): handle missing values",active:false}],[],widget);
clicks.get("review-0")();
clicks.get("review-0-chat")();
const Panel=new Function(...Object.keys(ui),"const uiFont=null;"+panel+";return ReviewPanel")(...Object.values(ui));
const rendered=Object.create(Panel.prototype);
rendered.token=JSON.stringify(state["workspace.reviewPanel"]={run:"linked"});
rendered.row=early;
rendered.render({});
const desk=new Desk();
const hideRow={...early,active:false};
desk.reviewRows({},[hideRow],[],widget);
clicks.get("review-0-hide")({}, {stop_propagation(){},notify(){}});
desk.reviewRows({},[hideRow],[],widget);
assert.equal(desk.visibleReviews.length,0);
desk.reviewRows({},[{...hideRow,run:"next"}],[],widget);
assert.equal(desk.visibleReviews.length,1);
state["workspace.hiddenReviews"]={};
assert.equal(clicks.has("rp-reference"),false);
clicks.get("rp-chat")();
assert.deepEqual(openedPages,[["detail","early/linked"]]);
assert.deepEqual(terminalClicks,["early/linked","early/linked"]);
clicks.get("rp-full")();
assert.deepEqual(openedPages.pop(),["detail","early/linked","Plan",undefined]);

const timelineIcons=[];
const modelIcon=new Function("image","svg","theme",load("editor")+";return modelIcon")(path=>{timelineIcons.push(path);return widget();},widget,()=>({}));
const fullApi={...ui,modelIcon,theme:()=>({}),svg:widget,elapsed:()=>"2m",dayMonth:()=>"01/01",
  TextView:{markdown:widget,html:widget}};
const {reviewData,reviewList,stageGroups,decisionChoices,Full}=new Function(...Object.keys(fullApi),
  dialog+";return {reviewData,reviewList,stageGroups,decisionChoices,Full:Dialog}")(...Object.values(fullApi));
const fixture=reviewData({...early,stage:"Design judge ended",active:false,title:"Example",round:"1-test",
  documents:{"plan.md":"**Options:**\n1. **First** Check this.","design-comment.md":"Verdict: COMMENT"},
  steps:[{name:"Plan",state:"done",cost:1},{name:"Design judge",state:"done",cost:2}]});
assert.equal(fixture.recordedUSD.amount,3);
{
  const clock=new Function(dialog+";return startClock")();
  const when=new Date(2026,9,5,13,14,15);
  const started=when.toISOString().slice(11,19);
  assert.equal(clock({started},when.getTime()),"13:14:15");
  assert.equal(clock({saved:when.getTime()/1000+9,elapsed_ms:9000}),"≈13:14:15");
  assert.equal(clock({started,state:"cached"}),"");
}
{
  const {displayedColumns,activity,sessionDetails}=new Function("elapsed",dialog+
    ";return {displayedColumns,activity,sessionDetails}")(elapsed);
  const reused={state:"cached",cost:8,output_tokens:7,elapsed_ms:42};
  assert.deepEqual(displayedColumns([reused,{state:"running"}],false),[]);
  assert.deepEqual(displayedColumns([reused,{input_tokens:0,cost:0}],false).map(c=>c[0]),["input_tokens","cost"]);
  assert.deepEqual(activity(["start","running","start","running"].map((event,i)=>({event,at:"12:0"+i}))),
    ["Started 12:00","Retried 12:02","Last heartbeat 12:03"]);
  assert.deepEqual(sessionDetails({session:"Unknown",workers:"unavailable"}),[]);
  assert.deepEqual(sessionDetails({session:"Active",workers:0}),["Session · Active","Workers · 0"]);
}
assert.deepEqual(stageGroups(fixture).map(([key])=>key),["Plan","Design"]);
const sheet=Object.assign(Object.create(Full.prototype),{p:{},path:"early/linked",page:"Plan",data:fixture});
clicks.clear();
sheet.detail();
assert.ok(copy.includes("Design review draft · COMMENT"));
assert.ok(!clicks.has("node-2")&&!clicks.has("section-Findings")&&!clicks.has("section-Bounds"));
clicks.get("node-0")({},cx);
assert.equal(sheet.page,"Workflow");
assert.equal(sheet.selected,"Plan");
clicks.get("node-1")({},cx);
assert.equal(sheet.file,"design-comment.md");
assert.equal(sheet.body,"Verdict: COMMENT");
for(const [i,page] of ["Plan","Workflow","Artifacts"].entries()){
  const key=String(i+1);
  sheet.p.screen="detail";
  sheet.key({key,modifiers:{}},{...cx,stop_propagation(){}});
  assert.equal(sheet.page,page);
  sheet.detail();
}
assert.equal(sheet.page,"Artifacts");
const all=reviewList({list:[{id:ref,path:row.path,updated:1}]},[row,early],"",0);
assert.equal(all.length,2);
assert.equal(all[0].path,"early/linked");
assert.equal(reviewList({list:[]},[early],"#283",7,5000).length,1);
assert.deepEqual(reviewList({list:[]},[early],"unrelated",0),[]);
assert.deepEqual(reviewList({list:[]},[early],"",7,9*86400000),[]);
// Review clicks go straight to the original CLI. A post still needs a composer.
{
  const events=[],closed=[],options={kind:"external",id:"original",key:"projects/sample",folder:"/home/example/Projects/agent-workspace"};
  const localChat={...fullApi,home:()=>"/home/example",closeOverlay:id=>closed.push(id),standalone:()=>false,
    spaces:()=>[space],terminals:()=>[{address:"t1",state:"live",pid:42},{address:"t2",state:"done",pid:6}],
    panes:()=>[{tab:"review",terminal:"t1",pane:"p1"},{tab:"review",zoomed:true,pane:"p2"}],
    exec:async(file,args)=>{
      events.push(args);
      if(args[0]==="do")return {code:0,stdout:JSON.stringify({tab:"new-tab"})};
      if(args[0]==="chat")return {code:0,stdout:JSON.stringify(options)};
      if(args[0]==="desktop")return {code:0,stdout:JSON.stringify({opened:true})};
      return {code:0,stdout:JSON.stringify({documents:{"design-comment.md":"Text"}})};
    }};
  const {openReviewTerminal:open,Dialog:ChatDialog}=new Function(...Object.keys(localChat),dialog+
    ";return {openReviewTerminal,Dialog}")(...Object.values(localChat));
  const review=Object.assign(Object.create(ChatDialog.prototype),{p:{screen:"detail",overlay:"review",historyOverlay:"history"},
    path:"early/linked",data:{roundKey:"projects/sample",name:"owner/repo#7"}});
  const go=post=>open(review,review.path,review.data,cx,post);
  const before=calls.length;
  review.chatButton();
  clicks.get("review-chat")({},cx);
  go();
  await task;
  assert.deepEqual(events,[["chat","early/linked","t1:42"]]);
  assert.equal(calls.length,before);
  assert.deepEqual(closed,[]);
  assert.match(review.chatError.message,/outside Herdr/);
  assert.equal(review.chatPending,null);
  options.kind="context";
  go();await task;
  assert.match(review.chatError.message,/identify/);
  assert.equal(calls.length,before);
  Object.assign(options,{kind:"focus",terminal:"t1"});
  state["layout"]="agent-workspace-plus";
  state["workspace.tabViews"]={review:"chat",other:"chat"};
  go();await task;
  assert.equal(review.chatError,null);
  assert.deepEqual(calls.slice(before),[["pane.zoom",{pane:"p2"}],["pane.focus",{pane:"p1"}]]);
  assert.deepEqual(closed.splice(0),["review","history"]);
  assert.deepEqual(state["workspace.tabViews"],{review:"main",other:"chat"});
  assert.deepEqual(state["workspace.reviewReturn.review.t1"],{path:"early/linked",ref:"owner/repo#7"});
  assert.equal(state["workspace.focusChat"],undefined);
  assert.equal(state["workspace.preparePost"],undefined);
  options.terminal="t9";
  go();await task;
  assert.deepEqual(events.at(-1),["do","terminal.keep",JSON.stringify({terminal:"t9",place:"tab"})]);
  assert.equal(state["workspace.tabViews"]["new-tab"],"main");
  delete options.terminal;
  options.kind="resume";
  closed.length=0;
  review.chatButton();
  clicks.get("review-chat")({modifiers:{shift:true}},cx);
  await task;
  assert.deepEqual(events.at(-1),["desktop",review.path,options.id]);
  assert.equal(review.chatError,null);
  assert.deepEqual(closed,[]);
  for(const same of [true,false]){
    state["workspace.tabViews"]["new-tab"]="chat";
    space.active=same;
    space.folder="/home/example/Projects/agent-workspace";
    options.folder=space.folder+(same?"":"/linked");
    go();go();await task;
    const [command,action,spec]=events.at(-1);
    assert.equal(command,"do");
    assert.equal(action,same?"tab.new":"space.new");
    const config=JSON.parse(spec);
    assert.equal(config.folder,options.folder);
    assert.deepEqual(config.argv,[...(same?[]:["/usr/bin/env","WS_ROOT="+options.folder]),
      "/home/example/.config/herdr-app/mods/workspace-plus/bin/ws-session","start","--id-env","HC_TERMINAL_ID",
      "claude","review-chat",options.key,"original"]);
    assert.deepEqual(state["workspace.tabViews"],{review:"main",other:"chat","new-tab":"main"});
  }
  delete space.active;delete space.folder;
  assert.equal(events.filter(e=>e[0]==="do").length,3);
  Object.assign(options,{kind:"focus",terminal:"t1"});
  go({file:"design-comment.md",body:"Changed",ai:true});
  await task;
  assert.equal(state["workspace.preparePost"],undefined);
  assert.match(review.chatError.message,/Draft changed/);
  go({file:"design-comment.md",body:"Text",ai:true});
  await task;
  assert.equal(state["workspace.tabViews"].review,"chat");
  assert.equal(state["workspace.preparePost"].id,"original");
  assert.equal(state["workspace.preparePost"].ai,true);
  delete state["workspace.preparePost"];delete state["workspace.focusChat"];
  delete state["workspace.tabViews"];delete state.layout;
}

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
assert.equal(match.role,"Judge");
assert.equal(match.source,"Follow-up");
const reflected=judgeInfo({...batch,wave:"reflect"},{});
assert.equal(reflected.role,"Judge");
assert.equal(reflected.source,"Reflect");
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
const {progressCall,progressResult,usageStream,usageResult}=await import("../adapters/judge-progress.mjs");
{
  const events=[],log=line=>events.push(line);
  const args=["-p","--output-format","json"];
  assert.equal(usageStream("codex",args,"job",log),undefined);
  const read=usageStream("claude",args,"job",log);
  assert.deepEqual(args,["-p","--output-format","stream-json","--verbose"]);
  const message=(id,n)=>JSON.stringify({type:"assistant",message:{id,content:"private",usage:{
    input_tokens:2,cache_creation_input_tokens:4,cache_read_input_tokens:12,output_tokens:n,other:1}}})+"\n";
  const first=message("private-id",4);
  assert.equal(read("partial\n"+first.slice(0,11)),"");
  read(first.slice(11)+first+message("private-id",6)+message("second",5));
  assert.equal(events.length,3);
  assert.deepEqual(JSON.parse(events.at(-1).slice(15)),{label:"job",input_tokens:4,
    cache_creation_input_tokens:8,cache_read_input_tokens:24,output_tokens:11});
  const result=JSON.stringify({type:"result",usage:{output_tokens:18},result:"private ✓"});
  assert.equal(read(result),"");
  assert.equal(read("\n"),result);
  usageResult("job","claude",JSON.parse(result).usage,log);
  assert.deepEqual(JSON.parse(events.at(-1).slice(15)),{label:"job",output_tokens:18});
  usageResult("job","codex",{input_tokens:200,cached_input_tokens:90},log);
  assert.deepEqual(JSON.parse(events.at(-1).slice(15)),{label:"job",input_tokens:110,cache_read_input_tokens:90});
  assert.ok(!events.join("").includes("private"));
}
const {mkdtempSync,writeFileSync,rmSync}=await import("node:fs");
const {tmpdir}=await import("node:os");
const scratch=mkdtempSync(tmpdir()+"/judge-check-");
try{
  const job={...jobs[0],state:"running"}, log=[];
  const opts={label:job.label,judgeBatch:{name:"judge-g1",cs:[1,2,3,4,5,6].map(index=>({index,file:"src/first.ts",line:index*10,summary:"Private claim "+index}))}};
  const say=line=>log.push("10:00:00 "+line);
  function snapshot(state="running"){
    const row={...job,state};
    judgeCounts([row],null,log.join("\n"),[...opts.judgeBatch.cs,{...opts.judgeBatch.cs[5],summary:"Different claim"}]);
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
    assert.equal(snapshot().subject,"Private claim 6");
    assert.ok(!log.join("").includes("Private claim"));
    assert.equal(snapshot().claims.length,6);
    assert.equal(snapshot("stopped").current,null);
    writeFileSync(file,JSON.stringify({done:[2],current:7}));
  },"Instructions",scratch,opts,say);
  assert.equal(snapshot().count,"0/6");
  await run;
  assert.equal(snapshot().count,"2/6");
  say("start "+job.label+" on example");
  assert.equal(snapshot().current,null);
  assert.equal(snapshot().count,"—/6");
  assert.equal(snapshot().claims.length,0);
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
assert.deepEqual(stageGroups(r).map(([title])=>title),["Find","Reflect","Judge"]);
view.openStage("Draft",{...r,stages:[{kind:"draft",label:"writing"}]},cx);
assert.equal(view.page,"Workflow");
assert.equal(view.selected,"writing");
view.openStage("Draft",{...r,files:["draft-one.md","draft-two.md"]},cx);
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
const {blocks,codeHtml,draftFile,draftParts}=new Function(dialog+";return {blocks,codeHtml,draftFile,draftParts}")();
assert.equal(draftFile("design-comment.md"),true);
assert.equal(draftFile("report.md"),false);
assert.equal(draftFile("../comment.md"),false);
assert.equal(codeHtml("<a>\n  x"),"&lt;a&gt;<br>&nbsp;&nbsp;x");
const example=blocks("**Problem:** Example\n\n<details><summary>Steps</summary>\n~~~go\n  x\n~~~\n</details>");
assert.equal(example[0].title,"Problem:");
assert.equal(example[2].summary,"Steps");
assert.equal(blocks(example[2].body)[0].code,"  x");
{
  const modelMenu=new Function(load("editor")+";return modelMenu")();
  const old={harness:"claude",model:"claude-opus-5-9",lead:true};
  const cfg={models:{main:{...old,supersededBy:"next"},max:{...old,effort:"max"},
    next:{...old,model:"claude-opus-5-10"},nextMax:{...old,model:"claude-opus-5-10",effort:"max"},
    light:{...old,model:"claude-sonnet-5-9"}}};
  const menu=modelMenu(cfg);
  for(const role of ["orchestrator","review_finder","review_verifier","plan","build"]){
    assert.deepEqual(menu.models(role).map(([key])=>key),["next","light"]);
  }
  assert.equal(menu.canonical("main"),"main");
  assert.equal(menu.canonical("max"),"main");
  delete cfg.models.next;
  delete cfg.models.nextMax;
  assert.deepEqual(modelMenu(cfg).models("plan").map(([key])=>key),["main","light"]);
}
const ReviewEditor=new Function("InputState",load("editor")+";return ReviewEditor")({new:()=>({on(){}})});
const testCfg={defaults:{},models:{one:{lead:true,model:"example",harness:"claude"}},efforts:{},
  plans:{"":{},small:{orchestrator:{key:"one"}}}};
const formCx={...cx,timer:{after:(_,fn)=>fn(formCx)}};
const editor=new ReviewEditor(formCx,async cmd=>cmd==="config"?testCfg:{args:[]},true);
await task;
assert.equal(editor.page,"Advanced");
assert.equal(editor.validated(false),null);
assert.match(editor.problem,/lead/);
editor.run.effort="medium";
editor.profile("small",formCx);
await task;
assert.deepEqual(editor.validated(false),{profile:"small"});
editor.run.stages={review_finder:{key:"one"}};
editor.profile("small",formCx);
assert.equal(editor.run.stages.review_finder.key,"one");
editor.set("head","a".repeat(40),formCx);
await task;
assert.equal(editor.validated(true),null);
assert.ok(editor.validated(false));
const startCalls=[];
const startApi={...ui,home:()=>"/home/example",closeOverlay:()=>{},standalone:()=>false,
  openProgress:()=>{},followReview:()=>{},run:(...args)=>startCalls.push(args)};
const StartReview=new Function(...Object.keys(startApi),dialog+";return Dialog")(...Object.values(startApi));
const testReview=Object.assign(Object.create(StartReview.prototype),{query:ref,p:{},editor});
testReview.start("plan",ref,false);
assert.equal(startCalls[0][0],"space.new");
assert.equal(startCalls[0][1].argv.at(-3),"plan");
// An own-PR Start passes the exact saved settings to the native terminal once.
{
  const head="a".repeat(40),options={profile:"custom",estimate:"12"};
  const launched=[],closed=[],queued=[];
  const router={...startApi,closeOverlay:id=>closed.push(id),exec:async(file,args)=>{
    if(args[0]==="enqueue"){
      queued.push(args);
      return {code:0,stdout:JSON.stringify({route:"fix",head})};
    }
    assert.equal(args[0],"do");
    launched.push(JSON.parse(args[2]));
    return {code:0,stdout:JSON.stringify({tab:"fix-tab"})};
  }};
  const Form=new Function(...Object.keys(router),dialog+";return Dialog")(...Object.values(router));
  const build=()=>Object.assign(Object.create(Form.prototype),{
    query:ref,p:{overlay:"new",historyOverlay:"history",job:{state:"failed",reason:"own",own:true,target:ref}},
    editor:{cfg:{prefill:true},validated:()=>options}
  });
  const form=build();
  form.start("review",ref,false,cx);
  form.start("review",ref,false,cx);
  await task;
  assert.equal(queued.length,1);
  assert.equal(launched.length,1);
  assert.deepEqual(launched[0].argv.slice(-4,-1),["claude","fix",ref]);
  assert.deepEqual(JSON.parse(launched[0].argv.at(-1)),{...options,head});
  assert.deepEqual(closed,["new","history"]);
  const plan=build();
  plan.start("plan",ref,false,cx);
  await task;
  assert.equal(queued[1][1],"prefill");
  assert.equal(launched.length,1);
  assert.ok(plan.error && !plan.started);
}
// Both single-PR choices leave the active chat alone. A saved plan pins its revision.
{
  const options={profile:"opus",head:"a".repeat(40),scope:"full"};
  const sent=[];
  const build=()=>Object.assign(Object.create(StartReview.prototype),{
    query:ref,p:{},editor:{cfg:{prefill:true},validated:()=>options},
    enqueue:(...args)=>sent.push(args.slice(0,3))
  });
  build().start("plan",ref,false,formCx);
  const saved=build();
  saved.p.job={state:"ready",target:ref,plan:{head:options.head}};
  saved.start("review",ref,false,formCx);
  saved.start("plan",ref,false,formCx);
  saved.p.job.plan.head="f".repeat(40);
  saved.start("review",ref,false,formCx);
  assert.deepEqual(sent,[["prefill",ref,options],["review",ref,options]]);
  assert.equal(startCalls.length,1);
}
// A saved profile is reusable. Targets and checkout-specific inputs stay in the open review.
let profileRecord;
const con={...formCx,spawn:fn=>{task=fn(con);}};
const inputMock={new:()=>({on(){},value(){return "Full check";}})};
const Editor=new Function("InputState",load("editor")+";return ReviewEditor")(inputMock);
const cfg={...testCfg,defaults:{profile:"small"},savedProfiles:{}};
const setup=new Editor(con,async (cmd,raw)=>{
  if(cmd==="config")return cfg;
  if(cmd==="save-profile")profileRecord=JSON.parse(raw);
  return {args:[]};
},false);
await task;
setup.set("scope","full",con);
setup.set("estimate","20",con);
setup.set("head","b".repeat(40),con);
await task;
setup.naming=true;
assert.equal(setup.validated(false),null);
setup.createProfile(con);
await task;
assert.deepEqual(profileRecord,{name:"Full check",options:{profile:"small",scope:"full",estimate:"20"}});
assert.deepEqual(setup.saved,{profile:"small"});
setup.set("scope","lean",con);
setup.profile("saved:Full check",con);
await task;
assert.equal(setup.validated(false).scope,"full");
assert.equal(setup.validated(false).head,"b".repeat(40));
setup.tab="defaults";
setup.profile("saved:Full check",con);
await task;
setup.save(con);
await task;
assert.deepEqual(setup.saved,profileRecord.options);
assert.equal(setup.run.head,"b".repeat(40));
setup.set("scope","lean",con);
assert.equal(setup.profiles["Full check"].scope,"full");
const modelIcons=new Function("image","svg","theme",load("editor")+";return modelIcon")(s=>s,
  s=>({text_color:()=>s}),()=>({}));
assert.match(modelIcons("mistral-large"),/mistral-color/);
assert.match(modelIcons("zai-glm"),/zai/);
assert.match(modelIcons("deepseek-v4"),/deepseek/);
assert.equal(modelIcons("example"),null);
const postDraft=new Function("shared","setShared","sessionOf","machineOf","cx",
  chat.slice(chat.indexOf('      const draft=shared("workspace.preparePost")'),chat.indexOf('      const request=shared("workspace.focusChat")')));
const form={t:{kind:"claude"},sessionResolved:true,chatVisible:()=>true,terminalId:"t1",input:{focus(){},value:()=>"",set_value:s=>{form.value=s;}}};
for(const ai of [true,false]){
  state["workspace.preparePost"]={id:"s",address:"t1",file:"design-comment.md",key:"projects/example/reviews/1-task/1-abcdef0",ai,until:Date.now()+5000};
  form.value=null;
  postDraft.call(form,api.shared,api.setShared,()=>"wrong",()=>null,cx);
  assert.equal(form.value,null);
  postDraft.call(form,api.shared,api.setShared,()=>"s",()=>null,cx);
  assert.equal(form.value,"/ws:post "+(ai?"ai ":"")+"projects/example/reviews/1-task/1-abcdef0/design-comment.md");
  assert.equal(state["workspace.preparePost"],null);
}
assert.deepEqual(reviewList({list:[]},[{...early,title:"round 28"}],"#28",0),[]);
const draftTable=new Function(dialog+";return draftTable")();
assert.deepEqual(draftTable("| Stage | Count |\n| --- | --- |\n| Draft | [3](data) |"),[["Stage","Count"],["Draft","[3](data)"]]);
assert.equal(draftTable("| Stage | Count |\n| --- | ---: |\n| Draft | 2 |"),null);
assert.equal(draftTable("| A | B |\n| --- | --- |\n| escaped \\| pipe | 2 |"),null);
assert.equal(draftParts("# Unstructured draft"),null);
const header="# Review: [#1](link)\nEvent: COMMENT\nVerdict: COMMENT. Check this.\nModel: example\nCommit: abc\n";
assert.deepEqual(draftParts(header+"\n## Body\n\nText"),{verdict:"**COMMENT** Check this.",body:"Text"});
const postedReview=header.replace("Event:","Posted: https://example.org/1\nEvent:")+"Round: 2. Private notes.\n\n### Finders and judges\n\n## Body\n\nAction\n\n## SKIP test.py:123 [gh](url)\nNotes";
assert.equal(draftParts(postedReview,true).body,"Action");
assert.ok(draftParts(postedReview).body.includes("Private notes."));
assert.match(draftParts(header+"Overview: [summary](link)\nRound: 3").body,/\[summary\]\(link\)/);
{
  const summary="A student opens one document.\nThe link now expires.";
  const source="PR: [owner/repo#283](link)\n\n## TL;DR\n\n"+summary+"\n\n## More\nDetails.";
  const target={repo:"owner/repo",number:283};
  const read=[],markdown=[];
  const renderApi={...fullApi,home:()=>"/home/test",
    TextView:{markdown:(key,body)=>{markdown.push(body);return widget();}},
    exec:async(_,args)=>{
      read.push(args);
      const [path,file]=args;
      if(path==="early")return {stdout:JSON.stringify({next:"first"})};
      if(!file)return {stdout:JSON.stringify({...fixture,target,documents:null,files:["../overview.md","comment.md"]})};
      if(path==="missing"&&file==="../overview.md")return {code:1};
      return {stdout:JSON.stringify(file==="comment.md"?header+"\n## Body\n\nText":source)};
    }};
  const {prSummary,Dialog}=new Function(...Object.keys(renderApi),dialog+
    ";return {prSummary,Dialog}")(...Object.values(renderApi));
  const intro=summary.replace("\n"," ");
  assert.equal(prSummary(source.replace(/\n/g,"\r\n"),{target}),intro);
  assert.equal(prSummary(source.replace("TL;DR","TLDR"),{target}),intro);
  assert.equal(prSummary(source,{target:{...target,number:99}}),"");
  assert.equal(prSummary(source,{target,title:intro}),"");
  for(const text of ["no summary","## Summary\n\n## More\nText","## Summary\n\n- a list",
     "## Summary\n\nPick option 1.","## Summary\n\n"+"x".repeat(501)])assert.equal(prSummary(text,{}),"");
  const view=Object.assign(Object.create(Dialog.prototype),{path:"early",page:"Plan",p:{}});
  view.data=await view.loadReview();
  assert.equal(view.data.prSummary,intro);
  assert.equal(view.preview.file,"comment.md");
  assert.equal((await view.loadReview()).prSummary,intro);
  assert.equal(read.filter(args=>args.length===2).length,2);
  view.detail();
  assert.equal(markdown.filter(x=>x===intro).length,1);
  assert.ok(markdown.indexOf(intro)<markdown.indexOf("Check this."));
  view.path="missing";
  assert.equal((await view.loadReview()).prSummary,undefined);
  assert.equal(view.preview.path,"missing");
  view.path="early";
  assert.equal((await view.loadReview()).prSummary,intro);
}
assert.ok(clicks.has("section-Plan"));
clicks.clear();
sheet.data={...fixture,documents:null,findings:[{index:0,title:"Example",judges:[],state:"CONFIRMED"}]};
sheet.page="Findings";
sheet.item=0;
sheet.detail();
assert.ok(clicks.has("node-1"));
clicks.get("section-Findings")({},cx);
assert.equal(sheet.item,null);
sheet.data={...sheet.data,stages:[{kind:"judge",wave:"reflect",state:"done",name:"main.ts:2",label:"judge:main.ts:2"}]};
sheet.select("Plan",cx);
copy.length=0;
sheet.detail();
assert.ok(copy.includes("Overview")&&copy.includes("1")&&!copy.includes("1  Plan"));
sheet.data.setup={tables:[{columns:["Stage","Model"],rows:[["Finder","sample-model"]]}]};
copy.length=0;sheet.detail();
assert.ok(!copy.includes("Planned assignments"));
clicks.get("setup")({},cx);
copy.length=0;sheet.detail();
assert.ok(copy.includes("Planned assignments")&&copy.includes("sample-model"));
clicks.get("table-0")({},cx);
copy.length=0;sheet.detail();
assert.ok(!copy.includes("sample-model"));
sheet.select("Plan",cx);sheet.detail();
clicks.get("verdict-CONFIRMED")({},cx);
assert.equal(sheet.state,"CONFIRMED");
assert.equal(sheet.page,"Findings");
clicks.get("node-0")({},cx);
copy.length=0;
sheet.detail();
assert.ok(copy.includes("Found during")&&copy.includes("Reflect")&&!copy.includes("Reflection"));
sheet.wide=true;
sheet.select("Bounds",cx);
sheet.data.bounds=[{file:"src/file.js",line:1,guards:"Rule",reports:[{finder:1,settled_by:"Recorded proof"}]}];
copy.length=0;sheet.detail();
assert.ok(copy.includes("Recorded proof"));
clicks.get("bound-0")({},cx);copy.length=0;sheet.detail();
assert.ok(!copy.includes("Recorded proof"));
sheet.select("Workflow",cx);
sheet.data.bounds.push({file:"src/todo.js",line:3,guards:"Needs evidence",reports:[{finder:2}]});
sheet.select("Plan",cx);copy.length=0;sheet.detail();
assert.ok(copy.includes("1 bound needs evidence · 2 total"));
{
  const before=sheet.data;
  sheet.data={...before,status:"finished",fix:{verdict:"APPROVE",reason:"No changes needed.",checks:"Two tests passed. Lint was not run."},
    config:{...before.config,settings:[{key:"scope",value:"lean"}]},
    files:["claims.md"],findings:[{index:1,title:"First check",state:"REFUTED",band:"Warning"},
      {index:2,title:"Second check",state:"REFUTED",band:"",judges:[{state:"REFUTED",details:"The outputs matched. Other details."}]}]};
  copy.length=0;sheet.detail();
  for(const s of ["Local verdict · APPROVE","No changes needed.","Lint was not run.","Warning × 1 · Unrated × 1","The outputs matched."])assert.ok(copy.includes(s),s);
  clicks.get("result-2")({},cx);assert.equal(sheet.page,"Findings");assert.equal(sheet.item,2);
  sheet.data={...before,status:"finished",round:"9-abcdef012",launchModel:"claude-opus-5-5",
    config:{...before.config,settings:[{key:"second",value:"mistral-5-0-flash"}]},
    fix:{verdict:"COMMENT",reason:"No blocker.",applied:{"2":["abcdef012"]}},
    stages:[{kind:"find",state:"done",label:"Finder",model:"mistral-5-0-flash",events:[]}],
    findings:[{index:2,title:"Bounded retry",state:"CONFIRMED",band:"Suggestion",file:"src/a.py",line:2}]};
  sheet.select("Plan",cx);copy.length=0;sheet.detail();
  for(const s of ["Fix","Applied","Opus 5.5","Mistral Flash 5.0","Bounded retry","a.py:2"])assert.ok(copy.includes(s),s);
  assert.equal(copy.filter(s=>s==="Opus 5.5").length,1);
  assert.equal(copy.filter(s=>s==="Mistral Flash 5.0").length,1);
  delete sheet.data.launchModel;delete sheet.data.fix;
  copy.length=0;sheet.detail();
  assert.ok(copy.includes("Review")&&copy.includes("Agents")&&!copy.includes("Launched by"));
  clicks.get("verify-2")({},cx);assert.equal(sheet.item,2);
  sheet.data=before;sheet.select("Plan",cx);sheet.detail();
}
clicks.get("coverage")({},cx);
assert.equal(sheet.page,"Bounds");
copy.length=0;sheet.detail();
assert.ok(copy.includes("Needs evidence")&&!copy.includes("file.js:1"));
assert.ok(sheet.onlyGaps);
clicks.get("all-bounds")({},cx);
assert.equal(sheet.onlyGaps,false);
{
  const data={items:[
    {state:"Partial",rule:"Retries are bounded",why:"Only one case ran",next:"Measure retries",files:["queue.py","queue.py","lib/backoff.py"],refs:[["queue.py",3]]},
    {state:"Test cited",rule:"Jobs are ordered",refs:[["queue.py",10]]}],
    files:[{kind:"code",path:"queue.py",added:4,ids:[0,1],functions:[
      {name:"submit",line:1,end:5,added:1,ids:[0]},
      {name:"poll",line:6,end:8,added:2},
      {name:"take",line:9,end:14,added:1,ids:[1]}]}],
    tasks:[{unit:"Check other callers",open:true}],catalog:[],tests:[]};
  const index=new Function(dialog+";return coverageStats")()(data);
  assert.equal(index.gaps,2);
  assert.equal(index.tasks,1);
  assert.equal(index.missing,1);
  assert.equal(index.changed.length,3);
  sheet.data.coverage=data;
  const render=()=>{copy.length=0;sheet.detail();};
  sheet.select("Plan",cx);render();
  assert.ok(copy.includes("2 open checks · 1 open task"));
  clicks.get("coverage")({},cx);render();
  assert.ok(copy.includes("Retries are bounded")&&copy.includes("Jobs are ordered"));
  assert.ok(copy.includes("Also in")&&copy.includes("backoff.py")&&copy.includes("Test cited · run missing"));
  assert.ok(copy.includes("Why")&&copy.includes("To verify")&&clicks.has("path-rule-0-0"));
  clicks.get("coverage-Unmapped")({},cx);render();
  assert.ok(copy.includes("poll")&&!copy.includes("submit")&&!copy.includes("Why open"));
  clicks.get("coverage-All")({},cx);render();
  assert.ok(copy.includes("take")&&copy.includes("poll"));
  clicks.get("scope-project")({},cx);render();
  assert.ok(copy.includes("Check other callers"));
  sheet.widePanel=false;
  clicks.get("scope-0")({},cx);render();
  assert.ok(copy.includes("submit")&&copy.includes("Retries are bounded"));
  delete sheet.data.coverage;
}
sheet.select("Workflow",cx);
sheet.data.stages=[25,undefined,10400].map((n,i)=>({name:"task"+i,kind:"find",state:"done",label:"find:"+i,output_tokens:n}));
sheet.detail();
for(const expected of [["task2","task0","task1"],["task0","task2","task1"],["task0","task1","task2"]]){
  clicks.get("sort-output_tokens")({},cx);
  copy.length=0;sheet.detail();
  assert.deepEqual(copy.filter(x=>/^task\d$/.test(x)),expected);
  assert.ok(copy.includes("10.4k")&&!copy.includes("Tokens in"));
}
const linkedRound=(name,path)=>({name,path:"tree/t/projects/p/reviews/"+path,worktree:"t",time:5});
const group=reviewList({list:[]},[linkedRound("org/p#12","12-slug/1-aaa"),linkedRound("org-p-12","12-slug/2-bbb"),linkedRound("org-p-12","12-other/1-ccc")],"#12",0);
assert.deepEqual(group.map(r=>r.id),["org/p#12","org/p#12"]);
sheet.data={...fixture,status:"Needs decision",documents:{"plan.md":"**Problem:** Example.\n**Options:**\n1. **First** Check this.\n2. **Second** Keep it.\n**Your call:** which option? Context."}};
sheet.select("Plan",cx);
copy.length=0;sheet.detail();
assert.ok(copy.includes("Which option?")&&copy.includes("First")&&copy.includes("Second"));
assert.ok(copy.includes("Problem:"));
clicks.get("reason-"+sheet.path)({},cx);
copy.length=0;sheet.detail();
assert.ok(!copy.includes("Problem:"));
assert.equal(copy.filter(x=>x==="First").length,1);
// Choices must make sense before the reader sees any numbered references.
const plan=[
  "**Options:**","1. **Retry on failure (my pick).** Retry once.","  - **Test:** Simulate a timeout.",
  "2. **Stop immediately.** Return the error.","3. **Ask first.** Pause.",
  "**Your call:** should we raise option 1 with the author, or accept option 2 and continue the review? Your standing note is to stop early, which favors option 2."
].join("\n");
const parsed=decisionChoices(plan);
assert.equal(parsed.options[0].notes,"- **Test:** Simulate a timeout.");
{
  // The proof and cost share one detail block. Their labels and bodies
  // stay paired even when the parent switches to a stacked layout.
  const notes="- **Tested:** Simulate a timeout.\n- **Cost:** A second request.";
  const markdown=[];
  const noteApi={...fullApi,TextView:{markdown:(key,value)=>{markdown.push(value);return widget();}}};
  const optionNotes=new Function(...Object.keys(noteApi),dialog+";return optionNotes")(...Object.values(noteApi));
  for(const wide of [true,false]){
    copy.length=markdown.length=0;
    optionNotes({wide},"choice",notes,{});
    assert.deepEqual(copy,["Tested","Cost"]);
    assert.deepEqual(markdown,["Simulate a timeout.","A second request."]);
  }
}
assert.equal(parsed.options[1].effect,"Return the error.");
assert.ok(parsed.options[0].pick);
assert.equal(parsed.options[1].preference,"stop early");
assert.equal(parsed.options[2].action,undefined);
assert.equal(decisionChoices(plan.replace("2. **Stop","1. **Stop")),null);
for(const other of ["accept option 1","accept option 9","reject option 2"]){
  const fallback=decisionChoices(plan.replace("accept option 2",other));
  assert.ok(fallback.question.includes(other)&&!fallback.options.some(o=>o.action));
}
function checkChoices(){
  copy.length=0;
  sheet.detail();
  for(const label of ["Retry on failure","Stop immediately","Ask first","Discuss with the author","Continue the review"]){
    assert.equal(copy.filter(x=>x===label).length,1,label);
  }
  assert.ok(!copy.some(x=>/option \d/i.test(x)));
}
sheet.data.documents["plan.md"]=plan;
sheet.closedDetails.clear();
checkChoices();
sheet.wide=false;
checkChoices();
sheet.wide=true;
const evidencePlan="**Concern:**\n- **Retry may repeat a write.** Check the sequence.\n\n"+plan+
  "\n\n**For the session:**\n- **Toolchain:** Local build.";
sheet.data.documents={"plan.md":evidencePlan,"design-comment.md":"Verdict: REQUEST CHANGES. Check retry safety."};
copy.length=0;sheet.detail();
assert.equal(copy.filter(x=>x==="Design review draft · REQUEST CHANGES").length,1);
assert.ok(copy.includes("Retry may repeat a write.")&&!copy.includes("Toolchain"));
assert.ok(copy.includes("Test")&&!copy.includes("Evidence and review settings"));
const question="Should we retry only reads?";
const comment=sheet.data.documents["design-comment.md"];
sheet.data.documents["design-comment.md"]=comment+"\n\n## Body\n\nA retry can repeat a write. "+question+"\n\n- More proof.";
copy.length=0;sheet.detail();
assert.equal(copy.filter(x=>x===question).length,1);
assert.ok(copy.indexOf(question)<copy.indexOf("Retry on failure"));
sheet.data.documents["design-comment.md"]=comment+"\n\n## Body\n\nA retry can repeat a write. Should we pick option 1?";
copy.length=0;sheet.detail();
assert.ok(copy.includes("Check retry safety.")&&!copy.some(x=>x.includes("option 1")));
sheet.data.documents["design-comment.md"]=comment;
clicks.get("choices-"+sheet.path+"-1")({},cx);
copy.length=0;sheet.detail();
assert.ok(!copy.includes("Test"));
sheet.select("Configuration",cx);
copy.length=0;sheet.detail();
assert.ok(copy.includes("Toolchain")&&!copy.includes("Retry may repeat a write."));
sheet.select("Plan",cx);
// Keep all four token measures separate and exclude reused jobs from the total.
const sampleUsage={input_tokens:0,output_tokens:2345,cache_read_input_tokens:410000,cache_creation_input_tokens:12533};
sheet.data={...fixture,documents:null,config:{...fixture.config,settings:[{key:"preset",value:"full"}]},
  stages:[{...sampleUsage,model:"claude-example",state:"done",kind:"find",label:"find-a",name:"First task"},
    {state:"done",kind:"find",label:"find-b",name:"Second task"},
    {...sampleUsage,state:"cached",kind:"find",label:"find-c",name:"Reused"}],
  findings:[{state:"CONFIRMED",index:1,band:"Note"},{state:"PLAUSIBLE",index:2,title:"Check retry"}]};
copy.length=0;sheet.detail();
for(const value of ["0","2.3k","410k","12.5k","Tokens · 1/2 jobs","Verify #2","Confirmed"])assert.ok(copy.includes(value),value);
assert.ok(copy.indexOf("Preset")>=0&&copy.indexOf("Preset")<copy.indexOf("Confirmed"));
assert.ok(copy.includes("Note × 1")&&!copy.includes("Findings by verdict"));
clicks.get("verify-2")({},cx);
assert.equal(sheet.item,2);
sheet.select("Workflow",cx);
copy.length=0;sheet.detail();
assert.ok(copy.includes("Cache read")&&copy.includes("Cache write"));
assert.ok(copy.includes("Total · 424,878 tokens")&&copy.includes("Partial"));
assert.ok(timelineIcons.includes("icons/claude.svg"));
{
  const original=sheet.data;
  sheet.data={...original,stages:[{kind:"find",label:"find-a",state:"running",started:"12:34:56"}]};
  copy.length=0;sheet.detail();
  assert.ok(copy.includes("No token counts reported yet"));
  Object.assign(sheet.data.stages[0],sampleUsage);
  copy.length=0;sheet.detail();
  assert.ok(copy.includes("Total · 424,878 tokens so far"));
  sheet.data={...original,findings:[1,2,3,null].map((difficulty,i)=>({difficulty,title:"Finding "+i,
    index:i+1,state:"CONFIRMED",band:"Nit"}))};
  sheet.select("Findings",cx);
  copy.length=0;sheet.detail();
  for(const label of ["Easy","Medium","Hard","Medium*"])assert.ok(copy.includes(label),label);
  sheet.data=original;
  sheet.select("Workflow",cx);
}
{
  const before=sheet.data;
  const label="find:bound-1:topic1+topic2@example";
  sheet.data={...before,stages:[{kind:"find",label,state:"running",topicTitle:"Message ordering",
    topicChecks:[{number:1,text:"Keep the original order."},{number:2,text:"Deliver each message once."}]}],
    config:{...before.config,finders:[{label,bundle:"bound-1",angles:["topic1","topic2"],owns:[],checks:[]}]}};
  for(const selected of [null,label]){
    sheet.selected=selected;
    copy.length=0;sheet.detail();
    for(const value of ["Message ordering","Keep the original order.","Deliver each message once."])
      assert.equal(copy.filter(t=>t===value).length,1,value);
    assert.ok(!copy.some(t=>/topic[12]|bound-1/.test(t)));
  }
  sheet.data=before;sheet.selected=null;
}
assert.ok(clicks.has("sort-cache_read_input_tokens")&&clicks.has("sort-cache_creation_input_tokens"));
sheet.select("Artifacts",cx);
sheet.data.files=["claims.md","comment_sample.md","report.md","report.md","other.md"];
copy.length=0;sheet.detail();
assert.deepEqual(copy.filter(k=>["Report","Review draft","claims.md","other.md"].includes(k)),["Report","Review draft","claims.md","other.md"]);
const openFile=sheet.readFile;
sheet.readFile=f=>opened=f;
clicks.get("comment_sample.md")({},cx);
assert.equal(opened,"comment_sample.md");
sheet.readFile=openFile;
const jobStatus=new Function(...Object.keys(fullApi),dialog+";return jobStatus")(...Object.values(fullApi));
const panelUI={...ui,modelName:new Function(dialog+";return modelName")(),jobStatus,decisionChoices,reviewData,stageGroups,taskName:()=>"",tokens:n=>String(n),workflow:widget,elapsed:()=>"2m",uiFont:null};
const Side=new Function(...Object.keys(panelUI),panel+";return ReviewPanel")(...Object.values(panelUI));
const side=Object.assign(Object.create(Side.prototype),{token:JSON.stringify(state["workspace.reviewPanel"]={run:"linked"}),row:{
  ...early,active:false,stage:"Needs decision",documents:{"plan.md":"**Your call:** which option? Context."},
  steps:[{name:"Plan",state:"done",tokens:{input_tokens:22,cache_read_input_tokens:300,output_tokens:700}}]}});
clicks.clear();copy.length=0;side.render({});
assert.ok(copy.includes("Which option?")&&copy.includes("1022 tokens"));
assert.equal(copy.filter(x=>x==="Plan").length,1);
side.row.steps.push({name:"Design judge",state:"done"});
copy.length=0;side.render({});
assert.deepEqual(copy.filter(x=>["Plan","Design"].includes(x)),["Plan","Design"]);
side.row.documents["plan.md"]=plan;
copy.length=0;side.render({});
assert.ok(copy.includes("Retry on failure")&&copy.includes("Continue the review"));
assert.ok(!copy.some(x=>/option \d/i.test(x)));
side.detail={...fixture,documents:null,status:"report",stages:[
  {kind:"find",label:"find-a",state:"done"},{kind:"find",label:"find-b",state:"done"},
  {kind:"reflect",label:"reflect",state:"done"},{kind:"draft",label:"draft",state:"done"}
]};
copy.length=0;side.render({});
assert.deepEqual(copy.filter(x=>["Find","Reflect","Draft"].includes(x)),["Find","Reflect","Draft"]);
assert.ok(!copy.includes("Done"));
side.detail.status="running";
side.detail.stages[1].state="running";
side.detail.stages[2].state="stopped";
side.detail.stages[3].state="died";
copy.length=0;side.render({});
assert.deepEqual(copy.filter(x=>["Running","Done","Stopped","Failed"].includes(x)),["Running","Stopped","Failed"]);
side.error="Offline";
copy.length=0;side.render({});
assert.ok(!copy.includes("Running")&&copy.includes("Unknown"));
const workflowGraph=new Function(...Object.keys(fullApi),dialog+";return workflow")(...Object.values(fullApi));
const sample={files:[],stages:["done","running","done","stopped"].map(state=>({state,kind:"find"}))};
{
  const stagePlan={tables:[{columns:["Stage"],rows:[["finder"],["reflector"],["verifier"],["drafter"]]}]};
  const active={...sample,status:"running",setup:stagePlan};
  let destination;
  copy.length=0;
  workflowGraph(active,()=>{},{select:page=>{destination=page;}});
  assert.equal(copy.filter(word=>word==="Planned").length,3);
  clicks.get("node-3")({},cx);
  assert.equal(destination,"Configuration");
  copy.length=0;
  workflowGraph({...active,status:"stopped"},()=>{},{});
  assert.ok(!copy.includes("Planned"));
}
copy.length=0;workflowGraph(sample,()=>{},{},true);
assert.deepEqual(copy,["Find"]);
copy.length=0;workflowGraph(fixture,()=>{},{},true);
assert.deepEqual(copy,["✓","Plan","✓","Design"]);
copy.length=0;workflowGraph(sample,()=>{},{error:"Offline"},true);
assert.deepEqual(copy,["Find"]);
side.detail=null;
side.error=null;
clicks.clear();side.render({});
assert.ok(!clicks.has("rp-findings")&&!clicks.has("rp-Bounds")&&clicks.has("rp-Configuration"));
const narrow={...ui,layout:()=>({id:"review-progress",hidden:false})};
const paths=[];
const routing={...narrow,standalone:()=>false,show:(...args)=>paths.push(args)};
const navigate=new Function(...Object.keys(routing),load("main").replace("default class","class")+";return action")(...Object.values(routing));
state["workspace.liveRound"]="other/review";
for(const key of ["timeline","findings","bounds","read"])navigate(key);
assert.deepEqual(paths,["Workflow","Findings","Bounds","Read"].map(page=>["detail","early/linked",page]));
const Sidebar=new Function(...Object.keys(narrow),load("main").replace("default class","class")+";return Desk")(...Object.values(narrow));
new Sidebar().reviewRows({},[{...early,active:false}],[],widget);
assert.ok(!clicks.has("review-0-chat")&&clicks.has("rp-chat"));
{
  const launches=[],requests=[],ranges=[];
  const target={path:"/review folder/head/a file.py",line:3,revision:"a".repeat(40)};
  let reply=target,job,released=0;
  const context={notify(){},spawn(fn){job=fn(context);}};
  const mocks={
    home:()=>"/home/test",theme:()=>({}),settings:()=>({}),
    exec:async (cmd,args)=>{
      if(cmd==="code")launches.push(args);
      else requests.push(args);
      return {code:0,stdout:JSON.stringify(reply)};
    },
    readTextFile:async path=>{assert.equal(path,target.path);return "zero\none\nhere\nlast";},
    EditorState:{new:opts=>{
      assert.ok(opts.readonly);
      return {set_selected_range:r=>ranges.push(r),release:()=>released++};
    }}
  };
  const {openLocation,openInCode,closeSource}=new Function(...Object.keys(mocks),
    dialog+";return {openLocation,openInCode,closeSource}")(...Object.values(mocks));
  const view={path:"early/run"},ref={file:"a file.py",line:3};
  openLocation(view,ref,context);
  await job;
  assert.deepEqual(ranges,[{start:9,end:13}]);
  assert.equal(launches.length,0);
  openInCode(view,view.source,context);
  openInCode(view,view.source,context);
  await job;
  assert.deepEqual(requests,Array(2).fill(["source",view.path,ref.file,"3"]));
  assert.deepEqual(launches,[["--goto",target.path+":3"]]);
  for(const changed of [{line:4},{path:"/different"},{revision:"b".repeat(40)}]){
    reply={...target,...changed};
    openInCode(view,view.source,context);
    await job;
    assert.match(view.source.error,/changed/);
  }
  reply=target;
  openInCode(view,view.source,context);
  closeSource(view);
  await job;
  assert.equal(released,1);
  assert.equal(launches.length,1);
  openLocation(view,ref,context);
  closeSource(view);
  await job;
  assert.equal(ranges.length,1);
}

// Folding inherited roles never rewrites a profile or an individual override.
{
  const controls=new Map(),labels=[];
  function element(){
    let id;
    const widget=new Proxy({}, {get:(_,key)=>(arg,fn)=>{
      if(key==="id")id=arg;
      if(key==="on_click"&&id)controls.set(id,arg);
      if(key==="when"&&arg)fn(widget);
      return widget;
    }});
    return widget;
  }
  const libs={div:element,v_flex:element,h_flex:element,svg:element,image:element,
    theme:()=>({}),Popover:{new:element},Textarea:{new:element}};
  const {ReviewEditor,assignment}=new Function(...Object.keys(libs),
    load("editor")+";return {ReviewEditor,assignment}")(...Object.values(libs));
  const profile={orchestrator:{key:"one",effort:"high"}};
  const cfg={...testCfg,plans:{"":{},sample:profile},lines:100,bundles:{standard:1},angles:{}};
  const form=Object.assign(Object.create(ReviewEditor.prototype),{
    cfg,run:{profile:"sample"},saved:{profile:"sample"},tab:"run",page:"Coverage",names:{},profiles:{}
  });
  const ui={button:element,line:element,muted:element,text:s=>{labels.push(s);return element();},
    fill:element,scroll:element,paragraph:element,mic:element};
  function render(){
    labels.length=0;controls.clear();
    form.render({query:""},null,false,true,ui);
  }
  render();
  assert.ok(controls.has("lead-stages")&&!labels.includes("Plan")&&!labels.includes("Draft"));
  controls.get("lead-stages")(null,cx);
  render();
  assert.ok(labels.includes("Plan")&&labels.includes("Draft"));
  controls.get("lead-stages")(null,cx);
  assert.deepEqual(form.run,form.saved);
  form.run.stages={review_planner:{key:"one",effort:"medium"}};
  render();
  assert.ok(!controls.has("lead-stages")&&labels.includes("Plan"));
  assert.equal(assignment(cfg,form.run,"review_planner").effort,"medium");
  assert.equal(assignment(cfg,form.run,"review_drafter").effort,"high");
  delete form.run.stages;
  profile.review_drafter={key:"one",effort:"high"};
  render();
  assert.ok(!controls.has("lead-stages")&&labels.includes("Draft"));

  // Add profiles and roles through the Skills response alone.
  cfg.native=true;
  cfg.prefill=true;
  cfg.stageParents={orchestrator:null,review_planner:"orchestrator",review_finder:null,
    review_reflector:"review_verifier",review_verifier:null,review_drafter:"orchestrator",review_new_stage:null};
  cfg.leadStages=["orchestrator","review_planner","review_drafter"];
  cfg.models={...cfg.models,other:{model:"test-model",harness:"vibe",levels:["low","high"],lead:true},
    worker:{model:"worker-only",harness:"custom",lead:false}};
  form.check=()=>{};
  render();
  assert.ok(controls.has("model-review_planner-other"));
  assert.ok(!controls.has("model-review_planner-worker")&&controls.has("model-review_new_stage-worker"));
  const click=id=>controls.get(id)(null,{...cx,stop_propagation(){}});
  click("profile-all:other");
  assert.deepEqual(Object.keys(form.run.stages),Object.keys(cfg.stageParents));
  assert.ok(Object.values(form.run.stages).every(s=>s.key==="other"));
  assert.deepEqual(form.run.finders,[]);
  assert.equal(form.run.judgeScope,"off");
  assert.equal(form.run.roles,"off");
  render();
  assert.ok(controls.has("lead-stages")&&!labels.includes("Plan")&&!labels.includes("Draft"));
  click("effort-orchestrator-low");
  assert.deepEqual(form.run.stages.review_planner,{key:"other",effort:"low"});
  assert.deepEqual(form.run.stages.review_drafter,form.run.stages.review_planner);
  click("profile-all:other");
  render();
  click("lead-stages");
  render();
  assert.ok(controls.has("effort-review_planner-low")&&!controls.has("effort-review_planner-xhigh"));
  click("effort-review_planner-low");
  assert.equal(form.run.stages.review_planner.effort,"low");
  assert.equal(form.run.stages.review_drafter.effort,undefined);
  const Changes=new Function(...Object.keys(libs),load("editor")+"\n"+load("changes")+";return Changes")(...Object.values(libs));
  const change=Object.assign(Object.create(Changes.prototype),{input:{value:()=>"Write tests"},path:"auto",
    action:"plan",panel:"default",expanded:{},useLead:false,review:"",stages:{},cfg:{models:cfg.models,actions:{plan:"Plan"},paths:{auto:"Auto"},
      stages:{plan:{label:"Lead",key:"one",children:{research:"Research"}},
        build:{label:"Build + Test",key:"one",children:{tests:"Tests"}},
        fix_review:{label:"Review",key:"one"},"fix_review.also.0":{label:"Review 2",key:"other",parent:"fix_review"}},panels:["default"]}});
  controls.clear();
  change.render(ui);
  click("model-plan-other");
  change.render(ui);
  click("effort-plan-low");
  assert.deepEqual(change.stages,{plan:{key:"other",effort:"low"}});
  const refresh=()=>{controls.clear();change.render(ui);};
  assert.ok(!controls.has("model-research-other"));
  click("group-plan");click("group-build");click("group-fix_review");refresh();
  assert.ok(!controls.has("model-fix_review-other"));
  click("model-research-other");click("model-tests-other");refresh();
  assert.equal(change.request("Task").stages.research.key,"other");
  click("model-research-");click("model-build-");refresh();
  assert.ok(change.useLead&&!change.stages.research);
  assert.equal(change.request("Task").stages.tests.key,"other");
  const sends=[];
  const context={notify(){},spawn:fn=>fn(this)};
  change.cfg.members={default:[{key:"other",effort:"high",family:"other"}]};
  change.planning="all";
  ui.start=async req=>sends.push(req);
  refresh();
  click("planning-lead");
  refresh();
  change.submit("plan",context);
  change.submit("start",context);
  assert.deepEqual(sends.map(r=>[r.action,r.planning]),[["plan","lead"]]);
  change.busy=false;
  click("planning-all");
  refresh();
  change.submit("start",context);
  assert.deepEqual([sends[1].action,sends[1].planning],["start","all"]);
  change.path="hotfix";refresh();
  assert.ok(!controls.has("group-build")&&!controls.has("group-fix_review"));
  assert.deepEqual(change.request("Task").stages,{plan:{key:"other",effort:"low"}});
}

{
  const plan={scope:"lean",width:"wide",cost:6,round:"projects/repo/reviews/283/1-aaaaaaaaa"};
  const job={state:"ready",target:ref,updated:8000,plan};
  const stats={list:[{id:ref,path:plan.round,updated:7000}]};
  const rows=reviewList(stats,[],"",0,9000,[job]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,"Ready to start");
  assert.equal(rows[0].job.plan.cost,6);
  assert.equal(reviewList({list:[]},[],"#28",0,9000,[job]).length,0);
  assert.equal(reviewList({list:[]},[],"",0,9000,[{...job,state:"planning"}])[0].active,true);
}
console.log("Review navigation, evidence, sorting, archive grouping, launch, chat and responsive composer checks passed");
