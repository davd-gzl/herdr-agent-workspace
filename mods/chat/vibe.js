// Local Vibe adapter for the same transcript, composer and outbox as other agents.
import {exec,home,hc} from "herdr";
import * as fs from "fs/promises";
import {Transcript} from "./parse.js";

// Vibe accepts policy names in /agent. Never send a custom agent name here.
const policies=[
  {id:"ask",label:"Ask",desc:"Ask before running tools"},
  {id:"accept-edits",label:"Accept edits",desc:"Allow file edits and ask for other tools"},
  {id:"smart-approve",label:"Smart approve",desc:"Vibe checks each tool call and asks about risky ones"},
  {id:"auto-approve",label:"Auto approve",desc:"Allow all tool calls without asking"}
];
const policyId=label=>label?.trim().toLowerCase().replace(/\s+/g,"-");
const wait=cx=>new Promise(done=>cx.timer.after(120,()=>done()));

const commands=[
  ["model","Choose a model for this session"],["thinking","Choose thinking level",["effort"]],
  ["agent","List agents or switch the current agent"],["help","Show Vibe help"],
  ["status","Show model and session statistics"],["context","Inspect context usage"],
  ["config","Open Vibe settings"],["compact","Summarize earlier messages"],
  ["resume","Resume an existing conversation",["continue"]],["clear","Start a new conversation",["new"]]
].map(([name,desc,aliases=[]])=>({name,desc,aliases,kind:"harness",source:"Vibe",picker:["model","thinking","resume","config"].includes(name)}));

export function transcript(items) {
  const t=new Transcript("vibe");
  for(const [role,parts] of items){
    if(role==="user") t.user(parts.join("\n"));
    if(role==="assistant") t.assistant(parts.join("\n"));
    if(role==="tool"&&parts.length)t.push({kind:"tools",items:parts.map((text,i)=>({
      id:i,name:"Tool",summary:text,result:text,images:[]
    }))});
  }
  return t;
}

// Only read the footer below the conversation. Never infer a model from a reply.
export function footer(screen){
  const lines=screen.trimEnd().split("\n").slice(-7);
  const line=lines.findLast(l=>/^[─━]+\s+.+\s+[─━]+\s*$/.test(l));
  const m=line?.match(/^[─━]+\s+([^·\[\]]+?)(?:\[([^\]]+)\])?\s+·\s+(.+?)\s+[─━]+\s*$/);
  if(!m)return null;
  const bottom=lines.at(-1);
  const usage=bottom.match(/\busage\s+[^%\d]*?(\d{1,3})%/i);
  const ctx=bottom.match(/\bctx\s+([\d.]+[km]?)\s*\/\s*([\d.]+[km]?)/i);
  const count=n=>parseFloat(n)*(/m$/i.test(n)?1000000:/k$/i.test(n)?1000:1);
  return {model:m[1].trim(),effort:m[2]||"",mode:m[3].trim(),
    pct:usage&&Number(usage[1])<=100?Number(usage[1]):null,
    context:ctx?{used:count(ctx[1]),window:count(ctx[2])}:null};
}

export function vibePicker(screen){
  const rows=screen.split("\n").filter(s=>/^\s*│.*│\s*$/.test(s)).map(s=>s.trim().slice(1,-1).trim());
  const end=rows.findLastIndex(s=>s.includes("s session only")&&s.includes("Esc cancel"));
  const start=rows.findLastIndex(s=>/^Select (Model|Thinking Level)$/.test(s));
  if(start<0||end<=start)return null;
  const list=rows.slice(start+1,end).filter(s=>s&&!s.startsWith("/ Search"));
  const selected=list.findIndex(s=>s.startsWith("› "));
  if(selected<0)return null;
  return {question:rows[start]+" · this session",selected,options:list.map(s=>s.replace(/^›\s+/,"")),sessionOnly:true};
}

async function record(term){
  if(!term?.pid||term.state!=="live"||!/^t[a-z0-9]+$/.test(term.address))return null;
  const read=await exec("/usr/bin/python3",["-I",home()+"/.local/share/agent-workspace/chat.py",
    term.address+":vibe:"+term.pid],{timeout:5000});
  if(read.code!==0)return null;
  const rec=JSON.parse(read.stdout)[term.address];
  return rec?.id&&Array.isArray(rec.items)?rec:null;
}

