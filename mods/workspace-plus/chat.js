import {mic} from "./voice.js";
import {div,image} from "gpui-kit";
import {h_flex,v_flex,InputState,Input,TextView,ScrollHandle} from "gpui-base";
import {panes,spaces,terminals,theme,layout,run,exec,hc,home,checking} from "herdr";
import {show} from "./dialog.js";

const names={"claude-code":"Claude Code",codex:"Codex",vibe:"Mistral Vibe"};
const row=()=>h_flex().items_center().gap(8).flex_none();
const label=(s,size=12)=>div().text_size(size).child(s);
const avatar=(app,size=22)=>app==="vibe"?
  row().size(size).rounded(6).justify_center().bg("#ff7424").text_color("#ffffff").font_semibold().child("M"):
  image("icons/"+(app==="claude-code"?"claude":"codex")+".svg").size(size).flex_none();
function current() {
  const space=spaces().find(s=>s.active);
  if (!space || space.machine) return [];
  const tab=space.tabs.find(t=>t.active)?.id;
  const running=terminals();
  return panes().filter(p=>p.tab===tab && p.app==="vibe" && p.terminal===props()?.terminal && p.pane===props()?.owner_pane && tab===props()?.owner_tab && /^t[a-z0-9]+$/.test(p.terminal)).map(p=>({
    addr:p.terminal,app:p.app,status:p.status,name:names[p.app],pid:running.find(t=>t.address===p.terminal)?.pid,
    tab,focused:p.focused}));
}
import {mode,toggle} from "./split.js";
import {props,shared,setShared} from "herdr";
function button(id,txt,click,primary=false,enabled=true) {
  const t=theme();
  return row().id(id).px(10).h(29).rounded(7).text_size(12).font_medium()
    .bg(primary?t.solid:t.raised).text_color(primary?t.solid_foreground:t.foreground)
    .when(!enabled,e=>e.opacity(.45)).when(enabled,e=>e.cursor_pointer().hover(s=>s.opacity(.8)).on_click(click)).child(txt);
}
export class Chat {
  constructor(cx) {
    this.sessions=new Map();
    if(checking())return;
    cx.timer.every(240,()=>{
      const request=shared("workspace.focusChat");
      if(request?.address===props()?.terminal && request.until>Date.now() && mode()==="chat" && current().length) {
        const s=this.sessions.get(request.address);
        if(s){setShared("workspace.focusChat",null);s.input.focus();}
      }
    });
    cx.timer.every(1600,cx=>this.load(cx));
    cx.timer.after(80,cx=>this.load(cx));
  }
  load(cx) {
    if (this.busy || mode()!=="chat") return;
    const list=current().filter(a=>a.pid);
    if(!list.length)return;
    this.busy=true;
    cx.spawn(async cx=>{
      let data={};
      try {
        const result=await exec("/usr/bin/python3",["-I",home()+"/.local/share/agent-workspace/chat.py",
          ...list.map(a=>a.addr+":"+a.app+":"+a.pid)],{timeout:5000});
        if(result.code===0)data=JSON.parse(result.stdout);
      } catch {}
      this.busy=false;
      for(const a of list) {
        const rec=data[a.addr]??{id:"",items:[]};
        let s=this.sessions.get(a.addr);
        if (!s || s.id!==rec.id || s.app!==a.app || s.pid!==a.pid) {
          if(s) {s.input.release();s.scroll.release();}
          s={...a,id:rec.id,items:[],opened:new Set(),scroll:ScrollHandle.new(),input:InputState.new({placeholder:"Message "+a.name+"…"})};
          this.sessions.set(a.addr,s);
          s.input.on("submit",(_,cx)=>this.send(s,cx));
          s.input.on("focus",(_,cx)=>{this.focus=s.addr;cx.notify();});
          s.input.on("change",(_,cx)=>cx.notify());
        }
        const sig=JSON.stringify(rec.items);
        if(s.sig!==sig) {
          const atBottom=!s.sig || s.scroll.offset().y+s.scroll.viewport_size().height>=s.scroll.content_size().height-16;
          s.items=rec.items;s.sig=sig;
          if(atBottom)s.scroll.scroll_to_item(s.items.length);
        }
        if(s.sent && (s.previous!==sig || a.status!=="idle" || Date.now()-s.sent>10000))s.sent=null;
      }
      cx.notify();
    });
  }
  send(s,cx) {
    const text=s.input.value().trim();
    const live=current().find(a=>a.addr===s.addr && a.pid===s.pid && a.app===s.app);
    if(s.voice || !text || !s.id || s.busy || s.sent || live?.status!=="idle")return;
    s.busy=true;s.note="";
    cx.spawn(async cx=>{
      try {
        const check=await exec("/usr/bin/python3",["-I",home()+"/.local/share/agent-workspace/chat.py",s.addr+":"+s.app+":"+s.pid]);
        if(JSON.parse(check.stdout)[s.addr]?.id!==s.id || !current().some(a=>a.addr===s.addr && a.status==="idle")) throw Error();
        // Herdr marks a seen "done" pane idle locally while core may still say done.
        const status=JSON.parse((await hc(["get",s.addr,"--json"])).stdout);
        if(status.pid!==s.pid || status.status?.app!==s.app || !["idle","done"].includes(status.status.state))throw Error();
        const guard=status.status.state==="idle"?["--if","idle"]:[];
        const r=await hc(["send",...guard,"--",s.addr,text]);
        if(r.code!==0)throw Error();
        if(this.sessions.get(s.addr)===s && s.input.value().trim()===text) s.input.set_value("");
        s.sent=Date.now();s.previous=s.sig;
      } catch {s.note="Check the CLI before retrying.";}
      s.busy=false;
      cx.notify();
    });
  }
  message(t,s,[role,parts],i) {
    const id=s.addr+"-"+i;
    if(role==="tool") {
      const open=s.opened.has(id);
      return v_flex().flex_none().gap(4).child(row().id(id).cursor_pointer().py(3).text_color(t.muted)
        .on_click((_,cx)=>{open?s.opened.delete(id):s.opened.add(id);cx.notify();})
        .child(label((open?"▾ ":"▸ ")+parts.length+(parts.length===1?" tool call":" tool calls"))))
        .when(open,e=>e.children(parts.map(p=>label(p).text_color(t.muted))));
    }
    const me=role==="user";
    const text=parts.join("\n");
    const safe=text.replace(/!\[([^\]]*)\]\([^)]*\)/g,"[$1]");
    const msg=v_flex().flex_none().min_w(0).gap(8).py(10).px(14).rounded(15)
      .when(me,e=>e.bg(t.hover))
      .when(!me,e=>e.child(row().child(avatar(s.app,17)).child(label(s.name,13).font_semibold())))
      .child(TextView.markdown(id+"-body",safe).raw_html(false).selectable(true).scrollable(false));
    const ref=text.match(/(?:^|\s)\/ws:review\s+(?:plan\s+)?([\w.-]+\/[\w.-]+#[0-9]+)/);
    if(ref)msg.child(row().child(button(id+"-review","Review · "+ref[1],()=>show("archive",ref[1].split("#")[1]))));
    return row().w_full().when(me,e=>e.justify_end().pl(56)).child(text.length<46 && me?msg:msg.flex_1());
  }
  pane(a) {
    const t=theme(),s=this.sessions.get(a.addr);
    const loaded=s && s.app===a.app && s.pid===a.pid;
    const ready=loaded && s.id && a.status==="idle" && !s.busy && !s.sent;
    const box=v_flex().id("chat-"+a.addr).flex_1().min_w(0).h_full().bg(t.background).text_color(t.foreground).text_size(13);
    if(!loaded)return box.child(label("Connecting…").p(20));
    const messages=v_flex().id("history-"+a.addr).min_h(0).flex_1().px(20).py(14).gap(7)
      .overflow_y_scrollbar().mode("hover").track_scroll(s.scroll);
    if(!s.items.length) messages.child(v_flex().flex_1().justify_center().items_center().gap(12).child(avatar(a.app,38))
      .child(label("What would you like to work on?",20).font_semibold())
      .child(label(s.id?"Ask "+a.name+" a question or start a review.":"No unique session found. Open CLI.").text_color(t.muted)));
    messages.children(s.items.map((m,i)=>this.message(t,s,m,i))).child(div().h(2).flex_none());
    box.child(messages);
    const status=s.note || (a.status==="blocked"?"Open CLI to answer the prompt":s.sent?"Sent":a.status==="working"?"Working…":"");
    if(status)box.child(label(status).px(20).text_color(t.muted));
    return box.child(row().mx(9).mb(3).px(10).h(56).rounded(17).bg(t.surface).border_1().border_color(this.focus===a.addr?t.accent:t.input)
      .child(div().flex_1().min_w(0).child(Input.new(s.input).h(42).px(5).text_size(15)))
      .child(mic(s,s.input))
      .child(button("send-"+a.addr,"Send ↑",(_,cx)=>this.send(s,cx),true,ready && !!s.input.value().trim())));
  }
  render() {
    const list=current();
    return h_flex().size_full().gap(1).bg(theme().border).children(list.map(a=>this.pane(a)));
  }
}
