import {agents,focused,panes,exec,home,run,setShared,shared,openOverlay,closeOverlay,settings} from "herdr";
import {standalone} from "./start.js";
import {div,svg} from "gpui-kit";
import {h_flex,v_flex,Input,InputState,ScrollHandle} from "gpui-base";

const names={claude:"Claude",codex:"Codex",vibe:"Vibe",broker:"Broker"};
const row=()=>h_flex().items_center().flex_none().gap(5);
const wrap=(s,wide=false)=>String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")).replace(wide?/(\S{48})(?=\S)/gu:/(\S{23})(?=\S)/gu,"$1\u200b");
async function api(...args){
  const r=await exec(home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session",args,{timeout:4000});
  if(r.code!==0)throw Error("Request no longer available");
  return JSON.parse(r.stdout);
}
const icon=(key,size=14)=>svg("mods/workspace-chrome/"+key+".svg").size(size).flex_none();
const gap=()=>div().flex_1().min_w(0);
const expired=q=>q.seconds!=null&&q.seconds<=0; // Pre-upgrade sessions only
const agent=q=>[names[q.agent]||q.agent,q.address].filter(Boolean).join(" · ");
function destination(title){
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
  return d.repo||(d.merge?"Merges":"Other requests");
}
export function openPermissions(id){
  openOverlay({mod:"workspace-plus",kind:"dialog",width:.93,height:.88,props:{inbox:true,request:id||"",active:currentPane()}});
}
export class Permissions {
  constructor(cx,p=null){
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
    return this.rows.flatMap(r=>r.requests.map(q=>({...q,agent:r.agent,address:r.address})))
      .filter(q=>!query||(agent(q)+" "+q.title).toLowerCase().includes(query))
      .sort((a,b)=>(this.order?.get(a.id)??Infinity)-(this.order?.get(b.id)??Infinity)||(a.created||0)-(b.created||0)||a.id.localeCompare(b.id));
  }
  poll(cx){
    if(standalone()||this.polling||this.sending)return;
    this.polling=true;
    const epoch=this.epoch;
    cx.spawn(async cx=>{
      try{
        const rows=await api("list");
        if(epoch!==this.epoch)return;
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
      finally{this.polling=false;cx.notify();}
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
        if(this.details.get(q.id)===loading)this.details.set(q.id,d);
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
    const kind=destination(q.title).kind;
    const noun=kind&&batch.every(x=>destination(x.title).kind===kind)?(kind==="push"?" pushes":" comments"):" requests";
    const button=allow=>{
      const choice=allow?"allow":"deny",label=n>1?(allow?"Allow "+n+noun:"Deny "+n):allow?(destination(q.title).merge?"Allow merge":"Allow once"):"Deny";
      const title=n>1?label+" · "+section(q):label+" · "+agent(q)+" · "+q.title;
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
    const title=d.branch?d.target+" → "+d.branch:q.title;
    return v_flex().id("request-"+q.id).flex_none().py(3)
      .when(!active,e=>e.border_t(1).border_color(t.border))
      .when(active,e=>e.bg(t.selected).border_l(2).border_color(t.accent).pl(5).rounded(4))
      .cursor_pointer().hover(e=>e.text_color(t.accent)).on_click(()=>openPermissions(q.id))
      .accessibility_label("Review "+q.title)
      .child(row().child(div().min_w(0).flex_1().child(info)).child(this.controls(t,[q],true)))
      .child(div().line_height("16px").font_medium().child(wrap(title)));
  }
  render(t){
    const list=this.items();
    const old=agents().filter(a=>a.pane&&!this.rows.some(r=>a.address===r.address));
    const muted=s=>div().flex_none().text_size(11).text_color(t.muted).child(s);
    const box=v_flex().min_h(0).px(8).gap(1).py(2).flex_none()
      .child(row().id("all-permissions").h(25).cursor_pointer().tooltip("All permissions    Ctrl Alt P")
        .on_click(()=>openPermissions()).hover(e=>e.text_color(t.accent))
        .child(div().font_semibold().child("Permissions")).child(gap())
        .child(div().text_color(list.length?t.blocked:t.muted).text_size(11).child(this.offline?"Offline":list.length>2?"View all "+list.length:list.length?list.length+" pending":"No requests"))
        .child(icon("chevron-right",12)));
    if(this.error)box.child(muted(this.error));
    if(this.offline)return box;
    const scope=this.rows.filter(r=>r.address).map(r=>r.address);
    const rows=v_flex().id("publish-queue").max_h(204).overflow_y_scrollbar().mode("hover");
    if(scope.length&&!list.length)rows.child(muted("Ask every time · "+scope.join(", ")));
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
    const title=d.branch?"Push → "+d.branch:d.target;
    const cell=row().id("pick-"+q.id).tooltip(q.title).px(6).py(3).gap(6).rounded(6).cursor_pointer()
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
  preview(t,q){
    const detail=this.details.get(q.id),d=destination(q.title);
    const card=v_flex().flex_none().gap(5).py(7).border_b(1).border_color(t.border)
      .child(row().child(div().flex_1().min_w(0).font_semibold().child(wrap(d.branch?"Push → "+d.branch:d.target)))
        .child(row().text_size(11.5).text_color(t.muted).child(this.agentLink(t,q,"preview"))));
    if(d.visibility)card.child(div().font_semibold().text_size(12).text_color(d.public?t.blocked:t.muted).child(d.public?"Public repository":"Private repository"));
    if(detail?.failed)return card.child(row().id("retry-"+q.id).cursor_pointer().text_color(t.blocked)
      .on_click((_,cx)=>{this.load(q,cx);cx.notify();}).child("Couldn’t load request · Retry"));
    return card.child(div().flex_none().line_height("19px").child(detail?.id===q.id?wrap(detail.details,true)||"No details":"Loading…"));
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
      body.child(row().child(div().font_semibold().text_size(15).min_w(0).child(wrap(name))).child(gap())
        .child(muted(this.checked.size?batch.length+" of "+total+" selected":"")));
      const details=v_flex().id("details-"+batch.map(q=>q.id).join(",")).flex_1().min_h(0).overflow_y_scrollbar();
      for(const item of batch)details.child(this.preview(t,item));
      body.child(details);
      const buttons=row().child(this.controls(t,batch,false)).child(gap());
      if(this.checked.size)buttons.child(row().id("clear-selection").h(30).cursor_pointer().text_color(t.muted)
        .hover(e=>e.text_color(t.foreground)).on_click((_,cx)=>{
          if(this.sending)return;
          this.checked.clear();this.error="";
          cx.notify();
        }).child("Clear selection"));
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
        .child(v_flex().h_full().min_h(0).w("38%").min_w(0).gap(6).pr(12).border_r(1).border_color(t.border)
          .child(Input.new(this.search).h(32).rounded(7).px(10).bg(t.hover).flex_none()).child(nav))
        .child(body));
  }
}
