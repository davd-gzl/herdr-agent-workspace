import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const stack = {id:"conversation-view", active:"talk-old", children:[
  {id:"main"}, {id:"start"}, {id:"talk-old",children:[]}
]};
let spaces=[], panes=[], keyDown, sync, release, focused=false;
const calls=[], clicks=new Map(), timers=[];
const state={layout:"agent-workspace-plus"};
const element = () => {
  let id;
  const stub=new Proxy({}, {get:(_,name)=>(value,callback)=>{
    if(name==="when" && value)callback(stub);
    if(name==="id")id=value;
    if(name==="on_key_down")keyDown=value;
    if(name==="on_click")clicks.set(id,value);
    return stub;
  }});
  return stub;
};
const cx={
  focus_handle:()=>({focus(){focused=true;},is_focused:()=>focused}),
  timer:{every:(_,cb)=>{sync=cb;},after:(_,cb)=>{release=cb;}},
  spawn:cb=>timers.push(cb(cx)), notify(){}, stop_propagation(){}
};
let agentMode="workspace";
const api={
  layoutOptions:()=>({agent_mode:agentMode}),
  layout:()=>stack, spaces:()=>spaces, panes:()=>panes, checking:()=>false,
  home:()=>"/example", shared:k=>state[k], setShared:(k,v)=>{state[k]=v;},
  run:(cmd,args)=>{if(cmd==="layout.select")stack.active=args.child;else calls.push([cmd,args]);},
  exec:async (_,args)=>{
    Object.assign(stack,JSON.parse(args[2]).layout);
    return {code:0,stdout:'{"ok":true}'};
  },
  div:element, image:element, svg:element, h_flex:element, v_flex:element
};
function load(name,expression){
  const src=readFileSync(new URL("../mods/workspace-plus/"+name+".js",import.meta.url),"utf8");
  return new Function(...Object.keys(api),src.replace(/^import .*;$/gm,"").replace(/^export (?:default )?/gm,"")+"\nreturn "+expression)(...Object.values(api));
}
const follow=load("split","followTab"), Start=load("start","Start"), owner={};
const contextMeter=load("split","contextMeter");
assert.equal(contextMeter({used:207454,window:1000000},900).hint,"Context · 207,454 / 1,000,000 tokens");
assert.equal(contextMeter({used:207454,window:1000000},380).label,"207.5k / 1M");
assert.equal(contextMeter({used:207454,window:200000},900).label,"Context 207.5k tokens");
assert.equal(contextMeter({},900),null);
const canToggle=load("split","canToggle");
assert.equal(canToggle(),false);
follow(owner,cx);
assert.equal(stack.active,"start");
const page=new Start(cx);
page.render({});
const key=(keystroke,is_held=false)=>keyDown({keystroke,is_held},cx);
key("ctrl-1");key("0");key("5");key("3",true);
focused=false;key("1");focused=true;
assert.equal(calls.length,0);
for(const [i,id] of ["claude","codex","vibe","shell"].entries()){
  const args={machine:"",folder:"/example/Projects/agent-workspace"};
  if(id!=="shell")args.argv=["/example/.config/herdr-app/mods/workspace-plus/bin/ws-session","start","--id-env","HC_TERMINAL_ID",id];
  key(String(i+1)); key(String(i+1));
  assert.deepEqual(calls.splice(0),[["space.new",args]]);
  release();clicks.get("launch-"+id)({},cx);release();
  assert.deepEqual(calls.splice(0),[["space.new",args]]);
}
agentMode="standalone";
for(const [i,id] of ["claude","codex","vibe","shell"].entries()){
  const args={machine:"",folder:"/example"};
  if(id!=="shell")args.argv=[id];
  key(String(i+1));release();
  assert.deepEqual(calls.splice(0),[["space.new",args]]);
}
agentMode=undefined;
key("2");release();
assert.equal(calls.pop()[1].argv[0],"/example/.config/herdr-app/mods/workspace-plus/bin/ws-session");
agentMode="workspace";
spaces=[{id:"one",active:true,tabs:[{active:true,id:"tab"}]}];
panes=[{tab:"tab",pane:"pane",terminal:"t1",app:null}];
sync();key("1");follow(owner,cx);
assert.equal(calls.length,0);
assert.equal(stack.active,"main");
assert.equal(canToggle(),false);
panes[0].app="codex";
assert.equal(canToggle(),true);
follow(owner,cx);await Promise.all(timers);
assert.equal(stack.active,"talk-tab");
assert(stack.children.some(c=>c.id==="start"));
const props=()=>stack.children.find(c=>c.id===stack.active).children[0].children[1].content.props;
props().owner_tab="stale";
follow(owner,cx);await Promise.all(timers);
assert.equal(props().owner_tab,"tab");
// A restart creates a new router. Herdr restores stack clicks independently.
const restart=async active=>{
  stack.active=active;
  const router={},tick=load("split","followTab");
  tick(router,cx);await Promise.all(timers);
  return ()=>tick(router,cx);
};
const tick=await restart("main");
assert.equal(stack.active,"talk-tab");
stack.active="main"; // late native restore, not a user click
tick();
assert.equal(stack.active,"talk-tab");
{
  const observe=load("split","observeTab");
  const updates=[], view={};
  const render=()=>observe(view,{timer:{after:(_,fn)=>updates.push(fn)}});
  for(let i=0;i<30;i++)render();
  assert.equal(updates.length,1);
  updates.shift()(cx);
  render();
  assert.equal(updates.length,0);
  stack.active="main";
  render();
  assert.equal(updates.length,0);
  assert.equal(stack.active,"talk-tab");
}
const toggle=load("split","toggle");
toggle();
await restart("talk-tab");
assert.equal(stack.active,"main");
toggle();
await restart("main");
assert.equal(stack.active,"talk-tab");
api.herdr=async (cmd,args)=>api.run(cmd,args);
const showTerminal=load("../chat/presentation","showTerminal");
await showTerminal(panes[0]);
assert.equal(state["workspace.tabViews"].tab,"main");
assert.deepEqual(calls.splice(0),[["pane.focus",{pane:"pane"}]]);
spaces[0].tabs[0].active=false;
spaces[0].tabs.push({id:"other",active:true});
panes.push({tab:"other",pane:"other-pane",terminal:"t3",app:"codex"});
await restart("main");
assert.equal(stack.active,"talk-other");
assert.equal(props().terminal,"t3");
await showTerminal({...panes[1],terminal:"t1"});
assert.equal(stack.active,"talk-other");
panes.pop();spaces[0].tabs.pop();spaces[0].tabs[0].active=true;
await restart("talk-tab");
assert.equal(stack.active,"main");
toggle();
const first=panes[0];
first.focused=true;
state["workspace.splitChat"]={tab:"tab",terminal:"t1",direction:"down",until:Date.now()+20000};
panes.push({tab:"tab",pane:"second",terminal:"t2",app:"claude-code"});
await restart("main");
const chatPage=()=>stack.children.find(c=>c.id==="talk-tab");
assert.equal(chatPage().children[0].type,"column");
chatPage().children[0].children[0].size={weight:2};
const saved=structuredClone(chatPage());
spaces[0].tabs[0].panes=2;
const second=panes.pop();
const restore=await restart("main");
assert.deepEqual(chatPage(),saved);
panes.push(second);
second.app=null;
restore();await Promise.all(timers);
{
  // Simulate Herdr dropping just a terminal block after closing a split.
  const third={tab:"tab",pane:"third",terminal:"t3",app:null};
  const {page,collect,matchesPage}=load("split","({page,collect,matchesPage})");
  const two=page("tab",[first,second],null);
  const swapped=page("tab",[second,first],two);
  assert.deepEqual(collect(swapped),["t2","t1"]);
  assert(!matchesPage(two,[second,first]));
  const beside=page("tab",[first,third,second],two);
  assert.deepEqual(collect(beside),["t1","t3","t2"]);
  for(const closed of [second,third]){
    const all=[first,second,third], kept=all.filter(p=>p!==closed);
    const old=page("tab",all,null);
    const row=old.children[0];
    row.children.find(c=>c.id.endsWith("-"+closed.terminal)).children.pop();
    assert.equal(matchesPage(old,kept),false);
    assert.equal(matchesPage(old,all),false);
    const repaired=page("tab",kept,old);
    assert.deepEqual(collect(repaired),kept.map(p=>p.terminal));
    assert.equal(repaired.children[0].children.length,2);
    assert.equal(matchesPage(repaired,kept),true);
  }
  const mixed=chatPage();
  mixed.children[0].children[1].children.pop();
  panes=[first];spaces[0].tabs[0].panes=1;
  restore();await Promise.all(timers);
  assert.deepEqual(collect(chatPage()),["t1"]);
  assert.equal(chatPage().children[0].size,undefined);
  panes=[first,second];spaces[0].tabs[0].panes=2;
  Object.assign(chatPage(),structuredClone(saved));
}
second.app="claude-code";
restore();await Promise.all(timers);
assert.equal(stack.active,"talk-tab");
assert.deepEqual(chatPage(),saved);
assert.equal(calls.length,0);
panes=[first];spaces[0].tabs[0].panes=1;
first.app=null;
const ready=await restart("talk-tab");
assert.equal(stack.active,"main");
state["workspace.sandboxes"]={t1:{app:"vibe",ready:false}};
ready();assert.equal(stack.active,"main");
state["workspace.sandboxes"].t1.ready=true;
ready();await Promise.all(timers);
assert.equal(stack.active,"talk-tab");
assert.equal(props().vibe,true);
delete state["workspace.sandboxes"];
spaces=[]; panes=[]; focused=false;
follow(owner,cx);sync();
assert.equal(stack.active,"start");
assert.equal(focused,true);
spaces=[{id:"local",active:true,tabs:[]}];
follow(owner,cx);key("4");release();
assert.deepEqual(calls.splice(0),[["tab.new",{space:"local"}]]);
spaces[0].machine="remote";
follow(owner,cx);sync();key("1");clicks.get("launch-shell")({},cx);
assert.equal(stack.active,"main");
assert.equal(calls.length,0);
spaces=[];key("2");
assert.equal(calls.length,0);
// Exercise the native + menu and pane splits with the same installed CLIs.
let split=null;
Object.assign(api,{View:class {},theme:()=>({}),keys:()=>[],window:()=>({}),
  props:()=>({split}),closeOverlay(){}});
