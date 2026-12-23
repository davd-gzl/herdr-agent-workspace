import {Refresh,reviewFolder,visible} from "./refresh.js";
import {elapsed,followReview,openProgress} from "./progress.js";
import {coverageStats,coverageView} from "./coverage.js";
import {Changes} from "./changes.js";
import {ReviewEditor,modelIcon} from "./editor.js";
import {standalone} from "./start.js";
import {dayMonth} from "./dates.js";
import {mic} from "./voice.js";
import {settings,fonts,readTextFile} from "herdr";
// Some variable UI fonts render regular and bold identically in GPUI.
export const uiFont=typeof fonts==="function"&&fonts().includes("Liberation Sans")?"Liberation Sans":null;
const green=()=>settings().dark?"#61cf93":"#107648";
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Input, InputState, Textarea, TextareaState, TextView } from "gpui-base";
import { notify, agents, panes, terminals, shared, setShared, closeOverlay, exec, focused, home, openOverlay, props, run, spaces, theme } from "herdr";

const root = () => home()+"/Projects/agent-workspace";
const canReview=()=>!standalone()&&!spaces().some(s=>s.active&&s.machine);
const local = () => !standalone() && spaces().find(s=>s.active && !s.machine && s.folder===root());
const session = () => home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session";
const labels = {claude:"Claude Code",codex:"Codex",vibe:"Mistral Vibe"};
const titles = {work:"Changes",budget:"Run with budget",new:"New review",archive:"Reviews",detail:"Review"};
export function show(screen,path,page="Plan",focus={}) {
  const form=screen==="new"||screen==="work"&&!path&&!focus.archive;
  const large = screen==="detail" || screen==="archive" || screen==="work";
  openOverlay({mod:"workspace-plus",kind:"dialog",width:form?0.9:large?0.93:580,
    ...(form?{height:0.72}:large?{height:0.88}:{}),props:{screen,page,...focus,...(path?{path}:{})}});
}
export function target(raw) {
  const text=raw.trim();
  const m=text.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?(?:[?#][^\s]*)?$/);
  const ref=m?m[1]+"#"+m[2]:text;
  return /^[\w-]+\/[\w.-]+#[1-9]\d*$/.test(ref) ? ref : "";
}

// Authorship is independent of Fix mode. Look up only an opened PR, never a list.
const authors=new Map();
export function checkAuthor(ref,cx,read=readRound){
  const key=target(ref||"").toLowerCase();
  if(!key||authors.get(key)?.until>Date.now())return;
  const row={until:Date.now()+30000};
  authors.set(key,row);
  cx.spawn(async cx=>{
    try{
      const result=await read("author",key);
      if(typeof result.own==="boolean"){
        row.own=result.own;
        row.until=Date.now()+600000;
      }
    }catch{} // Offline reviews stay readable.
    row.checked=true;
    cx.notify();
  });
}
export function yourPR(ref){
  const row=authors.get(ref?.toLowerCase());
  return row?.own===true&&row.until>Date.now();
}
function prLink(ref){
  const [repo,number]=target(ref).split("#");
  if(!number)return text(ref,14);
  const url="https://github.com/"+repo+"/pull/"+number;
  const row=authors.get(ref.toLowerCase());
  const label=yourPR(ref)?"Open your PR":row?.checked&&row.own==null?"Open PR (author unverified)":"Open PR";
  return button("open-pr",label+" · "+repo+"#"+number,(_,cx)=>cx.open_url(url))
    .text_color(theme().accent).tooltip(url);
}

export async function readRound(...args) {
  const r=await exec(home()+"/.local/bin/ws-reviews",args,{cwd:root(),...(["coverage","enqueue"].includes(args[0])?{timeout:35000}:{})});
  if (r.code && args[0]==="source")throw Error(r.stderr?.trim()||"Reviewed file unavailable");
  if (r.code && ["changes","enqueue","config","save-defaults","save-profile","preview","chat","desktop"].includes(args[0]))throw Error(r.stderr?.trim()||"Review configuration unavailable");
  if (r.code && args[0]?.startsWith("early/"))throw Error("Review unavailable. Select the current run in Reviews.");
  if (r.code) throw Error("Waiting for a readable local review log. Check the local Paseo reader if this persists.");
  return JSON.parse(r.stdout);
}

// A review opens the CLI. Only preparing a post needs the editable chat composer.
function reviewView(tab,compose){
  if(!tab||shared("layout")!=="agent-workspace-plus")return;
  const views=shared("workspace.tabViews")??{};
  const mode=compose?"chat":"main";
  if(views[tab]!==mode)setShared("workspace.tabViews",{...views,[tab]:mode});
}

export function focusReviewPane(target,compose=false){
  const zoom=panes().find(p=>p.tab===target.tab&&p.zoomed&&p.pane!==target.pane);
  if(zoom)run("pane.zoom",{pane:zoom.pane});
  reviewView(target.tab,compose);
  run("pane.focus",{pane:target.pane});
  if(compose)setShared("workspace.focusChat",{address:target.terminal,until:Date.now()+2600});
}

// run() has no return value. Use the tab ID from Herdr, never the active tab
// or a title match, since focus can change while the launcher is starting.
async function openTerminalTab(command,args,compose){
  const reply=await exec(home()+"/.local/bin/herdr-app",["do",command,JSON.stringify(args)]);
  const result=JSON.parse(reply.stdout);
  if(reply.code||result.error||!result.tab)throw Error();
  reviewView(result.tab,compose);
  return result.tab;
}

function activeChange(key,ref){
  const pr=target(ref||"");
  if(!key&&!pr)return;
  const live=new Set(terminals().filter(t=>t.state==="live").map(t=>t.address));
  return panes().find(p=>{
    const link=shared("workspace.change."+p.tab);
    return link&&live.has(p.terminal)&&(!link.terminal||p.terminal===link.terminal)&&
      (p.app||shared("workspace.sandboxes")?.[p.terminal]?.ready)&&
      (key&&link.key===key||pr&&link.pr===pr);
  });
}

async function resumeReview(info,r,compose){
  const ref=r.target?.repo?r.target.repo+"#"+r.target.number:r.name||r.project||"Review";
  const subject=r.title?.replace(/^(?:fix|feat|chore|refactor|test|docs|perf|ci|build|style)(?:\([^)]*\))?!?:\s*/i,"");
  const name=subject?ref.split("/").pop()+" · "+subject:ref;
  const folder=info.folder;
  const space=local()||spaces().find(s=>!s.machine&&s.folder===folder);
  const argv=[session(),"start","--id-env","HC_TERMINAL_ID","claude","review-chat",info.key,info.id];
  if(folder!==root())argv.unshift("/usr/bin/env","WS_ROOT="+folder);
  if(space)return openTerminalTab("tab.new",{space:space.id,folder,name,argv},compose);
  return openTerminalTab("space.new",{machine:"",folder,tab:name,argv},compose);
}

export function chatTip(){return "Open in Herdr · Shift-click to continue a closed session in Claude Desktop";}
export function openReviewTerminal(owner,path,review,cx,post=null,desktop=false){
  if(!path||owner.chatPending)return;
  owner.chatPending=path;
  owner.chatError=null;
  cx.notify();
  cx.spawn(async cx=>{
    const fail=message=>{owner.chatError={path,message};};
    const lookup=()=>readRound("chat",path,...terminals()
      .filter(t=>t.state==="live"&&t.pid&&/^t[a-z0-9]+$/.test(t.address))
      .map(t=>t.address+":"+t.pid));
    let draft;
    try{
      let info=await lookup();
      if(owner.p?.screen==="detail"&&owner.path!==path)return;
      if(info.kind==="external")return fail("This chat is open outside Herdr. End that session before resuming here.");
      if(!info.id||!["focus","resume"].includes(info.kind))return fail("Couldn’t identify the original Claude Code session.");
      if(desktop&&!post){
        if(info.kind==="focus")return fail("End the active Herdr chat with /exit before opening it in Claude Desktop.");
        try{
          const result=await readRound("desktop",path,info.id);
          if(!result.opened)return fail("Claude Desktop did not accept the session.");
        }catch(e){fail(e.message);}
        return;
      }
      if(post){
        const {file,ai,body}=post;
        const current=path.startsWith("early/")?(await readRound(path)).documents?.[file]:await readRound(path,file);
        if(current!==body)return fail("Draft changed. Reopen the comment and check it again.");
        const checked=await lookup();
        if(info.id!==checked.id||info.key!==checked.key||!["focus","resume"].includes(checked.kind))
          return fail("Session changed. Check the chat action again.");
        info=checked;
        draft={id:info.id,address:info.terminal,key:info.key,file,ai,until:Date.now()+60000};
      }
      if(owner.p?.screen==="detail"&&owner.path!==path)return;
      if(draft)setShared("workspace.preparePost",draft);
      let tab;
      if(info.kind==="focus"){
        const target=panes().find(p=>p.terminal===info.terminal);
        if(target){tab=target.tab;focusReviewPane(target,!!post);}
        else tab=await openTerminalTab("terminal.keep",{terminal:info.terminal,place:"tab"},!!post);
      }else tab=await resumeReview(info,review,!!post);
      // Remember the selected round even when the resumed tab has a custom
      // title. Do not bind the other panes in a split to this conversation.
      const terminal=info.terminal||panes().find(p=>p.tab===tab)?.terminal;
      const ref=review.target?.repo?review.target.repo+"#"+review.target.number:review.name;
      if(tab&&path)setShared("workspace.reviewReturn."+tab+"."+(terminal||"single"),{path,ref});
      if(owner.p?.screen==="detail"){
        closeOverlay(owner.p.overlay);
        if(owner.p.historyOverlay!=null)closeOverlay(owner.p.historyOverlay);
      }
    }catch{
      if(draft&&shared("workspace.preparePost")?.until===draft.until)setShared("workspace.preparePost",null);
      fail("Couldn’t open Claude Code. Retry when the review session is available.");
    }finally{owner.chatPending=null;cx.notify();}
  });
}


function locationLink(widget,view,id,file,n){
  if(!file||file==="—")return widget;
  return widget.id("path-"+id).cursor_pointer().text_color(theme().accent).hover(e=>e.underline())
    .tooltip("Preview "+file+(n?":"+n:"")).on_click((_,cx)=>{
      cx.stop_propagation();
      openLocation(view,{file,line:n},cx);
    });
}
function closeSource(view){
  view.source?.code?.release();
  view.source=null;
}
function resolveSource(ref){
  const args=[ref.route,ref.file,String(ref.line)];
  return readRound("source",...args).catch(error=>{
    if(!ref.revision)throw error;
    return readRound("revision",...args).then(file=>{
      if(file.revision!==ref.revision)throw error;
      return file;
    });
  });
}
function openLocation(view,{file,line},cx){
  closeSource(view);
  const ref=view.source={route:view.path,file,line:Number(line??1),revision:view.data?.coverage?.revision};
  cx.notify();
  cx.spawn(async cx=>{
    try{
      const target=await resolveSource(ref);
      if(view.source!==ref)return;
      const value=target.value??await readTextFile(target.path);
      if(view.source!==ref)return;
      if(value==null||value.includes("\0"))throw Error("Cannot preview this file");
      const lines=value.split("\n");
      if(target.line!==ref.line||lines[ref.line-1]==null)throw Error("Line unavailable");
      const start=lines.slice(0,ref.line-1).reduce((sum,x)=>sum+x.length+1,0);
      const t=theme();
      const languages={py:"python",md:"markdown",go:"go",js:"javascript",ts:"typescript",rs:"rust",json:"json"};
      ref.target=target;
      // Native initial selection scrolls by logical line. Wrapping can hide the target.
      ref.code=EditorState.new({readonly:true,value,line_numbers:true,font_size:13,soft_wrap:false,
        language:languages[file.split(".").pop()]??"text",font_family:settings().font_family,
        syntax:{keyword:t.ansi5,string:t.ansi2,comment:t.dim,number:t.ansi3,constant:t.ansi6,type:t.ansi4,function:t.ansi4}});
      ref.code.set_selected_range({start,end:start+lines[ref.line-1].length});
    }catch(e){ref.error=e.message;}
    if(view.source===ref)cx.notify();
  });
}
function openInCode(view,ref,cx){
  if(view.source!==ref||!ref.code||ref.opening)return;
  ref.opening=true;
  ref.error=null;
  cx.notify();
  cx.spawn(async cx=>{
    try{
      const target=await resolveSource(ref);
      if(view.source!==ref)return;
      if(target.path!==ref.target.path||target.revision!==ref.target.revision||target.line!==ref.line)
        throw Error("Reviewed file changed. Reopen the preview.");
      const result=await exec("code",["--goto",target.path+":"+target.line],{cwd:home()});
      if(result.code!==0)throw Error("Could not open VS Code");
    }catch(e){ref.error=e.message;}
    ref.opening=false;
    if(view.source===ref)cx.notify();
  });
}
function withSource(view,main,t){
  const body=(view.widePanel?h_flex():v_flex()).flex_1().min_h(0).gap(5).child(main.min_w(0));
  const ref=view.source;
  if(!ref)return body;
  const box=v_flex().min_h(0).border_color(t.border)
    .when(view.widePanel,e=>e.w("57%").h_full().border_l(1).pl(9))
    .when(!view.widePanel,e=>e.h("54%").w_full().border_t(1).pt(6))
    .child(line().gap(6).pb(6)
      .child(fill().truncate().font_bold().child(ref.file.split("/").pop()+":"+ref.line).tooltip(ref.file))
      .when(!!ref.code&&!!ref.target?.path,e=>e.child(button("vs","Open in VS Code",(_,cx)=>openInCode(view,ref,cx),false,ref.opening)))
      .child(button("dismiss-source","×",(_,cx)=>{closeSource(view);cx.notify();}).tooltip("Close file preview")));
  if(ref.error)box.child(paragraph(ref.error).text_color(t.ansi1));
  if(ref.code)box.child(Editor.new(ref.code).flex_1().min_h(0));
  else if(!ref.error)box.child(muted("Reading…"));
  return body.child(box);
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
const heading=s=>text(s,14).font_bold().pt(5).pb(2);
const isKnown=value=>value!=null && String(value).trim()!=="" && !/^(?:unknown|unavailable|—|-)$/i.test(String(value).trim());
function settingsRow(entries){
  return line().gap(15).flex_wrap().children(entries.filter(({value})=>isKnown(value)).map(({key:label,value,tip})=>{
    const key=label.toLowerCase();
    const name=typeof value==="boolean"?value?"Yes":"No":/^local-[a-f0-9]{10,}$/i.test(value)?"Custom":
      ["second","launched by","planner"].includes(key)?modelName(value):value;
    const t=theme();
    const ink=key==="preset"?t.accent:key==="scope"?(settings().dark?"#c6afff":"#7047af"):
      key==="profile"?green():t.foreground;
    const icon=["launched by","planner"].includes(key)&&modelIcon(value);
    return line().gap(5).child(muted((label[0].toUpperCase()+label.slice(1)).replaceAll("_"," ")))
      .when(!!icon,e=>e.child(icon.size(14)))
      .child(text(name,12.5).font_bold().text_color(ink).tooltip(tip||String(value)));
  }));
}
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
  const labels={how:"Method",where:"Environment",who:"Judges",tried:"Test setup",head:"PR head",base:"Base",fix:"With fix",fixed:"With fix",control:"Control",observed:"Observed",expected:"Expected",result:"Result",before:"Before",after:"After",command:"Command"};
  const chunks=String(value).split(/(?:^|;\s*|\n+)(?=(?:how|where|who|tried|head|base|control|fix|fixed|result|expected|observed|before|after|command):\s)/i).filter(Boolean);
  const setup=[],results=[];
  for(const chunk of chunks){
    const match=chunk.match(/^([a-z]+):\s*/i);
    const key=match?.[1].toLowerCase(),name=labels[key];
    const v=name?chunk.slice(match[0].length):chunk;
    if(["how","where","who","tried","command"].includes(key))setup.push([name,key==="who"?v.replace(/ judges?$/,""):v]);
    else{
      const [main,...controls]=v.split(/,\s+control\s+(?=\w+=)/i);
      results.push([name||"Evidence",main],...controls.map(val=>["Control",val]));
    }
  }
  const t=theme();
  const head=results.find(([key])=>key==="PR head");
  const base=results.find(([key])=>key==="Base");
  if(head&&base&&head[1]===base[1]){
    head[0]="Head & base";
    results.splice(results.indexOf(base),1);
  }
  for(const [label,v] of results){
    const parts=v.split(/\s+(?=\w+=[\d.-]+(?:\s|,|$))/);
    const status=parts.filter(x=>/^\w+=[\d.-]+,?$/.test(x));
    const details=parts.filter(x=>!status.includes(x));
    const row=v_flex().gap(2).px(compact?0:10).py(compact?0:6).rounded(6).bg(t.raised).flex_none();
    if(status.length)row.child(line().child(text(label).font_semibold().w(95)).children(status.map(x=>text(x.replace(/,$/,"").replace("=","  "),13).font_medium())));
    if(details.length)row.child(field(status.length?"":label,details.join(" "),compact));
    box.child(row);
  }
  for(const [label,v] of setup)box.child(field(label,v.replace(/\. (?=[A-Z][a-z]+\s)/g,".\n"),compact));
  return box;
}
// The runner writes a bullet per body finding, then one heading per inline
// anchor. Keep the original for any other format and for exact copy/paste.
function findingReport(markdown){
  const [intro,...parts]=markdown.trim().replace(/\r\n/g,"\n").split(/\n(?=## |- )/);
  if(!/^# Findings in posting order,/.test(intro))return null;
  const records=[];
  for(const part of parts){
    if(part.trim()==="## Body")continue;
    const [header,...lines]=part.trim().split("\n");
    const link=header.match(/^(## |- [^:]+: )(.+?):(\d+)(?: \[gh\]\((https:\/\/github\.com\/[^\s)]+)\))?(.*)$/);
    if(!link)return null;
    // Several findings can share one inline anchor.
    for(const block of lines.join("\n").trim().split(/\n(?=[ \t]*State: )/)){
      if(!block.trim())continue;
      const record=reportRecord(block,link);
      if(!record)return null;
      records.push(record);
    }
  }
  return records.length?{intro,records}:null;
}
function reportRecord(block,link){
    const fields=[];
    for(const line of block.trim().split("\n")){
      const pair=line.trim().match(/^([A-Za-z][A-Za-z ;_-]{0,28}):\s*(.*)$/);
      if(pair)fields.push(pair.slice(1));
      else if(fields.length)fields.at(-1)[1]+="\n"+line.trim();
      else if(line.trim())return null;
    }
    const state=fields.find(([k])=>k==="State")?.[1].match(/^([^,]+), band: (.*?), angle:\s*(.*)$/);
    const summary=fields.find(([k])=>k==="TL;DR")?.[1];
    if(!state||!summary||fields.filter(([k])=>k==="State"||k==="TL;DR").length!==2)return null;
    return {file:link[2],line:Number(link[3]),url:link[4],placement:link[1]==="## "?"Inline":"Body",note:link[5],
      state:state[1],band:state[2],angle:state[3],summary,fields:fields.filter(([k])=>k!=="State"&&k!=="TL;DR")};
}
function difficulty(f,t){
  const level=f?.difficulty;
  const hint=["","Code read or one-line test","Targeted test","Build, integration test or cross-file trace"];
  const name=["","Easy","Medium","Hard"][level];
  return text(name||"Medium*",12).font_semibold()
    .text_color(level===1?green():level===3?t.blocked:name?t.accent:t.muted)
    .tooltip(name?"Difficulty to verify · "+hint[level]:"Difficulty to verify · runner default, no matched rating");
}
function reportRows(content,view,report,t){
  for(const [i,f] of report.records.entries()){
    const id="report-"+i;
    const matches=(view.data?.findings??[]).filter(x=>x.file===f.file&&x.line===f.line&&x.band===f.band);
    const source=matches.length===1?matches[0]:matches.find(x=>x.title===f.summary||x.judges?.some(j=>j.summary===f.summary));
    const format=(key,val)=>val.includes("\x60")?prose(id+"-"+key,val,t,view):paragraph(val);
    const meta=line().flex_wrap().gap(9).child(text(f.band).font_bold())
      .child(difficulty(source,t))
      .child(text(f.state.toLowerCase()).font_semibold().text_color(f.state==="CONFIRMED"?green():t.muted))
      .child(locationLink(text(f.file.split("/").pop()+":"+f.line),view,id,f.file,f.line))
      .child(muted(f.placement).tooltip(f.placement+f.note))
      .when(!!f.url,e=>e.child(text("GitHub ↗").id(id+"-gh").cursor_pointer().text_color(t.accent).on_click((_,cx)=>cx.open_url(f.url))));
    content.child(separator()).child(paragraph(f.summary).font_bold().text_size(15).line_height("21px")).child(meta);
    const main=v_flex().min_w(0).gap(4),proof=v_flex().min_w(0).gap(4);
    const wide=view.wide&&f.fields.some(([k])=>k==="Evidence");
    for(const [key,val] of [["Angle",f.angle],...f.fields]){
      if(!val)continue;
      const box=key==="Evidence"||key==="Artifact"?proof:main;
      box.child(text(key).font_bold().text_color(t.muted).pt(4));
      if(key==="Evidence")box.child(evidence(val,true));
      else if(key==="Details"){
        const [details,...fix]=val.split(/\s+Fix: /);
        box.child(format(key,details));
        if(fix.length)box.child(text("Fix").font_bold().text_color(t.muted)).child(format("fix",fix.join(" Fix: ")));
      }
      else if(key==="Angle"&&val.includes(f.file+":")){
        const [angle,n,...rest]=val.split(" at "+f.file+":");
        if(!rest.length&&/^\d+$/.test(n))box.child(line().flex_wrap().child(paragraph(angle).flex_1())
          .child(locationLink(text("L"+n),view,id+"-angle",f.file,Number(n))));
        else box.child(paragraph(val));
      }
      else box.child(format(key,val));
    }
    content.child(wide?h_flex().items_start().w_full().flex_none().gap(14).pb(6)
      .child(main.flex_1()).child(proof.w("40%").flex_none().border_l(1).border_color(t.border).pl(12)):
      v_flex().w_full().flex_none().gap(4).child(main).child(proof));
  }
}
function framing(slot){
  const code=typeof slot==="string"&&slot.split(":")[0];
  return code==="AB"?"A+B":code==="A"||code==="B"?code:"";
}
function foundBy(f){
  const names=(f.reporters??[]).map(p=>{
    const role=p.role==="find"?["Finder",framing(p.slot)].filter(Boolean).join(" "):stageTitle(p.role);
    return [modelName(p.model),role].filter(Boolean).join(" · ");
  });
  return names.length?[...new Set(names)]:[f.finder].flat().filter(Boolean);
}
function shortLocation(file,n){
  const name=(file||"").split("/").pop(),suffix=n?":"+n:"";
  return (name.length+suffix.length>22?name.slice(0,6)+"…"+name.slice(-(15-suffix.length)):name)+suffix;
}
function credits(names){
  const box=v_flex().min_w(0).gap(1);
  for(const name of names)box.child(paragraph(name).text_size(12).line_height("16px").font_medium().text_color(theme().accent));
  return box;
}
function reading(r,f,owner){
  const t=theme();
  const list=scroll("read-"+f.index).gap(10).px(12);
  list.child(line().child(text("#"+f.index)).child(muted(f.band||"")).child(difficulty(f,t))
    .child(text(f.state.toLowerCase()).font_semibold().text_color(f.state==="CONFIRMED"?green():t.muted)));
  const body=v_flex().w_full().min_w(0).max_w(1060).gap(8).flex_none();
  body.child(paragraph(f.title).text_size(16).font_semibold().line_height("22px"));
  body.child(locationLink(paragraph([f.file,f.line].filter(Boolean).join(":")).text_color(t.muted),owner,"reading-"+f.index,f.file,f.line));
  if(foundBy(f).length)body.child(field("Found by",foundBy(f).join("\n")));
  for(const [i,j] of f.judges.entries()){
    body.child(div().h(1).bg(t.border)).child(field("Judged by",[j.model||"Unknown model",j.batch,j.source,j.state===f.state?null:j.state].filter(Boolean).join(" · ")));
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
function appName(name){
  if(!isKnown(name))return "";
  return ({claude:"Claude Code",vibe:"Mistral Vibe",codex:"Codex"})[name]??name;
}
function tabulate(content,table,view,cxKey){
  const t=theme();
  const {columns,rows}=table;
  const shown=columns[0]==="Finder"?["Finder","Zones","Files","Code lines","Model","Review effort","Angles"]:
    columns[0]==="Stage"?["Stage","Model","Harness","Effort","Agents"]:columns;
  const idx=shown.map(k=>columns.indexOf(k)).filter(i=>i>=0 && rows.some(row=>isKnown(row[i])));
  const render=(values,head=false)=>{
    const row=h_flex().gap(8).px(8).py(4).flex_none().rounded(5).text_size(head?11.5:12.5).when(head,e=>e.bg(t.raised).text_color(t.muted).font_semibold());
    for(const i of idx){
      const key=columns[i],value=key==="Harness"?(head?"App":appName(values[i])):values[i]??"—";
      const v=key==="Stage"&&!head&&columns.includes("Agents")?
        String(value).replace(/ x(\d+)$/, (suffix,n)=>n===String(values[columns.indexOf("Agents")])?"":suffix):value;
      const num=["Agents","Files","Code lines","Finder","+/-","Tier","Score","Effort","Review effort","Harness","Kind"].includes(key);
      const valueCell=div().min_w(0).when(num,e=>e.w(key==="Harness"?104:["Code lines","Review effort"].includes(key)?83:60).flex_none()).when(!num,e=>e.flex_1())
        .when(!head&&i===idx[0],e=>e.font_semibold())
        .when(!head&&key==="Projected USD",e=>e.font_semibold().text_color(t.accent))
        .child(String(v).replace(/(\S{24})(?=\S)/g,"$1\u200b"));
      row.child(!head&&key==="File"?locationLink(valueCell,view,cxKey+"-table-"+v,v,1):valueCell);
    }
    return row;
  };
  content.child(render(columns,true));
  rows.forEach((r,i)=>{
    const k=cxKey+"-"+i;
    const expanded=!view.foldedPlans?.has(k);
    if(idx.length===columns.length){content.child(render(r));return;}
    content.child(render(r).tooltip(expanded?"Hide details":"Show details").id("row-"+k).cursor_pointer().hover(e=>e.bg(t.hover)).on_click((_,cx)=>{
      view.foldedPlans??=new Set();
      if(expanded)view.foldedPlans.add(k);else view.foldedPlans.delete(k);
      cx.notify();
    }));
    if(expanded){
      const short=[];
      for(const [j,name] of columns.entries()){
        if(idx.includes(j)||r[j]==null||r[j]==="—"||r[j]==="")continue;
        const key=({Harness:"App",Knob:"Focus",Reads:"Inputs"})[name]??name;
        const value=name==="Harness"?appName(r[j]):String(r[j]);
        if(value.length<30&&columns[0]==="Finder")short.push({key,value});
        else content.child(line().px(8).gap(6).items_start()
          .child(muted(key).w(70)).child(fill().child(paragraph(value).text_size(12.5).line_height("17px"))));
      }
      if(short.length)content.child(settingsRow(short).px(8).py(2));
      if(i<rows.length-1)content.child(separator());
    }
  });
}
function orderedFindings(findings){
  const rank=f=>f.state==="REFUTED"?2:f.state==="CONFIRMED"?1:0;
  return [...findings].sort((a,b)=>rank(a)-rank(b)||Number(a.index)-Number(b.index));
}
function outcomes(r,view){
  const t=theme(),filters=view.page==="Findings";
  const bar=filters?line().gap(3).flex_wrap():v_flex().min_w(0).flex_none().gap(0);
  const states=[...new Set(orderedFindings(r.findings).map(f=>f.state))];
  if(filters)states.unshift("All");
  for(const state of states){
    const items=state==="All"?r.findings:r.findings.filter(f=>f.state===state);
    const bands=new Map();
    for(const item of items){
      const band=item.band?.trim()||"Unrated";
      bands.set(band,(bands.get(band)??0)+1);
    }
    const ink=state==="CONFIRMED"?green():state==="REFUTED"?t.muted:t.accent;
    const label=state[0]+state.slice(1).toLowerCase();
    const tip=[...bands].map(([band,n])=>band+" × "+n).join(" · ");
    bar.child(selectable("verdict-"+state,(_,cx)=>{
      view.select("Findings",cx);view.state=state;
    }).gap(5).px(7).py(2).text_color(ink).tooltip(filters&&tip?tip:"Show "+label.toLowerCase()+" findings")
      .when(filters&&(view.state??"All")===state,e=>e.bg(t.selected))
      .when(state!=="All",e=>e.child(text(items.length,14).font_bold().when(!filters,e=>e.w(21).text_right())))
      .child(text(label,13).font_semibold().when(!filters,e=>e.w(78)))
      .when(!filters&&!!tip,e=>e.child(paragraph(tip).text_size(12.5).text_color(t.foreground).flex_1())));
  }
  return bar;
}

const hasEvidence=b=>b.reports?.some(x=>[x.settled_by,x.evidence].some(note=>note&&String(note).trim()));
export function modelName(value){
  return String(value??"").replace(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)$/i,(_,family,v,m)=>
    family[0].toUpperCase()+family.slice(1)+" "+v+"."+m)
    .replace(/^mistral-large-(\d+)-(\d+)$/i,"Mistral Large $1.$2")
    .replace(/^mistral-(\d+)-(\d+)-flash$/i,"Mistral Flash $1.$2")
    .replace(/^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/i,(_,v,name)=>"GPT "+v+" "+name[0].toUpperCase()+name.slice(1))
    .replace(/^deepseek-v(\d+)-(\d+)-flash(?:-\d{4})?$/i,"DeepSeek V$1.$2 Flash")
    .replace(/^zai-glm-(\d+)-(\d+)$/i,"GLM $1.$2");
}
// Use one complete, attributed paragraph. Never turn a list, code sample
// or an unexplained option number into the introduction to a review.
function openingParagraph(markdown,heading){
  const source=markdown?.replace(/\r\n/g,"\n")??"";
  const match=heading.exec(source);
  if(!match)return "";
  const lines=source.slice(match.index+match[0].length).trimStart().split(/\n\s*\n/)[0];
  if(/^[ \t]*(?:#|[-*>+]\s|\d+[.)]\s|\x60{3}|~~~|<|\||!\[)/m.test(lines)||/\boption\s+\d/i.test(lines))return "";
  const paragraph=lines.replace(/\s*\n\s*/g," ").trim();
  return paragraph.length<=500?paragraph:"";
}
function prSummary(markdown,r){
  const ref=/^PR:\s*\[([^\]]+)#(\d+)\]/mi.exec(markdown);
  if(ref&&r.target?.repo&&(ref[1].toLowerCase()!==r.target.repo.toLowerCase()||+ref[2]!==+r.target.number))return "";
  const summary=openingParagraph(markdown,/^##[ \t]+(?:TL;?DR|What changes|Summary)[ \t]*\n/im);
  return summary===r.title?"":summary;
}
// The recorded verdict is local to this revision. A finished runner alone
// says nothing about approval, publication or the outcome of external checks.
function blockers(r){
  const raw=r.fix?.reason||"";
  if(!raw.startsWith("Blocking: "))return [];
  const rows=raw.slice(10).replace(/\.$/,"").split(/; (?=row \d+, )/);
  const found=rows.map(row=>{
    const m=/^row (\d+), (.+?) at \x60([^\x60]+)\x60, the merge base behaves differently, so the branch introduces it$/.exec(row);
    return m&&r.findings.find(f=>String(f.index)===m[1]&&f.band===m[2]&&f.state==="CONFIRMED"&&m[3]===f.file+":"+f.line);
  });
  return found.every(Boolean)?[...new Set(found)]:[];
}
function fixChecks(r,left,view,blocking){
  const t=theme(), fix=r.fix;
  if(blocking.length){
    left.child(line().gap(8).child(text(blocking.length+(blocking.length===1?" blocker at review":" blockers at review"),14).font_bold().text_color(t.blocked))
      .child(muted("Introduced by this PR · compared with the merge base")));
  }else if(fix.reason){
    const previous=/^Not blocking, defects the branch did not introduce: row (\d+), (\w+) at \x60[^\x60]+\x60, the merge base shares it(?:; row \d+, \w+ at \x60[^\x60]+\x60, the merge base shares it)*\.$/.exec(fix.reason);
    const reason=previous?(fix.reason.includes("; row ")?"The flagged issues predate":previous[2]+" #"+previous[1]+" predates")+" this PR. No blocking change requested.":fix.reason;
    for(const note of reason.split(/;\s+(?=row \d+, )/)){
      left.child(paragraph(note.replaceAll("\x60","")).when(reason.length<150,e=>e.font_semibold()).when(!!previous,e=>e.tooltip(fix.reason)));
    }
  }
  if(fix.checks){
    left.child(heading("Local checks"));
    for(const note of fix.checks.split(/(?<=\.)\s+(?=[^\n.]{1,60}\b(?:was not run|did not run|skipped)\b)/i)){
      const skipped=/\b(was not run|did not run|skipped)\b/i.test(note);
      left.child(paragraph(note.replace(/^the /,"The ").replaceAll("`",""))
        .when(skipped,e=>e.font_semibold().text_color(t.blocked)));
    }
  }
}
function findingSummary(f,r,view){
  const t=theme(), confirmed=f.state==="CONFIRMED", applied=r.fix?.applied?.[f.index];
  const label=confirmed?f.band||"Confirmed":"Verify";
  const color=!confirmed?t.accent:/^(Critical|Warning)$/i.test(label)?t.blocked:t.muted;
  const meta=line().gap(8).flex_wrap().child(text(label+" #"+f.index,12).font_bold().text_color(color));
  if(f.file&&f.file!=="—")meta.child(locationLink(text([f.file.split("/").pop(),f.line].filter(Boolean).join(":"),12),
    view,"overview-"+f.index,f.file,f.line));
  if(applied)meta.child(text("Applied",12).font_semibold().text_color(green()).tooltip("Applied in "+applied.join(", ")));
  return dataRow("verify-"+f.index,(_,cx)=>{view.select("Findings",cx);view.item=f.index;})
    .border_t(1).border_color(t.border)
    .child(v_flex().flex_1().min_w(0).gap(2).child(meta).child(paragraph(f.title))).child(muted("›"));
}

function overviewModels(r){
  const groups=new Map();
  for(const job of r.stages){
    if(job.state==="cached"||!isKnown(job.model))continue;
    if(!groups.has(job.model))groups.set(job.model,new Set());
    groups.get(job.model).add(stageTitle(job.kind));
  }
  const launch=isKnown(r.launchModel);
  const lead=launch?r.launchModel:r.stages.find(s=>["plan","planner"].includes(s.kind)&&isKnown(s.model))?.model;
  const settings=r.config.settings.filter(({key,value})=>isKnown(value)&&
    !(key==="second"&&(value===lead||groups.has(value))));
  const scope=settings.find(s=>s.key.toLowerCase()==="scope");
  if(scope&&r.adrs?.length){
    const count=r.adrs.length;
    settings[settings.indexOf(scope)]={...scope,value:scope.value+" · "+count+(count===1?" ADR":" ADRs"),
      tip:"Architecture decisions in finder assignments\n"+r.adrs.join("\n")};
  }
  if(lead){
    const roles=groups.get(lead);
    settings.unshift({key:launch?"launched by":"planner",value:lead,tip:roles?lead+" · "+[...roles].join(", "):lead});
    groups.delete(lead);
  }else if(groups.size){
    settings.unshift({key:"agents",value:[...groups.keys()].map(modelName).join(" · ")});
    groups.clear();
  }
  return {settings,workers:groups};
}
function overview(r,content,view,workers){
  const t=theme();
  const files=drafts(r);
  const saved=view.preview;
  const draft=saved && draftParts(saved.body,true);
  const posted=!!draft&&/^Posted: https?:\/\//m.test(saved.body.split("\n\n",1)[0]);
  const left=v_flex().min_w(0).gap(3),right=v_flex().min_w(0).gap(4);
  const summary=r.prSummary;
  if(summary&&!draft?.verdict.includes(summary)){
    content.child(h_flex().gap(10).items_start().w_full().flex_none().px(9).py(3)
      .child(text("PR context",13).line_height("22px").font_bold())
      .child(fill().child(prose("pr-context",summary,t,view).max_w("100%"))));
  }
  if(draft){
    const decision=/^\*\*([^*]+)\*\*\s*/.exec(draft.verdict);
    const color=decision?.[1]==="REQUEST CHANGES"?t.blocked:decision?.[1]==="APPROVE"?green():t.accent;
    content.child(line().bg(t.raised).border_l(3).border_color(color).px(9).py(6)
      .child(text((posted?"Posted":"Draft")+(decision?" · "+decision[1]:""),13).font_bold().text_color(color))
      .child(fill().child(prose("summary-verdict",draft.verdict.slice(decision?.[0].length??0),t,view))));
  }
  const blocking=r.fix&&!draft?blockers(r):[];
  if(r.fix&&!draft)fixChecks(r,left,view,blocking);
  const active=r.stages.filter(s=>s.state==="running");
  if(active.length && !view.error){
    left.child(heading("In progress"));
    for(const [i,s] of active.entries()){
      const judge=s.kind==="judge"?judgeInfo(s,r):null;
      left.child(dataRow("active-"+i,(_,cx)=>view.openStage(stageTitle(s.kind),r,cx,s.label))
        .child(text(stageTitle(s.kind)).font_bold().text_color(t.accent))
        .child(cell(judge?.current||judge?.scope||taskName(s,r))).child(muted(s.model||"")));
    }
  }
  if(r.findings.length){
    left.child(heading("Findings")).child(outcomes(r,view));
    // A full comment below already carries minor findings. Fixes often have no draft.
    const needs=orderedFindings(r.findings).filter(f=>f.state!=="REFUTED"&&
      (!draft||f.state!=="CONFIRMED"||/^(critical|warning)$/i.test(f.band)));
    const priority=f=>f.state!=="CONFIRMED"?0:({critical:1,warning:2,nit:3}[f.band?.toLowerCase()]??4);
    needs.sort((a,b)=>priority(a)-priority(b));
    if(blocking.length)needs.sort((a,b)=>Number(blocking.includes(b))-Number(blocking.includes(a)));
    const count=draft?4:Math.max(8,blocking.length);
    for(const f of needs.slice(0,count))left.child(findingSummary(f,r,view));
    if(r.fix&&!needs.length){
      for(const f of orderedFindings(r.findings).slice(0,4)){
        const reason=f.judges?.find(j=>j.state===f.state&&j.details)?.details;
        const first=typeof reason==="string"?reason.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]:"";
        left.child(dataRow("result-"+f.index,(_,cx)=>{view.select("Findings",cx);view.item=f.index;})
          .items_start().border_t(1).border_color(t.border)
          .child(muted("#"+f.index)).child(v_flex().min_w(0).flex_1().gap(2)
            .child(paragraph(f.title).font_semibold())
            .when(!!first&&first!==f.title&&first.length<=400,e=>e.child(paragraph(first).text_size(12.5))))
          .child(muted("›")));
      }
    }
    if(needs.length>count)left.child(selectable("rest",(_,cx)=>view.select("Findings",cx))
      .child(text("See all findings ›").text_color(t.accent)));
  }
  if(r.coverage){
    const {gaps,tasks,missing,firstGap}=coverageStats(r.coverage);
    const open=[gaps?gaps+(gaps===1?" open check":" open checks"):"",
      tasks?tasks+(tasks===1?" open task":" open tasks"):""].filter(Boolean).join(" · ");
    right.child(heading("Coverage")).child(dataRow("coverage",(_,cx)=>view.select("Bounds",cx)).px(0).py(0)
      .child(fill().child(paragraph(open||(missing?"Review changed functions":"No open checks recorded")).font_semibold()))
      .child(text("Inspect ›").text_color(t.accent)));
    if(firstGap)right.child(paragraph(scanTitle(firstGap.rule)).tooltip(firstGap.rule));
    if(missing)right.child(paragraph(missing+(missing===1?" changed function has":" changed functions have")+" no linked rule.").text_color(t.muted));
    if(r.fix){
      const counts=new Map();
      for(const {state} of r.coverage.items)counts.set(state,(counts.get(state)||0)+1);
      const checks=[...counts].filter(([label])=>["Inspected","Test cited","Verified"].includes(label));
      if(checks.length)right.child(paragraph(checks.map(([label,n])=>n+" "+label.toLowerCase()).join(" · ")).text_color(t.muted));
      const files=r.coverage.files.filter(f=>f.added||f.removed);
      if(files.length){
        right.child(heading("Changed files"));
        for(const f of files.slice(0,6))right.child(dataRow("change-"+f.path,(_,cx)=>{
          view.select("Bounds",cx);view.coverageFilter="All";view.coverageFile=f.path;
        }).px(0).py(1).child(cell(f.path.split("/").pop(),null,false,f.path))
          .when(!!f.added,e=>e.child(text("+"+f.added).text_color(green())))
          .when(!!f.removed,e=>e.child(text("−"+f.removed).text_color(t.blocked))));
      }
    }
  }else if(r.bounds?.length){
    const gaps=r.bounds.filter(b=>!hasEvidence(b));
    const files=[...new Set(gaps.map(b=>b.file?.split("/").pop()).filter(Boolean))];
    right.child(heading("Coverage"));
    right.child(dataRow("coverage",(_,cx)=>{view.select("Bounds",cx);view.onlyGaps=!!gaps.length;}).px(0).py(0)
      .child(fill().child(paragraph(gaps.length?
        gaps.length+(gaps.length===1?" bound needs evidence":" bounds need evidence")+" · "+r.bounds.length+" total":r.bounds.length+(r.bounds.length===1?" bound with evidence":" bounds with evidence")).font_semibold()))
      .child(text("Inspect ›").text_color(t.accent)));
    if(files.length)right.child(muted(files.slice(0,3).join(" · ")+(files.length>3?" +"+(files.length-3):"")).truncate().tooltip(files.join("\n")));
  }
  const calls=r.stages.filter(s=>s.state!=="cached");
  const reused=r.stages.length-calls.length;
  const retried=calls.filter(s=>s.attempts>1);
  const execution=[calls.length?calls.length+(calls.length===1?" agent job":" agent jobs"):"",
    reused?reused+" reused":"",retried.length?retried.length+" retried":""].filter(Boolean);
  if(execution.length){
    right.child(separator()).child(heading("Execution")).child(line().child(cell(execution.join(" · ")))
      .child(selectable("setup",(_,cx)=>view.select("Configuration",cx)).px(0).py(1)
        .child(text("Settings ›").text_color(t.accent))));
    for(const [model,roles] of workers){
      const icon=modelIcon(model);
      right.child(line().flex_wrap().gap(5).child(muted([...roles].join(" + ")))
        .when(!!icon,e=>e.child(icon.size(14)))
        .child(text(modelName(model),12.5).font_semibold().tooltip(model)));
    }
  }
  if(r.fix&&r.files.includes("claims.md"))right.child(selectable("fix-record",(_,cx)=>{
    view.select("Artifacts",cx);view.readFile("claims.md",cx,r);
  }).px(0).py(2).child(text("Full round record ›").text_color(t.accent)));
  if(view.wide && (r.bounds?.length||execution.length) && (r.findings.length||active.length))
    content.child(h_flex().gap(16).items_start().flex_none().child(left.flex_1())
      .child(right.w("34%").pl(14).border_l(1).border_color(t.border)));
  else content.child(left.flex_none()).child(right.flex_none());
  if(files.length){
    content.child(separator()).child(line().child(heading(posted?"Review comment":"Review draft")).child(fill())
      .when(!!saved,e=>e.child(button("open-draft","Original & actions",(_,cx)=>{
        view.select("Artifacts",cx);view.readFile(saved.file,cx,r);
      }))));
    if(saved){
      // The original review keeps the generated navigation links and header.
      const body=draft?.body.replace(/^\[overview\]\([^\n]+\)\n\s*\[GitHub editor\]\([^\n]+\)\n\s*(?=Round: )/,"")??saved.body;
      content.child(documentView(view,"overview-body",body,t));
    }
    else for(const file of files)content.child(selectable("open-"+file,(_,cx)=>{
      view.select("Artifacts",cx);view.readFile(file,cx,r);
    }).child(text(file).text_color(t.accent)));
  }
  if(!r.fix?.verdict && !r.findings.length && !files.length && !active.length){
    if(!r.failure)content.child(paragraph(r.detail||"No verdicts recorded."));
    if(r.files.includes("report.md"))content.child(selectable("open-report",(_,cx)=>{
      view.select("Artifacts",cx);view.readFile("report.md",cx,r);
    }).child(text("Open report ›").text_color(t.accent)));
    planTables(r,content,view);
  }
}

function planTables(r,content,view){
  const c=r.config;
  const setup=r.setup;
  const tables=setup?.tables??[];
  if(!tables.length&&!r.findings.length&&view.page==="Plan"){
    const stages=c.planned.length?c.planned:c.crews.map(x=>({...x,stage:x.kind}));
    if(stages.length)tabulate(content,{columns:["Stage","Model","Harness","Effort","Agents"],rows:stages.map(x=>[x.stage,x.model,x.harness,x.effort,x.count])},view,"saved");
  }
  const titles={Stage:"Planned assignments",Finder:"Finders",Guarantee:"Guarantees",Model:"Cost projection",File:"Files and risk"};
  tables.forEach((table,i)=>{
    const open=!view.closedTables?.has(i);
    content.child(separator());
    content.child(selectable("table-"+i,(_,cx)=>{
      view.closedTables??=new Set();
      if(open)view.closedTables.add(i);else view.closedTables.delete(i);
      cx.notify();
    }).py(2).child(text(open?"▾":"▸").text_color(theme().accent))
      .child(text(titles[table.columns[0]]||"Plan",13).font_bold()).child(muted(table.rows.length)));
    if(!open)return;
    if(i===0)for(const s of setup.info??[])if(s.startsWith("Projected round"))content.child(paragraph(s).text_color(theme().muted));
    tabulate(content,table,view,String(i));
    if(table.columns[0]==="Model")for(const s of setup.info)if(s.startsWith("Projected cost"))content.child(paragraph(s));
  });
}

// Shared rows for the launch configuration and measured assignments.
function configuration(r,content,view){
  const c=r.config;
  if(c.settings.length)content.child(settingsRow(c.settings));
  planTables(r,content,view);
  if(c.words||c.command)content.child(field("Request",c.words||c.command,true));
  // The launch profile can cover roles missing from the round's assignments.
  // Only show the extra roles or differing values.
  const plan=r.setup?.tables?.find(table=>table.columns[0]==="Stage");
  const planned=c.planned.filter(item=>!plan?.rows.some(row=>
    String(row[0]).replace(/ x\d+$/,"")===item.stage &&
    [["Model","model"],["Harness","harness"],["Effort","effort"]].every(([column,k])=>
      !isKnown(item[k]) || row[plan.columns.indexOf(column)]===item[k])));
  for(const [name,items] of Object.entries({"Planned models":planned,"Recorded agents":c.crews,
      Bundles:c.bundles,Finders:c.finders,Guarantees:c.guarantees})){
    if(!items.length)continue;
    content.child(separator()).child(heading(name));
    const models=["Recorded agents","Planned models","Finders"].includes(name);
    const has=k=>items.some(item=>isKnown(item.run?.[k]??item[k]));
    const counts=has("count"),programs=has("harness"),efforts=has("effort");
    if(models)content.child(tableHead().child(cell(name==="Finders"?"Scope":"Role"))
      .child(cell("Model")).when(programs,e=>e.child(cell("App",112,false,"Program that runs the model")))
      .when(efforts,e=>e.child(cell("Effort",84))).when(counts,e=>e.child(cell("Agents",58,true))));
    for(const [i,entry] of items.entries()){
      const item={...entry,...entry.run},key=name+"-"+i;
      const title=[name==="Finders"&&framing(item.slot),item.stage||item.kind||item.bundle||item.id||item.label||String(i+1)].filter(Boolean).join(" · ");
      const fields=Object.entries(item).filter(([k,v])=>v!=null&&String(v)!==""&&k!=="run"&&
        !(name==="Finders"&&k==="slot"&&framing(v))&&
        !(models&&["stage","kind","model","harness","effort","count","bundle"].includes(k)));
      const open=!view.foldedSettings?.has(key);
      const row=fields.length?dataRow(key,(_,cx)=>{
        view.foldedSettings??=new Set();
        if(open)view.foldedSettings.add(key);else view.foldedSettings.delete(key);
        cx.notify();
      }):tableRow();
      row.child(cell((fields.length?open?"▾ ":"▸ ":"")+String(title).replaceAll("_"," ")).font_semibold());
      if(models)row.child(cell(modelName(item.model),null,false,item.model)).when(programs,e=>e.child(cell(appName(item.harness),112)))
        .when(efforts,e=>e.child(cell(item.effort||"",84))).when(counts,e=>e.child(cell(item.count??"",58,true)));
      content.child(row);
      if(open&&fields.length){
        const short=[];
        for(const [k,v] of fields){
          const label=({tokensIn:"Tokens in",tokensOut:"Tokens out"})[k]??k;
          if(typeof v!=="object"&&String(v).length<35)short.push({key:label,value:String(v)});
          else content.child(field(label,typeof v==="object"?JSON.stringify(v):String(v),true));
        }
        if(short.length)content.child(settingsRow(short).px(8).py(3));
      }
    }
  }
  if(r.status==="Needs decision"){
    const session=decisionChoices(r.documents?.["plan.md"])?.session;
    if(session){
      // The plan can end with a runner footer, separate from the last setting.
      const notes=session.replace(/\nCost: [\d.]+, cache write 1h \d+, 5m \d+, read \d+\s*$/,"");
      content.child(separator());
      planFacts(view,content,"session-"+view.path,notes,theme());
    }
  }
}

// Shared compact table geometry. Give text the free space and align numbers.
const tableRow=()=>line().px(7).py(4).gap(8).min_w(0);
const tableHead=()=>tableRow().bg(theme().raised).rounded(4).font_bold().text_size(12).text_color(theme().foreground);
function cell(value,width,right=false,tip=value){
  return div().min_w(0).truncate().when(!!width,e=>e.w(width).flex_none())
    .when(!width,e=>e.flex_1()).when(right,e=>e.text_right())
    .child(String(value??"—")).when(!!tip,e=>e.tooltip(String(tip)));
}
function dataRow(key,click){
  return tableRow().id(key).cursor_pointer().rounded(4)
    .hover(e=>e.bg(theme().hover)).on_click(click);
}
function bounds(r,content,view){
  if(!r.bounds?.length)return content.child(muted("No bounds recorded yet."));
  const t=theme(),wide=view.wide;
  if(view.onlyGaps)content.child(line().child(heading("Bounds without recorded evidence"))
    .child(fill()).child(button("all-bounds","Show all",(_,cx)=>{view.onlyGaps=false;cx.notify();})));
  const head=tableHead().child(cell("#",37)).child(cell("Rule"));
  if(wide)head.child(cell("Location",193)).child(cell("Finder",58,true));
  content.child(head);
  for(const [i,b] of r.bounds.entries()){
    if(view.onlyGaps&&hasEvidence(b))continue;
    const key="bound-"+i,open=!view.foldedRules?.has(key);
    const reports=Array.isArray(b.reports)?b.reports:[];
    const rule=b.guards||b.statement||JSON.stringify(b);
    const full=[b.file,b.line].filter(Boolean).join(":");
    const location=full.split("/").pop()||"—";
    const finders=[...new Set(reports.map(q=>q.finder).filter(n=>n!=null))].join(", ")||"—";
    const row=dataRow(key,(_,cx)=>{
      view.foldedRules??=new Set();
      if(open)view.foldedRules.add(key);else view.foldedRules.delete(key);
      cx.notify();
    }).when(open,e=>e.bg(t.raised))
      .child(cell((open?"▾ ":"▸ ")+(i+1),37).font_bold().text_color(open?t.accent:t.muted))
      .child(open?fill().child(paragraph(rule).font_bold()):cell(rule).text_size(13));
    if(wide)row.child(locationLink(cell(location,193,false,full).font_bold().text_size(12),view,key,b.file,b.line))
      .child(cell(finders,58,true));
    else row.child(locationLink(cell(location,125,false,full),view,key,b.file,b.line));
    content.child(row);
    if(!open)continue;
    const details=v_flex().pl(52).pr(12).pb(5).gap(4).flex_none();
    if(!reports.length)details.child(muted("No report recorded."));
    for(const rep of reports){
      const notes=[...new Set([rep.settled_by,rep.evidence].filter(Boolean))];
      if(!wide||reports.length>1)details.child(muted("Finder "+(rep.finder??"—")));
      if(!notes.length)details.child(muted("No evidence recorded."));
      for(const value of notes)details.child(paragraph(typeof value==="string"?value:JSON.stringify(value)));
    }
    content.child(details);
  }
}

export function tokens(n){
  if(!Number.isFinite(n))return "—";
  if(n<1000)return String(n);
  return (n>=1e6?n/1e6:n/1e3).toFixed(1).replace(/\.0$/,"")+(n>=1e6?"M":"k");
}
const tokenColumns=[
  ["input_tokens","In",74],["cache_read_input_tokens","Cache read",80],
  ["cache_creation_input_tokens","Cache write",86],["output_tokens","Out",53]
];
const exactTokens=n=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,",");
function tokenTip(label,count){
  return label+" · "+(Number.isFinite(count)?exactTokens(count)+" tokens":"Unrecorded");
}
const separator=()=>div().h(1).w_full().flex_none().mt(2).mb(2).bg(theme().border);
function tokenTotals(stages){
  // A reused result can contain the original call's metrics. Don't charge it twice.
  const jobs=stages.filter(s=>s.state!=="cached");
  const totals=tokenColumns.map(([key,label])=>{
    const measured=jobs.filter(s=>Number.isFinite(s[key]));
    const count=measured.length?measured.reduce((sum,s)=>sum+s[key],0):null;
    return {label,count,n:measured.length};
  });
  const reported=totals.filter(x=>x.n);
  return {jobs,totals,reported:reported.length>0,total:reported.reduce((sum,x)=>sum+x.count,0),
    partial:totals.some(x=>x.n<jobs.length)};
}
function overviewHeader(r,content,settings){
  const {jobs,totals,reported}=tokenTotals(r.stages);
  if(!settings.length&&!reported)return;
  const row=line().w_full().py(3).flex_wrap().justify_between();
  if(settings.length)row.child(settingsRow(settings));
  if(reported){
    const complete=jobs.filter(s=>tokenColumns.every(([key])=>Number.isFinite(s[key]))).length;
    const coverage=complete===jobs.length?"":totals.some(x=>x.n!==complete)?" (partial)":" · "+complete+"/"+jobs.length+" jobs";
    const usage=line().gap(12).flex_wrap().child(muted("Tokens"+coverage));
    for(const {label,count,n} of totals.filter(x=>x.n)){
      usage.child(line().gap(4).child(muted(label)).child(text(tokens(count),13).font_bold())
        .tooltip(tokenTip(label,count)+" · "+n+" of "+jobs.length+" jobs reported · excludes reused results"));
    }
    row.child(usage);
  }
  content.child(row).child(separator());
}


function stageTitle(kind){
  const names={planner:"Plan",finder:"Find",reflector:"Reflect",drafter:"Draft"};
  return names[kind]??(kind.charAt(0).toUpperCase()+kind.slice(1));
}

export function stageGroups(r) {
  // Group measured jobs only. A projection is not a completed stage.
  const groups=new Map();
  for(const {kind} of r.stages){
    const title=stageTitle(kind);
    if(!groups.has(title))groups.set(title,[]);
    const kinds=groups.get(title);
    if(!kinds.includes(kind))kinds.push(kind);
  }
  return [...groups];
}

export function taskName(s,r){
  if(stageTitle(s.kind)==="Find"){
    const finder=r.config?.finders?.find(f=>f.label===s.label || f.label===s.label?.split("@")[0]);
    const slot=framing(s.slot||finder?.slot);
    if(slot||finder?.bundle||s.topicTitle)return [slot,s.topicTitle||finder?.bundle||s.name,!s.topicTitle&&s.files?.length?s.files.length+(s.files.length===1?" file":" files"):""].filter(Boolean).join(" · ");
  }
  if(s.topicTitle)return s.topicTitle;
  const name=s.name??"";
  if(name&&![s.kind,s.kind+"ing","Planning","Design judge"].some(x=>x.toLowerCase()===name.toLowerCase()))return name;
  return {Plan:"Set the review scope",Design:"Assess the proposed change",Reflect:"Look for missed issues",Draft:"Write the review comment"}[stageTitle(s.kind)]||"";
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
    "Judge";
  const source={finder:"Find",reflect:"Reflect",followup:"Follow-up"}[s.wave];
  const linked=[];
  for(const f of r.findings??[]){
    const verdict=f.judges?.find(j=>j.label===s.label);
    if(verdict)linked.push({f,verdict});
  }
  const claims=(s.claims||[]).filter(c=>!linked.some(({f})=>String(f.index)===String(c.index)));
  const related=[],seen=new Set();
  for(const c of s.claims?.length||linked.length?[]:r.candidateContext??[]){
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
  const active=c&&claims.find(x=>x.index===c.index&&x.file===c.file&&x.line===c.line);
  const pending=claims.find(x=>!s.completed?.includes(x.index));
  const subject=c?active?.summary:pending?.summary||linked[0]?.verdict.summary||linked[0]?.f.title||claims[0]?.summary;
  const progress=s.completed?.length??judged;
  const known=progress>0 || s.completed!=null;
  const count=assigned!=null && progress<=assigned?(known?progress:"—")+"/"+assigned:
    known?progress+" judged":"—";
  const workload=assigned!=null && progress<=assigned?count+(live?" reported":" judged"):known?count:"Count unknown";
  return {role,source,linked,related,claims,subject,scope,topic,count,workload,current,assigned,judged,focus:focus && !/^\d+$/.test(focus)?focus:""};
}

function scanTitle(value) {
  const text=String(value??"").replace(/\s+/g," ").trim();
  const sentence=text.split(/(?<=[.!?])\s+/)[0];
  if(sentence.length<=104)return sentence;
  return sentence.slice(0,103).replace(/\s+\S*$/,"")+"…";
}

function blocks(value) {
  const lines=value.replace(/\r\n/g,"\n").split("\n"),out=[];
  let md=[];
  const flush=()=>{if(md.join("").trim())out.push({md:md.join("\n").trimEnd()});md=[];};
  for(let i=0;i<lines.length;i++){
    const s=lines[i];
    const fence=/^\s{0,6}(`{3,}|~{3,})(.*)$/.exec(s);
    if(fence){
      flush();
      const stop=new RegExp("^\\s*"+fence[1][0]+"{"+fence[1].length+",}\\s*$");
      const code=[];
      while(++i<lines.length&&!stop.test(lines[i]))code.push(lines[i]);
      out.push({lang:fence[2].trim(),code:code.join("\n")});
      continue;
    }
    const summary=/^\s*<details[^>]*>\s*<summary>(.+?)<\/summary>\s*$/i.exec(s);
    if(summary){
      const end=lines.indexOf("</details>",i+1);
      if(end>i){
        flush();out.push({summary:summary[1],body:lines.slice(i+1,end).join("\n")});i=end;continue;
      }
    }
    const title=/^(?:#{1,4}\s+|\*\*([^*]+:)\*\*\s*)(.*)$/.exec(s);
    if(title){
      flush();out.push({title:title[1]||title[2]});
      if(title[1]&&title[2])md.push(title[2]);
    }else if(/^[^#* \-].{2,72}:$/.test(s)&&!lines[i+1]){
      flush();out.push({title:s});
    }else {
      if(!s.trim())flush();
      else md.push(s);
    }
  }
  flush();return out;
}
function codeHtml(value){
  return value.split("\n").map(s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/\t/g,"    ").replace(/^ +| {2,}/g,x=>"&nbsp;".repeat(x.length))||"&nbsp;").join("<br>");
}
// Give explicit Markdown lead-ins their own line. Preserve links, code spans,
// continuation lines and nested lists in the native Markdown renderer.
// Use the same table geometry as Timeline for simple draft tables. Leave
// escaped pipes, inline code with pipes and alignment rules to Markdown.
function draftTable(md){
  if(!md.startsWith("|") || md.includes("\\|") || /\x60[^\x60\n]*\|[^\x60\n]*\x60/.test(md))return null;
  const rows=md.trim().split("\n");
  if(rows.length<3 || rows.length>42 || !rows.every(row=>/^\|.*\|\s*$/.test(row)))return null;
  const cells=rows.map(row=>row.trim().slice(1,-1).split("|").map(s=>s.trim()));
  const size=cells[0].length;
  if(size<2 || size>5 || !cells.every(row=>row.length===size) ||
     !cells[1].every(s=>/^-{3,}$/.test(s)) || !cells[0].every(s=>/^[\w #/%().-]+$/.test(s)))return null;
  return [cells[0],...cells.slice(2)];
}
function prose(key,md,t,view){
  const rich=(suffix,s)=>{
    const links=new Map();
    const annotated=view?.page==="Bounds"?s.replace(/\brows? \d+(?:(?:, | and | or )\d+)*/gi,match=>
      match.replace(/\d+/g,n=>{
        const found=view.data?.findings?.find(f=>String(f.index)===n);
        if(!found)return n;
        const url="review-finding-"+n;
        links.set(url,{finding:found.index});
        return "[#"+n+"]("+url+")";
      }).replace(/^rows?(?= \[)/i,word=>word.length===3?"finding":"findings")):s;
    const linked=!view||annotated.includes("](")?annotated:annotated.replace(/\x60([\w./+-]+\.[\w-]+)(?::([1-9]\d*)(?:-\d+)?)?\x60/g,(span,file,n)=>{
      if(file.startsWith("/")||file.split("/").includes("..")||(!n&&!file.includes("/")))return span;
      const url="review-source-"+links.size;
      links.set(url,{file,line:n});
      return "["+span.slice(1,-1)+"]("+url+")";
    });
    const block=TextView.markdown(key+suffix,linked).selectable(true)
      .text_size(s.startsWith("|")?13:14).line_height("22px").text_color(t.foreground);
    if(links.size)block.on_link_click((url,cx)=>{
      const ref=links.get(url);
      if(ref?.finding!=null){view.select("Findings",cx);view.item=ref.finding;}
      else if(ref)openLocation(view,ref,cx);
    });
    return block;
  };

  const group=v_flex().w_full().max_w(md.startsWith("|")?1300:860).min_w(0).gap(10).flex_none();
  const table=view?.wide&&draftTable(md);
  if(table){
    const widths=table[0].map((_,i)=>Math.max(...table.map(row=>row[i].replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").length)));
    const longest=Math.max(...widths);
    for(const [i,row] of table.entries()){
      const band=(i?tableRow():tableHead()).items_start().w_full();
      for(const [j,value] of row.entries()){
        const fixed=widths[j]<24&&widths[j]<longest;
        const slot=fixed?div().w(Math.max(40,widths[j]*8+16)).flex_none():fill();
        band.child(slot.child(i?rich("-r"+i+"c"+j,value).text_size(13).line_height("19px"):paragraph(value).font_bold()));
      }
      if(i>1)group.child(separator());
      group.child(band);
    }
    return group.gap(0);
  }
  const parts=md.split(/\n(?=(?:[-+*]|\d+\.)\s+\*\*)/);
  for(const [i,part] of parts.entries()){
    const lead=/^(?:(-|\*|\+|\d+\.)\s+)?\*\*([^*\n]+)\*\*[ \t]*/.exec(part);
    if(!lead){group.child(rich("-"+i,part));continue;}
    const body=part.slice(lead[0].length).trimEnd();
    const copy=v_flex().flex_1().min_w(0).gap(2)
      .child(lead[2].includes("`")?rich("-title-"+i,"**"+lead[2]+"**").text_size(14):
        paragraph(lead[2]).font_bold().text_size(14));
    if(body)copy.child(rich("-text-"+i,body));
    const item=h_flex().w_full().items_start().gap(9).flex_none();
    if(lead[1]){
      const numbered=/^\d/.test(lead[1]);
      item.child(div().w(20).h(21).flex_none().flex().items_center().justify_center()
        .text_color(t.accent).font_semibold().when(numbered,e=>e.rounded(5).bg(t.selected))
        .child(numbered?lead[1].slice(0,-1):"•"));
    }
    group.child(item.child(copy));
  }
  return group;
}
function documentView(view,id,value,t){
  const out=v_flex().min_w(0).w_full().flex_none().gap(9);
  for(const [i,p] of blocks(value).entries()){
    const key=id+"-"+i;
    if(p.title){
      if(i)out.child(div().mt(5).h(1).flex_none().bg(t.border));
      out.child(h_flex().pl(9).border_l(3).border_color(t.accent).flex_none()
        .child(paragraph(p.title).font_bold().text_size(16).line_height("22px")));
    }
    else if(p.summary){
      const expanded=!view.collapsed?.has(key);
      out.child(selectable(key,(_,cx)=>{
        view.collapsed??=new Set();
        if(expanded)view.collapsed.add(key);else view.collapsed.delete(key);
        cx.notify();
      }).bg(t.raised).child(text(expanded?"▾":"▸",14)).child(fill().child(paragraph(p.summary).font_bold()))
        .child(muted(p.body.trim().split("\n").length+" lines")));
      if(expanded)out.child(documentView(view,key,p.body,t));
    }else if(p.code!=null){
      out.child(v_flex().min_w(0).w_full().flex_none().p(11).gap(5).rounded(7).bg(t.raised)
        .child(muted(p.lang||"Code").font_semibold())
        .child(TextView.html(key,"<span>"+codeHtml(p.code)+"</span>").selectable(true)
          .font_family(settings().font_family||"monospace").text_size(14).line_height("22px").text_color(t.foreground)));
    }else out.child(prose(key,p.md,t,view));
  }
  return out;
}
function draftFile(name){
  return /^(?:design-comment|comment(?:[_.-][\w.-]+)?)\.md$/.test(name);
}

// Keep the source untouched for posting. Only fold known review headers.
function draftParts(value,summary=false){
  value=value.replaceAll("\r\n","\n");
  const match=/^# Review: [^\n]+\n(?:(?:Posted|Status): [^\n]+\n)*Event: [^\n]+\nVerdict: ([^\n]+)\nModel: [^\n]+\nCommit: [^\n]+\n/.exec(value);
  if(!match)return null;
  let rest=value.slice(match[0].length).trimStart();
  if(summary){
    const bodyHeader=/^## Body[ \t]*\n/m.exec(rest);
    rest=bodyHeader?rest.slice(bodyHeader.index+bodyHeader[0].length).split(/^## (?:SKIP |\S+:\d+ \[gh\])/m,1)[0].trim():
      rest.replace(/^(?:(?:Overview|Open the code|Round): [^\n]*(?:\n|$)\s*)+/,"");
  }
  const body=rest.replace(/^## Body\s*\n/,"")
    .replace(/^Overview: (.+)\n/,"$1\n\n")
    .replace(/^(\[[^\n]+\n\n)?Open the code: (.+)\n/,"$1$2\n\n");
  return {verdict:match[1].replace(/^(REQUEST CHANGES|COMMENT|APPROVE)\b[,.: ]*/,"**$1** "),body};
}

function drafts(r) {
  return r.files.filter(f=>/^(?:comment|draft)(?:[_.-].*)?\.md$/i.test(f));
}

const sections=["Plan","Workflow","Findings","Bounds","Artifacts"];
const pageLabels={Plan:"Overview",Workflow:"Timeline",Bounds:"Coverage",Artifacts:"Files"};
// Keep a plan's proof beside its claim. Unstructured Markdown stays readable.
function planRows(md){
  const parts=md.trim().split(/\n(?=[*+-] )/).map(row=>/^[*+-] \*\*([^*\n]+)\*\*\s+([\s\S]+)$/.exec(row));
  return parts.every(Boolean)?parts.map(([,label,body])=>({label:label.replace(/:$/,""),body})):null;
}

function planFacts(view,box,key,md,t,notes=false){
  const rows=planRows(md);
  if(!rows)return box.child(documentView(view,key,md,t));
  const inline=notes||view.wide;
  for(const [i,{label,body}] of rows.entries()){
    const row=(inline?h_flex().gap(10).items_start():v_flex().gap(1)).w_full().flex_none();
    if(notes){
      row.py(1).child(div().min_w(52).max_w(140).flex_none().text_size(13)
        .line_height("22px").font_semibold().child(label));
    }else{
      row.px(7).py(2).child(div().when(inline,e=>e.w(175).flex_none()).child(paragraph(label).font_semibold()));
    }
    const value=prose(key+"-"+i,body,t,view);
    if(notes)value.max_w("100%");
    box.child(row.child(inline?fill().child(value):value));
  }
}

// Notes describe the entire approach. Keep each label beside its own text
// instead of aligning it to an unrelated column in the comparison table.
function optionNotes(view,key,md,t){
  const notes=v_flex().w_full().min_w(0).border_l(2).border_color(t.border).pl(10);
  planFacts(view,notes,key+"-proof",md,t,true);
  return div().w_full().flex_none().pl(34).pr(7).py(2).child(notes);
}

function planDisclosure(view,key,label,t){
  const open=!view.closedDetails?.has(key);
  return selectable(key,(_,cx)=>{
    view.closedDetails??=new Set();
    if(open)view.closedDetails.add(key);else view.closedDetails.delete(key);
    cx.notify();
  }).px(6).py(2).gap(6).child(text(open?"▾":"▸",13).text_color(t.accent))
    .child(fill().child(paragraph(label).font_semibold()));
}


// Keep the saved plan intact. Only attach an action if both alternatives
// unambiguously refer to different, named choices in that plan.
export function decisionChoices(value){
  const match=/^\*\*Options:\*\*\s*\n([\s\S]+?)^\*\*Your call:\*\*\s*([^\n]+)/m.exec(value??"");
  if(!match)return null;
  const options=[],seen=new Set();
  for(const block of match[1].trim().split(/\n(?=\d+\.\s)/)){
    const part=/^(\d+)\.\s+\*\*([^*\n]+)\*\*[ \t]*([\s\S]*)$/.exec(block);
    if(!part||seen.has(part[1]))return null;
    seen.add(part[1]);
    const title=part[2].replace(/\.$/,"").replace(/\s*\(my pick\)$/i,"").replace(/^keep the head$/i,"Keep the current code");
    if(!title)return null;
    const body=part[3].trim().split(/\n(?=[ \t]*[-*+]\s+)/);
    options.push({id:part[1],title,pick:/\(my pick\)\.?$/i.test(part[2]),effect:body.shift(),notes:body.join("\n").replace(/^[ \t]+(?=[*+-] )/gm,"").trim()});
  }
  const [,question,context]=/^(.+?\?)(?:\s+(.+))?$/.exec(match[2].trim())??[null,match[2].trim()];
  const pair=/^should (?:we|I) (.+?),?\s+or (.+?)\?$/i.exec(question);
  if(pair){
    const steps=pair.slice(1).map(clause=>{
      const verb=/^(raise|discuss|accept|choose) option (\d+) (with|and) (.+)$/i.exec(clause);
      if(!verb||!seen.has(verb[2])||/\b(?:option\s+\d|or)\b/i.test(verb[4]))return null;
      const discuss=/^(raise|discuss)$/i.test(verb[1]);
      if(verb[3].toLowerCase()!==(discuss?"with":"and"))return null;
      const action=discuss?"Discuss with "+verb[4]:verb[4].replace(/^run the round on the head$/i,"Continue the review");
      return {id:verb[2],action:action.replace(/^./,c=>c.toUpperCase())};
    });
    if(steps.every(Boolean)&&steps[0].id!==steps[1].id){
      for(const step of steps)options.find(o=>o.id===step.id).action=step.action;
    }
  }
  const preference=/\bYour standing note is to ([^.?!]+), which favou?rs option (\d+)\.$/i.exec(context??"");
  const preferred=options.find(o=>o.id===preference?.[2]);
  if(preferred)preferred.preference=preference[1];
  const rest=value.replace(match[0],"").trim();
  const session=/^\*\*For the session:\*\*\s*([\s\S]+)$/m.exec(rest);
  const background=session?rest.slice(0,session.index).trim():rest;
  const list=/^\*\*([^*\n]+):\*\*[ \t]*\r?\n([-*+] [\s\S]+)$/m.exec(background);
  const facts=list&&planRows(list[2]);
  return {options,question:question.replace(/^./,c=>c.toUpperCase()),context,
    rest:facts?background.slice(0,list.index).trim():background,
    heading:facts?list[1]:null,facts,session:session?.[1]};
}


// Planning and design run before the main log exists. Use the same review
// surface without advertising empty sections or unrecorded work.
function visibleSections(r){
  return sections.filter(name=>{
    if(name==="Bounds")return !!r?.coverage||!!r?.bounds?.length;
    if(name==="Findings")return !r?.documents && (!!r?.findings?.length || r?.status==="running");
    return true;
  });
}
export function reviewData(r){
  if(!r.documents)return r;
  const ref=target(r.name);
  const [repo,number]=ref.split("#");
  const stages=(r.steps??[]).map(s=>({...s,...s.tokens,kind:s.name==="Plan"?"plan":"design",label:s.name}));
  const running=r.active && (r.stage==="Design judge"?"design":r.stage==="Planning"?"plan":null);
  if(running&&!stages.some(s=>s.kind===running))stages.push({kind:running,label:r.stage,name:r.stage,state:"running",
    started:r.stageStarted?new Date(r.stageStarted*1000).toISOString().slice(11,19):null,approximate:true});
  const priced=stages.filter(s=>Number.isFinite(s.cost));
  const p=r.plan??{};
  const settings=Object.entries({Preset:p.preset,Scope:p.scope,Profile:r.profile,Design:p.design,"Critical path":p.critical_path})
    .filter(([,value])=>value!=null).map(([key,value])=>({key,value}));
  return {...r,stages,target:ref?{repo,number}:null,project:r.name,title:r.title||"Review in preparation",
    files:Object.keys(r.documents),findings:[],bounds:[],totals:{},status:r.stage,
    recordedUSD:priced.length?{amount:priced.reduce((n,s)=>n+s.cost,0),priced:priced.length,total:stages.length}:null,
    config:{settings,planned:[],crews:stages.map(s=>({kind:s.name,model:s.model,harness:s.harness,effort:s.effort})),
      bundles:[],finders:[],guarantees:[]}};
}

function reviewList(stats,runs,query,days,now=Date.now(),jobs=[]){
  const rows=new Map(stats.list.map(r=>[r.path,{...r}]));
  // A worktree may know the full PR name for only one sibling round.
  // Only resolve an alias inside the same directory with an exact slug match.
  const siblings=new Map();
  const directory=path=>path.slice(0,path.lastIndexOf("/"));
  for(const r of runs)if(r.path&&target(r.name)){
    const dir=directory(r.path);
    if(!siblings.has(dir))siblings.set(dir,new Set());
    siblings.get(dir).add(r.name);
  }
  const normal=s=>s.toLowerCase().replaceAll("-"," ");
  const needle=normal(query);
  for(const r of runs){
    const path=r.path||(r.run?"early/"+r.run:null);
    if(!path)continue;
    const row=rows.get(path);
    if(!row){
      if(r.path&&!r.active&&!r.worktree)continue;
      const updated=r.time*1000;
      if(days && updated<now-days*86400000)continue;
      const refs=r.path&&siblings.get(directory(r.path));
      const ref=refs?.size===1?[...refs][0]:null;
      const id=ref&&ref.replace(/[\\/#]/g,"-")===r.name?ref:r.name;
      if(/^#\d+$/.test(needle)?!id.endsWith(needle):
          !normal([id,r.name,r.title,r.worktree,path].join(" ")).includes(needle))continue;
      rows.set(path,{path,id,round:r.path?.split("/").pop(),title:r.title||r.worktree||"",worktree:r.worktree,updated,status:r.stage});
    }
    if(r.active)Object.assign(rows.get(path),{active:true,status:r.phase||r.stage});
  }
  for(const job of jobs){
    const id=job.target,path=job.round||job.plan?.round;
    if(days&&job.updated<now-days*86400000)continue;
    const matches=[...rows.values()].filter(r=>r.path===path||r.id?.toLowerCase()===id.toLowerCase()&&r.updated>=job.updated-3000&&!r.worktree);
    const row=matches.find(r=>r.path===path)||matches[0];
    if(row&&job.state==="failed"&&row.updated>job.updated&&row.path!==path)continue;
    if(row&&(job.state==="finished"||job.state==="running"||row.active&&job.state!=="planning"))continue;
    const status=job.reason==="own"?"Start fixes":({planning:"Planning",starting:"Starting",ready:"Ready to start",decision:"Needs decision",failed:"Failed",running:"Running",finished:"Report saved"})[job.state];
    const title=job.state==="ready"?["Edit & start",job.plan.scope,job.plan.width,job.plan.cost!=null?"~$"+job.plan.cost:"Unpriced"].join(" · "):
      job.state==="decision"&&job.reason==="design"?job.plan?.why:job.message||row?.title||(job.state==="planning"?"Sizing the change":"");
    if(!row&&!(/^#\d+$/.test(needle)?id.endsWith(needle):normal([id,title,status].join(" ")).includes(needle)))continue;
    const key=row?.path||path||"job-"+id;
    rows.set(key,{...row,id,path:key,status,title,job,updated:job.updated,active:["planning","starting","running"].includes(job.state)});
  }
  return [...rows.values()].sort((a,b)=>Number(!!b.active)-Number(!!a.active)||b.updated-a.updated);
}
export function sessionDetails(data){
  return [isKnown(data.session)?(isKnown(data.agent)?data.agent:"Session")+" · "+data.session:"",
    isKnown(data.workers)?"Workers · "+data.workers:""].filter(Boolean);
}
function startClock(s,updated){
  if(s.state==="cached")return "";
  const at=new Date(updated||Date.now());
  if(/^\d\d:\d\d:\d\d$/.test(s.started)){
    at.setUTCHours(...s.started.split(":").map(Number),0);
    if(at.getTime()>(updated||Date.now()))at.setUTCDate(at.getUTCDate()-1);
  }else if(s.saved&&Number.isFinite(s.elapsed_ms))at.setTime(s.saved*1000-s.elapsed_ms);
  else return "";
  return (s.approximate||!s.started?"≈":"")+[at.getHours(),at.getMinutes(),at.getSeconds()].map(n=>String(n).padStart(2,"0")).join(":");
}
function displayedColumns(stages,compact){
  const measured=stages.filter(s=>s.state!=="cached");
  return [["elapsed_ms","Elapsed",68],...(compact?[]:tokenColumns),["cost","Cost",measured.some(s=>s.estimate)?72:54]].filter(([field])=>
    measured.some(s=>field==="elapsed_ms"?elapsed(s)!=="—":Number.isFinite(s[field])));
}
function activity(events){
  const labels={done:"Finished",offline:"Offline",cached:"Reused",died:"Stopped",running:"Last heartbeat"};
  let started=false;
  return events.filter(e=>e.event!=="running"||e===events.at(-1)).map(e=>{
    let label=labels[e.event]||e.event;
    if(e.event==="start"){label=started?"Retried":"Started";started=true;}
    return [label,e.at].filter(Boolean).join(" ");
  });
}
export function jobStatus(state,t,stale=false){
  if(state==="running")return stale?["Unknown",t.muted]:["Running",t.accent];
  if(state==="done")return ["Done",green()];
  if(state==="cached")return ["Reused",t.muted];
  if(state==="died"||state==="failed")return ["Failed",t.blocked];
  if(state==="stopped")return ["Stopped",t.blocked];
  return [state||"Unknown",t.muted];
}

export function workflow(r,open,view,compact=false) {
  const t=theme();
  const graph=v_flex().gap(3).flex_none();
  let row;
  const parts=stageGroups(r);
  // Show only future jobs explicitly assigned by an active round. A model
  // default alone does not tell us a job is scheduled.
  if((r.status==="running"||r.active)&&!view?.error){
    const plan=r.setup?.tables?.find(table=>table.columns[0]==="Stage");
    const sequence=["Plan","Design","Find","Reflect","Judge","Draft"];
    const last=Math.max(-1,...parts.map(([title])=>sequence.indexOf(title)));
    const scheduled=new Set((plan?.rows??[]).map(([role])=>{
      const kind=String(role).toLowerCase().replace(/ x\d+$/,"");
      return kind==="verifier"?"Judge":stageTitle(kind);
    }));
    for(const title of sequence.slice(last+1))if(scheduled.has(title))parts.push([title,[]]);
  }
  for (const [i,[title,kinds]] of parts.entries()) {
    const stages=r.stages.filter(s=>kinds.includes(s.kind));
    const count=stages.filter(s=>["done","cached"].includes(s.state)).length;
    const failed=stages.filter(s=>["died","failed"].includes(s.state)).length;
    const stopped=stages.filter(s=>s.state==="stopped").length;
    const cached=stages.filter(s=>s.state==="cached").length;
    const active=view?.filter?.title===title || (title==="Design" && view?.file==="design-comment.md");
    const live=stages.filter(s=>s.state==="running").length;
    const stale=!!live && !!view?.error;
    const planned=!kinds.length;
    const color=stale||planned?t.muted:live?t.accent:failed||stopped?t.blocked:count===stages.length?green():t.muted;
    const complete=!planned&&count===stages.length;
    const progress=[[live,stale?"unknown":"running"],[count,"finished"],[stopped,"stopped"],[failed,"failed"]]
      .filter(([n])=>n).map(([n,state])=>n+" "+state);
    const time=stages.length===1&&!live&&!cached?elapsed(stages[0]):null;
    const detail=planned?"Planned":cached===stages.length?"Reused":stages.length>1?stages.length+" jobs":time&&time!=="—"?time:"";
    const summary=[title,planned?"":progress.join(" · ")||"No result",detail].filter(Boolean).join(" · ");
    if(!i||compact&&parts.length>4&&i%3===0){
      if(row)graph.child(row);
      row=h_flex().items_center().gap(compact?3:6).flex_none().when(!compact,e=>e.flex_wrap());
    }else if(!compact)row.child(text("→").text_color(t.dim));
    const extra=planned?detail:complete?(view?.page==="Workflow"?"":detail):progress.join(" · ");
    const highlight=active||(live&&!stale);
    row.child(line().id("node-"+i).min_w(0).gap(6).px(compact?4:7).py(4).rounded(5)
      .when(compact,e=>e.flex_1()).when(highlight,e=>e.bg(t.selected))
      .cursor_pointer().hover(s=>s.bg(t.hover))
      .tooltip(summary).accessibility_label(summary).on_click((_,cx)=>planned?view.select("Configuration",cx):open(title,cx))
      .child(line().gap(compact?3:6)
        .child(complete?text("✓",13).font_bold().text_color(color):div().size(6).rounded_full().bg(color))
        .child(text(title,compact?11.5:13).font_bold().text_color(active?t.accent:t.foreground)))
      .when(!compact&&!!extra,e=>e.child(div().min_w(0).text_size(11.5).truncate().text_color(color).child(extra))));
  }
  if(row)graph.child(row);
  return graph;
}

function sectionTabs(names,active,label,select,tip=()=>null){
  const t=theme();
  return line().gap(4).flex_wrap().border_b(1).border_color(t.border).children(names.map((name,i)=>
    h_flex().id("section-"+name).h(29).items_center().px(7).gap(4).cursor_pointer()
      .tooltip(tip(name)||(i<9?"Shortcut "+(i+1):label(name)))
      .hover(s=>s.bg(t.hover)).text_color(active===name?t.accent:t.muted)
      .when(active===name,e=>e.font_bold().border_b(2).border_color(t.accent))
      .on_click((_,cx)=>select(name,cx))
      .child(muted(String(i+1))).child(text(label(name)))));
}

export class Dialog {
  constructor(p,cx) {
    this.p=p;
    this.handle=cx.focus_handle();
    if(p.screen==="detail"||p.screen==="work"&&p.path)this.handle.focus();
    if(p.screen==="new"||p.screen==="work"&&!p.path&&!p.archive){
      cx.bind_keys([{keystroke:"ctrl-enter",action:"ws_run",context:"ReviewComposer"},
        {keystroke:"ctrl-shift-enter",action:"ws_plan",context:"ReviewComposer"}]);
    }
    if(p.screen==="work")this.changes=new Changes(p,cx,readRound,checkAuthor);
    if(p.screen==="new")this.editor=new ReviewEditor(cx,readRound,p.custom,p.job,p.guarantees);
    this.page=p.page==="Read"?"Findings":p.page??"Plan";
    this.query=p.screen==="archive"?(p.path??""):p.job?.target||p.target||"";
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
      if(p.job||p.target)this.input.set_value(this.query);
      this.input.focus();
    }
    if (p.screen==="archive"){
      this.historyGroup=this.query.toLowerCase();
      this.days=0;this.loadStats(cx);
      cx.timer.every(4000,cx=>{
        if(visible()&&!this.busy&&(!this.stats||this.hadLive||Date.now()-this.lastStats>=30000))this.loadStats(cx,true);
      });
    }
    if (p.screen==="detail") {
      this.updates=new Refresh();
      // The full view covers the panel. Only it needs to read live details.
      // Expire the marker even if the app exited without closing the view.
      this.lease=p.overlay||String(Date.now());
      const cover=()=>setShared("workspace.detailOpen",{id:this.lease,until:Date.now()+30000});
      cover();
      this.request(cx,async()=>{
        this.path=p.path??(await readRound())[0]?.path;
        if (!this.path) throw Error("No local review logs yet.");
        this.updates.due(this.path,reviewFolder(this.path),0);
        const review=await this.loadReview();
        if(this.page!=="Configuration"&&!visibleSections(review).includes(this.page))this.page="Plan";
        if(p.page==="Design comment")this.openStage("Design",review,cx);
        else if(p.stage)this.openStage(p.stage,review,cx,p.job);
        if(p.finding!=null)this.item=p.finding;
        if(p.page==="Read")this.item=orderedFindings(review.findings)[0]?.index;
        return review;
      });
      cx.timer.every(1000,cx=>{
        const lease=shared("workspace.detailOpen");
        if(lease?.id===this.lease&&lease.until-Date.now()<10000&&visible())cover();
        if(!this.path||this.file||this.busy)return;
        const live=this.data?.status==="running"||this.data?.active;
        const interval=live?1000:this.error||this.path.startsWith("early/")?4000:30000;
        if(!this.updates.due(this.path,reviewFolder(this.path),interval))return;
        this.request(cx,()=>this.loadReview());
      });
    }
  }

  request(cx,fn) {
    const ticket=this.ticket=(this.ticket??0)+1;
    this.busy=true;
    cx.spawn(async cx=>{
      try {
        const data=await fn();
        if(ticket===this.ticket) {
          this.data=data;this.error=null;
          if(this.p.screen==="detail"){
            if(data.target)checkAuthor(data.target.repo+"#"+data.target.number,cx);
            if(!data.documents)this.readCoverage(data,cx);
          }
        }
      } catch(e) {
        if(ticket===this.ticket) this.error=e.message;
      } finally {
        if(ticket===this.ticket) {this.busy=false;cx.notify();}
      }
    });
  }

  enqueue(kind,ref,options,cx){
    this.started=true;
    this.editor.message="Starting…";
    cx.notify();
    cx.spawn(async cx=>{
      try{
        const route=await readRound("enqueue",kind,ref,JSON.stringify(options));
        setShared("workspace.reviewChanged",Date.now());
        if(route.route==="fix"){
          if(!["loop","review"].includes(kind)||!/^([0-9a-f]{40})$/.test(route.head)||options.head&&options.head!==route.head)
            throw Error("Check the PR revision before starting fixes.");
          const name="Review · "+ref,folder=root();
          const space=local()||spaces().find(s=>!s.machine&&s.folder===folder);
          const argv=[session(),"start","--id-env","HC_TERMINAL_ID","claude","fix",ref,JSON.stringify({...options,head:route.head})];
          try{
            if(space)await openTerminalTab("tab.new",{space:space.id,folder,name,argv},false);
            else await openTerminalTab("space.new",{machine:"",folder,tab:name,argv},false);
          }catch{throw Error("Couldn’t open Claude Code in Herdr. Retry Start fixes.");}
          closeOverlay(this.p.overlay);
          if(this.p.historyOverlay!=null)closeOverlay(this.p.historyOverlay);
          return;
        }
        notify({title:ref,body:(kind==="prefill"?"Planning":"Review started")+" · Open Reviews to track it",action:{name:"workspace-plus.archive"}});
        closeOverlay(this.p.overlay);
      }catch(e){this.started=false;this.editor.message="";this.error=e.message;cx.notify();}
    });
  }
  work(){
    return this.changes.render({line,fill,scroll,muted,text,button,paragraph,prose,sectionTabs,tableHead,cell,dataRow,mic,show,
      detail:!!this.p.path,field:input=>this.field(input),modelName,prLink,existing:activeChange,
      rejoin:p=>{focusReviewPane(p,true);closeOverlay(this.p.overlay);},
      start:async(request,name,app)=>{
        if(!canReview())throw Error("Select a local workspace first.");
        const space=local()||spaces().find(s=>!s.machine&&s.folder===root());
        const pr=target(this.changes.item?.pr||request.goal);
        if(activeChange(request.key,pr))throw Error("This change is already open.");
        const argv=[session(),"start","--id-env","HC_TERMINAL_ID",app,"change",JSON.stringify(request)];
        const tab=space?await openTerminalTab("tab.new",{space:space.id,folder:root(),name,argv},true):
          await openTerminalTab("space.new",{machine:"",folder:root(),tab:name,argv},true);
        if(pr||request.key)setShared("workspace.change."+tab,{pr,key:request.key,terminal:panes().find(p=>p.tab===tab)?.terminal});
        closeOverlay(this.p.overlay);
      }});
  }
  inspectPlan(){
    if(this.p.job?.plan?.round)show("detail",this.p.job.plan.round,"Plan",{historyOverlay:this.p.overlay});
  }
  start(mode,ref,batch,cx) {
    if (!canReview() || this.started || this.voice || !this.query.trim() || this.query.length>4000) return;
    const options=this.editor.validated(batch);
    if(!options)return;
    const job=this.p.job;
    if(job&&(ref!==job.target||job.reason==="design"||mode==="review"&&job.stale||mode==="plan"&&job.state!=="failed"&&!(job.own&&job.state==="ready")))return;
    if(job?.plan?.head&&options.head!==job.plan.head)return;
    if(mode==="plan"&&(job?.state==="failed"&&job.stale||job?.own&&job.state==="ready")){
      // Retry the new head only through an explicit replan.
      const retry={...options};delete retry.head;
      return this.enqueue("prefill",ref,retry,cx);
    }
    if(this.editor.cfg.prefill&&ref&&!options.source&&cx){
      return this.enqueue(mode==="plan"?"prefill":mode,ref,options,cx);
    }
    this.started=true;
    const refs=batch?[...this.query.matchAll(/\b([\w-]+\/[\w.-]+)(?:#|\/pull\/)([1-9]\d*)\b/g)]:[];
    const subject=ref||(refs.length?refs[0][1]+"#"+refs[0][2]+(refs.length>1?" +"+(refs.length-1):""):"Batch");
    const name=(mode==="plan"?"Plan":"Review")+" · "+subject;
    const space=local()||spaces().find(s=>!s.machine&&s.folder===root());
    const targets=refs.map(m=>m[1]+"#"+m[2]);
    const argv=[session(),"start","--id-env","HC_TERMINAL_ID","claude",mode,ref||this.query.trim(),JSON.stringify(options)];
    if(space){
      followReview(space,name,ref,targets);
      run("tab.new",{space:space.id,folder:root(),name,argv});
    }else{
      openProgress({refs:ref?[ref]:targets,start:Date.now()});
      run("space.new",{machine:"",folder:root(),tab:name,argv});
    }
    closeOverlay(this.p.overlay);
  }

  field(input=this.input) {
    return Input.new(input).h(38).px(11).rounded(8).border_1().border_color(theme().accent).bg(theme().background).text_size(13);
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
    return this.editor.render(this,ref,batch,canReview(),{button,line,muted,text,fill,scroll,paragraph,mic});
  }
  loadStats(cx,refresh=false){
    this.lastStats=Date.now();
    const days=this.days,query=this.query.trim();
    this.request(cx,async()=>{
      const [stats,runs,jobs]=await Promise.all([
        refresh&&this.stats&&this.statsKey===JSON.stringify([days,query])?this.stats:readRound("stats",String(days),query),
        readRound("runs").catch(()=>null),readRound("jobs").catch(()=>[])
      ]);
      if(this.days===days&&this.query.trim()===query){
        this.statsKey=JSON.stringify([days,query]);
        this.stats=jobs.some(j=>["starting","running"].includes(j.state))||runs?.some(r=>r.active)||this.hadLive?null:stats;
        this.hadLive=runs?.some(r=>r.active);
      }
      return {...stats,limited:!runs,list:reviewList(stats,runs||[],query,days,Date.now(),jobs)};
    });
  }
  archive() {
    const data=this.data??{},rows=data.list??[],t=theme();
    const groups=new Map();
    for(const row of rows){
      const key=row.id.toLowerCase();
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const metric=(label,n,ink=t.foreground)=>line().gap(5).child(muted(label))
      .child(text(n??"—",13).font_semibold().text_color(ink));
    return v_flex().flex_1().min_h(0).gap(6)
      .child(line().child(fill().child(this.field())).children([7,30,90,0].map(n=>button("days"+n,n?n+" days":"All time",(_,cx)=>{
        this.days=n;this.loadStats(cx);
      },this.days===n)))
        .when(Object.keys(shared("workspace.hiddenReviews")??{}).length>0,e=>e.child(button("restore-hidden","Restore hidden",(_,cx)=>{
          setShared("workspace.hiddenReviews",{});cx.notify();
        }).tooltip("Show hidden reviews in the sidebar again"))))
      .child(line().gap(15).py(3).flex_wrap()
        .child(muted(data.limited?"Main workspace only":"Main workspace").tooltip("These totals cover logged rounds in the main workspace. The list includes linked worktrees."))
        .child(metric("Rounds",data.rounds)).child(metric("Targets",data.targets))
        .child(metric("Findings",data.findings)).child(metric("Confirmed",data.confirmed,green()))
        .child(metric("Refuted",data.refuted)).child(metric("Runner time",data.minutes==null?"—":Math.floor(data.minutes/60)+"h "+data.minutes%60+"m")))
      .child(tableHead().child(cell("Rounds",52)).child(cell("Updated",73)).child(cell("Target",166))
        .child(cell("Title or next step")).child(cell("Confirmed",75,true)).child(cell("Time",50,true)).child(cell("Status",115,true)))
      .when(!rows.length,e=>e.child(muted(this.busy?"Reading reviews…":"No matching reviews.")))
      .child(scroll("history-"+this.days+"-"+this.query).gap(1).children([...groups].map(([key,rounds])=>{
        const expanded=this.historyGroup===key;
        const group=v_flex().flex_none().gap(1);
        for(const [i,r] of (expanded?rounds:rounds.slice(0,1)).entries()){
          const label=r.round?String(r.round).replace(/^(\d+)(?:-.*)?$/,"Round $1"):r.worktree||r.path;
          const short=r.id.split("/").pop();
          const status=({report:"Report saved",stopped:"Stopped",finished:"Finished",failed:"Failed",running:"Running"})[r.status]||r.status;
          const row=tableRow().py(0);
          if(!i&&rounds.length>1)row.child(line().id("rounds-"+key).w(52).h(26).gap(4).rounded(4).cursor_pointer()
            .text_color(t.accent).hover(e=>e.bg(t.hover)).tooltip((expanded?"Collapse":"Show")+" "+rounds.length+" matching rounds")
            .on_click((_,cx)=>{this.historyGroup=expanded?null:key;cx.notify();})
            .child(text(expanded?"▾":"▸")).child(text(rounds.length)));
          else row.child(cell("",52));
          const editable=r.job&&r.job.reason!=="held"&&["ready","failed","decision"].includes(r.job.state);
          const open=()=>editable?show("new",null,"Plan",{job:r.job,historyOverlay:this.p.overlay}):
            r.job&&!r.job.round&&!r.job.plan?.round?null:show("detail",r.path,"Plan",{historyOverlay:this.p.overlay});
          const hint=[r.title,r.worktree,r.round].filter(Boolean).join(" · ");
          group.child(row.child(h_flex().id(r.path).min_w(0).flex_1().items_center().gap(8).h(26).rounded(4)
            .cursor_pointer().hover(e=>e.bg(t.hover)).on_click(open)
            .child(cell(dayMonth(r.updated),73).text_color(t.muted))
            .child(cell(i?"↳ "+label:(r.job?.own||yourPR(r.id)?"Your PR · ":"")+short,166,false,r.id+" · "+label).font_semibold().text_color(i?t.muted:t.accent))
            .child(cell(r.title===short?"":r.title,null,false,hint))
            .child(cell(r.job?"":r.confirmed,75,true).text_color(r.confirmed?green():t.muted))
            .child(cell(r.minutes==null?r.job?"":"—":r.minutes+"m",50,true).text_color(t.muted))
            .child(cell(status,115,true).when(!!editable,e=>e.font_bold().tooltip(status==="Failed"?"Inspect and retry":"Inspect settings")).text_color(status==="Ready to start"?green():r.active?t.accent:["Needs decision","Stopped","Failed"].includes(status)?t.blocked:t.muted))));
        }
        return group;
      })));
  }

  openStage(title,r,cx,job) {
    const kinds=stageGroups(r).find(([name])=>title===name)?.[1]??[];
    if(!kinds.length && title==="Plan")return this.select("Plan",cx);
    if(title==="Design" && !job && r.files.includes("design-comment.md")){
      this.select("Artifacts",cx);
      this.readFile("design-comment.md",cx,r);
      return;
    }
    if(title==="Draft" && !job && drafts(r).length) {
      this.select("Artifacts",cx);
      this.filter={title,kinds};
      const files=drafts(r);
      if(files.length===1)this.readFile(files[0],cx,r);
      return;
    }
    this.select("Workflow",cx);
    this.filter={title,kinds};
    const jobs=r.stages.filter(s=>kinds.includes(s.kind));
    this.selected=job??(jobs.length===1?jobs[0].label:null);
  }

  readFile(file,cx,review=this.data) {
    this.file=file;
    this.body=null;
    if(review?.documents){
      this.body=review.documents[file]??"File unavailable";
      cx.notify();return;
    }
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
    if(judge?.source)add("Found during",[judge.source]);
    if(judge?.role && judge.role!=="Judge")add("Pass",[judge.role]);
    if(judge?.focus && !["other","second","settle","more"].includes(judge.focus))add("Focus",[judge.focus.replaceAll("+"," · ")]);

    add("Run",[appName(s.harness),s.attempts>1&&s.attempts!==(s.events??[]).filter(e=>e.event==="start").length?s.attempts+" attempts":null]);

    const finder=r.config.finders.find(f=>f.label===s.label || f.label===s.label?.split("@")[0]);
    const files=[...(s.files??[])];
    if(finder){
      if(!s.topicTitle)add("Scope",[finder.bundle,...finder.angles]);
      const ids=[...finder.owns,...finder.checks];
      for(const g of r.config.guarantees.filter(g=>ids.includes(g.id)))add(g.id,[g.statement]);
    }
    if(files.length && !(files.length===1&&files[0]===judge?.scope))add("Files",[files.join("\n")]);
    add("Activity",activity((s.events??[]).map(e=>({...e,at:startClock({started:e.at},r.updated)||e.at}))));
    if(s.note)add("Note",[s.note]);
    if(!judge)return box;
    if(s.completed?.length && s.state==="running"&&!judge.linked.length&&!judge.claims.length)
      add("Judged IDs",[s.completed.map(n=>"#"+n).join(", ")]);
    if(judge.linked.length){
      const totals=new Map();
      for(const {verdict} of judge.linked){
        const state=String(verdict.state||"Unverified").toLowerCase();
        totals.set(state,(totals.get(state)??0)+1);
      }
      box.child(line().pt(2).child(muted("Verdicts").w(96))
        .children([...totals].map(([state,n])=>text(n+" "+state).font_medium().text_color(state==="confirmed"?green():t.muted))));
    }
    const location=(file,n)=>[file?.split("/").pop(),n].filter(Boolean).join(":");
    for(const {f,verdict} of judge.linked){
      const state=verdict.state||"Unverified";
      box.child(selectable("judge-result-"+f.index,(_,cx)=>{
        this.select("Findings",cx);this.item=f.index;
      }).py(3).px(0).child(muted("#"+f.index).w(32)).child(locationLink(text(location(f.file,f.line)).w(180).truncate().font_medium(),this,"verdict-"+f.index,f.file,f.line))
        .child(fill().child(paragraph(verdict.summary||f.title)))
        .child(text(state.toLowerCase()).text_color(state==="CONFIRMED"?green():t.muted)).child(muted("›")));
    }
    for(const c of judge.claims){
      const active=s.state==="running"&&!this.error&&s.current?.index===c.index;
      const status=active?"Checking":s.completed?.includes(c.index)?"Reported":s.state==="running"?"Assigned":"No verdict";
      box.child(line().items_start().py(3).child(muted("#"+c.index).w(32))
        .child(locationLink(text(location(c.file,c.line)).w(this.compact?110:180).truncate().font_medium(),
          this,"assigned-"+c.index,c.file,c.line))
        .child(fill().child(paragraph(c.summary||"Claim text unavailable")))
        .child(text(status).text_color(active?t.accent:t.muted)));
    }
    if(judge.current&&!judge.claims.length) add("Checking",[judge.current]);
    if(!judge.current && !judge.claims.length && !judge.linked.length && !judge.related.length)
      add("Scope",["The runner has not linked a candidate or verdict to this batch."]);
    if(judge.related.length)box.child(muted("Related by file · "+judge.related.length+" "+(judge.related.length===1?"match":"matches")).pt(3));
    for(const [i,c] of judge.related.entries()){
      const key=s.label+"-"+i;
      const expanded=this.candidate===key;
      box.child(selectable("candidate-"+i,(_,cx)=>{this.candidate=expanded?null:key;cx.notify();})
        .px(2).py(3).when(expanded,e=>e.bg(t.selected))
        .child(muted((expanded?"▾ ":"▸ ")+(i+1)).w(30))
        .child(locationLink(text(location(c.file,c.line)).w(180).truncate().font_medium(),this,"related-"+key,c.file,c.line))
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
    const clock=startClock(s,r.updated);
    const box=v_flex().w(78).flex_none().gap(2).child(text(clock,12))
      .tooltip(clock.startsWith("≈")?"Estimated local start":s.started?s.started+" UTC":"");
    if(!clock||!Number.isFinite(s.from)||!Number.isFinite(s.to))return box;
    const track=div().w(72).h(4).flex_none().rounded(2).relative();
    const scale=72/Math.max(1,r.span);
    const left=Math.min(69,Math.max(0,Math.round(s.from*scale)));
    const width=Math.min(72-left,Math.max(3,Math.round((s.to-s.from)*scale)));
    const color=s.state==="running"?t.accent:s.state==="done"?green():s.state==="cached"?t.muted:t.blocked;
    return box.child(track.bg(t.raised)
      .child(div().absolute().left(left).top(0).w(width).h(4).rounded(2).bg(color)));
  }

  readCoverage(review,cx){
    const path=this.path,previous=this.coverageCache;
    if(previous?.path===path){
      review.coverage=previous.data;
      if(previous.pending||Date.now()-previous.at<30000||
        (previous.data&&review.status!=="running"&&previous.updated===review.updated))return;
    }else{
      this.coverageFile=this.coverageFilter=null;this.coverageFold=new Set();
    }
    const cache=this.coverageCache={path,at:Date.now(),updated:review.updated,data:review.coverage,pending:true};
    cx.spawn(async cx=>{
      try{
        const index=await readRound("coverage",path);
        if(this.path!==path||this.coverageCache!==cache||!this.data)return;
        if(index.files.length||index.items.length||index.tasks.length)this.data.coverage=cache.data=index;
      }catch{ /* Older installations and incomplete launches still have finder notes. */ }
      finally{cache.pending=false;cx.notify();}
    });
  }
  async readPreview(review,file,previous){
    if(!file)return null;
    const path=this.path;
    if(previous?.path===path&&previous.file===file&&(file==="../overview.md"||previous.updated===review.updated)&&
      (this.page!=="Plan"||Date.now()-previous.readAt<30000))return previous;
    try{
      const body=await readRound(path,file);
      if(typeof body==="string"&&body.trim())return {path,file,body,updated:review.updated,readAt:Date.now()};
    }catch{}
    return null;
  }
  async loadReview(){
    let result=await readRound(this.path);
    if(result.next){
      const path=result.next;
      result=await readRound(path);
      closeSource(this);
      this.path=path;
      this.filter=null;this.selected=null;
      if(this.page==="Design comment")this.page="Plan";
    }
    const review=reviewData(result);
    const files=drafts(review);
    const overviewFile=!review.documents&&review.files.find(name=>name==="../overview.md");
    [this.preview,this.intro]=await Promise.all([
      this.readPreview(review,files.length===1?files[0]:null,this.preview),
      this.readPreview(review,overviewFile,this.intro)
    ]);
    if(this.intro)review.prSummary=prSummary(this.intro.body,review);
    return review;
  }
  chatButton(){
    return button("review-chat",this.chatPending?"Opening…":"Open Claude Code",
      (e,cx)=>openReviewTerminal(this,this.path,this.data,cx,null,e?.modifiers?.shift),false,!!this.chatPending)
      .tooltip(chatTip());
  }
  postButtons(file,body){
    const box=line().gap(5);
    if(!draftFile(file)||!body||body==="File unavailable")return box;
    if(/^Posted:\s*https?:/mi.test(body))return box.child(muted("Already posted"));
    const prepare=(ai,cx)=>openReviewTerminal(this,this.path,this.data,cx,{file,ai,body});
    return box.child(muted("Post comment"))
      .child(button("post-normal","Normal",(_,cx)=>prepare(false,cx),false,this.chatPending))
      .child(button("post-ai","AI",(_,cx)=>prepare(true,cx),false,this.chatPending))
      .child(muted("Send in chat"));
  }
  planDocuments(r,content,t){
    const plan=r.documents["plan.md"];
    let value=r.status==="Needs decision"?
      plan?.replace(/^\*\*Design: [^*\n]*on hold until you decide\.\*\*\s*/i,""):plan;

    const choice=r.status==="Needs decision"&&decisionChoices(value);
    const comment=r.documents["design-comment.md"];
    let asked;
    if(comment){
      const verdict=/^Verdict:\s*(.+)$/mi.exec(comment)?.[1];
      const decision=/^(REQUEST CHANGES|APPROVE|COMMENT)\b[,.: ]*/i.exec(verdict||"");
      const ink=decision?.[1].toUpperCase()==="REQUEST CHANGES"?t.blocked:decision?.[1].toUpperCase()==="APPROVE"?green():t.accent;
      const opening=r.status==="Needs decision"&&openingParagraph(comment,/^##[ \t]+Body[ \t]*\n/im);
      const reason=(decision?verdict.slice(decision[0].length):verdict)||"Comment ready";
      const title=decision?"Design review draft · "+decision[1]:"Design review draft";
      // Read the decision in context. The complete original stays in Files.
      const ask=opening&&/^(.+[.!]) ([^*?!.]+\?)$/.exec(opening);
      const draft=(ask?v_flex().gap(2).w_full().flex_none():line()).bg(t.raised).px(9).py(5)
        .border_l(3).border_color(ink).child(text(title,13).font_bold().text_color(ink)
          .when(!!ask,e=>e.tooltip(reason)));
      if(ask){
        asked=ask[2];
        draft.child(prose("design-context",ask[1],t,this).max_w("100%"))
          .child(prose("design-question","**"+asked+"**",t,this).max_w("100%"));
      }else draft.child(fill().child(paragraph(reason)));
      content.child(draft);
    }
    if(choice){
      const {options,question,context,rest,heading,facts}=choice;
      const actions=options.some(o=>o.action);
      const approachWidth=285,actionWidth=205;
      const id="choices-"+this.path;
      if(this.wide)content.child(tableHead().gap(14)
        .child(cell("Approach",approachWidth)).child(cell("Effect"))
        .when(actions,e=>e.child(cell("Next step",actionWidth))));
      for(const o of options){
        const key=id+"-"+o.id;
        const label=v_flex().flex_1().min_w(0).gap(2)
          .child(o.title.includes("\x60")?prose(key+"-title","**"+o.title+"**",t):paragraph(o.title).font_bold().text_size(14))
          .when(o.pick,e=>e.child(text("Planner’s pick",12).font_semibold().text_color(t.accent)))
          .when(o.preference,e=>e.child(paragraph("Your note · "+o.preference).text_size(12).font_semibold().text_color(t.accent)));
        const name=h_flex().gap(8).items_start().when(this.wide,e=>e.w(approachWidth).flex_none())
          .child(text(o.id,13).w(19).font_bold().text_color(t.muted)).child(label)
          .when(!!o.notes,e=>e.id(key).cursor_pointer().tooltip(this.closedDetails?.has(key)?"Show evidence":"Hide evidence")
            .on_click((_,cx)=>{
              this.closedDetails??=new Set();
              if(this.closedDetails.has(key))this.closedDetails.delete(key);else this.closedDetails.add(key);
              cx.notify();
            }).child(text(this.closedDetails?.has(key)?"▸":"▾",13).text_color(t.accent)));
        const row=(this.wide?h_flex().items_start().gap(14):v_flex().gap(3))
          .w_full().flex_none().px(7).py(3).child(name);
        if(o.effect||o.notes||this.wide){
          const effect=prose(key,o.effect,t,this);
          row.child(this.wide?fill().child(effect):effect);
        }
        // Keep the effect in its column even when this approach has no action.
        if(o.action||(this.wide&&actions))row.child(div().when(this.wide,e=>e.w(actionWidth).flex_none())
          .when(!!o.action,e=>e.child(paragraph(o.action).font_semibold())));
        if(o!==options[0])content.child(separator());
        content.child(row);
        if(o.notes&&!this.closedDetails?.has(key))content.child(optionNotes(this,key,o.notes,t));
      }
      if(!actions&&question!==asked)content.child(paragraph(question).font_semibold());
      if(facts){
        content.child(separator()).child(tableHead().child(fill().child(paragraph(heading).font_bold())));
        for(const [i,fact] of facts.entries()){
          const key=id+"-fact-"+i;
          const row=(this.wide?h_flex().gap(14).items_start():v_flex().gap(2)).w_full().flex_none().py(1);
          row.child(planDisclosure(this,key,fact.label,t).when(this.wide,e=>e.w(292)));
          if(!this.closedDetails?.has(key)){
            const proof=documentView(this,key,fact.body,t);
            row.child(this.wide?fill().child(proof):proof.pl(22));
          }
          if(i)content.child(separator());
          content.child(row);
        }
      }
      const history=context?.replace(/\boption (\d+)\b/gi,(ref,n)=>{
        const o=options.find(o=>o.id===n);
        return o?"“"+o.title+"”":ref;
      });
      const details=[rest,history].filter(Boolean).join("\n\n");
      if(details){
        const key="reason-"+this.path;
        content.child(separator()).child(planDisclosure(this,key,"Background",t));
        if(!this.closedDetails?.has(key))content.child(documentView(this,key,details,t).pl(23));
      }
      return;
    }

    if(plan)content.child(documentView(this,"plan-"+this.path,value,t));
    else content.child(muted(r.active?"Waiting for the plan…":"No plan recorded."));
  }
  detail() {
    const r=this.data,t=theme();
    if(!r) return muted(this.error?"":"Reading review…");
    const fixing=r.mode==="Fix"||!!r.fix;
    this.wide=this.widePanel&&!this.source;
    const section=this.page==="Configuration"?"Workflow":this.page;
    const panel=v_flex().id("review-details").flex_1().min_h(0).gap(4)
      .on_size_change(({width},cx)=>{
        const logical=width/(settings().zoom||1);
        const wide=logical>=880,compact=logical<740;
        const timelineWide=logical>=1150;
        if(wide!==this.widePanel||compact!==this.compact||timelineWide!==this.timelineWide){
          this.widePanel=wide;this.compact=compact;this.timelineWide=timelineWide;cx.notify();
        }
      })
      .child(line().flex_wrap().child(r.target?prLink(r.target.repo+"#"+r.target.number):text(r.project,14))
        .child(text(fixing?"Fix":"Review",13).font_bold().text_color(fixing?green():t.foreground))
        .when(!!r.round,e=>e.child(muted(String(r.round).replace(/^(\d+)(?:-.*)?$/,"Round $1")+" ▾")
          .id("round-history").cursor_pointer().hover(s=>s.text_color(t.accent)).tooltip("Review history · "+r.round)
          .on_click(()=>show("archive",r.target?r.target.repo+"#"+r.target.number:r.project))))
        .child(fill())
        .when(!!r.recordedUSD,e=>e.child(muted((r.recordedUSD.estimated?"≈$":"$")+r.recordedUSD.amount.toFixed(2)+(r.recordedUSD.priced<r.recordedUSD.total?" partial":r.recordedUSD.estimated?" estimated":" recorded")).tooltip(r.recordedUSD.priced+" of "+r.recordedUSD.total+" calls priced · "+(r.recordedUSD.estimated||0)+" estimated · excludes reused results")))
        .child(text(r.fix?.verdict?"Local verdict · "+r.fix.verdict:r.fix&&r.status==="finished"?"Review complete":r.status==="Needs decision"&&r.files.includes("design-comment.md")?"Design decision needed":r.status==="report"?"Report saved":r.status,13)
        .font_bold().text_color(r.fix?.verdict==="APPROVE"?green():r.fix?.verdict==="REQUEST CHANGES"||["Needs decision","failed","stopped"].includes(r.status)?t.blocked:
          r.active||r.status==="running"?t.accent:r.status==="report"?green():t.foreground)
        .tooltip(r.detail||r.status))
        .when(Number.isFinite(r.span),e=>e.child(muted(r.span+" min in runner"))))
      .child(workflow(r,(title,cx)=>this.openStage(title,r,cx),this))
      .when(!!r.failure,e=>e.child(text(r.failure).text_color(t.blocked)))
      .child(sectionTabs(visibleSections(r),section,name=>pageLabels[name]??name,(name,cx)=>{
        if(name==="Findings"&&this.page===name&&this.item!=null){closeSource(this);this.item=null;cx.notify();}
        else this.select(name,cx);
      },name=>name==="Workflow"&&this.filter?"Show all stages":name==="Findings"&&this.item!=null?"Back to findings":
        name==="Artifacts"&&this.file?"All files":null));
    if(this.page==="Findings"&&this.item!=null){
      const f=r.findings.find(x=>x.index===this.item);
      if(f)return panel.child(withSource(this,reading(r,f,this),t));
    }
    if(this.page==="Bounds"&&r.coverage){
      const ui={text,muted,fill,line,scroll,paragraph,prose,separator,locationLink,button,openLocation};
      return panel.child(withSource(this,coverageView(r.coverage,this,ui),t));
    }
    const content=scroll("body-"+this.page+"-"+(this.file||this.filter?.title||this.state||(this.onlyGaps?"gaps":"all"))).gap(this.page==="Bounds"?1:3);
    // A clipped row at the bottom should visibly lead to the rest of the review.
    if(this.page==="Plan"){
      content.mode("always").pr(10).pb(10);
      const models=overviewModels(r);
      overviewHeader(r,content,models.settings);
      if(r.documents)this.planDocuments(r,content,t);
      else overview(r,content,this,models.workers);
    }else if(this.page==="Bounds")bounds(r,content,this);
    else if(this.page==="Workflow") {
      content.child(line().child(text(this.filter?.title||"Agent activity",14).font_bold())
        .when(!!this.filter,e=>e.child(selectable("show-all-stages",(_,cx)=>this.select("Workflow",cx)).py(2)
          .child(text("All stages").text_color(t.accent))))
        .child(fill()).child(button("configuration","Settings",(_,cx)=>this.select("Configuration",cx))));
      const context=[r.worktree?"Worktree · "+r.worktree:"",...sessionDetails(r),r.detail].filter(Boolean);
      if(context.length)content.child(paragraph(context.join("    ·    ")).text_color(t.muted));
      if(!r.stages.some(s=>!this.filter||this.filter.kinds.includes(s.kind))){
        content.child(muted((this.filter?.title||"Review")+" · No run recorded yet."));
        return panel.child(content);
      }
      const visible=r.stages.filter(s=>!this.filter||this.filter.kinds.includes(s.kind));
      const counts=visible.some(s=>s.kind==="judge" && judgeInfo(s,r).count!=="—");
      const wide=this.wide&&this.timelineWide!==false,showStage=!this.filter;
      const models=wide && visible.some(s=>s.model||s.effort);
      const chart=wide && visible.some(s=>startClock(s,r.updated));
      const columns=displayedColumns(visible,this.compact);
      if(!columns.some(([k])=>this.order===k))this.order=null;
      const head=tableHead()
        .when(showStage,e=>e.child(cell("Stage",62)))
        .child(fill().pl(15).child(text(this.filter?.title==="Judge"?"Files":"Task")))
        .when(counts&&wide,e=>e.child(cell("Judged",53,true)))
        .when(models,e=>e.child(cell("Model · effort",183).pl(7)))
        .when(chart,e=>e.child(cell("Started",78,false,"Local time · ≈ estimated start")));
      for(const [field,label,width] of columns){
        const name=field==="input_tokens"?"Tokens in":label;
        const active=this.order===field;
        head.child(cell(name+(active?(this.ascending?" ↑":" ↓"):""),width,true,
          "Sort by "+label.toLowerCase()+(field.includes("tokens")?" tokens":""))
          .id("sort-"+field).cursor_pointer().hover(e=>e.text_color(t.accent))
          .on_click((_,cx)=>{
            if(!active){this.order=field;this.ascending=false;}
            else if(!this.ascending)this.ascending=true;
            else this.order=null;
            cx.notify();
          }));
      }
      content.child(head);
      const ordered=[...r.stages.entries()].sort(([,a],[,b])=>{
        if(!this.order)return Number(b.state==="running")-Number(a.state==="running");
        const value=s=>s.state==="cached"?null:s[this.order]??(this.order==="elapsed_ms"&&s.minutes!=null?s.minutes*60000:null);
        const x=value(a),y=value(b);
        if(x==null||y==null)return Number(x==null)-Number(y==null);
        return this.ascending?x-y:y-x;
      });
      if(!this.order && this.p.job===this.selected && this.selected)ordered.sort((a,b)=>Number(b[1].label===this.selected)-Number(a[1].label===this.selected));
      for(const [i,s] of ordered) {
        if (this.filter && !this.filter.kinds.includes(s.kind)) continue;
        const judge=s.kind==="judge"?judgeInfo(s,r):null;
        const [status,ink]=jobStatus(s.state,t,this.error);
        const row=dataRow("stage-"+i,(_,cx)=>{this.candidate=null;this.selected=this.selected===s.label?null:s.label;cx.notify();});
        const task=judge?judge.scope:taskName(s,r);
        const model=[modelName(s.model),s.effort].filter(Boolean).join(" · ");
        const logo=s.model&&modelIcon(s.model);
        const modelLine=label=>line().gap(4).min_w(0).when(!!logo,e=>e.child(logo.size(14).flex_none()))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(label))
          .tooltip([s.model,s.effort].filter(Boolean).join(" · ")||label);
        const taskBox=v_flex().flex_1().min_w(0);
        const name=line().gap(5).min_w(0)
          .child(s.topicTitle?fill().child(paragraph(task).font_semibold()):
            cell(task||"Details",null,false,[task,s.slot&&"A checks changed code · B follows effects beyond the diff",s.label].filter(Boolean).join(" · ")).font_semibold());
        if(s.state!=="done" && !(status==="Running" && judge?.current))
          name.child(text(status,11.5).text_color(ink).font_semibold());
        taskBox.child(name);
        if(!wide){
          const detail=[startClock(s,r.updated),model,counts && judge?.count && judge.count!=="—"?judge.workload:""].filter(Boolean).join(" · ");
          if(detail)taskBox.child(modelLine(detail).w_full());
        }
        if(this.compact&&s.state!=="cached"){
          const usage=line().gap(8).flex_wrap();
          const measures=tokenColumns.filter(([key])=>Number.isFinite(s[key]));
          for(const [key,label] of measures)
            usage.child(line().gap(4).child(muted(label)).child(text(tokens(s[key]),12).font_semibold()).tooltip(tokenTip(label,s[key])));
          if(measures.length)taskBox.child(usage);
        }
        if(judge&&this.selected!==s.label){
          const now=judge.current&&!this.error;
          const claim=judge.subject;
          const prefix=now?"Now "+judge.current:judge.claims.length&&s.state==="running"?"Assigned":"";
          const summary=[prefix,claim&&scanTitle(claim)].filter(Boolean).join(" · ");
          if(summary)taskBox.child(div().text_size(11.5).text_color(now?t.accent:t.muted).truncate()
            .child(summary).tooltip([prefix,claim].filter(Boolean).join(" · ")));
          else if(judge.related.length)taskBox.child(muted("Related by file · "+judge.related.length+
            (judge.related.length===1?" claim":" claims")+" · Assignment unrecorded").truncate());
        }
        row.when(status==="Running"||this.selected===s.label,e=>e.bg(t.selected))
          .when(showStage,e=>e.child(cell(stageTitle(s.kind),62)))
          .child(text(this.selected===s.label?"▾":"▸").text_color(t.accent)).child(taskBox)
          .when(counts&&wide,e=>e.child(cell(judge&&judge.count!=="—"?judge.count.replace(" judged",""):"",53,true,judge?.workload)))
          .when(models,e=>e.child(modelLine(model).w(183).pl(7)))
          .when(chart,e=>e.child(this.timeline(s,r,t)));
        for(const [field,label,width] of columns){
          const number=s[field];
          const time=field==="elapsed_ms";
          const value=s.state==="cached"?"":time?(this.error&&s.state==="running"?"":elapsed(s)):
            !Number.isFinite(number)?(field==="cost"&&s.state!=="running"?"Unpriced":""):field==="cost"?(s.estimate?"≈$":"$")+number.toFixed(number>0&&number<0.1?3:2):tokens(number);
          const hint=value==="Unpriced"?(s.output_tokens==null?"No charge or token counts recorded":"No charge or matching price recorded"):field==="cost"&&s.estimate&&value?"Estimated $"+number.toFixed(6)+" · "+s.estimate.source+" rates per million · input $"+s.estimate.input+" · cache read $"+s.estimate.read+(s.estimate.write!=null?" · cache write $"+s.estimate.write:"")+" · output $"+s.estimate.output:
            field.endsWith("_tokens")&&value?tokenTip(label,number):value;
          row.child(cell(value==="—"?"":value,width,true,hint).when(value==="Unpriced",e=>e.text_color(t.muted).text_size(11)).when(!!value&&value!=="Unpriced",e=>e.font_semibold())
            .when(time&&s.state==="running",e=>e.text_color(t.accent)));
        }
        content.child(row);
        if(s.topicChecks?.length){
          const checks=v_flex().flex_none().w_full().gap(3).pl(showStage&&!this.compact?74:9).pr(7).pb(5);
          for(const check of s.topicChecks)checks.child(h_flex().items_start().w_full().flex_none().gap(8)
            .child(text(check.number).font_bold().text_color(t.accent).line_height("19px").w(20).text_right())
            .child(fill().child(paragraph(check.text))));
          content.child(checks);
        }else if(s.topicTitle&&s.label.startsWith("find:bound-")){
          content.child(muted("Individual checks weren’t saved with this round.").pl(9));
        }
        if(this.selected===s.label)content.child(this.jobDetails(s,r,t));
      }
      const {total,totals,reported,partial}=tokenTotals(visible);
      const live=visible.some(s=>s.state==="running");
      if(live&&!reported)content.child(muted("No token counts reported yet").py(5)
        .tooltip("New Herdr Claude jobs report after each response. Other jobs may report only when they finish."));
      if(reported){
        const footer=line().w_full().px(7).py(5).rounded(5).bg(t.raised).flex_wrap()
          .child(text((this.filter?"Stage":"Total")+" · "+exactTokens(total)+" tokens"+(live?" so far":""),13).font_bold())
          .when(partial&&!live,e=>e.child(muted("Partial").tooltip("Some agents did not report all four counts")))
          .child(fill());
        for(const {label,count,n} of totals)if(n)
          footer.child(line().gap(4).child(muted(label)).child(text(tokens(count)).font_semibold()).tooltip(tokenTip(label,count)));
        content.child(footer.tooltip("Recorded tokens · excludes reused results"));
      }

    } else if(this.page==="Findings") {
      if(r.documents){
        content.child(muted("No candidate judging recorded yet."));
        return panel.child(content);
      }
      const findings=orderedFindings(r.findings);
      if(findings.length)content.child(outcomes(r,this));
      if(!r.findings.length)content.child(muted("No structured verdicts. See Files for the original report."));
      const byColumn=this.wide&&findings.some(f=>foundBy(f).length);
      const mixed=new Set(findings.map(f=>f.state)).size>1;
      if(findings.length)content.child(tableHead().child(cell("#",42)).child(cell("Finding"))
        .when(this.wide,e=>e.child(cell("Difficulty",84,false,"Work needed to verify · * runner default")))
        .when(byColumn,e=>e.child(cell("Found by",203)))
        .when(this.wide,e=>e.child(cell("Location",170))).child(cell("Severity",91)).when(mixed,e=>e.child(cell("Verdict",84))));
      for(const f of findings) {
        if(this.state && this.state!=="All" && this.state!==f.state)continue;
        const full=[f.file,f.line].filter(Boolean).join(":");
        const ink=f.state==="CONFIRMED"?green():f.state==="REFUTED"?t.muted:t.accent;
        content.child(dataRow("finding-"+f.index,(_,cx)=>{closeSource(this);this.item=f.index;cx.notify();})
          .child(cell("›  "+f.index,42).font_bold().text_color(t.accent))
          .child(v_flex().flex_1().min_w(0)
            .child(paragraph(f.title).text_size(13).font_medium())
            .when(!this.wide,e=>e.child(difficulty(f,t)))
            .when(!this.wide&&!!full,e=>e.child(locationLink(paragraph(full).text_size(12),this,"file-"+f.index,f.file,f.line)))
            .when(!byColumn&&foundBy(f).length,e=>e.child(credits(["Found by "+foundBy(f).join(" and ")]))))
          .when(this.wide,e=>e.child(difficulty(f,t).w(84).flex_none()))
          .when(byColumn,e=>e.child(credits(foundBy(f)).w(203).flex_none()))
          .when(this.wide,e=>e.child(locationLink(cell(shortLocation(f.file,f.line),170,false,full),this,"file-"+f.index,f.file,f.line)))
          .child(cell(f.band||"—",91).when(/critical|warning/i.test(f.band),e=>e.font_bold()))
          .when(mixed,e=>e.child(cell(f.state.toLowerCase(),84).text_color(ink).font_semibold())));
      }
    } else if(this.page==="Configuration") {
      content.child(line().child(heading("Review settings")).child(fill())
        .child(button("activity","Agent activity",(_,cx)=>this.select("Workflow",cx))));
      configuration(r,content,this);
    } else if(this.file) {
      const report=this.file==="findings.md"&&this.body&&findingReport(this.body);
      const original=this.original===this.file;
      const header=line().child(text(this.file).font_semibold());
      if(report)header.child(muted(report.records.length+" in posting order").tooltip(report.intro))
        .child(button("original",original?"Formatted":"Original",(_,cx)=>{this.original=original?null:this.file;cx.notify();}));
      content.child(header.child(fill()).child(this.postButtons(this.file,this.body)));
      if(report){
        if(original)content.child(paragraph(this.body));
        else reportRows(content,this,report,t);
        return panel.child(content);
      }
      let body=this.body;
      if(draftFile(this.file)&&body){
        const draft=draftParts(body);
        if(draft){
          const raw=this.original===this.file;
          content.child(line().child(fill().child(prose("verdict-"+this.file,draft.verdict,t)))
            .child(button("original",raw?"Formatted":"Original",(_,cx)=>{this.original=raw?null:this.file;cx.notify();})));
          body=draft.body;
          if(raw){content.child(paragraph(this.body));return panel.child(content);}
        }
      }
      content.child(this.file.endsWith(".md")&&body?documentView(this,"artifact-"+this.file,body,t):text(body??"Reading…",14));
    } else {

      const onlyDrafts=this.filter?.title==="Draft";
      const files=[...new Set(onlyDrafts?drafts(r):r.files)];
      const names=new Map([["report.md","Report"],["design-comment.md","Design review draft"],
        ["../overview.md","overview.md"]]);
      const rank=f=>f==="report.md"?0:draftFile(f)?1:2;
      const links=line().w_full().gap(5).flex_wrap();
      const oneDraft=files.filter(draftFile).length===1;
      for(const f of files.sort((a,b)=>rank(a)-rank(b))){
        const label=names.get(f)??(oneDraft&&draftFile(f)?"Review draft":f);
        links.child(selectable(f,(_,cx)=>this.readFile(f,cx)).py(4).bg(t.raised)
          .tooltip(f).text_color(t.accent).child(text(label,13).when(rank(f)<2,e=>e.font_bold())));
      }
      if(files.length)content.child(links);
      else content.child(muted("No Markdown files written yet."));
      if(!onlyDrafts&&!r.documents){
        const counts=[["candidate",r.candidates],["verdict",r.verdicts]].filter(([,n])=>n>0)
          .map(([name,n])=>n+" "+name+" file"+(n===1?"":"s"));
        const info=line().gap(12).flex_wrap();
        if(counts.length)info.child(muted(counts.join(" · ")));
        if(r.last)info.child(selectable("last-event",(_,cx)=>{this.lastOpen=!this.lastOpen;cx.notify();}).py(3)
          .child(muted((this.lastOpen?"▾ ":"▸ ")+"Last runner event")));
        if(counts.length||r.last)content.child(info);
        if(r.last&&this.lastOpen)content.child(paragraph(r.last));
      }

    }
    return panel.child(withSource(this,content,t));
  }

  dockReview(){
    if(!this.path)return;
    openProgress(this.path.startsWith("early/")?{run:this.path.slice(6),refs:[this.data.name]}:{path:this.path});
    closeOverlay(this.p.overlay);
    if(this.p.historyOverlay!=null)closeOverlay(this.p.historyOverlay);
  }
  select(name,cx){
    closeSource(this);
    if(name==="Bounds"){this.coverageFile=this.coverageFilter=null;this.coverageFold=new Set();}
    this.page=name;this.onlyGaps=false;this.order=null;this.candidate=null;this.item=null;this.filter=null;this.file=null;this.tableKey=null;this.selected=null;this.state=null;cx.notify();
  }
  key(e,cx){
    if(e.modifiers.control||e.modifiers.alt||e.modifiers.platform)return;
    const k=e.key;
    if(this.changes?.pages?.length){
      const c=this.changes,pages=c.pages;
      if(/^[1-9]$/.test(k))c.select(pages[Number(k)-1],cx);
      else if(k==="left"||k==="right")c.select(pages[(pages.indexOf(c.page)+(k==="right"?1:pages.length-1))%pages.length],cx);
      else return;
      cx.stop_propagation();return;
    }
    if(this.p.screen!=="detail")return;
    const pages=visibleSections(this.data);
    const section=this.page==="Configuration"?"Workflow":this.page;
    if(k==="escape"&&this.source)closeSource(this);
    else if(k==="escape"&&this.item!=null)this.item=null;
    else if(k==="escape")return;
    else if(/^[1-6]$/.test(k)&&pages[Number(k)-1])this.select(pages[Number(k)-1],cx);
    else if(k==="left"||k==="right")this.select(pages[(pages.indexOf(section)+(k==="right"?1:pages.length-1))%pages.length],cx);
    else if(this.page==="Findings"&&["enter","up","down"].includes(k)){
      const list=orderedFindings(this.data?.findings??[]).filter(f=>!this.state||this.state==="All"||this.state===f.state);
      if(!list.length)return;
      const at=list.findIndex(f=>f.index===this.item);
      closeSource(this);
      this.item=list[at<0?0:(at+(k==="up"?-1:1)+list.length)%list.length].index;
    }else return;
    cx.stop_propagation();cx.notify();
  }
  shortcut(mode,cx){
    if(this.p.screen==="work"){
      cx.stop_propagation();this.changes.submit?.(mode==="plan"?"plan":"start",cx);return;
    }
    if(this.p.screen!=="new"||!canReview()||this.voice||this.started)return;
    const query=this.input.value().trim();
    if(!query||query.length>4000)return;
    this.query=query;
    const ref=target(query);
    cx.stop_propagation();this.start(mode,ref,!ref,cx);
  }
  render() {
    const t=theme(),page=this.p.screen;
    const work=page==="work",history=work&&this.p.archive,detail=work&&this.p.path;
    const item=this.changes?.item,form=work&&!detail&&!history;
    return v_flex().id("dialog-body").when(!!uiFont,e=>e.font_family(uiFont)).track_focus(this.handle).on_key_down((e,cx)=>this.key(e,cx))
      .when(page==="new"||form,e=>e.key_context("ReviewComposer").on_action("ws_run",(_,cx)=>this.shortcut("review",cx)).on_action("ws_plan",(_,cx)=>this.shortcut("plan",cx)))
      .w_full().min_h(0).when(["detail","archive","new","work"].includes(page),e=>e.h_full())
      .p(page==="detail"||detail?10:page==="new"||form?16:13).gap(page==="detail"||detail?4:page==="new"||form?9:8).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(line().child(page==="detail"&&this.data?
        fill().child(paragraph((this.data.titleFrom==="slug"?this.data.title.replace(/^\d+-/,"").replaceAll("-"," ").replace(/^./,s=>s.toUpperCase()):
          this.data.title||this.data.project||"Review").replaceAll("\x60",""))
          .font_bold().text_size(16).line_height("21px").when(this.data.titleFrom==="commit",e=>e.tooltip("Reviewed commit · "+this.data.fix?.revision?.slice(0,9)))):
        detail&&item?fill().child(paragraph(item.title).font_bold().text_size(16).line_height("21px")):
        text(form?item?"Change settings":"New change":this.p.job?"Review settings":titles[page],17).font_semibold())
        .when(!(detail&&item)&&!(page==="detail"&&this.data),e=>e.child(fill()))
        .when(page==="detail"&&!!this.data&&(!this.data.documents||!!this.data.roundKey),e=>e.child(this.chatButton()))
        .when(page==="detail"&&!!this.data&&shared("layout")==="agent-workspace-plus",e=>e.child(
          button("dock-review","Show on right",()=>this.dockReview())))
        .when(page==="new",e=>e.child(this.editor.tabs(button,line)))
        .when(page==="archive"||form&&!item,e=>e.child(button("changes","Changes",()=>show("work",null,"Plan",{archive:true,back:page==="archive"}))))
        .when(history,e=>e.child(button("new-change","New change",()=>show("work"),true)))
        .when(!!detail&&!!item?.pr,e=>e.child(button("change-review",item.latest?"New review":"Review PR",()=>show("new",null,"Plan",
          {target:item.pr,guarantees:item.rules.length?"projects/"+item.key.replace("/","/changes/")+"/guarantees.json":""}))))
        .when(!!detail&&!!item,e=>e.child(button("resume-change","Continue",()=>show("work",null,"Plan",{item:{key:item.key,title:item.title,pr:item.pr,decision:item.decision,open:item.calls.length,reason:item.reason}}),true)))
        .when(page==="archive",e=>e.child(button("new","New review",()=>show("new"),true)))
        .child(button("close",this.p.changeBack?"Back to change":this.p.historyOverlay!=null||history&&this.p.back?"Back to reviews":detail&&this.p.back?"Back to changes":"Close",()=>closeOverlay(this.p.overlay))))
      .when(!!this.chatError&&this.chatError.path===this.path,e=>e.child(text(this.chatError.message).text_color(t.blocked)))
      .when(!!this.error,e=>e.child(text(this.error).text_color(t.blocked)))
      .when(!canReview()&&page==="new",e=>e.child(muted("Select a local workspace to start a review.")))
      .child(this[page==="new"?"launch":page]());
  }
}
