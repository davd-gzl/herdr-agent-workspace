import fs from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("../mods/",import.meta.url)));
const code=fs.readFileSync("chat/main.js","utf8");
{
  const messages=[],files=[],cx={spawn:fn=>{task=fn(cx);}};
  let task,paths=null;
  const pick=async options=>{
    assert.equal(options.multiple,true);
    if(paths===false)throw Error();
    return paths;
  };
  const proto=new Function("pickFiles","notify","return ({"+
    code.slice(code.indexOf("  pickFiles(cx) {"),code.indexOf("  refreshOnStatus(cx,term)"))+"})")(pick,m=>messages.push(m));
  proto.addFiles=paths=>files.push(...paths);
  proto.pickFiles(cx);await task;
  assert.deepEqual([files,messages],[[],[]]);
  paths=["/path with spaces","/second"];
  proto.pickFiles(cx);await task;
  assert.deepEqual(files,paths);
  paths=false;
  proto.pickFiles(cx);await task;
  assert.equal(messages.length,1);
}
// Copy through the app and cancel the previous confirmation on rapid clicks.
{
  const proto=new Function("return ({"+code.slice(code.indexOf("  copyOut("),code.indexOf("  hover(key)"))+"})")();
  let cancel=0, expire;
  const copied=[],cx={write_to_clipboard:t=>copied.push(t),notify(){},
    timer:{after:(ms,cb)=>{expire=cb;return {cancel:()=>cancel++};}}};
  proto.copyOut("one","u",cx);
  proto.copyOut("two\nthree","a",cx);
  assert.deepEqual(copied,["one","two\nthree"]);
  assert.equal(cancel,1);
  assert.equal(proto.copied,"a");
  expire(cx);
  assert.equal(proto.copied,null);
}
// Opening, scrolling and filtering the command picker never dispatches a command.
{
  const source=fs.readFileSync("chat/commands.js","utf8").replace(/^import .*$/gm,"").replaceAll("export ","");
  const {commandOrder,matchCommands,commandSummary}=new Function(source+";return {commandOrder,matchCommands,commandSummary}")();
  const method=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
  const proto=new Function("commandOrder","matchCommands","return ({"+
    method("  slash() {","  emojifyInput()") + "," + method("  menuKey(e, cx)","  // A wheel scroll")+","+method("  pickHighlighted(menu","  // A pick") + ","+
    method("  choose(row, cx)","  // Commands the chat")+"})")(commandOrder,matchCommands);
  const actions=[],scroll=[];
  let value="/";
  const command=(name,kind="plugin",desc="Help text. More information.")=>({kind,name,desc,aliases:[]});
  const cmds=[command("ws:push"),command("ws:review"),command("ws:review"),command("model","app"),
    ...Array.from({length:50},(_,n)=>command("skill"+n,"skill"))];
  const view={...proto,cmds,usage:{skill1:3},menuRowHeight:30,
    input:{value:()=>value,set_value:v=>value=v,replace_with_token:t=>actions.push(t.text),replace(){},focus(){}},
    menuScroll:{scroll_to_item:i=>scroll.push(i),offset:()=>({y:0}),viewport_size:()=>({height:270})},
    mentionMenu:()=>null,emojiMenu:()=>null};
  const key=keystroke=>view.menuKey({keystroke},{notify(){},stop_propagation(){}});
  const first=view.slash();
  assert.equal(first.rows.length,53);
  assert.equal(first.rows,view.slash().rows);
  assert.deepEqual(first.rows.slice(0,3).map(r=>r.c.name),["skill1","ws:review","ws:push"]);
  for(let i=0;i<10;i++)key("down");
  assert.equal(view.slash().sel,10);
  assert.equal(scroll.at(-1),2);
  key("right");assert.equal(view.slash().filter,"Skills");
  assert.equal(view.slash().rows.length,52);
  key("right");assert.equal(view.slash().rows.length,1);
  assert.equal(view.slash().rows[0].c.name,"model");
  key("left");assert.equal(view.slash().filter,"Skills");
  value="/rev";assert.equal(view.slash().rows[0].c.name,"ws:review");
  key("escape");assert.equal(view.slash(),null);
  value="";assert.equal(view.slash(),null);
  value="/rev";assert.equal(view.slash().filter,"All");
  assert.deepEqual(actions,[]);
  view.menuScroll.offset=()=>({y:90});
  key("tab");assert.deepEqual(actions,[]);
  view.menuScroll.offset=()=>({y:0});
  key("tab");assert.deepEqual(actions,["/ws:review"]);
  assert.equal(commandSummary(cmds[3],cmds[3].desc),"Help text.");
}
// Effort changes go straight to a working Claude session, never into a prompt.
{
  const calls=[];
  const method=code.slice(code.indexOf("  applyModel(model,"),code.indexOf("  // The running session's model and effort"));
  const apply=new Function("switchModel","machineOf","CLAUDE_EFFORTS","shared","return ({"+method+"}).applyModel")(
    async (...args)=>calls.push(args.slice(0,4)),()=>null,["medium","high","xhigh"],()=>({t1:{ready:true}}));
  const view={term:"t1",t:{kind:"claude"},current:()=>({model:"opus",effort:"medium"})};
  let task;
  const cx={notify(){},spawn:fn=>{task=fn(cx);}};
  apply.call(view,null,"xhigh",cx,{status:"working"});
  await task;
  assert.deepEqual(calls,[["t1","claude",null,"xhigh"]]);
  assert.equal(view.chosen.effort,"xhigh");
  apply.call(view,"sonnet",null,cx,{status:"working"});
  await task;
  assert.deepEqual(calls[1],["t1","claude","sonnet","medium"]);
  assert.equal(view.chosen.model,"sonnet");
  assert.doesNotMatch(code,/change models after this turn/i);
  apply.call(view,"sonnet",null,cx,{status:"blocked"});
  apply.call(view,null,"high",cx,{status:"blocked"});
  view.t.pendingQuestion={};
  apply.call(view,null,"high",cx,{status:"working"});
  assert.equal(calls.length,2);
}
{
  const overview=new Function(fs.readFileSync("chat/activity.js","utf8").replaceAll("export ","")+";return changeOverview")();
  const files=["/workspace/projects/demo/reports/summary.md","/work/head/src/main.js","/work/head/lib/main.js"]
    .map(path=>({path,added:3,removed:1}));
  assert.deepEqual(overview(files),{added:9,removed:3,labels:["summary.md","main.js · src","main.js · lib"]});
  assert.deepEqual(overview(files.slice(1,2)).labels,["main.js"]);
  assert.equal(files[1].path,"/work/head/src/main.js");
}
// A working pane exposes each message and its own Send now action without hover.
{
  const Outbox=new Function(fs.readFileSync("chat/outbox.js","utf8").replaceAll("export ","")+";return Outbox")();
  const outbox=new Outbox(), clicks=new Map(),labels=[];
  const ctx={scope:"t1:20:session",status:"working"};
  const queue=text=>outbox.enqueue({text,attachments:[]},ctx.scope);
  const first=queue("First"),second=queue("Second");
  const el=()=>{
    let id;
    const e=new Proxy({}, {get:(_,key)=>(v,f)=>{
      if(key==="when"&&v)f(e);
      if(key==="id")id=v;
      if(key==="child"&&typeof v==="string")labels.push(v);
      if(key==="on_click")clicks.set(id,v);
      return e;
    }});
    return e;
  };
  const method=code.slice(code.indexOf("  outboxView(t)"),code.indexOf("  userCount() {"));
  const render=new Function("div","h_flex","v_flex","return ({"+method+"}).outboxView")(el,el,el);
  let delivered;
  const view={width:320,outbox,visibleTuiQueued:()=>[],queueContext:()=>ctx,pumpOutbox:(_,id)=>{delivered=outbox.claim(ctx,id);}};
  render.call(view,{});
  assert.ok(labels.includes("First")&&labels.includes("Second")&&labels.includes("Send now"));
  clicks.get("outbox-send-"+second.id)({},{stop_propagation(){}});
  assert.equal(delivered,second);
  assert.equal(outbox.claim(ctx,second.id),null);
  outbox.finish(second.id);
  assert.deepEqual(outbox.visibleItems,[first]);
  clicks.clear();
  ctx.status="blocked";
  view.width=900;
  render.call(view,{});
  assert.equal(clicks.has("outbox-send-"+first.id),false);
  const models=fs.readFileSync("chat/models.js","utf8"),sent=[];
  const change=new Function("hc","exec",models.slice(models.indexOf("export async function switchModel")).replace("export ","")+";return switchModel")(
    async args=>{sent.push(args);return {code:0};},()=>assert.fail("managed session touched host settings"));
  await change("t1","claude",null,"high",null,null,true);
  assert.deepEqual(sent,[["send","t1","/effort high"]]);
  sent.length=0;
  await change("t1","claude","sonnet","high",null,async()=>{},true);
  assert.deepEqual(sent,[["send","t1","/model sonnet"],["send","t1","/effort high"]]);
  sent.length=0;
  let ready=true;
  await assert.rejects(change("t1","claude","opus","high",null,async()=>{ready=false;},true,()=>ready),/waiting for an answer/);
  assert.deepEqual(sent,[["send","t1","/model opus"]]);
}
const parse=fs.readFileSync("chat/parse.js","utf8").replaceAll("export ","");
const Transcript=new Function(parse+";return Transcript")();
const session=new Transcript("claude");
const reply=model=>session.claude({type:"assistant",message:{model,usage:{input_tokens:454,cache_read_input_tokens:207000}}});
reply("example");
assert.deepEqual(session.context,{used:207454,window:null});
session.contextCard("**Tokens:** 207k / 1m (21%)");
reply("example");
assert.equal(session.context.window,1000000);
reply("another");
assert.equal(session.context.window,null);
const catalog=new Function("fs","home",code.slice(code.indexOf("async function claudeWindows"),code.indexOf("function reviewRequest"))+";return claudeWindows")({
  readdir:async()=>["one-cc.json","old-cc.json","corrupt-cc.json","other.json"],
  readFile:async name=>name.includes("corrupt")?"{":JSON.stringify({fetchedAt:name.includes("old")?1:2,
    catalog:{config:{models:[{id:"a",runtime:{max_input_tokens:name.includes("old")?200000:1000000}}]}}})
},()=>"/tmp/example");
assert.deepEqual(await catalog(),{a:1000000});
const gutter=new Function(code.slice(code.indexOf("const gutter"),code.indexOf("const SPINNER"))+";return gutter")();
assert.equal(gutter(1680),20);
assert.equal(gutter(340),12);
const diff=fs.readFileSync("chat/diff.js","utf8");
assert.equal(diff,fs.readFileSync("chat-preview/diff.js","utf8"));
const {diffLines,literal}=new Function(diff.replace(/^import .*;$/gm,"").replaceAll("export ","")+"\nreturn {diffLines,literal}")();
const file={path:"sample",diff:"diff --git a/name b/name\nindex abc..def\n--- a/name\n+++ b/name\n@@ -8,2 +9,2 @@\n a\n-b\n+c\n@@ -90 +91 @@ title\n-d\n+e\n"};
assert.deepEqual(diffLines(file).map(l=>l.number),[9,9,10,undefined,90,91]);
file.diff="--- removed\n+++ added\n";
assert.deepEqual(diffLines(file).map(l=>l.kind),["removed","added"]);
file.diff="-a\r\n+b\r\n";
assert.deepEqual(diffLines(file).map(l=>l.number),[null,null]);
assert.equal(literal("<a>&"),"&lt;a&gt;&amp;");
file.diff="";
assert.equal(diffLines(file)[0].kind,"note");
const fn=new Function("return ({"+code.slice(code.indexOf("  refreshOnStatus(cx,term) {"),code.indexOf("  render(cx) {",code.indexOf("  refreshOnStatus(cx,term) {")))+"})")();
for(const agent of ["vibe","claude","codex"]){
 let term={address:"example",pid:101,status:"working"},calls=0,visible=true;
 const tasks=[];
 const cx={timer:{after:(delay,cb)=>tasks.push([delay,()=>cb(cx)])},spawn:cb=>cb(cx)};
 const chat={...fn,terminal:()=>term,chatVisible:()=>visible,activeTail:{ready:true},flushTail:()=>calls++};
 if(agent==="vibe")chat.vibe={check:()=>calls++};
 const render=()=>chat.refreshOnStatus(cx,term);
 render();render();assert.equal(tasks.length,0);
 term.status="done";render();render();assert.deepEqual(tasks.map(t=>t[0]),[1,180]);
 tasks.shift()[1]();assert.equal(calls,1);
 term.status="working";render();tasks.shift()[1]();assert.equal(calls,1);
 term.status="idle";render();term.pid++;tasks.splice(0).forEach(t=>t[1]());assert.equal(calls,1);
 render();chat.chatHidden=true;render();tasks.splice(0).forEach(t=>t[1]());assert.equal(calls,3);
 term.status="blocked";render();visible=false;tasks.splice(0).forEach(t=>t[1]());assert.equal(calls,3);
}
const modeOf=new Function(code.slice(code.indexOf("function modeOf("),code.indexOf("const agyFooterStatus"))+";return modeOf")();
assert.equal(modeOf("The message mentions auto mode on a machine"),null);
assert.equal(modeOf("  ⏵⏵ auto mode on (shift+tab to cycle)"),"auto");
assert.equal(modeOf("  ⏵⏵ accept edits on\n\n  ⏸ plan mode on"),"plan");
assert.equal(modeOf("  ⏵⏵ bypass permissions on\n  ? for shortcuts"),"default");
assert.equal(modeOf("  ⏵⏵ auto mode on\n1\n2\n3\n4"),null);
console.log("Diff, status refresh and permission footer checks passed");