const NewMenu=load("../workspace-menu/main","NewMenu");
const picker=new NewMenu();
picker.agents=["claude","codex","vibe"].map(id=>({
  key:id==="claude"?"claude-code":id,installed:true,run:["/bin/"+id,"--example"]
}));
const space={id:"project",active:true,folder:"/project",tabs:[{active:true,id:"tab"}]};
spaces=[space];
panes=[{tab:"tab",pane:"pane",terminal:"t2"}];
for (agentMode of ["standalone","workspace"]) {
  for(const agent of picker.agents){
    const id=agent.run[0].split("/").pop();
    const argv=agentMode==="standalone"?agent.run:[
      "/example/.config/herdr-app/mods/workspace-plus/bin/ws-session","start","--id-env","HC_TERMINAL_ID",id
    ];
    split=null;
    picker.render();clicks.get(agent.key)();
    assert.deepEqual(calls.splice(0),[["tab.new",{space:"project",argv}]]);
    split={...panes[0],direction:"down"};
    picker.render();clicks.get(agent.key)();
    assert.deepEqual(calls.splice(0),[["pane.split",{pane:"pane",direction:"down",argv}]]);
  }
}
split=null;
space.folder="/example/Projects/agent-workspace";
for (agentMode of ["standalone","workspace"]) {
  clicks.clear();
  picker.render();
  assert.equal(clicks.has("budget"),agentMode==="workspace");
  spaces=[];
  picker.render();
  clicks.get("terminal")();
  const folder=agentMode==="workspace"?space.folder:"/example";
  assert.deepEqual(calls.splice(0),[["space.new",{machine:"",folder}]]);
  clicks.get("claude-code")();
  const argv=agentMode==="standalone"?picker.agents[0].run:[
    "/example/.config/herdr-app/mods/workspace-plus/bin/ws-session","start","--id-env","HC_TERMINAL_ID","claude"
  ];
  assert.deepEqual(calls.splice(0),[["space.new",{machine:"",folder,argv}]]);
  spaces=[space];
}
space.machine="remote";
picker.render();clicks.get("codex")();
assert.deepEqual(calls.splice(0),[["tab.new",{space:"project",argv:picker.agents[1].run}]]);
// A hidden sidebar can still receive timer ticks when the layout option changes.
api.standalone=load("start","standalone");
// Opening a listed commit or the whole patch never calls the broker's decision endpoint.
{
  const previous=api.exec, opened=[];
  api.home=()=>"/fixture";
  api.exec=async (name,args)=>{
    opened.push([name.split("/").pop(),...args]);
    return {code:0,stdout:'{"path":"/fixture/listed.diff"}'};
  };
  const q={id:"abc",title:"Push to owner/repo (private), branch feature",
    details:"Warning\n\nCommits:\nabc1234 tip\n9876543 earlier\n\nFiles (1):\nx.txt"};
  const sheet=Object.create(load("permissions","Permissions").prototype);
  Object.assign(sheet,{details:new Map([[q.id,q]]),rows:[{requests:[q]}]});
  sheet.preview({},q);
  const runClick=async id=>{clicks.get(id)(cx,cx);await timers.pop();};
  await runClick("diff-abc-9876543");
  await runClick("diff-abc");
  assert.deepEqual(opened,[["ws-session","push-diff","abc","9876543"],["code","/fixture/listed.diff"],
    ["ws-session","push-diff","abc"],["code","/fixture/listed.diff"]]);
  q.summary={base:"abc",tip:"def",direct:1,merges:1,imported:4,files:2};
  sheet.preview({},q);
  await runClick("base-abc");
  assert.deepEqual(opened.slice(4),[["ws-session","push-diff","abc","base-abc-def"],["code","/fixture/listed.diff"]]);
  sheet.rows=[];
  await runClick("diff-abc");
  assert.deepEqual(opened.slice(6),[["ws-session","push-diff","abc"]]);
  sheet.preview({},{...q,title:"Comment on owner/repo#1",id:"other"});
  assert.equal(clicks.has("diff-other"),false);
  api.exec=previous;
}
{
  const parse=load("permissions","destination");
  const pair=parse("Push to owner/fork (private), branch feature then update team/project#7 (PUBLIC)");
  assert.equal(pair.repo,undefined);
  assert.equal(pair.edit,"team/project#7");
  assert.equal(pair.upstream,"PUBLIC");
  const label=load("permissions","draftAction");
  const update="== pr-body.md\nTarget: https://github.com/team/widget/pull/12\n## Title\nNew\n## Body\nBody";
  assert.equal(label(update),"Update team/widget#12");
  assert.equal(label(update.replace("pull/12","compare/main...owner:fork:changes")),"Open PR in team/widget → main");
  assert.equal(label(update.replace("pr-body.md","other.md")),"");
  assert.equal(label(update+"\nTarget: https://github.com/other/repo/pull/3"),"");
  assert.equal(label(update+"\n\n"+update),"");
}
{
  const parse=load("permissions","approvalDraft"),html=load("permissions","approvalHtml");
  const q={id:"one",title:"Issue draft"};
  const request="== issue.md\nTarget: https://github.com/team/widget/issues/new\nStatus: Search complete\n\n## Title\n\nRestore dates\n\n## Body\n\n## Steps\n\n- Reopen";
  const detail=Object.freeze({...q,details:request});
  const draft=parse(q,detail);
  assert.deepEqual(draft,{action:"Create issue",target:"team/widget",title:"Restore dates",body:"\n## Steps\n\n- Reopen",meta:"Status: Search complete\n"});
  assert.deepEqual(parse(q,{...q,details:request.replaceAll("\n","\r\n")}),draft);
  for(const details of [request+"\n"+request,request+"\nTarget: other",request+"\n## Body\nSecond",
    request.replace("Status:", "Warning:"),request.replace("github.com","example.com"),
    request.replace("issues/new","pull/4"),request.replace("## Body","## Other")])
    assert.equal(parse(q,{...q,details}),null);
  for(const invalid of [{id:"two"},{title:"Comment"},{failed:true},{details:null}])
    assert.equal(parse(q,{...detail,...invalid}),null);
  const pr={...q,title:"Open or update a pull request"};
  const update=request.replace("issue.md","pr-body.md").replace("issues/new","pull/9").replace("Status: Search complete","Head: abc\nReader passes: xyz");
  assert.equal(parse(pr,{...pr,details:update}).target,"team/widget#9");
  assert.equal(parse(pr,{...pr,details:update.replace("pull/9","compare/main...dev:widget:fix")}).target,"team/widget · dev:widget:fix → main");
  assert.equal(html("**Result:** \x60x\x60 <img> & <a>"),"<strong>Result:</strong> <code>x</code> &lt;img&gt; &amp; &lt;a&gt;");
  assert.equal(html("**raw**\n  <tag>",true),"**raw**<br>&nbsp;&nbsp;&lt;tag&gt;");
  const sheet=Object.create(load("permissions","Permissions").prototype);
  sheet.draftHeader({},q,detail,draft);
  clicks.get("metadata-one")({},cx);
  assert.equal(sheet.metadataDetail,detail);
  clicks.get("source-one")({},cx);
  assert.equal(sheet.sourceDetail,detail);
  sheet.draftHeader({},q,detail,draft);
  clicks.get("source-one")({},cx);
  assert.equal(sheet.sourceDetail,null);
  assert.equal(detail.details,request);
}
api.Permissions=load("permissions","Permissions");
let currentView="chat";
api.appWindow=()=>({visible:true});
api.watchFolder=()=>Object.assign(new Promise(()=>{}),{cancel(){}});
api.Refresh=load("refresh","Refresh");
Object.assign(api,{observeTab:()=>({available:true,chat:currentView==="chat"}),toggle:()=>{currentView=currentView==="chat"?"main":"chat";}});
const Desk=load("main","Desk");
const desk=new Desk(),ticks=[];
let jobs=0;
const clock={spawn:()=>{jobs++;},timer:{every:(_,tick)=>ticks.push(tick)}};
function poll(){for(const tick of ticks)tick(clock);}
agentMode="standalone";
desk.init({},clock);poll();
for(const expected of ["main","chat"]){
  clicks.clear();
  desk.toolbar({});
  assert.deepEqual([...clicks.keys()],["tool-chat"]);
  clicks.get("tool-chat")();
  assert.equal(currentView,expected);
}
assert.equal(jobs,0);
agentMode="workspace";poll();
assert.equal(jobs,2);
desk.busy=desk.permissions.polling=false;
desk.lastRefresh=0;
agentMode="standalone";poll();
assert.equal(jobs,2);
console.log("Empty workspace, clicks, keys, scoped launch, stale owner and last-tab checks passed");
console.log("Standalone, broker, split and remote launch checks passed");
