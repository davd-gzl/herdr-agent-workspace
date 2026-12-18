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
  const stub=new Proxy({}, {get:(_,name)=>(value)=>{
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
const api={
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
  return new Function(...Object.keys(api),src.replace(/^import .*;$/gm,"").replaceAll("export ","")+"\nreturn "+expression)(...Object.values(api));
}
const follow=load("split","followTab"), Start=load("start","Start"), owner={};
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
spaces=[{id:"one",active:true,tabs:[{active:true,id:"tab"}]}];
panes=[{tab:"tab",pane:"pane",terminal:"t1",app:null}];
sync();key("1");follow(owner,cx);
assert.equal(calls.length,0);
assert.equal(stack.active,"main");
panes[0].app="codex";
follow(owner,cx);await Promise.all(timers);
assert.equal(stack.active,"talk-tab");
assert(stack.children.some(c=>c.id==="start"));
const props=()=>stack.children.find(c=>c.id===stack.active).children[0].children[1].content.props;
props().owner_tab="stale";
follow(owner,cx);await Promise.all(timers);
assert.equal(props().owner_tab,"tab");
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
console.log("Empty workspace, clicks, keys, scoped launch, stale owner and last-tab checks passed");
