import {remaining} from "./dates.js";
import {div,image,svg,PathBuilder} from "gpui-kit";
import {h_flex,v_flex} from "gpui-base";
import {exec,home,layout,panes,run,spaces,shared,notify,settings,setShared,openOverlay} from "herdr";

const names={"claude-code":"Claude Code",codex:"Codex",vibe:"Mistral Vibe"};
function view(tree) {
  if(tree?.id==="conversation-view")return tree;
  for(const child of tree?.children??[]) {const v=view(child);if(v)return v;}
}
// Until the CLI has a session, keep its native sign-in / trust screen usable.
function sessionPane(p){
  const session=shared("workspace.sandboxes")?.[p?.terminal];
  return p&&session?{...p,app:session.ready?session.app:null}:p;
}
function selected() {
  const s=spaces().find(s=>s.active);
  const active=s?.tabs.find(t=>t.active);
  const tab=active?.id;
  const all=panes().filter(p=>p.tab===tab).map(sessionPane);
  // Do not prune a saved split while Herdr is still attaching its panes.
  if(all.length<active?.panes)return {tab,items:[],loading:true};
  const visible=all.some(p=>p.zoomed)?all.filter(p=>p.zoomed):all;
  // Shell-only tabs and tabs with non-terminal mods keep Herdr's native tab view.
  const chat=tab&&!s.machine&&visible.some(p=>names[p.app])&&visible.every(p=>/^t[a-z0-9]+$/.test(p.terminal));
  return {tab,items:chat?visible:[]};
}
const headerHeight=52;
function column(tab,p){
  const props={terminal:p.terminal,owner_tab:tab,owner_pane:p.pane,presentation:true};
  const id="talk-col-"+p.pane+"-"+p.terminal;
  if(!names[p.app])return {id,type:"column",background:"background",children:[
    {id:id+"-head",type:"block",size:{px:32},content:{mod:"sheet-pane",props:{terminal:p.terminal,pane:p.pane}}},
    {id:id+"-body",type:"block",content:{terminal:p.terminal}}]};
  return {id,type:"column",background:"background",children:[
    {id:id+"-head",type:"block",size:{px:headerHeight},content:{mod:"workspace-plus",props:{...props,head:true}}},
    {id:id+"-body",type:"block",content:{mod:"chat",props:p.app==="vibe"?{...props,vibe:true}:props}}]};
}
// Herdr removes a closed terminal's block immediately. Its header can still
// occupy a full column. Count that column until the live pane list drops it.
const isColumn=n=>n?.type==="column"&&n.id?.startsWith("talk-col-");
const leaf=n=>isColumn(n)?n.children?.[0]?.content?.props?.terminal??n.children?.[1]?.content?.terminal:null;
const collect=n=>isColumn(n)?[leaf(n)]:(n?.children??[]).flatMap(collect);
function matchesColumn(n,p){
  if(isColumn(n)){
    if(n.children?.length!==2||n.id!=="talk-col-"+p.pane+"-"+p.terminal)return false;
    const body=n.children[1]?.content;
    if(!names[p.app])return body?.terminal===p.terminal && n.children[0].content?.mod==="sheet-pane" &&
      n.children[0].content.props?.pane===p.pane && leaf(n)===p.terminal;
    return n.children[0].size?.px===headerHeight && body?.mod==="chat" &&
      [body.props,n.children[0].content?.props].every(m=>m?.presentation && m.terminal===p.terminal &&
        m.owner_tab===p.tab && m.owner_pane===p.pane) && !!body.props?.vibe===(p.app==="vibe");
  }
  return n.children?.some(child=>matchesColumn(child,p));
}
function page(tab,items,existing,anchor,direction){
  const byID=new Map(items.map(p=>[p.terminal,p]));
  const prune=n=>{
    const addr=leaf(n);
    if(isColumn(n)){
      const p=byID.get(addr);
      byID.delete(addr);
      if(!p)return null;
      const next=column(tab,p);
      if(n.size)next.size=n.size;
      return next;
    }
    const kids=(n?.children??[]).map(prune).filter(Boolean);
    if(kids.length!==1)return kids.length?{...n,children:kids}:null;
    // A collapsed split fills its parent's slot, not its old divider width.
    if(n.size)kids[0].size=n.size;
    else delete kids[0].size;
    return kids[0];
  };
  const divider={width:1,color:"border"};
  let root=prune(existing);
  // Swap content in place, retaining the slot sizes when native panes move.
  let slot=0;
  const align=node=>{
    if(isColumn(node)){
      const p=items[slot++];
      if(p.terminal!==leaf(node))Object.assign(node,column(tab,p));
    }else node?.children?.forEach(align);
  };
  if(root?.id==="talk-"+tab)root={...root,id:"group-"+tab};
  for(const p of byID.values()){
    const next=column(tab,p);
    if(!root){root=next;continue;}
    // A split started by Herdr's shell header has no custom menu hint.
    // Keep its position in the native pane order instead of appending it.
    const prior=items[items.indexOf(p)-1]?.terminal;
    const beside=anchor??prior;
    const type=direction==="down"?"column":"row";
    const pair=n=>({id:"split-"+p.pane,type,divider,children:[n,next]});
    const insert=n=>{
      if(leaf(n))return leaf(n)===beside?pair(n):n;
      const at=n.children.findIndex(c=>leaf(c)===beside);
      if(n.type===type&&at>=0)n.children.splice(at+1,0,next);
      else n.children=n.children.map(insert);
      return n;
    };
    if(beside&&collect(root).includes(beside))root=insert(root);
    else if(!leaf(root)&&root.type===type)root.children.push(next);
    else root=pair(root);
  }
  align(root);
  return {id:"talk-"+tab,type:"row",children:root?[root]:[],divider};
}
export function canToggle(){return selected().items.length>0;}
export function mode(){return view(layout())?.active?.startsWith("talk-")?"chat":"main";}
const choiceKey="workspace.tabViews";
function remember(tab,mode){
  const choices={...shared(choiceKey),[tab]:mode};
  const open=new Set(spaces().flatMap(s=>s.tabs.map(t=>t.id)));
  for(const id of Object.keys(choices))if(!open.has(id))delete choices[id];
  setShared(choiceKey,choices);
}
export function toggle(){
  const {tab,items}=selected();
  if(!tab||!items.length)return;
  const next=mode()==="chat"?"main":"chat";
  remember(tab,next);
  const child=next==="main"?"main":"talk-"+tab;
  const existing=view(layout())?.children.find(c=>c.id===child);
  if(existing&&(next==="main"||matchesPage(existing,items)))run("layout.select",{stack:"conversation-view",child});
}
function matchesPage(existing,items){
  const order=collect(existing);
  return order.length===items.length&&items.every((p,i)=>order[i]===p.terminal&&matchesColumn(existing,p));
}
// Herdr invalidates a view that reads spaces(), panes(), layout() or shared().
// Select an existing stack child immediately. Only a structural change
// needs the asynchronous adapter. Recheck native state before writing.
export function observeTab(owner,cx){
  const {tab,items,loading}=selected();
  const current=view(layout());
  const chat=!!current?.active?.startsWith("talk-");
  if(current&&!loading&&!owner.routing){
    const choice=shared(choiceKey)?.[tab];
    const split=shared("workspace.splitChat");
    const key=JSON.stringify([tab,current.active,choice,split?.until,
      items.map(p=>[p.pane,p.terminal,p.app,p.zoomed])]);
    if(key!==owner.observed){
      owner.observed=key;
      const target=items.length && choice!=="main"?"talk-"+tab:"main";
      const existing=current.children.find(c=>c.id===target);
      if(tab && current.active!==target && !split && !owner.routing &&
          existing && (target==="main"||matchesPage(existing,items))){
        run("layout.select",{stack:current.id,child:target});
      }else schedule(owner,cx);
    }
  }
  return {chat,available:items.length>0};
}
function schedule(owner,cx){
  if(owner.pendingRoute||owner.routing)return;
  owner.pendingRoute=true;
  cx.timer.after(1,cx=>{
    owner.pendingRoute=false;
    followTab(owner,cx);
  });
}
export function followTab(owner,cx){
  if(shared("layout")!=="agent-workspace-plus")return;
  const {tab,items,loading}=selected();
  if(owner.routing||loading)return;
  const current=view(layout());
  if(!current)return;
  if(!tab){
    owner.signature=owner.waitingFor=owner.tab=null;
    const start=!spaces().some(s=>s.active&&s.machine)&&current.children.some(c=>c.id==="start");
    const child=start?"start":"main";
    if(current.active!==child)run("layout.select",{stack:current.id,child});
    return;
  }
  const split=shared("workspace.splitChat");
  const pending=split?.tab===tab && split.until>Date.now();
  const choice=shared(choiceKey)?.[tab];
  const zoomed=items.some(p=>p.zoomed);
  const signature=JSON.stringify([tab,choice,items.map(p=>[p.pane,p.terminal,p.app,p.zoomed])]);
  const visible=current.children.find(c=>c.id===current.active);
  // Herdr can restore an older stack selection after our first tick.
  // Only explicit actions change the persisted choice.
  const target=items.length && choice!=="main"?"talk-"+tab:"main";
  if(owner.signature===signature && current.active===target &&
      (target==="main"||matchesPage(visible,items)))return;
  // Don't flash the terminal while an agent launcher is still a shell.
  const launching=pending&&!split.shell&&items.some(p=>!names[p.app]&&!collect(current.children.find(c=>c.id===current.active)).includes(p.terminal));
  if(owner.tab===tab && choice!=="main" && current.active==="talk-"+tab && (launching||!items.length)){
    if(owner.waitingFor!==signature){owner.waitingFor=signature;owner.since=Date.now();}
    const wait=(launching?2500:650)-(Date.now()-owner.since);
    if(wait>0){
      cx.timer.after(wait,cx=>{if(owner.waitingFor===signature)schedule(owner,cx);});
      return;
    }
  }
  owner.waitingFor=null;
  owner.tab=tab;
  owner.signature=signature;
  const existing=current.children.find(c=>c.id===target);
  const zoomKey="workspace.beforeZoom."+tab;
  const saved=shared(zoomKey);
  if(zoomed && target!=="main" && collect(existing).length>1 && !saved)setShared(zoomKey,existing);
  const match=existing && (target==="main" || matchesPage(existing,items));
  if(!match) {
    // Only a changed chat topology needs a layout edit. Plain terminals,
    // existing chats and tab switches use native selection.
    const tree=layout(), stack=view(tree);
    if(!stack)return;
    const prev=new Set(collect(existing));
    const tabs=new Set(spaces().flatMap(s=>s.tabs.map(t=>"talk-"+t.id)));
    stack.children=stack.children.filter(c=>c.id==="main"||c.id==="start"||(tabs.has(c.id)&&c.id!==target));
    const adding=pending && items.some(p=>!prev.has(p.terminal));
    const source=!zoomed && saved ? saved : existing;
    const next=page(tab,items,source,adding?split.terminal:null,adding?split.direction:null);
    stack.children.push(next);
    stack.active=target;
    owner.routing=true;
    cx.spawn(async cx=>{
      try {
        const live=selected();
        if(live.tab!==tab || !matchesPage(next,live.items) ||
            shared("layout")!=="agent-workspace-plus" || shared(choiceKey)?.[tab]!==choice){owner.observed=null;return;}
        // A split layout exceeds run()'s 16-level argument limit.
        const result=await exec(home()+"/.local/bin/herdr-app",["do","layout.set",JSON.stringify({layout:tree})]);
        if(result.code!==0||!JSON.parse(result.stdout).ok)throw Error(result.stderr||result.stdout);
        const shell=items.find(p=>!names[p.app]&&p.focused);
        if(shell&&selected().tab===tab&&view(layout())?.active===target&&
            panes().some(p=>p.terminal===shell.terminal&&p.focused&&!names[p.app]))
          run("pane.focus",{terminal:shell.terminal});
        if(saved && !zoomed)setShared(zoomKey,null);
        if(adding && shared("workspace.splitChat")?.until===split.until)setShared("workspace.splitChat",null);
      } catch(e) {
        owner.signature=null;
        notify({title:"Could not open Chat",level:"error",body:String(e.message).slice(0,240)});
      } finally {
        owner.routing=false;
        if(owner.signature!==null)owner.observed=null;
        cx.notify();
      }
    });
  } else {
    if(saved && !zoomed && target!=="main")setShared(zoomKey,null);
    if(current.active!==target)run("layout.select",{stack:current.id,child:target});
  }
}
const RING_SIZE = 14;
const RING_STROKE = 1.65;
const RING_PATHS = new Map();
function ringArcPath(pct) {
  const key = Math.max(0, Math.min(100, Math.round(pct)));
  let cached = RING_PATHS.get(key);
  if (cached !== undefined) return cached;
  const c = RING_SIZE / 2;
  const r = c - RING_STROKE / 2 - 0.9;
  const top = c - r;
  if (key === 100) {
    cached = PathBuilder.stroke(RING_STROKE)
      .move_to(c, top)
      .arc_to(r, r, 0, false, true, c, c + r)
      .arc_to(r, r, 0, false, true, c, top)
      .build();
  } else if (key === 0) {
    cached = null;
  } else {
    // The missing (used) segment advances clockwise from twelve o'clock.
    // Paint the remaining segment from its moving start back to twelve.
    const a = ((100 - key) / 100) * 2 * Math.PI - Math.PI / 2;
    const sx = Number((c + r * Math.cos(a)).toFixed(3));
    const sy = Number((c + r * Math.sin(a)).toFixed(3));
    cached = PathBuilder.stroke(RING_STROKE)
      .move_to(sx, sy)
      .arc_to(r, r, 0, key > 50, true, c, top)
      .build();
  }
  RING_PATHS.set(key, cached);
  return cached;
}

