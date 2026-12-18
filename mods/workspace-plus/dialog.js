import {elapsed,followReview,openProgress} from "./progress.js";
import {ReviewEditor} from "./editor.js";
import {standalone} from "./start.js";
import {dayMonth} from "./dates.js";
import {mic} from "./voice.js";
import {settings} from "herdr";
const green=()=>settings().dark?"#61cf93":"#107648";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { agents, panes, terminals, shared, setShared, closeOverlay, exec, focused, home, openOverlay, props, run, spaces, theme } from "herdr";

const root = () => home()+"/Projects/agent-workspace";
const local = () => !standalone() && spaces().find(s=>s.active && !s.machine && s.folder===root());
const session = () => home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session";
const labels = {claude:"Claude Code",codex:"Codex",vibe:"Mistral Vibe"};
const titles = {budget:"Run with budget",new:"New review",archive:"Review history & statistics",detail:"Review"};
export function show(screen,path,page="Plan",focus={}) {
  const large = screen==="detail" || screen==="archive";
  openOverlay({mod:"workspace-plus",kind:"dialog",width:screen==="new"?0.9:large?0.82:580,
    ...(screen==="new"?{height:0.9}:large?{height:0.84}:{}),props:{screen,page,...focus,...(path?{path}:{})}});
}
export function target(raw) {
  const text=raw.trim();
  const m=text.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?(?:[?#][^\s]*)?$/);
  const ref=m?m[1]+"#"+m[2]:text;
  return /^[\w-]+\/[\w.-]+#[1-9]\d*$/.test(ref) ? ref : "";
}

export async function readRound(...args) {
  const r=await exec(home()+"/.local/bin/ws-reviews",args,{cwd:root()});
  if (r.code && ["config","save-defaults","preview","chat"].includes(args[0]))throw Error(r.stderr?.trim()||"Review configuration unavailable");
  if (r.code) throw Error("Waiting for a readable local review log. Check the local Paseo reader if this persists.");
  return JSON.parse(r.stdout);
}

function button(id,label,click,on=false,disabled=false) {
  const t=theme();
  return h_flex().id(id).h(30).flex_none().px(11).rounded(7).items_center().font_medium().text_size(12)
    .bg(on?t.solid:t.raised).text_color(on?t.solid_foreground:t.foreground).child(label)
    .when(disabled,e=>e.opacity(0.45)).when(!disabled,e=>e.cursor_pointer().hover(s=>s.opacity(0.76)).on_click(click));
}
const text=(s,size=12)=>div().text_size(size).flex_none().child(String(s));
const muted=s=>text(s).text_color(theme().muted);
const line=()=>h_flex().gap(8).items_center().flex_none();
const fill=()=>div().min_w(0).flex_1();
const heading=s=>text(s,13).font_semibold().pt(6);
const scroll=id=>v_flex().id(id).flex_1().min_h(0).gap(6).overflow_y_scrollbar().mode("hover");
const selectable=(id,click)=>line().id(id).px(9).py(6).rounded(6).cursor_pointer().hover(s=>s.bg(theme().hover)).on_click(click);

function paragraph(value){
  return div().min_w(0).w_full().text_size(13).line_height("19px").child(String(value).replace(/(\S{60})(?=\S)/g,"$1\u200b"));
}
function field(label,value,compact=false){
  const t=theme();
  return h_flex().w_full().gap(compact?6:10).py(compact?1:5).flex_none()
    .child(div().w(compact?98:104).flex_none().font_medium().text_color(t.muted).child(label))
    .child(v_flex().min_w(0).flex_1().gap(4).children(String(value).split(/\n+|;\s+(?=[a-zA-Z])/).map(paragraph)));
}
function evidence(value,compact=false){
  const box=v_flex().w_full().gap(3).flex_none();
  if(typeof value==="object"){
    for(const [key,val] of Object.entries(value))box.child(field(key,typeof val==="object"?JSON.stringify(val,null,2):val));
    return box;
  }
  const labels={how:"Method",where:"Environment",tried:"Test setup",head:"PR head",base:"Base",fix:"With fix",fixed:"With fix",control:"Control",observed:"Observed",expected:"Expected",result:"Result",before:"Before",after:"After",command:"Command"};
  const chunks=String(value).split(/(?:^|;\s*|\n+)(?=(?:how|where|tried|head|base|control|fix|fixed|result|expected|observed|before|after|command):\s)/i).filter(Boolean);
  const setup=[],results=[];
  for(const chunk of chunks){
    const match=chunk.match(/^([a-z]+):\s*/i);
    const key=match?.[1].toLowerCase(),name=labels[key];
    const v=name?chunk.slice(match[0].length):chunk;
    if(["how","where","tried","command"].includes(key))setup.push([name,v]);
    else{
      const [main,...controls]=v.split(/,\s+control\s+(?=\w+=)/i);
      results.push([name||"Evidence",main],...controls.map(val=>["Control",val]));
    }
  }
  const t=theme();
  for(const [label,v] of results){
    const parts=v.split(/\s+(?=\w+=[\d.-]+(?:\s|,|$))/);
    const status=parts.filter(x=>/^\w+=[\d.-]+,?$/.test(x));
    const details=parts.filter(x=>!status.includes(x));
    const row=v_flex().gap(2).px(compact?0:10).py(compact?0:6).rounded(6).bg(t.raised).flex_none();
    if(status.length)row.child(line().child(text(label).font_semibold().w(95)).children(status.map(x=>text(x.replace(/,$/,"").replace("=","  "),13).font_medium())));
    if(details.length)row.child(field(status.length?"":label,details.join(" "),compact));
    box.child(row);
  }
  for(const [label,v] of setup)box.child(field(label,v.replace(/\. (?=[A-Z][a-z]+\s)/g,".\n")));
  return box;
}
function reading(r,f,back,owner){
  const t=theme();
  const list=scroll("read-"+f.index).gap(10).px(12);
  list.child(line().child(button("back-findings","‹ Findings",back)).child(text("#"+f.index)).child(muted(f.band||""))
    .child(text(f.state.toLowerCase()).font_semibold().text_color(f.state==="CONFIRMED"?green():t.muted)));
  const body=v_flex().w_full().max_w(800).gap(8).flex_none();
  body.child(paragraph(f.title).text_size(16).font_semibold().line_height("22px"));
  body.child(paragraph([f.file,f.line].filter(Boolean).join(":")).text_color(t.muted));
  if(f.finder)body.child(field("Found by",Array.isArray(f.finder)?f.finder.join(", "):f.finder));
  for(const [i,j] of f.judges.entries()){
    body.child(div().h(1).bg(t.border)).child(field("Judged by",[j.model||"Unknown model",j.batch,j.source,j.state].filter(Boolean).join(" · ")));
    for(const [key,val] of Object.entries({Summary:j.summary,Evidence:j.evidence,Refutation:j.refuted,Details:j.details,Fix:j.fix,Reproduction:j.proof})){
      if(!val||val===f.title)continue;
      if(key==="Evidence"){
        const id="raw-"+f.index+"-"+i,original=owner.rawOpen===id;
        body.child(line().child(heading("Evidence")).child(fill())
          .child(div().id(id).cursor_pointer().text_color(t.muted).child(original?"Formatted":"Original").on_click((_,cx)=>{owner.rawOpen=original?null:id;cx.notify();})))
          .child(original?paragraph(val):evidence(val));
      }
      else body.child(field(key,typeof val==="string"?val:JSON.stringify(val,null,2)));
    }
  }
  return list.child(h_flex().justify_center().child(body));
}
function tabulate(content,table,view,cxKey){
  const t=theme();
  const {columns,rows}=table;
  const shown=columns[0]==="Finder"?["Finder","Zones","Files","Code lines","Model","Review effort","Angles"]:
    columns[0]==="Stage"?["Stage","Model","Harness","Effort","Agents"]:columns;
  const idx=shown.map(k=>columns.indexOf(k)).filter(i=>i>=0);
  const render=(values,head=false)=>{
    const row=h_flex().gap(8).px(8).py(6).flex_none().rounded(5).text_size(12).when(head,e=>e.bg(t.raised).text_color(t.muted));
    for(const i of idx){
      const key=columns[i],v=values[i]||"—";
      const num=["Agents","Files","Code lines","Finder","+/-","Tier","Score","Effort","Review effort","Harness","Kind"].includes(key);
      row.child(div().min_w(0).when(num,e=>e.w(63).flex_none()).when(!num,e=>e.flex_1())
        .child(String(v).replace(/(\S{24})(?=\S)/g,"$1\u200b")));
    }
    return row;
  };
  content.child(render(columns,true));
  rows.forEach((r,i)=>{
    const k=cxKey+"-"+i;
    const expanded=view.tableKey===k;
    content.child(render(r).id("row-"+k).cursor_pointer().hover(e=>e.bg(t.hover)).on_click((_,cx)=>{
      view.tableKey=expanded?null:k;cx.notify();
    }));
    if(expanded)for(const [j,name] of columns.entries())if(r[j])content.child(field(name,r[j]));
  });
}
function overview(r,content,view){
  const c=r.config;
  const label=c.settings.map(x=>x.key+" "+x.value).join("   ·   ");
  if(label)content.child(paragraph(label));
  const setup=r.setup;
  const tables=setup?.tables??[];
  for(const s of setup?.info??[])if(s.startsWith("Projected round"))content.child(paragraph(s).text_color(theme().muted));
  if(!tables.length){
    content.child(muted("Original projection unavailable · showing the saved assignments"));
    const stages=c.planned.length?c.planned:c.crews.map(x=>({...x,stage:x.kind}));
    if(stages.length)tabulate(content,{columns:["Stage","Model","Harness","Effort","Agents"],rows:stages.map(x=>[x.stage,x.model,x.harness,x.effort,x.count])},view,"saved");
    for(const f of c.finders)content.child(field("Finder",[f.bundle,f.run?.model,...(f.angles??[])].filter(Boolean).join(" · ")));
  }
  const titles={Stage:"Stages",Finder:"Finders",Guarantee:"Guarantees",Model:"Cost projection",File:"Files and risk"};
  tables.forEach((table,i)=>{
    content.child(heading(titles[table.columns[0]]||"Plan"));
    tabulate(content,table,view,String(i));
    if(table.columns[0]==="Model")for(const s of setup.info)if(s.startsWith("Projected cost"))content.child(paragraph(s));
  });
  if(c.guarantees.length)content.child(heading("Guarantees"));
  for(const g of c.guarantees)content.child(field(g.id||"Guarantee",g.statement||JSON.stringify(g)));
}
function bounds(r,content){
  if(!r.bounds?.length)content.child(muted("No bounds recorded in this round yet."));
  for(const [i,b] of (r.bounds??[]).entries()){
    const row=v_flex().px(8).py(7).gap(4).flex_none();
    row.child(paragraph((i+1)+". "+(b.guards||b.statement||JSON.stringify(b))).font_medium())
       .child(muted([b.file,b.line].filter(Boolean).join(":")));
    for(const rep of Array.isArray(b.reports)?b.reports:[])row.child(field("Finder "+(rep.finder??"—"),rep.settled_by||rep.evidence||"Reported"));
    content.child(row).child(div().h(1).bg(theme().border));
  }
}

export function stageGroups(r) {
  // Preserve the recorded phases. A solo or triage job has its own workflow.
  const names={planner:"Plan",finder:"Find",reflector:"Reflect",drafter:"Draft"};
  const groups=new Map();
  const simple=r.stages.some(s=>s.kind==="solo"||s.kind==="triage");
  if (!simple) groups.set("Plan",[]);
  for (const {kind} of r.stages) {
    const title=names[kind]??(kind.charAt(0).toUpperCase()+kind.slice(1));
    if(!groups.has(title)) groups.set(title,[]);
    const keys=groups.get(title);
    if(!keys.includes(kind)) keys.push(kind);
  }
  if(!simple && !groups.has("Draft")) groups.set("Draft",[]);
  return [...groups];
}

// Checkpoints report work in progress. Only verdicts establish outcomes.
// Related file matches are never assignments or completed work.
export function judgeInfo(s,r) {
  const name=s.name??s.label;
  const match=name.match(/^([^:]+?)(?:\+(\d+))?:(.+)$/);
  const file=match?.[1]??name;
  const more=Number(match?.[2]??0);
  const tag=match?.[3]??"";
  const role=/:settle(?:-\d+)?$/.test(name)?"Tie-break":
    /:second(?:-\d+)?$/.test(name)?"Second pass":/:more(?:-\d+)?$/.test(name)?"Continuation":
    s.wave==="followup"?"Follow-up":s.wave==="reflect"?"Reflection":"Judge";
  const linked=[];
  for(const f of r.findings??[]){
    const verdict=f.judges?.find(j=>j.label===s.label);
    if(verdict)linked.push({f,verdict});
  }
  const related=[],seen=new Set();
  for(const c of r.candidateContext??[]){
    if(c.origin && s.wave && c.origin!==s.wave)continue;
    if(c.file.split("/").pop()!==file && !linked.some(({f})=>f.file===c.file) &&
      !(more && s.locations?.includes(c.file+":"+c.line)))continue;
    if(linked.some(({f,verdict})=>f.file===c.file && f.line===c.line &&
        [verdict.summary,f.title].includes(c.summary) && !c.check && !c.evidence))continue;
    const key=[c.file,c.line,c.summary].join("\n");
    if(seen.has(key))continue;
    seen.add(key);
    related.push(c);
  }
  const focus=tag.split(":")[0].replace(/-\d+$/,"");
  const scope=file+(more?" +"+more+" "+(more===1?"file":"files"):"");
  const topic=linked[0]?.verdict.summary || linked[0]?.f.title || related[0]?.summary;
  const assigned=Number.isSafeInteger(s.assigned) && s.assigned>0?s.assigned:null;
  const judged=new Set(linked.filter(({f,verdict})=>/^[1-9]\d*$/.test(String(f.index)) && verdict.state)
    .map(({f})=>String(f.index))).size;
  const live=s.state==="running";
  const c=live?s.current:null;
  const current=c?"#"+c.index+" · "+[c.file.split("/").pop(),c.line].filter(Boolean).join(":"):null;
  const progress=s.completed?.length??judged;
  const known=progress>0 || s.completed!=null;
  const count=assigned!=null && progress<=assigned?(known?progress:"—")+"/"+assigned:
    known?progress+" judged":"—";
  const workload=assigned!=null && progress<=assigned?count+(live?" reported":" judged"):known?count:"Count unknown";
  return {role,linked,related,scope,topic,count,workload,current,assigned,judged,focus:focus && !/^\d+$/.test(focus)?focus:""};
}

function scanTitle(value) {
  const text=String(value??"").replace(/\s+/g," ").trim();
  const sentence=text.split(/(?<=[.!?])\s+/)[0];
  if(sentence.length<=104)return sentence;
  return sentence.slice(0,103).replace(/\s+\S*$/,"")+"…";
}

function drafts(r) {
  return r.files.filter(f=>/^(?:comment|draft)(?:[_.-].*)?\.md$/i.test(f));
}

const sections=["Plan","Workflow","Bounds","Findings","Configuration","Artifacts"];
export class Dialog {
  constructor(p,cx) {
    this.p=p;
    this.handle=cx.focus_handle();
    if(p.screen==="detail")this.handle.focus();
    if(p.screen==="new"){
      cx.bind_keys([{keystroke:"ctrl-enter",action:"ws_run",context:"ReviewComposer"},
        {keystroke:"ctrl-shift-enter",action:"ws_plan",context:"ReviewComposer"}]);
    }
    if(p.screen==="new")this.editor=new ReviewEditor(cx,readRound,p.custom);
    this.page=p.page==="Read"?"Findings":p.page??"Plan";
    this.query=p.screen==="archive"?(p.path??""):"";
    if(p.screen==="budget"){
      this.provider="claude";
      this.cap=InputState.new({placeholder:"USD limit"});
      this.input=TextareaState.new({rows:3,placeholder:"Describe a one-off task…"});
      for(const f of [this.cap,this.input])f.on("change",(_,cx)=>cx.notify());
      this.cap.focus();
    }
    if (p.screen==="new" || p.screen==="archive") {
      this.input=p.screen==="new"?TextareaState.new({rows:2,placeholder:"owner/repo#283, PR links, or a request like ‘all recent PRs in owner/repo’"}):
        InputState.new({value:this.query,placeholder:"Filter by project, PR number, slug or round"});
      this.input.on("change",(_,cx)=>{this.query=this.input.value();
        if(p.screen==="archive"){
          const stamp=this.query;
          cx.timer.after(220,cx=>{if(this.query===stamp)this.loadStats(cx);});
        }
        cx.notify();});
      this.input.focus();
    }
    if (p.screen==="archive"){this.days=0;this.loadStats(cx);}
    if (p.screen==="detail") {
      this.request(cx,async()=>{
        this.path=p.path??(await readRound())[0]?.path;
        if (!this.path) throw Error("No local review logs yet.");
        const review=await readRound(this.path);
        if(p.stage)this.openStage(p.stage,review,cx,p.job);
        if(p.finding!=null)this.item=p.finding;
        if(p.page==="Read")this.item=[...review.findings].sort((a,b)=>Number(a.index)-Number(b.index))[0]?.index;
        return review;
      });
      cx.timer.after(500,cx=>{if(this.path)this.findChat(cx);});
      cx.timer.every(3500,cx=>{if(this.path&&!this.origin&&!this.chatPending)this.findChat(cx);});
      cx.timer.every(1000,cx=>{
        if(!this.path || this.file || this.busy)return;
        if(this.data?.status!=="running" && Date.now()-(this.lastPoll??0)<3500)return;
        this.lastPoll=Date.now();
        this.request(cx,()=>readRound(this.path));
      });
    }
  }

  request(cx,fn) {
    const ticket=this.ticket=(this.ticket??0)+1;
    this.busy=true;
    cx.spawn(async cx=>{
      try {
        const data=await fn();
        if(ticket===this.ticket) {this.data=data;this.error=null;}
      } catch(e) {
        if(ticket===this.ticket) this.error=e.message;
      } finally {
        if(ticket===this.ticket) {this.busy=false;cx.notify();}
      }
    });
  }

  start(mode,ref,batch) {
    if (!local() || this.started || this.voice) return;
    const options=this.editor.validated(batch);
    if(!options)return;
    this.started=true;
    const refs=batch?[...this.query.matchAll(/\b([\w-]+\/[\w.-]+)(?:#|\/pull\/)([1-9]\d*)\b/g)]:[];
    const subject=ref||(refs.length?refs[0][1]+"#"+refs[0][2]+(refs.length>1?" +"+(refs.length-1):""):"Batch");
    const name=(mode==="plan"?"Plan":"Review")+" · "+subject;
    followReview(local(),name,ref,refs.map(m=>m[1]+"#"+m[2]));
    run("tab.new",{space:local().id,folder:root(),name,
      argv:[session(),"start","--id-env","HC_TERMINAL_ID","claude",mode,ref||this.query.trim(),JSON.stringify(options)]});
    closeOverlay(this.p.overlay);
  }

  field() {
    return Input.new(this.input).h(38).px(11).rounded(8).border_1().border_color(theme().accent).bg(theme().background).text_size(13);
  }

  budget(){
    const usd=this.cap.value().trim(),prompt=this.input.value().trim();
    const ready=!!local()&&!!prompt&&/^[0-9]{1,9}(?:\.[0-9]{1,6})?$/.test(usd)&&Number(usd)>0&&!this.voice;
    return v_flex().gap(12)
      .child(line().children(["claude","vibe"].map(id=>button("cap-"+id,labels[id],(_,cx)=>{this.provider=id;cx.notify();},this.provider===id)))
        .child(fill()).child(text("$",14)).child(Input.new(this.cap).w(115).h(34).px(8).rounded(6).border_1().border_color(theme().border)))
      .child(line().child(muted("Limit")).children([1,2,5,10,20,50].map(n=>button("usd-"+n,"$"+n,(_,cx)=>{this.cap.set_value(String(n));cx.notify();},Number(usd)===n))))
      .child(Textarea.new(this.input).h(98).px(12).py(8).rounded(8).border_1().border_color(theme().border).bg(theme().background))
      .child(muted("One noninteractive run, using the agent’s own cost limit."))
      .child(muted("A request in progress may finish above the limit."))
      .child(line().child(mic(this,this.input)).child(fill()).child(button("start-budget","Run task",()=>{
        if(!ready||this.started)return;
        this.started=true;
        run("tab.new",{space:local().id,folder:root(),name:labels[this.provider]+" · $"+usd,
          argv:[session(),"start","--id-env","HC_TERMINAL_ID","budget",this.provider,usd,prompt]});
        closeOverlay(this.p.overlay);
      },true,!ready)));
  }

  launch() {
    const ref=target(this.query);
    const batch=!ref && !!this.query.trim();
    return this.editor.render(this,ref,batch,!!local(),{button,line,muted,text,fill,scroll,paragraph,mic});
  }
  loadStats(cx){
    this.request(cx,()=>readRound("stats",String(this.days),this.query.trim()));
  }
  archive() {
    const data=this.data??{},rows=data.list??[],t=theme();
    const metric=(label,n,ink=t.foreground)=>v_flex().flex_1().gap(3).child(muted(label))
      .child(text(n??"—",20).font_semibold().text_color(ink));
    return v_flex().flex_1().min_h(0).gap(12)
      .child(line().child(fill().child(this.field())).children([7,30,90,0].map(n=>button("days"+n,n?n+" days":"All time",(_,cx)=>{
        this.days=n;this.loadStats(cx);
      },this.days===n))))
      .child(line().gap(18).py(8)
        .child(metric("Review rounds",data.rounds)).child(metric("Targets",data.targets))
        .child(metric("Findings",data.findings)).child(metric("Confirmed",data.confirmed,green()))
        .child(metric("Refuted",data.refuted)).child(metric("Runner time",data.minutes==null?"—":Math.floor(data.minutes/60)+"h "+data.minutes%60+"m")))
      .child(muted(this.busy?"Updating…":"Based on last log activity · "+(data.withFindings??0)+" rounds with structured findings · counts include repeat reviews"))
      .child(scroll("history-"+this.days).children(rows.map(r=>selectable(r.path,()=>show("detail",r.path,"Plan",{historyOverlay:this.p.overlay}))
        .child(muted(dayMonth(r.updated)).w(84))
        .child(text(r.id).w(195).truncate().text_color(t.accent).tooltip(r.id))
        .child(fill().truncate().child(r.title).tooltip(r.title))
        .child(text(r.confirmed+" confirmed").w(91).text_right().text_color(r.confirmed?green():t.muted))
        .child(muted(r.minutes+"m").w(48).text_right()).child(muted(r.status).w(65).text_right()))));
  }

  graph(r) {
    const t=theme();
    const graph=h_flex().gap(5).flex_none();
    const parts=stageGroups(r);
    for (const [i,[title,kinds]] of parts.entries()) {
      const stages=r.stages.filter(s=>kinds.includes(s.kind));
      const count=stages.filter(s=>["done","cached"].includes(s.state)).length;
      const failed=stages.some(s=>["died","stopped"].includes(s.state));
      const cached=stages.filter(s=>s.state==="cached").length;
      const active=this.filter?.title===title || (title==="Plan" && this.page==="Plan");
      const live=stages.filter(s=>s.state==="running").length;
      const color=live?t.accent:failed?t.blocked:!stages.length?t.dim:count===stages.length?green():t.accent;
      const summary=live?[live+" running",count?count+" done":""].filter(Boolean).join(" · "):
        failed?"Stopped":stages.length?(cached===stages.length?"Cached":count+"/"+stages.length+" done"):
        title==="Plan"?(r.setup?.tables?.length?"Projection":"Assignments"):drafts(r).length?"Available":"Pending";
      if(i)graph.child(text("→").text_color(t.dim));
      graph.child(v_flex().id("node-"+i).flex_1().min_w(0).gap(2).px(8).py(5).rounded(6)
        .bg(active?t.selected:t.raised).cursor_pointer().hover(s=>s.bg(t.hover))
        .on_click((_,cx)=>this.openStage(title,r,cx))
        .child(line().child(div().size(6).rounded_full().bg(color)).child(text(title,12).font_semibold()))
        .child(div().text_size(11.5).truncate().text_color(live?t.accent:t.muted).child(summary)));
    }
    return graph;
  }
  openStage(title,r,cx,job) {
    const kinds=stageGroups(r).find(([name])=>title===name)?.[1]??[];
    if(title==="Plan" && !job)return this.select("Plan",cx);
    if(title==="Draft" && !job) {
      this.select("Artifacts",cx);
      this.filter={title,kinds};
      const files=drafts(r);
      if(files.length===1)this.readFile(files[0],cx);
      return;
    }
    this.select("Workflow",cx);
    this.filter={title,kinds};
    this.selected=job??null;
  }

  readFile(file,cx) {
    this.file=file;
    this.body=null;
    cx.spawn(async cx=>{
      let body;
      try {body=await readRound(this.path,file);} catch {body="File unavailable";}
      if(this.file===file){this.body=body;cx.notify();}
    });
  }

  jobDetails(s,r,t) {
    const box=v_flex().w_full().flex_none().px(10).py(5).gap(3).bg(t.raised).rounded(6);
    const add=(label,parts)=>{
      const value=parts.filter(x=>x!=null && x!=="").join(" · ");
      if(value)box.child(h_flex().w_full().gap(6).py(1).flex_none()
        .child(muted(label).w(98)).child(fill().child(paragraph(value).text_size(12).line_height("17px"))));
    };
    const judge=s.kind==="judge"?judgeInfo(s,r):null;
    if(judge?.focus)add("Focus",[judge.focus]);
    if(!judge && s.name!==s.kind)add("Task",[s.name]);
    add("Run",[s.harness,s.attempts>1?s.attempts+" attempts":null,
      Number.isFinite(s.cost)?"$"+s.cost.toFixed(3):null]);
    const finder=r.config.finders.find(f=>f.label===s.label || f.label===s.label.split("@")[0]);
    const files=[...(s.files??[])];
    if(finder){
      add("Scope",[finder.bundle,...finder.angles]);
      const ids=[...finder.owns,...finder.checks];
      for(const g of r.config.guarantees.filter(g=>ids.includes(g.id)))add(g.id,[g.statement]);
    }
    if(files.length)add("Files",[files.join("\n")]);
    const usage=[["input_tokens","in"],["output_tokens","out"],["cache_read_input_tokens","cache read"],
      ["cache_creation_input_tokens","cache written"]].filter(([k])=>Number.isFinite(s[k]))
      .map(([k,name])=>s[k].toLocaleString()+" "+name);
    add("Tokens",usage);
    const events=s.events??[];
    const beats=events.filter(e=>e.event==="running");
    const names={start:"Started",done:"Finished",offline:"Offline",cached:"Cached",died:"Stopped"};
    add("Activity (UTC)",events.filter(e=>e.event!=="running" || e===beats.at(-1))
      .map(e=>e.at+"  "+(names[e.event]??"Last heartbeat")));
    if(s.note)add("Note",[s.note]);
    if(!judge)return box;
    if(!this.error && s.state==="running")add("Current",[judge.current?"#"+s.current.index+" · "+[s.current.file,s.current.line].filter(Boolean).join(":"):"Not reported"]);
    if(s.completed?.length && s.state==="running")add("Completed",[s.completed.map(n=>"#"+n).join(", ")]);
    if(judge.linked.length){
      const totals=new Map();
      for(const {verdict} of judge.linked){
        const state=String(verdict.state||"Unverified").toLowerCase();
        totals.set(state,(totals.get(state)??0)+1);
      }
      box.child(line().pt(2).child(muted("Verdicts").w(96))
        .children([...totals].map(([state,n])=>text(n+" "+state).font_medium().text_color(state==="confirmed"?green():t.muted))));
    }
    if(judge.assigned==null)add("Assigned",["No batch size recorded."]);
    const location=(file,n)=>[file?.split("/").pop(),n].filter(Boolean).join(":");
    for(const {f,verdict} of judge.linked){
      const state=verdict.state||"Unverified";
      box.child(selectable("judge-result-"+f.index,(_,cx)=>{
        this.select("Findings",cx);this.item=f.index;
      }).py(3).px(0).child(muted("#"+f.index).w(32)).child(text(location(f.file,f.line)).w(180).truncate().font_medium())
        .child(fill().truncate().child(scanTitle(verdict.summary||f.title)))
        .child(text(state.toLowerCase()).text_color(state==="CONFIRMED"?green():t.muted)).child(muted("›")));
    }
    if(!judge.current && !judge.linked.length && !judge.related.length)
      add("Scope",["The runner has not linked a candidate or verdict to this batch."]);
    if(judge.related.length)box.child(muted("Related by file · "+judge.related.length+" "+(judge.related.length===1?"match":"matches")).pt(3));
    for(const [i,c] of judge.related.entries()){
      const key=s.label+"-"+i;
      const expanded=this.candidate===key;
      box.child(selectable("candidate-"+i,(_,cx)=>{this.candidate=expanded?null:key;cx.notify();})
        .px(2).py(3).when(expanded,e=>e.bg(t.selected))
        .child(muted((expanded?"▾ ":"▸ ")+(i+1)).w(30))
        .child(text(location(c.file,c.line)).w(180).truncate().font_medium())
        .child(fill().truncate().child(expanded?[c.file,c.line].filter(Boolean).join(":"):scanTitle(c.summary)))
        .child(muted([c.band,c.finder].filter(Boolean).join(" · ")).max_w(140).truncate()));
      if(!expanded)continue;
      if(c.angle)add("Angle",[c.angle]);
      add("Summary",[c.summary]);
      const seen=new Set([c.summary.trim()]);
      for(const [label,value] of Object.entries({"How to check":c.check,Trigger:c.trigger,
        Scenario:c.scenario,Mechanism:c.mechanism,Source:c.quote,Checked:c.checked,Evidence:c.evidence,Reproduction:c.proof})){
        if(!value || seen.has(value.trim()))continue;
        seen.add(value.trim());
        if(label==="Evidence")box.child(evidence(value,true));else add(label,[value]);
      }
    }
    return box;
  }

  timeline(s,r,t){
    const track=div().w(152).h(6).flex_none().rounded(3).relative();
    if(!Number.isFinite(s.from)||!Number.isFinite(s.to))return track.tooltip("No start time recorded");
    const scale=152/Math.max(1,r.span);
    const left=Math.min(149,Math.max(0,Math.round(s.from*scale)));
    const width=Math.min(152-left,Math.max(3,Math.round((s.to-s.from)*scale)));
    const color=s.state==="running"?t.accent:s.state==="done"?green():s.state==="cached"?t.muted:t.blocked;
    return track.bg(t.raised).tooltip([s.started,s.ended||s.state].filter(Boolean).join(" – ")+" UTC")
      .child(div().absolute().left(left).top(0).w(width).h(6).rounded(3).bg(color));
  }

  findChat(cx,open=false){
    if(!this.path||!local()||this.chatPending)return;
    this.chatPending=true;
    cx.notify();
    cx.spawn(async cx=>{
      try{
        const active=terminals().filter(t=>t.state==="live"&&t.pid&&/^t[a-z0-9]+$/.test(t.address));
        const info=await readRound("chat",this.path,...active.map(t=>t.address+":"+t.pid));
        const prev=this.origin;
        this.origin=info;
        const isOriginal=v=>["resume","focus"].includes(v?.kind);
        if(open&&(isOriginal(prev)!==isOriginal(info)||prev?.kind==="resume"&&info.kind==="resume"&&prev.id!==info.id)){this.chatError="Session state changed. Check the chat action again.";return;}
        if(open&&local()&&!this.started){
          if(info.kind==="focus"){
            if(panes().some(p=>p.terminal===info.terminal)){
              run("agent.focus",{terminal:info.terminal});
              setShared("workspace.focusChat",{address:info.terminal,until:Date.now()+2600});
            }else run("terminal.peek",{terminal:info.terminal});
          }else{
            const r=this.data;
            run("tab.new",{space:local().id,folder:root(),name:r.target?r.target.repo+"#"+r.target.number:r.project,
              argv:[session(),"start","--id-env","HC_TERMINAL_ID","claude","review-chat",this.path,info.id||"context"]});
          }
          this.started=true;
          closeOverlay(this.p.overlay);
        }
      }catch(e){this.origin={kind:"retry"};this.chatError="Could not check the original conversation.";}
      finally{this.chatPending=false;cx.notify();}
    });
  }
  chatButton(){
    const kind=this.origin?.kind;
    const label={retry:"Retry chat lookup",focus:"Open chat",resume:"Resume chat",context:"New chat with review",external:"New chat with review"}[kind]||"Finding chat…";
    return button("review-chat",label,(_,cx)=>this.findChat(cx,kind!=="retry"),false,this.chatPending||!kind)
      .tooltip(this.chatError||(kind==="external"?"Original chat is running outside this workspace":kind==="context"?"No unique session match. Open a fresh chat with the review path.":"Return to the original Claude conversation"));
  }
  detail() {
    const r=this.data,t=theme();
    if(!r) return muted(this.error?"":"Reading review…");
    const c=r.config;
    if(this.page==="Findings"&&this.item!=null){
      const f=r.findings.find(x=>x.index===this.item);
      if(f)return reading(r,f,(_,cx)=>{this.item=null;cx.notify();},this);
    }
    const panel=v_flex().flex_1().min_h(0).gap(6)
      .child(line().child(text(r.target?r.target.repo+"#"+r.target.number:r.project,14).text_color(t.accent)
          .when(!!r.target,e=>e.id("open-pr").cursor_pointer().hover(s=>s.underline())
            .on_click((_,cx)=>cx.open_url("https://github.com/"+r.target.repo+"/pull/"+r.target.number))))
        .child(muted(r.round)).child(fill())
        .when(!!r.recordedUSD,e=>e.child(muted("$"+r.recordedUSD.amount.toFixed(2)+(r.recordedUSD.priced<r.recordedUSD.total?" partial":" recorded")).tooltip(r.recordedUSD.priced+" of "+r.recordedUSD.total+" calls reported cost · excludes cached calls")))
        .child(text(r.status==="report"?"Report saved":r.status,13).font_semibold()).child(muted(r.span+" min in runner")))
      .child(div().text_size(17).font_semibold().truncate().child(r.title))
      .child(this.graph(r))
      .child(line().child(muted(r.candidates+" candidate "+(r.candidates===1?"file":"files")+" · "+r.verdicts+" verdict "+(r.verdicts===1?"file":"files")))
        .children(Object.entries(r.totals).map(([k,n])=>text(n+" "+k).text_color(k==="confirmed"?green():t.muted))))
      .when(!!r.failure,e=>e.child(text(r.failure).text_color(t.blocked)))
      .child(line().gap(4).border_b(1).border_color(t.border).children(sections.map((name,i)=>
        h_flex().id("section-"+name).h(29).items_center().px(7).gap(4).cursor_pointer()
          .hover(s=>s.bg(t.hover)).text_color(this.page===name?t.foreground:t.muted)
          .when(this.page===name,e=>e.border_b(2).border_color(t.accent))
          .on_click((_,cx)=>this.select(name,cx))
          .child(muted(String(i+1))).child(text(name==="Findings"?"Findings "+r.findings.length:name==="Bounds"?"Bounds "+(r.bounds?.length??0):name==="Workflow"?"Timeline":name))
      )));
    const content=scroll("body-"+this.page+"-"+(this.filter?.title??"all"));
    if(this.page==="Plan")overview(r,content,this);
    else if(this.page==="Bounds")bounds(r,content);
    else if(this.page==="Workflow") {
      const counts=r.stages.some(s=>s.kind==="judge" && (!this.filter || this.filter.kinds.includes(s.kind)));
      content.child(line().px(6)
        .child(this.filter?div().id("all-stages").w(85).text_color(t.accent).cursor_pointer().hover(s=>s.underline())
          .on_click((_,cx)=>this.select("Workflow",cx)).child("‹ All stages"):muted("Stage").w(85))
        .child(fill().child(muted(this.filter?.title==="Judge"?"Review scope":"Subagent task")))
        .when(counts,e=>e.child(muted("Done / total").w(96).text_center()))
        .child(muted("Model and effort").w(160)).child(muted("Timeline").w(152)).child(muted("Elapsed").w(70).text_right()).child(muted("Status").w(66).text_right()));
      const ordered=[...r.stages.entries()].sort((a,b)=>Number(b[1].state==="running")-Number(a[1].state==="running"));
      if(this.p.job===this.selected && this.selected)ordered.sort((a,b)=>Number(b[1].label===this.selected)-Number(a[1].label===this.selected));
      for(const [i,s] of ordered) {
        if (this.filter && !this.filter.kinds.includes(s.kind)) continue;
        const judge=s.kind==="judge"?judgeInfo(s,r):null;
        const row=selectable("stage-"+i,(_,cx)=>{this.candidate=null;this.selected=this.selected===s.label?null:s.label;cx.notify();}).py(4).px(6);
        row.when(s.state==="running",e=>e.bg(t.selected)).child(text((this.selected===s.label?"▾ ":"▸ ")+(judge?.role??s.kind),12).w(85).truncate().font_medium())
          .child(v_flex().flex_1().min_w(0).child(div().truncate().child(judge?.scope??s.name).tooltip(s.label))
            .when(!!judge?.current && !this.error,e=>e.child(div().text_size(11.5).text_color(t.accent).truncate().child("Now "+judge.current)))
            .when(!!judge?.topic && !judge.current && s.state!=="running" && this.selected!==s.label,e=>e.child(div().text_size(11.5).text_color(t.muted).truncate()
              .child((judge.linked.length?"":"Related · ")+scanTitle(judge.topic)))))
          .when(counts,e=>e.child(text(judge?.count??"",13).w(96).text_center().font_semibold()
            .text_color(judge && s.state==="running"?t.accent:t.foreground)))
          .child(muted([s.model||"Unrecorded",s.effort].filter(Boolean).join(" · ")).w(160).truncate().tooltip([s.model,s.effort].filter(Boolean).join(" · "))).child(this.timeline(s,r,t)).child(text(elapsed(s)).w(70).text_right())
          .child(text(s.state).w(66).text_right().text_color(["stopped","died"].includes(s.state)?t.blocked:s.state==="running"?t.accent:s.state==="done"?green():t.muted));
        content.child(row);
        if(this.selected===s.label)content.child(this.jobDetails(s,r,t));
      }

    } else if(this.page==="Findings") {
      const filters=["All",...new Set(r.findings.map(f=>f.state))];
      content.child(line().children(filters.map(k=>button("filter-"+k,k==="All"?"All":k.toLowerCase(),(_,cx)=>{
        this.state=k;this.item=null;cx.notify();
      },(this.state??"All")===k))));
      if(!r.findings.length)content.child(muted("No structured verdicts. See Artifacts for the original report."));
      for(const f of r.findings) {
        if(this.state && this.state!=="All" && this.state!==f.state)continue;
        const open=this.item===f.index;
        const judges=[...new Set(f.judges.map(j=>j.model||j.batch))].join(", ");
        content.child(selectable("finding-"+f.index,(_,cx)=>{this.item=open?null:f.index;cx.notify();})
          .when(open,e=>e.bg(t.selected))
          .child(text((open?"▾ ":"▸ ")+"#"+f.index).w(48))
          .child(v_flex().flex_1().min_w(0).gap(4)
            .child(div().text_size(13).font_medium().truncate().child(String(f.title)))
            .child(div().truncate().text_color(t.muted).child([f.file,f.line].filter(Boolean).join(":")+"   ·   "+(judges||"Judge unrecorded"))))
          .child(muted(f.band||"")).child(text(String(f.state).toLowerCase()).text_color(f.state==="CONFIRMED"?green():t.muted)));
      }
    } else if(this.page==="Configuration") {
      content.child(heading("Requested configuration"));
      if(c.words||c.command) content.child(text(c.words||c.command));
      content.child(muted(c.settings.map(x=>x.key+" "+x.value).join("   ·   ")));
      for(const [name,items] of Object.entries({"Planned models":c.planned,Crew:c.crews,Bundles:c.bundles,Finders:c.finders,Guarantees:c.guarantees})) {
        if(!items.length) continue;
        content.child(heading(name));
        for(const item of items) content.child(muted(Object.entries({...item,...item.run}).filter(([k,v])=>k!=="run"&&v!=null&&String(v)!=="").map(([k,v])=>k+" "+v).join("  ·  ")));
      }
    } else if(this.file) {
      content.child(line().child(button("back","All files",(_,cx)=>{this.select("Artifacts",cx);})).child(text(this.file)));
      content.child(text(this.body??"Reading…",13));
    } else {

      if(this.filter?.title==="Draft"){
        const files=drafts(r);
        content.child(line().child(heading("Draft")).child(fill())
          .child(button("all-files","All files",(_,cx)=>this.select("Artifacts",cx))));
        if(!files.length)content.child(muted("No draft written yet."));
        for(const f of files)content.child(selectable(f,(_,cx)=>this.readFile(f,cx)).child(text(f,13)));
        for(const s of r.stages.filter(s=>this.filter.kinds.includes(s.kind)))
          content.child(muted([s.model,s.effort,s.state,s.note].filter(Boolean).join(" · ")));
        if(r.last)content.child(muted(r.last));
        return panel.child(content);
      }
      if(!r.files.length) content.child(muted("No Markdown files written yet."));
      for(const f of r.files) content.child(selectable(f,(_,cx)=>this.readFile(f,cx)).child(text(f,13)));
      if(r.last) content.child(heading("Last runner event")).child(muted(r.last));
    }
    return panel.child(content);
  }

  dockReview(){
    if(!this.path)return;
    openProgress({path:this.path});
    closeOverlay(this.p.overlay);
    if(this.p.historyOverlay!=null)closeOverlay(this.p.historyOverlay);
  }
  select(name,cx){
    this.page=name;this.candidate=null;this.item=null;this.filter=null;this.file=null;this.tableKey=null;this.selected=null;this.state=null;cx.notify();
  }
  key(e,cx){
    if(e.modifiers.control||e.modifiers.alt||e.modifiers.platform)return;
    const k=e.key;
    if(this.p.screen!=="detail")return;
    if(k==="escape"&&this.item)this.item=null;
    else if(k==="escape")return;
    else if(/^[1-6]$/.test(k))this.select(sections[Number(k)-1],cx);
    else if(k==="left"||k==="right")this.select(sections[(sections.indexOf(this.page)+(k==="right"?1:5))%6],cx);
    else if(this.page==="Findings"&&["enter","up","down"].includes(k)){
      const list=this.data?.findings?.filter(f=>!this.state||this.state==="All"||this.state===f.state)??[];
      if(!list.length)return;
      const at=list.findIndex(f=>f.index===this.item);
      this.item=list[at<0?0:(at+(k==="up"?-1:1)+list.length)%list.length].index;
    }else return;
    cx.stop_propagation();cx.notify();
  }
  shortcut(mode,cx){
    if(this.p.screen!=="new"||!local()||this.voice||this.started)return;
    const query=this.input.value().trim();
    if(!query||query.length>4000)return;
    this.query=query;
    const ref=target(query);
    cx.stop_propagation();this.start(mode,ref,!ref);
  }
  render() {
    const t=theme(),page=this.p.screen;
    return v_flex().id("dialog-body").track_focus(this.handle).on_key_down((e,cx)=>this.key(e,cx))
      .when(page==="new",e=>e.key_context("ReviewComposer").on_action("ws_run",(_,cx)=>this.shortcut("review",cx)).on_action("ws_plan",(_,cx)=>this.shortcut("plan",cx)))
      .w_full().min_h(0).when(["detail","archive","new"].includes(page),e=>e.h_full())
      .p(page==="detail"?13:page==="new"?16:20).gap(page==="detail"?7:page==="new"?9:14).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(line().child(text(titles[page],17).font_semibold()).child(fill())
        .when(page==="detail"&&!!this.data&&!!local(),e=>e.child(this.chatButton()))
        .when(page==="detail"&&!!this.path&&shared("layout")==="agent-workspace-plus",e=>e.child(
          div().id("dock-review").text_color(t.accent).cursor_pointer().px(5).py(4).hover(s=>s.underline())
            .on_click(()=>this.dockReview()).child("Show on right")))
        .when(page==="detail",e=>e.child(muted(this.page==="Findings"?"↑ ↓  Read findings    ·    4  All findings":"1–6  Sections    ·    ← →  Navigate")))
        .when(page==="new",e=>e.child(this.editor.tabs(button,line)))
        .when(page==="archive",e=>e.child(button("new","New review",()=>show("new"),true)))
        .child(button("close","Close",()=>closeOverlay(this.p.overlay))))
      .when(!!this.error,e=>e.child(text(this.error).text_color(t.blocked)))
      .when(!local()&&page==="new",e=>e.child(muted("Select the local agent-workspace space first.")))
      .child(this[page==="new"?"launch":page]());
  }
}