export class Vibe {
  constructor(chat){
    this.chat=chat;
    this.modes=[];
    chat.cmds=commands;
  }
  get mode(){
    return policies.find(p=>p.id===policyId(this.chat.t?.mode));
  }
  readModes(cx){
    if(this.loadingModes)return;
    this.loadingModes=true;
    cx.spawn(async cx=>{
      try{
        const cfg=JSON.parse(await fs.readFile(home()+"/.vibe/ui_startup_config.json","utf8"));
        this.modes=policies.filter(p=>cfg.approvalPolicies.some(a=>a.name===p.id)&&
          !cfg.agents?.some(a=>a.name===p.id));
      }catch{this.modes=[];}
      finally{this.loadingModes=false;cx.notify();}
    });
  }
  modeHint(){
    const c=this.chat;
    if(this.loadingModes)return "Reading Vibe policies…";
    if(!this.modes.length)return "Vibe has no available approval policies.";
    if(this.changingPolicy)return "Checking the new mode…";
    if(!this.bound()||!this.mode)return "Waiting for Vibe’s current mode.";
    if(this.opening||c.panel||c.idleAsk||!["idle","done"].includes(c.terminal()?.status)||
       c.outbox?.items.some(item=>["queued","sending"].includes(item.state)))
      return "Wait for Vibe to finish or answer its prompt first.";
    return "";
  }
  setMode(mode,cx){
    const c=this.chat,previous=this.mode,session=this.bound(),target=c.term;
    if(this.modeHint()||!this.modes.includes(mode)||mode===previous)return;
    const current=()=>this.bound()===session&&target===c.term&&c.chatVisible();
    this.opening=this.changingPolicy=true;
    cx.spawn(async cx=>{
      try{
        const screen=await hc(["read",target,"--lines","0"]);
        const tail=screen.stdout.trimEnd().split("\n").slice(-7).join("\n");
        if(screen.code!==0||policyId(footer(tail)?.mode)!==previous.id||
           !/^[─━]+[^\n]*[─━]+\s*\n>[ \t]*\n[─━]+[ \t]*$/m.test(tail))
          throw Error("Vibe needs an empty terminal prompt. Check the current mode and try again.");
        if(!await this.verify()||!current()||c.panel||c.idleAsk)throw Error("Vibe is busy or the session changed.");
        const result=await hc(["keys",target,..."/agent","space",...mode.id,"enter"]);
        if(result.code!==0)throw Error("Vibe could not apply the selected mode.");
        for(let i=0;i<12&&current();i++){
          await wait(cx);
          const r=await hc(["read",target,"--lines","0"]);
          const confirmed=r.code===0&&footer(r.stdout);
          if(confirmed&&policyId(confirmed.mode)===mode.id&&current()){
            this.settings=confirmed;
            Object.assign(c.t,confirmed);
            c.error=null;
            return;
          }
        }
        throw Error("Vibe did not confirm the change. Check the current mode before sending.");
      }catch(e){if(current())c.error=e.message;}
      finally{
        this.changingPolicy=this.opening=false;
        this.check(cx,c.terminal());
        cx.notify();
      }
    });
    cx.notify();
  }
  bound(){
    const c=this.chat,t=c.terminal();
    return this.id&&this.pid===t?.pid&&t.state==="live"&&c.myPane()?.app==="vibe"&&this.id;
  }
  check(cx,term){
    const c=this.chat;
    if(this.busy||this.changingPolicy||!term||c.myPane()?.app!=="vibe")return;
    this.busy=true;
    const current=()=>c.terminal()?.pid===term.pid&&c.myPane()?.app==="vibe"&&c.chatVisible();
    cx.spawn(async cx=>{
      try{
        const [rec,view]=await Promise.all([record(term),hc(["read",term.address,"--lines","0"])]);
        if(!current()||this.changingPolicy)return;
        if(!rec||view.code!==0)throw Error();
        if(this.id!==rec.id||this.pid!==term.pid){
          c.pending=[];c.open.clear();c.off=0;c.panel=null;c.error=null;
          this.id=rec.id;this.pid=term.pid;this.signature=null;this.settings=null;
        }
        const screen=view.stdout.trimEnd(),details=footer(screen);
        if(details){
          this.settings=details;
          this.usage=details.pct==null?null:{source:"vibe",fetchedAt:Math.floor(Date.now()/60000)*60000,limits:{other:{pct:details.pct}}};
        }
        const signature=JSON.stringify([rec.items,this.settings]);
        if(this.signature!==signature||!c.t){
          c.t=Object.assign(transcript(rec.items),this.settings);
          this.signature=signature;
        }
        const blocked=!c.panel&&(term.status==="blocked"||(!details&&/Enter select\s+Esc later/.test(screen.slice(-1200))));
        c.idleAsk=blocked?"form":null;
        c.screen=blocked?screen:null;
        if(!blocked&&c.error==="Answer the question above first.")c.error=null;
        c.sessionResolved=true;
        c.pumpOutbox(cx);
      }catch{
        if(current()){this.id=null;c.sessionResolved=false;c.error="Cannot identify Vibe. Check the CLI before sending.";}
      }finally{this.busy=false;cx.notify();}
    });
  }
  async verify(){
    const c=this.chat,t=c.terminal(),id=this.bound();
    if(!id||c.idleAsk||!c.chatVisible())return false;
    const [rec,raw]=await Promise.all([record(t),hc(["get",t.address,"--json"])]);
    const state=raw.code===0&&JSON.parse(raw.stdout);
    return rec?.id===id&&id===this.bound()&&c.chatVisible()&&state.pid===t.pid&&
      state.status?.app==="vibe"&&["idle","done"].includes(state.status.state);
  }
  open(command,cx){
    const c=this.chat;
    c.showModels=false;
    if(c.panel||this.opening)return;
    this.opening=true;
    cx.spawn(async cx=>{
      try{
        if(!await this.verify())throw Error();
        const screen=await hc(["read",c.term,"--lines","0"]);
        if(!footer(screen.stdout)||!/^>\s*$/m.test(screen.stdout.trimEnd().split("\n").slice(-5).join("\n")))throw Error();
        const result=await hc(["keys",c.term,...command.split(""),"enter"]);
        if(result.code!==0)throw Error();
        c.error=null;
        c.openPanel(command,cx);
      }catch{c.error="Check the Vibe prompt in CLI before changing settings.";}
      finally{this.opening=false;cx.notify();}
    });
    cx.notify();
  }
}