function ringIcon(pct, color, trackColor) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (typeof PathBuilder === "undefined" || typeof window === "undefined" || typeof window?.paint_path !== "function") {
    return div().size(RING_SIZE).flex_none().rounded_full().border_1().border_color(color);
  }
  const track = ringArcPath(100);
  const arc = clamped > 0 ? ringArcPath(clamped) : null;
  return div().relative().size(RING_SIZE).flex_none()
    .child(window.paint_path(track, trackColor).absolute().left(0).top(0).size(RING_SIZE))
    .when(Boolean(arc), (el) => el.child(window.paint_path(arc, color).absolute().left(0).top(0).size(RING_SIZE)));
}

function contextMeter(info,width){
  if(!Number.isFinite(info?.used)||info.used<0)return null;
  const limit=Number.isFinite(info.window)&&info.window>=info.used&&info.window>0?info.window:null;
  const exact=n=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,",");
  const short=n=>n<1000?String(n):n>=1e6&&n%1e6===0?n/1e6+"M":(n/1000).toFixed(1).replace(/\.0$/,"")+"k";
  const fmt=short;
  return {label:(width>=520?"Context ":"")+fmt(info.used)+(limit?" / "+fmt(limit):" tokens"),
    hint:"Context · "+exact(info.used)+(limit?" / "+exact(limit)+" tokens":" tokens · max not reported")};
}
function usageCard(p,t,info,width,details){
  const snap=p.app==="vibe"?info?.usage:info?.usage??shared("chat.usageLimits2")?.[(p.app==="codex"?"codex":"claude")+"|"];
  const limits=snap?.limits;
  const meters=h_flex().gap(width<450?4:9).items_center().flex_none().text_size(11.5).text_color(t.muted);
  const stale=!snap?.fetchedAt||Date.now()-snap.fetchedAt>360000;
  const now=Date.now();
  const ctx=contextMeter(info,width);
  if(ctx)details.push(ctx.hint);
  const compact=!!ctx&&width<980||width<495||(width<635&&limits?.fiveHour&&limits?.sevenDay);
  let count=0;
  for(const [name,w] of [["5h",limits?.fiveHour],["Week",limits?.sevenDay],[limits?.other?.minutes?limits.other.minutes+"m":"Usage",limits?.other]]){
    if(!Number.isFinite(w?.pct))continue;
    const at=typeof w.resetsAt==="string"?Date.parse(w.resetsAt):w.resetsAt*(w.resetsAt<1e12?1000:1);
    if(at&&at<=now)continue;
    const label=remaining(at,now);
    const ink=w.pct>=90?t.blocked:w.pct>=75?t.working:t.accent;
    details.push(name+" "+w.pct+"%"+(label?" · resets in "+label:""));
    if(ctx&&width<(count?640:405))continue;
    if(count && (width<345 || width<405&&p.status!=="idle"))continue;
    meters.child(h_flex().gap(4).items_center().when(width>=450,el=>el.child(ringIcon(w.pct,ink,t.border)))
      .child(name).child(div().text_color(t.foreground).child(w.pct+"%"))
      .when(!!label&&!compact,el=>el.child("↻ "+label)));
    count++;
  }
  if(stale&&count)details.push("Cached");
  if(stale&&count&&width>=800)meters.child("cached");
  if(limits?.budget){
    const budget="$"+limits.budget.used.toFixed(2)+" / $"+limits.budget.limit;
    details.push(budget);
    if(width>=(ctx?990:600))meters.child(budget);
  }
  if(ctx)meters.child(div().text_color(t.foreground).font_semibold().child(ctx.label).tooltip(ctx.hint));
  return meters;
}
export function header(meta,t,owner,openReview){
  const p=sessionPane(panes().find(p=>p.tab===meta.owner_tab && p.pane===meta.owner_pane && p.terminal===meta.terminal));
  if(!p)return div();
  const space=spaces().find(s=>s.active),title=space?.tabs.find(tab=>tab.id===p.tab);
  const info=shared("workspace.info."+p.terminal);
  const ref=info?.ref;
  const width=owner.headWidth??560;
  const cap=shared("workspace.caps")?.[p.terminal];
  const named=title?.named&&!Object.values(names).includes(title.name)?title.name:"";
  const sandbox=shared("workspace.sandboxes")?.[p.terminal];
  const task=info?.topic||sandbox?.task;
  // A single chat already has its title in the tab. Split panes still need their own topics.
  const single=panes().filter(item=>item.tab===p.tab).length===1;
  const inTab=single && (named||task) || named && task===named;
  const reference=ref?[ref.type,ref.text.split("/").pop()].filter(Boolean).join(" "):"";
  const topic=p.name||(inTab?"":task||reference);
  const action=(glyph,hint,fn)=>div().id(glyph+p.pane).size(22).flex_none().rounded(5).flex().items_center().justify_center()
    .cursor_pointer().tooltip(hint).accessibility_label(hint).text_color(t.muted).hover(s=>s.bg(t.hover).text_color(t.foreground))
    .on_click((e,cx)=>{cx.stop_propagation();fn();}).child(svg("mods/"+glyph+".svg").size(14));
  const pane=p.pane;
  const button=(id,icon,hint,command,args)=>div().id(id).flex_none().p(3).rounded(4).text_color(t.muted)
    .cursor_pointer().tooltip(hint).accessibility_label(hint)
    .hover(s=>s.bg(t.hover).text_color(t.foreground))
    .on_click((_,cx)=>{
      cx.stop_propagation();
      if(command==="pane.split"){
        openOverlay({mod:"workspace-menu",kind:"popup",width:224,height:196,
          props:{split:{...args,tab:p.tab,terminal:p.terminal}}});
      }else run(command,args);
    }).child(svg("mods/pane/"+icon+".svg").size(14));
  const hasUsage=p.app!=="vibe"||info?.usage?.source==="vibe"||info?.used!=null;
  const ink=p.status==="idle"?t.ansi2:t[p.status]??t.done;
  const state=p.status==="idle"?"Ready":p.status==="blocked"?"Needs you":p.status==="working"?"Working":p.status||"";
  const label=names[p.app]??"Agent";
  const compact=width<320;
  const details=[];
  const usage=hasUsage?usageCard(p,t,info,width,details):null;
  const hint=[...new Set([label,p.terminal,topic,ref?.text,state,cap?"$"+cap+" cap":"",...details].filter(Boolean))].join(" · ");
  const frame=v_flex().id("heading-"+p.pane)
    .on_hover((hovered,cx)=>{owner.hovered=hovered;cx.notify();})
    .on_mouse_down("right",(_,cx)=>{cx.stop_propagation();openOverlay({mod:"menu",kind:"popup",width:230,props:{tab:"pane",target:{pane,terminal:p.terminal}}});}).size_full()
    .on_size_change(({width},cx)=>{const w=width/settings().zoom;if(w!==owner.headWidth){owner.headWidth=w;cx.notify();}}).bg(t.background).text_size(12).text_color(t.foreground)
    .on_click(()=>{run("pane.focus",{pane:p.pane});setShared("workspace.focusChat",{address:p.terminal,until:Date.now()+1200});});
  const heading=h_flex().w_full().h(28).px(compact?4:8).bg(t.chrome).flex_none().items_center().gap(compact?3:6)
    .child(image(p.app==="vibe"?"mods/workspace-plus/brands/mistral-color.svg":"icons/"+(p.app==="codex"?"codex":"claude")+".svg").size(14).flex_none())
    .child(div().min_w(0).max_w(90).truncate().font_semibold().tooltip(hint).child(label))
    .when(sandbox?.ready===true,el=>el.child(div().id("sandbox-"+pane).flex_none().text_color(t.muted)
      .tooltip("Sandbox session").accessibility_label("Sandbox session")
      .child(svg("mods/workspace-plus/lock.svg").size(13))))
    .child(div().min_w(0).flex_1().truncate().text_color(t.muted).tooltip(hint).child(topic||""))
    .when(!!cap,el=>el.child(div().text_color(t.muted).text_size(11).child("$"+cap+" cap").tooltip("Native per-run USD limit")))
    .when(hasUsage&&width>=280,el=>el.child(div().min_w(0).max_w(Math.floor(width*.57)).overflow_hidden()
      .child(usage)))
    .child(div().size(6).flex_none().rounded_full().tooltip(state).bg(ink))
    .when(p.status!=="idle",el=>el.child(div().text_color(p.status==="blocked"?t.blocked:t.muted).text_size(11.5).child(state)));
  const controls=h_flex().id("pane-tools-"+pane).w_full().h(24).pr(8).gap(5).flex_none()
    .bg(t.background).items_center().justify_end()
    .when(!!openReview,el=>el.child(h_flex().id("open-review-"+pane).ml(6).px(5).h(21).gap(5).items_center()
      .cursor_pointer().rounded(4).text_color(t.accent).hover(s=>s.bg(t.hover))
      .tooltip("Open review").accessibility_label("Open review")
      .on_click((_,cx)=>{cx.stop_propagation();openReview();})
      .child(svg("mods/workspace-chrome/layers.svg").size(13))
      .when(width>=250,b=>b.child(div().font_semibold().child("Open review"))))
      .child(div().flex_1()))
    .when(!!owner.hovered,el=>el
      .child(button("ph-r-"+pane,"split-right","Split right","pane.split",{direction:"right",pane}))
      .child(button("ph-d-"+pane,"split-down","Split below","pane.split",{direction:"down",pane}))
      .child(button("ph-z-"+pane,p.zoomed?"unzoom":"zoom",p.zoomed?"Restore panes":"Zoom pane","pane.zoom",{pane}))
      .child(button("ph-x-"+pane,"close","Close pane","pane.close",{pane})));
  heading.child(action("workspace-chrome/search","Search this chat",()=>setShared("workspace.focusChat",{address:p.terminal,search:true,until:Date.now()+1200})));
  return frame.child(heading).child(controls);
}
