import {agents,focused,panes,exec,home,run,setShared,shared,openOverlay,closeOverlay,settings} from "herdr";
import {standalone} from "./start.js";
import {div,svg} from "gpui-kit";
import {h_flex,v_flex,Input,InputState,ScrollHandle,TextView} from "gpui-base";

const names={claude:"Claude",codex:"Codex",vibe:"Vibe",broker:"Broker"};
const row=()=>h_flex().items_center().flex_none().gap(5);
const wrap=(s,wide=false)=>String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")).replace(wide?/(\S{48})(?=\S)/gu:/(\S{23})(?=\S)/gu,"$1\u200b");
async function api(...args){
  const r=await exec(home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session",args,{timeout:args[0]==="push-diff"?20000:4000});
  if(r.code!==0)throw Error("Request no longer available");
  return JSON.parse(r.stdout);
}
const icon=(key,size=14)=>svg("mods/workspace-chrome/"+key+".svg").size(size).flex_none();
const gap=()=>div().flex_1().min_w(0);
const expired=q=>q.seconds!=null&&q.seconds<=0; // Pre-upgrade sessions only
const agent=q=>[names[q.agent]||q.agent,q.address].filter(Boolean).join(" · ");
// The broker uses one title for both ws-pr operations. Keep it for request identity.
// Derive display text only from the one unambiguous pr-body.md target.
const prRequest="Open or update a pull request";
function draftAction(details){
  const parts=details.split(/^== /m).slice(1).filter(p=>/^pr-body\.md\r?\n/.test(p));
  if(parts.length!==1)return "";
  const matches=[...parts[0].matchAll(/^Target: https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(\S+)[ \t]*\r?$/gm)];
  if(matches.length!==1||!/^## Body\r?$/m.test(parts[0]))return "";
  const [match]=matches;
  if(match.index>parts[0].search(/^## Body\r?$/m))return "";
  const num=/^pull\/(\d+)$/.exec(match[2]);
  if(num)return "Update "+match[1]+"#"+num[1];
  const compare=/^compare\/([^\s?]+?)\.\.\.[^:]+:[^:]+:[^?]+/.exec(match[2]);
  return compare?"Open PR in "+match[1]+" → "+compare[1]:"";
}
// Format a single known broker envelope. Leave mixed requests, warnings and
// ambiguous targets intact, and never use draft content for authorization.
function approvalDraft(q,detail){
  if(detail?.id!==q.id||detail.title!==q.title||detail.failed||typeof detail.details!=="string")return null;
  const issue=q.title==="Issue draft";
  if(!issue&&q.title!==prRequest)return null;
  const text=detail.details.replace(/\r\n/g,"\n");
  const match=/^== (issue|pr-body)\.md\nTarget: https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(\S+)\n((?:(?:Status|Reader passes|Head): [^\n]+\n)*)\n*## Title\n+([^\n]+)\n+## Body\n([\s\S]+)$/.exec(text);
  if(!match)return null;
  const [,file,repo,path,meta,title,body]=match;
  if(!title.trim()||!body.trim()||/^(?:== |Target:|## )/.test(title)||/^(?:== |Target:|## (?:Title|Body))/m.test(body))return null;
  if(issue){
    if(file!=="issue"||path!=="issues/new")return null;
    return {action:"Create issue",target:repo,title,body,meta};
  }
  if(file!=="pr-body")return null;
  const update=/^pull\/(\d+)$/.exec(path);
  if(update)return {action:"Update PR",target:repo+"#"+update[1],title,body,meta};
  const open=/^compare\/([\w./-]+)\.\.\.([\w.-]+:[\w.-]+:[\w./-]+)$/.exec(path);
  return open?{action:"Open PR",target:repo+" · "+open[2]+" → "+open[1],title,body,meta}:null;
}

// Use native selectable text. Only markup generated here reaches the renderer.
// Keep URLs, HTML and image syntax visible and inert in a permission prompt.
function approvalHtml(text,literal=false){
  const safe=wrap(text.replace(/\r\n/g,"\n"),true).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  if(literal)return safe.split("\n").map(line=>line.replace(/\t/g,"    ")
    .replace(/^ +| {2,}/g,s=>"&nbsp;".repeat(s.length))||"&nbsp;").join("<br>");
  return safe.replace(/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*/g,(_,code,bold)=>
    code?"<code>"+code+"</code>":"<strong>"+bold+"</strong>").replace(/\n/g,"<br>");
}
function approvalText(key,text,t,literal=false){
  const view=TextView.html(key,"<span>"+approvalHtml(text,literal)+"</span>").selectable(true)
    .text_size(literal?13:14).line_height(literal?"20px":"22px").text_color(t.foreground);
  return literal?view.font_family(settings().font_family||"monospace"):view;
}
function draftBody(t,id,text){
  const out=v_flex().flex_none().gap(8).py(6).pr(8),lines=text.split("\n");
  for(let i=0;i<lines.length;){
    const key="draft-"+id+"-"+i,line=lines[i++];
    if(!line.trim())continue;
    if(/^\x60{3}[\w+.-]*\s*$/.test(line)){
      const start=i;
      while(i<lines.length&&!/^\x60{3}\s*$/.test(lines[i]))i++;
      const code=lines.slice(i===lines.length?start-1:start,i).join("\n");
      i++;
      out.child(div().flex_none().rounded(6).bg(t.raised).px(10).py(7).child(approvalText(key,code,t,true)));
    }else if(/^#{1,6} +/.test(line)){
      out.child(div().font_bold().text_size(15).line_height("22px").child(wrap(line.replace(/^#+ +/,""),true)));
    }else if(/^> /.test(line)){
      out.child(div().border_l(2).border_color(t.border).pl(8).text_color(t.muted).line_height("19px").child(wrap(line.slice(2),true)));
    }else if(/^[-*+] /.test(line)){
      out.child(h_flex().items_start().flex_none().gap(8).pl(5)
        .child(div().text_color(t.muted).line_height("22px").child("•"))
        .child(div().min_w(0).flex_1().child(approvalText(key,line.slice(2),t))));
    }else{
      const start=i-1;
      while(i<lines.length&&lines[i].trim()&&!/^(?:\x60{3}|#{1,6} |[-*+>] )/.test(lines[i]))i++;
      out.child(approvalText(key,lines.slice(start,i).join("\n"),t));
    }
  }
  return out;
}
const displayTitle=q=>q.action||(q.title===prRequest?"Pull request · check target":q.title);
function destination(title){
  const pair=/^Push to ([\w.-]+\/[\w.-]+) \((private|PUBLIC)\), branch ([\w./-]+) then update ([\w.-]+\/[\w.-]+#\d+) \((private|PUBLIC)\)$/.exec(title);
  // A paired request stands alone. Only a full preview offers approval.
  if(pair)return {kind:"push",target:"Push to "+pair[1],branch:pair[3],visibility:pair[2],public:pair[2]==="PUBLIC",
    edit:pair[4],upstream:pair[5],fork:pair[1]};
  const push=/^Push to ([\w.-]+\/[\w.-]+) \((private|PUBLIC)\), branch ([\w./-]+)$/.exec(title);
  if(push)return {repo:push[1],kind:"push",target:"Push to "+push[1],branch:push[3],visibility:push[2],public:push[2]==="PUBLIC"};
  const comment=/^Comment on ([\w.-]+\/[\w.-]+)#(\d+)$/.exec(title);
  if(comment)return {repo:comment[1],kind:"comment",target:"Comment on #"+comment[2]};
  return {target:title,merge:/^Merge\b/i.test(title)};
}
// Until chat supplies a task, show only the broker's destination, never the body.
function pendingTask(requests){
  if(requests.length!==1)return "";
  const title=requests[0].title,d=destination(title);
  if(d.edit)return "Update "+d.edit;
  if(d.kind==="push")return "Push · "+d.repo+" → "+d.branch;
  const match=/^(Comment on|Merge) [\w.-]+\/([\w.-]+#\d+)(?: \(\w+\))?$/.exec(title);
  return match?(d.merge?"Merge":"Comment")+" · "+match[2]:"";
}
function currentPane(){
  const f=focused(),input=shared("workspace.inputPane");
  if(input?.owner_tab && input.owner_tab===f?.tab && !f.shown)return input.terminal;
  return f?.shown||f?.terminal||"";
}
function sidebarItems(list,active){
  const visible=list.slice(0,2);
  const match=active&&list.find(q=>q.address===active);
  if(match&&!visible.includes(match))visible[1]=match;
  return visible;
}
function section(q){
  const d=destination(q.title);
  return d.fork||d.repo||(d.merge?"Merges":"Other requests");
}
export function openPermissions(id){
  openOverlay({mod:"workspace-plus",kind:"dialog",width:.93,height:.88,props:{inbox:true,request:id||"",active:currentPane()}});
}
export class Permissions {
  constructor(cx,p=null){
    this.actions=new Map();
    this.rows=[];this.p=p;this.query="";this.first=p?.request;this.order=new Map();
    if(p){
      this.active=p.active||currentPane();
      this.checked=new Set();this.manual=false;
      this.folded=new Set();
      this.details=new Map();
      this.handle=cx.focus_handle();
      this.scroll=ScrollHandle.new();
      this.search=InputState.new({placeholder:"Filter by agent, repository or action"});
      this.search.on("change",(_,cx)=>{
        this.query=this.search.value().toLowerCase().trim();
        this.sync(cx);cx.notify();
      });
      this.handle.focus();
    }
    this.poll(cx);
    cx.timer.every(1200,cx=>this.poll(cx));
  }
  items(query=this.query){
    return this.rows.flatMap(r=>r.requests.map(q=>({...q,action:this.actions.get(q.id),agent:r.agent,address:r.address})))
      .filter(q=>!query||(agent(q)+" "+displayTitle(q)).toLowerCase().includes(query))
      .sort((a,b)=>(this.order?.get(a.id)??Infinity)-(this.order?.get(b.id)??Infinity)||(a.created||0)-(b.created||0)||a.id.localeCompare(b.id));
  }
  poll(cx){
    if(standalone()||this.polling||this.sending)return;
    this.polling=true;
    const epoch=this.epoch;
    let changed=true;
    cx.spawn(async cx=>{
      try{
        const rows=await api("list");
        if(epoch!==this.epoch)return;
        const drafts=rows.flatMap(r=>r.requests.filter(q=>q.title===prRequest));
        for(const key of this.actions.keys())if(!drafts.some(q=>q.id===key))this.actions.delete(key);
        for(const q of drafts){
          if(this.actions.has(q.id))continue;
          try{
            const d=await api("details",q.id);
            if(epoch!==this.epoch)return;
            if(d.id===q.id&&d.title===q.title)this.actions.set(q.id,draftAction(d.details));
          }catch{} // An expired draft cannot block the rest of the inbox.
        }
        if(epoch!==this.epoch)return;
        const signature=JSON.stringify([rows,[...this.actions],currentPane()]);
        changed=this.offline||signature!==this.lastSignature;
        this.lastSignature=signature;
        this.rows=rows;this.offline=false;
        // Keep existing rows stable while other sessions enqueue requests.
        this.order=new Map(this.items("").map((q,index)=>[q.id,index]));
        if(this.p){this.sync(cx);return;}
        const sandboxes=Object.fromEntries(rows.filter(r=>/^t[a-z0-9]+$/.test(r.address)).map(r=>[r.address,{app:r.agent==="claude"?"claude-code":r.agent,ready:r.ready,task:pendingTask(r.requests)}]));
        if(JSON.stringify(sandboxes)!==JSON.stringify(shared("workspace.sandboxes")))setShared("workspace.sandboxes",sandboxes);
        const caps=Object.fromEntries(rows.filter(r=>r.cap).map(r=>[r.address,r.cap]));
        if(JSON.stringify(shared("workspace.caps"))!==JSON.stringify(caps))setShared("workspace.caps",caps);
        const count=this.items().length;
        if(count!==shared("workspace.requests"))setShared("workspace.requests",count);
      }catch{if(epoch!==this.epoch)return;this.offline=true;this.rows=[];this.selected=null;this.checked?.clear();this.details?.clear();}
      finally{this.polling=false;if(this.p||changed)cx.notify();}
    });
  }
  groups(){
    const groups=new Map();
    for(const q of this.items()){
      const name=section(q);
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(q);
    }
    return groups;
  }
  visible(){
    return [...this.groups()].flatMap(([name,items])=>this.folded.has(name)?[]:items);
  }
  sync(cx){
    const pending=new Map(this.items("").map(q=>[q.id,q]));
    for(const [id,d] of this.details){
      if(pending.get(id)?.title!==d.title)this.details.delete(id);
    }
    for(const id of this.checked){
      if(!pending.has(id)){
        this.checked.delete(id);
        this.error="Selection changed. A request ended.";
        this.guardUntil=Date.now()+500;
      }
    }
    const list=this.visible();
    const current=list.find(q=>q.id===this.selected);
    if(current){
      if(!this.manual&&!this.details.has(current.id))this.load(current,cx);
      return;
    }
    const first=list.find(q=>q.id===this.first);
    const active=!this.selected&&this.active&&list.find(q=>q.address===this.active);
    const q=first||active||list[Math.min(this.index||0,list.length-1)];
    this.first=null;
    if(q)this.select(q,cx);
    else this.selected=null;
  }
  load(q,cx){
    const old=this.details.get(q.id);
    if(old&&!old.failed)return;
    const loading={title:q.title};
    this.details.set(q.id,loading);
    cx.spawn(async cx=>{
      try{
        const d=await api("details",q.id);
        if(d.id!==q.id||d.title!==q.title||typeof d.details!=="string")throw Error();
        if(this.details.get(q.id)!==loading)return;
        this.details.set(q.id,d);
        // Render the broker's original request immediately, even if a checkout is unavailable.
        if(destination(q.title).kind==="push"&&/^Commits:\n[0-9a-f]{4,40} .*\n[0-9a-f]{4,40} /m.test(d.details)){
          cx.notify();
          try{d.summary=await api("push-summary",q.id);}catch{}
        }
      }catch{loading.failed=true;}
      cx.notify();
    });
  }
  select(q,cx){
    this.selected=q.id;
    this.index=this.visible().findIndex(x=>x.id===q.id);
    let offset=0;
    for(const [name,items] of this.groups()){
      offset++;
      if(this.folded.has(name))continue;
      const i=items.findIndex(x=>x.id===q.id);
      if(i>=0){this.scroll.scroll_to_item(offset+i);break;}
      offset+=items.length;
    }
    if(!this.manual||this.checked.has(q.id))this.load(q,cx);
    cx.notify();
  }
  pick(q,cx,toggle){
    if(this.sending||!this.visible().some(x=>x.id===q.id))return;
    this.handle.focus();
    this.error="";
    const repo=destination(q.title).repo;
    if(!repo||this.items("").some(x=>this.checked.has(x.id)&&section(x)!==repo))this.checked.clear();
    this.manual=!!(repo&&toggle);
    if(this.manual){
      if(this.checked.has(q.id))this.checked.delete(q.id);
      else this.checked.add(q.id);
    }
    this.select(q,cx);
  }
  targets(){
    if(this.manual)return this.items("").filter(q=>this.checked.has(q.id));
    return this.visible().filter(q=>q.id===this.selected);
  }
  decide(batch,choice,cx){
    if(this.sending||this.offline||!batch.length)return;
    if(choice==="allow"&&batch.some(q=>destination(q.title).edit&&
        (!this.p||batch.length!==1||!this.details.get(q.id)?.details?.includes("\n\nPR edit after push\n"))))return;
    // Revalidate the exact displayed set. A refresh must never substitute a new request.
    const live=this.p?this.targets():sidebarItems(this.items(),currentPane());
    if(this.p&&live.length!==batch.length)return;
    const repo=destination(batch[0].title).repo;
    for(const q of batch){
      if(!live.some(x=>x.id===q.id&&x.title===q.title&&!expired(x)))return;
      if(this.p&&this.details.get(q.id)?.id!==q.id)return;
      if((batch.length>1||this.checked?.size)&&(!repo||destination(q.title).repo!==repo))return;
    }
    this.epoch=(this.epoch||0)+1;this.sending=true;this.error="";cx.notify();
    cx.spawn(async cx=>{
      const answered=new Set();
      for(const q of batch){
        try{
          const result=await api("decide",q.id,choice);
          if(result.answered===q.id)answered.add(q.id);
        }catch{} // Each broker answers independently. Never retry automatically.
      }
      for(const r of this.rows)r.requests=r.requests.filter(q=>!answered.has(q.id));
      this.checked?.clear();
      if(this.p){
        if(this.manual){this.selected=null;this.index=0;}
        this.sync(cx);
      }
      if(answered.size<batch.length)this.error=answered.size+" of "+batch.length+" answered. Check remaining requests.";
      this.guardUntil=Date.now()+400;
      this.sending=false;this.poll(cx);cx.notify();
    });
  }
  controls(t,batch,small){
    const q=batch[0],n=batch.length;
    const action=destination(q.title),kind=action.kind;
    if(small && action.edit)return icon("chevron-right",15);
    const noun=kind&&batch.every(x=>destination(x.title).kind===kind)?(kind==="push"?" pushes":" comments"):" requests";
    const button=allow=>{
      const choice=allow?"allow":"deny",label=n>1?(allow?"Allow "+n+noun:"Deny "+n):allow?(action.edit?"Allow push + update":action.merge?"Allow merge":"Allow once"):"Deny";
      const title=n>1?label+" · "+section(q):label+" · "+agent(q)+" · "+displayTitle(q);
      const b=row().id(choice+"-"+batch.map(x=>x.id).join(",")).justify_center().rounded(6).accessibility_label(title).tooltip(title);
      if(small)b.size(24).text_color(allow?(settings().dark?"#6ddba0":"#137849"):(settings().dark?"#ff9994":"#b63834"))
        .child(icon(allow?"check":"x",15));
      else b.h(31).px(13).bg(allow?t.solid:t.raised).text_color(allow?t.solid_foreground:t.foreground).font_medium().child(label);
      if(this.sending||batch.some(x=>expired(x)||(!small&&this.details.get(x.id)?.id!==x.id)))return b.opacity(.4);
      return b.cursor_pointer().hover(e=>small?e.bg(t.selected):e.opacity(.8)).on_click((e,cx)=>{
        cx.stop_propagation();
        if(e.click_count>1||Date.now()<(this.guardUntil||0))return;
        this.guardUntil=Date.now()+400;
        this.decide(batch,choice,cx);
      });
    };
    return row().gap(small?4:8).child(button(true)).child(button(false));
  }
  goToChat(q,cx){
    if(this.sending)return;
    const all=panes(),target=all.find(p=>p.terminal===q.address);
    if(!target||!this.items("").some(x=>x.id===q.id&&x.address===q.address)){
      this.error="This chat is no longer available.";
      cx.notify();return;
    }
    this.error="";
    if(this.p?.overlay)closeOverlay(this.p.overlay);
    const zoom=all.find(p=>p.tab===target.tab&&p.zoomed&&p.pane!==target.pane);
    if(zoom)run("pane.zoom",{pane:zoom.pane});
    run("pane.focus",{pane:target.pane});
    const views=shared("workspace.tabViews");
    if(views?.[target.tab]==="main")setShared("workspace.tabViews",{...views,[target.tab]:"chat"});
    setShared("workspace.focusChat",{address:q.address,until:Date.now()+2600});
  }
  agentLink(t,q,place){
    if(!q.address)return div().child(agent(q));
    const topic=shared("workspace.info."+q.address)?.topic;
    const link=div().min_w(0).truncate().child(agent(q)+(topic&&place!=="preview"?" · "+topic:""));
    const hint="Go to "+agent(q)+" chat"+(topic?" · "+topic:"");
    return link.id("chat-"+place+"-"+q.id).cursor_pointer().accessibility_label(hint).tooltip(hint)
      .hover(s=>s.text_color(t.accent).underline())
      .on_click((e,cx)=>{
        cx.stop_propagation();
        if(e.click_count>1)return;
        this.goToChat(q,cx);
      });
  }
  compact(t,q,active){
    const d=destination(q.title);
    const info=row().gap(4).text_size(11).text_color(active?t.accent:t.muted).child(this.agentLink(t,q,"sidebar"));
    if(d.visibility)info.child(div().text_color(d.public?t.blocked:t.muted).child("· "+d.visibility));
    const title=d.edit?"Push "+d.branch+" → update "+d.edit:d.branch?d.target+" → "+d.branch:displayTitle(q);
    return v_flex().id("request-"+q.id).flex_none().py(3)
      .when(!active,e=>e.border_t(1).border_color(t.border))
      .when(active,e=>e.bg(t.selected).border_l(2).border_color(t.accent).pl(5).rounded(4))
      .cursor_pointer().hover(e=>e.text_color(t.accent)).on_click(()=>openPermissions(q.id))
      .accessibility_label("Review "+displayTitle(q))
      .child(row().child(div().min_w(0).flex_1().child(info)).child(this.controls(t,[q],true)))
      .child(div().line_height("16px").font_medium().child(wrap(title)));
  }
  render(t){
    const list=this.items();
    const old=agents().filter(a=>a.pane&&!this.rows.some(r=>a.address===r.address));
    const muted=s=>div().flex_none().text_size(11).text_color(t.muted).child(s);
    const scope=this.rows.filter(r=>r.address).map(agent);
    const hint="All permissions    Ctrl Alt P"+(scope.length?"\nAsk every time · "+scope.join(", "):"");
    const box=v_flex().min_h(0).px(8).gap(1).py(2).flex_none()
      .child(row().id("all-permissions").h(25).cursor_pointer().tooltip(hint)
        .on_click(()=>openPermissions()).hover(e=>e.text_color(t.accent))
        .child(div().font_semibold().child("Permissions")).child(gap())
        .child(div().text_color(list.length?t.blocked:t.muted).text_size(11).child(this.offline?"Offline":list.length>2?"View all "+list.length:list.length?list.length+" pending":"No requests"))
        .child(icon("chevron-right",12)));
    if(this.error)box.child(muted(this.error));
    if(this.offline)return box;
    const rows=v_flex().id("publish-queue").max_h(204).overflow_y_scrollbar().mode("hover");

    const active=currentPane();
    for(const q of sidebarItems(list,active))rows.child(this.compact(t,q,!!active&&active===q.address));
    for(const a of agents().filter(a=>a.pane&&a.status==="blocked"&&!list.some(q=>q.address===a.address)))
      rows.child(row().id("answer-"+a.address).h(23).cursor_pointer().text_color(t.accent)
        .when(a.address===active,e=>e.bg(t.selected).border_l(2).border_color(t.accent).pl(5))
        .on_click(()=>run("agent.focus",{terminal:a.address})).child(a.program.name+" · "+a.address+"   Answer in chat ›"));
    if(old.length)rows.child(muted("Outside broker · "+old.map(a=>a.address).join(", ")));
    return box.child(rows);
  }
  requestRow(t,q){
    const d=destination(q.title),on=this.checked.has(q.id),active=!!this.active&&q.address===this.active;
    const title=d.edit?"Push + update "+d.edit:d.branch?"Push → "+d.branch:q.title===prRequest?displayTitle(q):d.target;
    const cell=row().id("pick-"+q.id).tooltip(displayTitle(q)).px(6).py(3).gap(6).rounded(6).cursor_pointer()
      .when(on||(!this.manual&&this.selected===q.id),e=>e.bg(t.selected))
      .when(this.manual&&!on&&this.selected===q.id,e=>e.bg(t.hover))
      .when(active,e=>e.border_l(2).border_color(t.accent))
      .hover(e=>e.bg(t.hover)).on_click((e,cx)=>{if(!(e.click_count>1))this.pick(q,cx,!!this.checked.size);});
    if(d.repo)cell.child(row().id("check-"+q.id).size(18).justify_center().cursor_pointer()
      .accessibility_label((on?"Unselect ":"Select ")+q.title)
      .on_click((e,cx)=>{cx.stop_propagation();if(!(e.click_count>1))this.pick(q,cx,true);})
      .child(row().size(15).rounded(4).justify_center().border_1().border_color(on?t.accent:t.dim)
        .when(on,b=>b.bg(t.accent).child(icon("check",12).text_color("#ffffff")))));
    return cell.child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().font_semibold().line_height("16px").child(wrap(title)))
      .child(row().text_size(11.5).text_color(t.muted)
        .child(this.agentLink(t,q,"list").text_color(active?t.accent:t.muted))
        .when(active,r=>r.child(div().text_color(t.accent).child("· active chat")))
        .when(!!d.visibility,r=>r.child(div().text_color(d.public?t.blocked:t.muted).child("· "+d.visibility)))));
  }
  showDiff(q,cx,sha){
    const detail=this.details.get(q.id);
    if(detail?.id!==q.id||detail.opening||this.sending)return;
    detail.opening=true;
    detail.diffError="";
    cx.notify();
    cx.spawn(async cx=>{
      try{
        const preview=await api("push-diff",q.id,...(sha?[sha]:[]));
        if(this.details.get(q.id)!==detail||!this.rows.some(r=>r.requests.some(x=>x.id===q.id)))return;
        const result=await exec("code",[preview.path],{cwd:home()});
        if(result.code!==0)detail.diffError="VS Code couldn’t open the patch.";
      }catch{detail.diffError="Can’t match these commits to a local checkout. The request may have ended.";}
      finally{detail.opening=false;cx.notify();}
    });
  }
  draftHeader(t,q,detail,draft){
    const source=this.sourceDetail===detail,expanded=this.metadataDetail===detail;
    const header=row().flex_wrap().gap(9).pb(7).border_b(1).border_color(t.border)
      .child(div().font_bold().text_size(15).child(draft.action))
      .child(div().min_w(0).font_semibold().text_color(t.accent).child(wrap(draft.target)))
      .child(gap());
    const toggle=(name,label,field,active)=>row().id(name+"-"+q.id).h(26).px(8).rounded(5).cursor_pointer()
      .bg(active?t.selected:t.raised).hover(e=>e.bg(t.hover)).accessibility_label(label)
      .on_click((_,cx)=>{cx.stop_propagation();this[field]=active?null:detail;cx.notify();}).child(label);
    if(!source&&draft.meta)header.child(toggle("metadata",expanded?"▾ Details":"▸ Details","metadataDetail",expanded));
    return header.child(toggle("source",source?"Preview":"Source","sourceDetail",source));
  }
  draftPreview(t,q,detail,draft){
    const card=v_flex().flex_none().gap(6).py(6).pr(6);
    if(this.sourceDetail===detail)return card.child(approvalText("source-text-"+q.id,detail.details,t,true));
    if(this.metadataDetail===detail&&draft.meta)card.child(div().bg(t.raised).rounded(5).p(8).line_height("19px")
      .child(wrap(draft.meta.trim(),true)));
    return card.child(div().font_bold().text_size(18).line_height("25px").child(wrap(draft.title,true)))
      .child(draftBody(t,q.id,draft.body));
  }
  preview(t,q){
    const detail=this.details.get(q.id),d=destination(q.title);
    const card=v_flex().flex_none().gap(5).py(7).border_b(1).border_color(t.border)
      .child(row().child(div().flex_1().min_w(0).font_semibold().child(wrap(d.branch?"Push → "+d.branch:q.title===prRequest?displayTitle(q):d.target)))
        .child(row().text_size(11.5).text_color(t.muted).child(this.agentLink(t,q,"preview"))));
    if(d.visibility)card.child(div().font_semibold().text_size(12).text_color(d.public?t.blocked:t.muted).child(d.public?"Public repository":"Private repository"));
    const marker="\n\nPR edit after push\n";
    const editAt=d.edit&&detail?.details?detail.details.indexOf(marker):-1;
    const body=editAt<0?detail?.details:detail.details.slice(0,editAt);
    const addEdit=()=>{
      if(!d.edit)return;
      const heading=row().flex_wrap().border_t(1).border_color(t.border).pt(6)
        .child(div().font_semibold().child(wrap("Then update "+d.edit)))
        .child(div().text_size(12).text_color(d.upstream==="PUBLIC"?t.blocked:t.muted).child(d.upstream));
      if(editAt<0){card.child(heading);return;}
      const draft=detail.details.slice(editAt+marker.length);
      const parts=/^== pr-body\.md\nTarget: (https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+))\n+## Title\n+([^\n]+)\n+## Body\n([\s\S]*)$/.exec(draft);
      if(parts&&parts[2]+"#"+parts[3]===d.edit){
        card.child(heading.id("edit-"+q.id).tooltip("pr-body.md · "+parts[1]));
        card.child(div().font_semibold().child(wrap(parts[4],true)))
          .child(div().line_height("19px").child(wrap(parts[5],true)));
      }else card.child(heading).child(div().line_height("19px").child(wrap(draft,true)));
    };
    const log=d.kind==="push"&&detail?.id===q.id&&/(?:^|\n)Commits:\n([\s\S]*?)\n\nFiles \(\d+\):\n/.exec(body);
    if(log){
      const lines=log[1].split("\n"),count=lines.filter(line=>/^[0-9a-f]{4,40}( |$)/.test(line)).length;
      if(count){
        const many=count>1;
        const summary=detail.summary;
        if(summary?.base){
          const {base,tip,branch,files,added,removed,merges,imported,direct}=summary;
          const parts=[direct&&direct+(direct===1?" direct commit":" direct commits"),merges+(merges===1?" merge":" merges")+(imported?" brought in "+imported+(imported===1?" commit":" commits"):"")].filter(Boolean);
          card.child(div().text_color(t.muted).child(parts.join(" · ")));
          const label="Compare with "+(branch||base.slice(0,9))+" · "+files+(files===1?" file":" files");
          card.child(row().id("base-"+q.id).cursor_pointer().text_color(t.accent).font_semibold()
            .child(wrap(label)+(added!=null?"  +"+added+" −"+removed:""))
            .tooltip("Open in VS Code · last merged parent "+base.slice(0,9)+" to "+tip.slice(0,9)+" · excludes merged history")
            .on_click((e,cx)=>{cx.stop_propagation();this.showDiff(q,cx,"base-"+base+"-"+tip);}));
        }
        const button=row().text_color(t.accent);
        if(count<=250)button.id("diff-"+q.id).cursor_pointer()
          .child(detail.opening?"Preparing diff…":(summary?.base?"Full push in VS Code":"View diff in VS Code")+(many?" · "+count+" commits":""))
          .tooltip("Read the listed commits · excludes commits already held by the default branch")
          .on_click((e,cx)=>{cx.stop_propagation();this.showDiff(q,cx);});
        else button.child(detail.opening?"Preparing diff…":"Select a commit to view its diff in VS Code");
        card.child(button);
        if(detail.diffError)card.child(div().text_color(t.blocked).child(detail.diffError));
        if(many){
          // Keep all broker warnings and file names. Only listed commits are clickable.
          const at=log.index+log[0].indexOf(log[1]);
          const plain=s=>div().line_height("19px").child(wrap(s,true));
          const warnings=body.slice(0,log.index);
          if(warnings)card.child(plain(warnings));
          addEdit();
          const commits=v_flex().flex_none();
          if(d.edit)commits.border_t(1).border_color(t.border).pt(6);
          for(const line of lines){
            const sha=/^([0-9a-f]{4,40})( |$)/.exec(line)?.[1];
            if(!sha){commits.child(plain(line));continue;}
            commits.child(h_flex().flex_none().gap(7).items_start().line_height("19px")
              .id("diff-"+q.id+"-"+sha).cursor_pointer().hover(e=>e.bg(t.hover))
              .tooltip("View "+sha+" in VS Code").on_click((e,cx)=>{cx.stop_propagation();this.showDiff(q,cx,sha);})
              .child(div().flex_none().text_color(t.accent).child(sha))
              .child(div().flex_1().min_w(0).child(wrap(line.slice(sha.length+1),true))));
          }
          return card.child(commits).child(plain(body.slice(at+log[1].length+2)));
        }
      }
    }
    addEdit();
    if(detail?.failed)return card.child(row().id("retry-"+q.id).cursor_pointer().text_color(t.blocked)
      .on_click((_,cx)=>{this.load(q,cx);cx.notify();}).child("Couldn’t load request · Retry"));
    return card.child(div().flex_none().line_height("19px").child(detail?.id===q.id?wrap(body,true)||"No details":"Loading…"));
  }
  full(t){
    const list=this.visible(),batch=this.targets(),groups=this.groups();
    const muted=s=>div().text_size(11.5).text_color(t.muted).child(s);
    const nav=v_flex().id("requests").min_h(0).flex_1().gap(1).overflow_y_scrollbar().track_scroll(this.scroll);
    for(const [name,items] of groups){
      const closed=this.folded.has(name),active=this.active&&items.some(q=>q.address===this.active);
      const count=items.filter(q=>this.checked.has(q.id)).length;
      nav.child(row().id("group-"+name).px(6).py(4).gap(6).rounded(5).cursor_pointer().hover(e=>e.bg(t.hover))
        .on_click((_,cx)=>{
          if(closed)this.folded.delete(name);else this.folded.add(name);
          this.handle.focus();this.sync(cx);cx.notify();
        })
        .child(icon(closed?"chevron-right":"chevron-down",12))
        .child(div().min_w(0).font_semibold().text_color(active?t.accent:t.foreground).child(wrap(name)))
        .child(muted(count?count+" / "+items.length:String(items.length)))
        .when(name==="Merges",e=>e.child(gap()).child(muted("One at a time"))));
      if(!closed)for(const q of items)nav.child(this.requestRow(t,q));
    }
    const body=v_flex().h_full().min_w(0).min_h(0).flex_1().gap(5).pl(12);
    if(!batch.length)body.child(muted(this.offline?"Permissions unavailable":!groups.size?(this.query?"No matching requests":"No pending requests"):list.length?"Select requests or click a row to review it":"Open a group to review requests"));
    else{
      const name=section(batch[0]),total=this.items("").filter(q=>section(q)===name).length;
      const q=batch[0],detail=this.details.get(q.id),draft=batch.length===1&&approvalDraft(q,detail);
      if(draft)body.child(this.draftHeader(t,q,detail,draft));
      else body.child(row().child(div().font_semibold().text_size(15).min_w(0).child(wrap(name))).child(gap())
        .child(muted(this.checked.size?batch.length+" of "+total+" selected":"")));
      const mode=draft&&this.sourceDetail===detail?"raw":draft&&this.metadataDetail===detail?"expanded":"details";
      const details=v_flex().id(mode+"-"+batch.map(q=>q.id).join(",")).flex_1().min_h(0).overflow_y_scrollbar();
      if(draft)details.child(this.draftPreview(t,q,detail,draft));
      else for(const item of batch)details.child(this.preview(t,item));
      body.child(details);
      const buttons=row().child(this.controls(t,batch,false)).child(gap());
      if(this.checked.size)buttons.child(row().id("clear-selection").h(30).cursor_pointer().text_color(t.muted)
        .hover(e=>e.text_color(t.foreground)).on_click((_,cx)=>{
          if(this.sending)return;
          this.checked.clear();this.error="";
          cx.notify();
        }).child("Clear selection"));
      if(draft)buttons.border_t(1).border_color(t.border).pt(7);
      body.child(buttons.flex_none());
    }
    if(this.error)body.child(div().text_color(t.blocked).child(this.error));
    return v_flex().id("permission-inbox").size_full().p(12).gap(7).bg(t.popover).text_size(13).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e,cx)=>{
        if(!list.length||this.sending)return;
        const idx=list.findIndex(x=>x.id===this.selected);
        if(e.key==="space"&&this.handle.is_focused()&&idx>=0&&destination(list[idx].title).repo){
          this.pick(list[idx],cx,true);cx.stop_propagation();return;
        }
        if(!["up","down"].includes(e.key))return;
        const next=list[Math.min(list.length-1,Math.max(0,idx+(e.key==="down"?1:-1)))];
        if(next.id!==this.selected){
          if(!this.checked.size)this.manual=false;
          this.select(next,cx);
        }
        cx.stop_propagation();
      })
      .child(row().gap(10).child(div().font_semibold().text_size(17).child("Permissions"))
        .child(muted(this.items("").length+" pending")).child(gap())
        .child(muted("↑ ↓   Navigate     Space   Select     Esc   Close"))
        .child(row().id("close-inbox").size(28).justify_center().cursor_pointer().rounded(6).hover(e=>e.bg(t.hover))
          .on_click(()=>closeOverlay(this.p.overlay)).child(icon("x",16))))
      .child(h_flex().w_full().flex_1().min_h(0).overflow_hidden()
        .child(v_flex().h_full().min_h(0).w("38%").max_w(330).min_w(0).gap(6).pr(12).border_r(1).border_color(t.border)
          .child(Input.new(this.search).h(32).rounded(7).px(10).bg(t.hover).flex_none()).child(nav))
        .child(body));
  }
}
