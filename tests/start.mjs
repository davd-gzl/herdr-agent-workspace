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
api.Permissions=load("permissions","Permissions");
const Desk=load("main","Desk");
const desk=new Desk(),ticks=[];
let jobs=0;
const clock={spawn:()=>{jobs++;},timer:{every:(_,tick)=>ticks.push(tick)}};
function poll(){for(const tick of ticks)tick(clock);}
agentMode="standalone";
desk.init({},clock);poll();
assert.equal(jobs,0);
agentMode="workspace";poll();
assert.equal(jobs,2);
desk.busy=desk.permissions.polling=false;
desk.lastRefresh=0;
agentMode="standalone";poll();
assert.equal(jobs,2);
console.log("Empty workspace, clicks, keys, scoped launch, stale owner and last-tab checks passed");
console.log("Standalone, broker, split and remote launch checks passed");
