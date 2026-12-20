import {dayMonth} from "./dates.js";
import {ReviewPanel} from "./review-panel.js";
import {openProgress,pendingReviews,phase} from "./progress.js";
import {Start, initialFolder, standalone} from "./start.js";
import {Chat} from "./chat.js";
import {canToggle, followTab, mode, toggle, header} from "./split.js";
import {Permissions,openPermissions} from "./permissions.js";
import { Dialog, show, uiFont, readRound } from "./dialog.js";
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, focused, panes, openOverlay, home, layout, nextCommand, notify, props, run, settings, setShared, shared, spaces, theme } from "herdr";

const icon = (name, size=14) => svg("mods/workspace-chrome/" + name + ".svg").size(size).flex_none();
const shortcut={"new": "Ctrl Alt R", "archive": "Ctrl Alt H", "latest": "Ctrl Alt W", "findings": "Ctrl Alt F", "bounds": "Ctrl Alt B", "timeline": "Ctrl Alt T", "read": "Ctrl Alt J", "masters": "Ctrl Alt P", "panes": "Ctrl Alt S", "budget": "Ctrl Alt D", "chat": "Ctrl Alt C", "custom": "Ctrl Alt M"};
const folded = key => shared("desk.fold." + key) === true;
function node(id, root=layout()) {
  if (!root) return;
  if (root.id === id) return root;
  for (const c of root.children ?? []) {
    const hit = node(id, c);
    if (hit) return hit;
  }
}
// Keep an open review chat reachable after its preview stops or its round ages out.
function reviewChats(reviews,waiting,tabs=[],includeListed=false) {
  const chats=[],all=panes();
  for(const p of all){
    if(!p.terminal || (!p.app && !shared("workspace.sandboxes")?.[p.terminal]?.ready))continue;
    // Tab titles identify a single chat only. In a split, use that pane's topic.
    const single=!all.some(other=>other.tab===p.tab && other!==p);
    const pending=single && waiting.find(w=>w.id===p.tab);
    if(pending&&!includeListed)continue;
    const topic=shared("workspace.info."+p.terminal)?.topic;
    const name=single?tabs.find(t=>t.id===p.tab)?.name?.replaceAll("\x60",""):null;
    const explicit=[topic,name].map(x=>/^(?:Review|Plan) · ([\w-]+\/[\w.-]+#\d+)$/.exec(x??"")?.[1]).find(Boolean);
    const resumed=name && reviews.find(r=>name===r.name.split("/").pop()+" · "+subjectOf(r));
    const ref=pending?.ref||pending?.name||explicit||resumed?.name;
    if(ref && (includeListed||!reviews.some(r=>r.name.toLowerCase()===ref.toLowerCase())))chats.push({...p,ref});
  }
  return chats;
}
function subjectOf(r){
  return r.title?.replace(/^(?:fix|feat|chore|refactor|test|docs|perf|ci|build|style)(?:\([^)]*\))?!?:\s*/i,"").replaceAll("`","")||"";
}
function publishReviews(rows,waiting) {
  const tabs=spaces().flatMap(s=>s.tabs);
  const subjects={},owners={};
  for(const r of rows)if(subjectOf(r))subjects[r.name.toLowerCase()]??=subjectOf(r);
  for(const p of reviewChats(rows,waiting,tabs,true))owners[p.terminal]=p.tab;
  for(const [key,val] of [["workspace.reviewSubjects",subjects],["workspace.reviewOwners",owners]])
    if(JSON.stringify(shared(key))!==JSON.stringify(val))setShared(key,val);
}
function reviewEntries(reviews,waiting,chats) {
  const rows=new Map();
  for(const r of [...waiting.map(w=>({...w,name:w.ref||w.name,waiting:true})),...reviews,
    ...chats.map(c=>({name:c.ref,chat:c}))]){
    const key=r.name.toLowerCase();
    const prior=rows.get(key);
    if(!prior)rows.set(key,{...r,rounds:1});
    else if(!r.chat && !prior.waiting && r.active && prior.active && (prior.path||prior.run)!==(r.path||r.run))prior.rounds++;
  }
  return [...rows.values()];
}
// A review in another tab should not add controls to unrelated work.
function chatRound() {
  const tab=spaces().find(s=>s.active)?.tabs.find(t=>t.active);
  if(!tab)return null;
  const visible=panes().filter(p=>p.tab===tab.id);
  const terminal=(visible.find(p=>p.focused)??(visible.length===1?visible[0]:null))?.terminal;
  const topic=terminal && shared("workspace.info."+terminal)?.topic;
  const req=shared("workspace.reviewPanel");
  const ref=[topic,visible.length===1?tab.name:null].map(t=>/^(?:Review|Plan) · ([\w-]+\/[\w.-]+#\d+)$/.exec(t??"")?.[1]).find(Boolean)
    || (terminal && req?.terminal===terminal && req.refs?.length===1?req.refs[0]:null);
  if(!ref)return null;
  const matches=(shared("workspace.activeReviews")??[]).filter(r=>r.name.toLowerCase()===ref.toLowerCase());
  return matches.length===1?matches[0].path:null;
}
function action(key) {
  if (standalone() && !["chat","panes","terminal","changes","files"].includes(key)) {
    return notify({title:"Workspace integration required",body:"After configuring the broker and reviews, choose Workspace in Settings → Look → Agent sessions.",level:"warning"});
  }
  const section={bounds:"Bounds",timeline:"Workflow",read:"Read",findings:"Findings"}[key];
  const request=!node("review-progress")?.hidden && shared("workspace.reviewPanel");
  const selected=request?.path || (request?.run?"early/"+request.run:null);
  const current=selected||chatRound()||shared("workspace.liveRound");
  if(section)return show("detail",current||undefined,section);
  if(key==="chat") return toggle();
  if(key==="panes" && focused()?.pane)return openOverlay({mod:"menu",kind:"popup",width:230,props:{tab:"pane",target:{pane:focused().pane,terminal:focused().terminal}}});
  if(key==="custom")return openOverlay({mod:"workspace-plus",kind:"dialog",width:0.9,height:0.9,props:{screen:"new",custom:true}});
  if (key==="latest") {
    if (!node("review-progress")?.hidden) return run("layout.hide",{id:"review-progress"});
    const running=shared("workspace.activeReviews")??[];
    return openProgress(current?{path:current}:running.length===1?running[0]:{});
  }
  if(key==="masters")return openPermissions();
  if (["new","archive","budget"].includes(key)) return show(key);
  if (key === "terminal") {
    const space = spaces().find(s => s.active);
    const tab = space?.tabs.find(t => t.name === "Terminal" && t.named);
    if (tab) run("tab.select", {id:tab.id});
    else if (space) run("tab.new", {name:"Terminal", folder:space.folder});
    else run("space.new", {machine:"",folder:initialFolder()});
  } else if (key === "changes" || key === "files") {
    const dock = node("panel");
    if (!dock.hidden && node("panel-body").active === key) run("layout.hide", {id:dock.id});
    else {
      run("layout.select", {stack:"panel-body", child:key});
      run("layout.show", {id:dock.id});
    }
  } else if (key === "reviews" || key === "needs") {
    if (node("sidebar").hidden) run("layout.show", {id:"sidebar"});
    setShared("desk.fold." + key, key==="needs"?shared("desk.fold.needs")===false:!folded(key));
  }
}

export default class Desk extends View {
  init(_props, cx) {
    if (props()?.reviewPanel) {this.reviewPanel=new ReviewPanel(cx,id=>standalone()?{hidden:true}:node(id));return;}
    if (props()?.start) {this.start=new Start(cx);return;}
    if (props()?.head) {this.header=props();return;}
    if (props()?.chat) {this.chat=new Chat(cx);return;}
    if (props()?.inbox) {this.inbox=new Permissions(cx,props());return;}
    if (props()?.screen) {this.dialog=new Dialog(props(),cx);return;}
    this.bar = props()?.bar;
    this.data = {reviews:[],decisions:[]};
    this.message = "Reading workspace…";
    if (checking()) return;
    if (this.bar) {
      cx.timer.every(350,cx=>followTab(this,cx));
      cx.spawn(async cx => {
        for (;;) {
          action(await nextCommand());
          cx.notify();
        }
      });
    } else {
      this.permissions=new Permissions(cx);
      this.refresh(cx);
      cx.timer.every(1000, cx => {
        if (shared("workspace.pendingReviews")?.length || this.data.reviews.some(r=>r.active) ||
            Date.now()-(this.lastRefresh??0)>=4000) this.refresh(cx);
      });
    }
  }

  refresh(cx) {
    // Herdr keeps hidden blocks alive when an option changes.
    if (standalone() || this.busy) return;
    this.lastRefresh=Date.now();
    this.busy = true;
    cx.spawn(async cx => {
      try {
        const r = await exec(home()+"/.local/bin/ws-reviews", ["live"],
          {cwd:home()+"/Projects/agent-workspace",timeout:6000});
        if (r.code !== 0) throw Error();
        this.data = JSON.parse(r.stdout);
        this.waiting=pendingReviews(this.data.reviews);
        // The live feed caps recent reviews. Resolve older open chats once per
        // change of targets, without adding an archive read to every refresh.
        const reviews=this.data.reviews;
        const missing=reviewChats(reviews,this.waiting,spaces().flatMap(s=>s.tabs));
        const refsKey=[...new Set(missing.map(c=>c.ref.toLowerCase()))].sort().join(" ");
        if(this.olderKey!==refsKey){
          const keys=new Set(refsKey.split(" "));
          const runs=refsKey?await readRound("runs").catch(()=>null):[];
          this.older=(runs??[]).filter(r=>keys.has(r.name.toLowerCase())).sort((a,b)=>b.time-a.time);
          this.olderKey=runs?refsKey:null;
        }
        reviews.push(...this.older);
        publishReviews(reviews,this.waiting);
        const live=this.data.reviews.filter(r=>r.active);
        const refs=live.map(({name,path,run})=>({name,path,run}));
        const previous=shared("workspace.activeReviews")??[];
        if(folded("reviews") && refs.some(r=>!previous.some(p=>r.run?p.run===r.run:p.path===r.path)))
          setShared("desk.fold.reviews",false);
        if(JSON.stringify(refs)!==JSON.stringify(shared("workspace.activeReviews")??[]))
          setShared("workspace.activeReviews",refs);
        const active=live.length===1?live[0].path??null:null;
        if(shared("workspace.liveRound")!==active)setShared("workspace.liveRound",active);
        this.message = "";
      } catch {
        this.waiting=[];
        if(shared("workspace.activeReviews")?.length)setShared("workspace.activeReviews",[]);
        if(shared("workspace.liveRound"))setShared("workspace.liveRound",null);
        publishReviews([],[]);
        this.message = "Workspace data unavailable";
        this.data = {reviews:[],decisions:[]};
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  toolbar(t) {
    const width=this.barWidth??1000;
    const reviewTools=!standalone() && !!node("review-progress")?.hidden && !!chatRound();
    const tool=(key,glyph,name)=>{
      const label=width>=840 || (width>=400 && key==="new");
      return h_flex().id("tool-"+key).h(28).px(width<400?5:8).gap(8).rounded(7).items_center().cursor_pointer().flex_none()
        .text_color(t.muted).accessibility_label(name).tooltip(shortcut[key]?name+"    "+shortcut[key]:name)
        .hover(s=>s.bg(t.hover).text_color(t.foreground)).on_click(()=>action(key))
        .child(icon(glyph,15))
        .when(label,e=>e.child(div().child(name)));
    };
    return h_flex().id("workspace-tools").size_full().items_center().px(8).gap(3).border_t(1).border_color(t.border).text_size(12.5)
      .on_size_change(({width},cx)=>{const amount=width/settings().zoom;if(amount!==this.barWidth){this.barWidth=amount;cx.notify();}})
      .when(canToggle()&&mode()!=="chat",e=>e.child(tool("chat","monitor","Show chat")))
      .child(tool("terminal","terminal","Terminal"))
      .child(div().flex_1())
      .when(!standalone(),e=>e.child(tool("new","square-pen","New review"))
        .when(node("sidebar")?.hidden||node("sidebar")?.size?.px<160,b=>b.child(tool("archive","clock","Reviews"))))
      .when(reviewTools,e=>e.child(tool("latest","layers","Workflow"))
        .child(tool("findings","git-compare","Findings")));
  }

  section(t, key, title, count, rows) {
    const closed = key==="needs" ? shared("desk.fold.needs")!==false : folded(key);
    return v_flex().min_h(0).when(!closed,e=>e.flex_1()).when(closed,e=>e.flex_none())
      .child(h_flex().h(28).flex_none().items_center().gap(3).px(4)
        .child(div().id(key+"-toggle").p(4).rounded(5).cursor_pointer().hover(e=>e.bg(t.hover))
          .accessibility_label((closed?"Expand ":"Collapse ")+title)
          .on_click(()=>action(key)).child(icon(closed?"chevron-right":"chevron-down",12)))
        .child(h_flex().id(key).min_w(0).flex_1().h(25).gap(5).items_center().cursor_pointer()
          .hover(e=>e.text_color(t.accent)).on_click(()=>key==="reviews"?show("archive"):action(key))
          .when(key==="reviews",e=>e.tooltip("All reviews    Ctrl Alt H"))
          .child(div().font_semibold().child(title))
          .child(div().flex_1()).child(div().text_size(11).text_color(t.muted).truncate().child(count))
          .when(key==="reviews",e=>e.child(icon("chevron-right",12)))))
      .when(!closed,e=>e.child(v_flex().id(key+"-rows").min_h(0).flex_1().overflow_y_scrollbar().mode("hover").children(rows)));
  }

  row(t, id, color, label, tail, hint, click) {
    return h_flex().id(id).h(28).flex_none().items_center().gap(7).px(8).rounded(6)
      .hover(s=>s.bg(t.hover)).cursor_pointer().on_click(click).tooltip(hint)
      .child(div().size(6).rounded_full().bg(color).flex_none())
      .child(div().min_w(0).flex_1().truncate().child(label))
      .child(div().max_w(122).truncate().text_size(11).text_color(color).flex_none().child(tail));
  }

  reviewRows(t,reviews,waiting,note) {
    const list = [];
    const chats=reviewChats(reviews,waiting,spaces().flatMap(s=>s.tabs));
    const dock=node("review-progress");
    const shown=dock&&!dock.hidden&&shared("workspace.reviewPanel");
    const entries=reviewEntries(reviews,waiting,chats);
    for(const [i,r] of entries.entries()){
      const id="review-"+i;
      const label=r.name.split("/").pop();
      if(r.waiting || r.chat){
        list.push(this.row(t,id,r.status==="Needs input"?t.blocked:t.muted,label,r.status||"Chat",r.name,
          ()=>r.chat?run("pane.focus",{pane:r.chat.pane}):run("tab.select",{id:r.id})));
        continue;
      }
      if(r.job){
        const job=r.job,ready=job.state==="ready";
        const open=()=>r.active?show("archive",r.name):job.reason==="held"?show("detail",job.round):show("new",null,"Plan",{job});
        list.push(this.row(t,id,ready?t.accent:r.active?t.muted:t.blocked,label,r.stage,r.name,open));
        continue;
      }
      const status=r.rounds>1?r.rounds+" running":phase(r).replace("Design judge ended","Design ended").replace(/^Report$/,"Report saved");
      const color=r.stage==="Stopped"||r.stage==="Needs decision"||r.failed?t.blocked:r.active?t.accent:t.muted;
      const path=r.path || (r.run?"early/"+r.run:null);
      const onRight=shown && (shown.path===path || (r.run&&shown.run===r.run));
      const open=()=>path?show("detail",path):show("archive",r.name);
      const hint=[r.name,r.worktree,r.title||status].filter(Boolean).join(" · ");
      const subject=subjectOf(r);
      const entry=v_flex().id(id).min_w(0).flex_1().gap(1).py(5).pl(7).cursor_pointer().on_click(open).tooltip(hint)
        .child(h_flex().gap(6).items_center()
          .child(div().size(6).rounded_full().bg(color).flex_none())
          .child(div().min_w(0).flex_1().truncate().font_semibold().child(label))
          .when(!onRight,e=>e.child(div().max_w(104).truncate().text_size(11).text_color(color).child(status))))
        .when(!!subject,e=>e.child(div().pl(12).truncate().text_color(t.muted).text_size(11.5).child(subject)));
      list.push(h_flex().w_full().items_center().gap(3).flex_none().rounded(6).when(!!onRight,e=>e.bg(t.selected)).hover(e=>e.bg(t.hover)).child(entry)
        .when(!!path&&!onRight,e=>e.child(div().id(id+"-chat").flex_none().p(5).rounded(5)
          .cursor_pointer().text_color(t.accent).hover(s=>s.bg(t.selected))
          .tooltip("Open review chat").accessibility_label("Open chat for "+label)
          .on_click(()=>show("detail",path,"Plan",{openChat:true})).child(svg("mods/workspace-plus/message.svg").size(15)))));
    }
    if (!list.length && !this.message) list.push(note("No reviews yet"));
    return list;
  }

  render(cx) {
    return this.content(cx).when(!!uiFont,e=>e.font_family(uiFont));
  }
  content(cx) {
    const t = theme();
    if (this.reviewPanel) return this.reviewPanel.render(t);
    if (this.start) return this.start.render(t);
    if (this.header) return header(this.header,t,this);
    if (this.chat) return this.chat.render();
    if (this.inbox) return this.inbox.full(t);
    if (this.dialog) return this.dialog.render();
    if (this.bar) return this.toolbar(t);
    if (standalone()) return div();
    const {reviews,decisions} = this.data;
    const live = new Set(reviews.filter(r=>r.active).map(r=>r.name.toLowerCase())).size;
    const note = text => div().px(8).py(5).text_size(11.5).text_color(t.muted).flex_none().child(text);
    const list = this.reviewRows(t,reviews,this.waiting??[],note);
    const needs = [];
    const groups = new Map();
    for (const d of decisions) {
      if (!groups.has(d.change)) groups.set(d.change, []);
      groups.get(d.change).push(d);
    }
    for (const [name, items] of groups) {
      const open = name === this.group;
      needs.push(this.row(t,"group-"+name,open?t.accent:t.muted,name,String(items.length),
        open?"Fold decisions":"Show decisions",(_,cx)=>{
          this.group=open?null:name;
          this.decision=null;
          cx.notify();
        }));
      if (!open) continue;
      for (const d of items) {
        needs.push(this.row(t,d.id,t.accent,d.call,d.id,d.call,(_,cx)=>{
          this.decision=this.decision===d.id?null:d.id;cx.notify();
        }));
        if (this.decision===d.id) needs.push(note(dayMonth(d.date)+" · "+d.pick));
      }
    }
    if(node("sidebar")?.size?.px<160)return div();
    return v_flex().size_full().px(8).py(4).gap(4).text_size(12).text_color(t.foreground)
      .child(this.permissions?.render(t) ?? div())
      .when(Boolean(this.message),e=>e.child(note(this.message)))
      .child(this.section(t,"reviews","Reviews",[live?live+" live":"",this.waiting?.length?this.waiting.length+" waiting":""].filter(Boolean).join(" · "),list))
      .when(!!needs.length,e=>e.child(this.section(t,"needs","Decisions",String(decisions.length),needs)));
  }
}
