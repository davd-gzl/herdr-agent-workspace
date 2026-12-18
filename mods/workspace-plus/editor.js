import {div,svg} from "gpui-kit";
import {h_flex,v_flex,Input,InputState,Textarea,Popover} from "gpui-base";
import {theme} from "herdr";

const stages=[
  ["orchestrator","Lead","Coordinates the review. Plan and Draft follow this model unless changed."],
  ["review_planner","Plan","Sizes the change and identifies the guarantees to check."],
  ["review_finder","Finder","Reads each bundle and proposes findings."],
  ["review_content_finder","Docs & Pages","Checks written claims and rendered pages.","review_finder"],
  ["review_reflector","Reflect","Groups findings and checks for missed cases.","review_verifier"],
  ["review_verifier","Judge","Checks grouped findings. Critical batches use the runner’s critical effort."],
  ["review_drafter","Draft","Writes the review report after verification."]
];
const fields={head:"Expected head · 40 hex digits",base:"Base commit · 7–40 hex digits",guarantees:"Guarantees · path to JSON",output:"Output directory · source only"};
const copy=o=>JSON.parse(JSON.stringify(o));
const title=v=>v==="xhigh"?"XHigh":v?v[0].toUpperCase()+v.slice(1):"Auto";
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const lead=k=>["orchestrator","review_planner","review_drafter"].includes(k);
const cross="review_cross_family";
const rule=()=>div().h(1).flex_none().bg(theme().border);
const select=(id,label,active,fn)=>h_flex().id(id).flex_none().h(27).items_center().px(8).rounded(6).text_size(12)
  .when(active,e=>e.bg(theme().selected).font_semibold()).text_color(active?theme().accent:theme().foreground)
  .cursor_pointer().hover(s=>s.bg(theme().hover)).on_click((_,cx)=>fn(cx)).child(label);
function assignment(cfg,o,k){
  const base=cfg.plans[o.profile||""]||{};
  const own=o.stages?.[k]||base[k];
  const parent=stages.find(row=>row[0]===k)?.[3]||(k!=="orchestrator"&&lead(k)?"orchestrator":null);
  if(!own&&parent)return assignment(cfg,o,parent);
  const key=own?.key||(k==="orchestrator"?o.model:null);
  const m=cfg.models[key];
  const effort=k===cross?"Linked":k==="review_finder"&&o.effort||m?.effort||own?.effort||cfg.efforts[k]||"Auto";
  return {key,model:m?.model||(cfg.session?"Session · "+cfg.session:"Session"),harness:m?.harness||"claude",effort};
}
function roles(cfg,o){
  const r=cfg.plans[o.profile||""]?.[cross]?.roles||[];
  return o.extra?"both":o.roles||(r.length===2?"both":r[0]||"off");
}
function picker(editor,id,label,value,items,selected,apply,style={}){
  const t=theme(),open=editor.menu===id;
  const trigger=h_flex().id("select-"+id).w_full().min_w(0).h(27).px(5).gap(4).items_center().rounded(5)
    .accessibility_label(label+" · "+value).cursor_pointer().hover(e=>e.bg(t.hover))
    .when(open,e=>e.bg(t.selected))
    .child(div().min_w(0).flex_1().truncate().text_size(12).text_color(style.ink||t.foreground).child(value))
    .child(svg("mods/chat/icons/chevron-down.svg").size(12).flex_none().text_color(t.muted));
  const list=v_flex().w(style.small?160:294).p(4).rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg()
    .child(div().px(9).py(5).text_size(11.5).font_medium().text_color(t.muted).child(label))
    .children(items.map(([key,name,tag])=>h_flex().id(id+"-"+key).h(28).px(8).gap(6).items_center()
      .cursor_pointer().rounded(5).hover(s=>s.bg(t.hover)).text_size(12.5).text_color(t.foreground)
      .on_click((_,cx)=>{cx.stop_propagation();editor.menu=null;apply(key,cx);cx.notify();})
      .child(div().w(13).text_color(t.accent).child(key===selected?"✓":""))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(!!tag,e=>e.child(div().text_size(11).text_color(t.muted).child(tag)))))
    .when(!!style.note,e=>e.child(div().px(9).py(6).text_size(11.5).text_color(t.muted).child(style.note)));
  return Popover.new("pick-"+id).anchor(style.up?"bottom_left":"top_left").open(open)
    .on_open_change((next,cx)=>{if(next||editor.menu===id)editor.menu=next?id:null;cx.notify();})
    .trigger(trigger).content(list);
}
function updateStage(o,key,value){
  const edits={...o.stages};
  if(value)edits[key]=value;else delete edits[key];
  if(Object.keys(edits).length)o.stages=edits;else delete o.stages;
}
function secondModel(cfg,o,role,key){
  const current=roles(cfg,o);
  const other=role==="finder"?"judge":"finder";
  const hasOther=current===other||current==="both";
  const next=key?(hasOther?"both":role):(hasOther?other:"off");
  const inherited=roles(cfg,{profile:o.profile});
  const original=assignment(cfg,{profile:o.profile},cross).key;
  if(key)updateStage(o,cross,key===original?null:{key});
  else if(!hasOther)updateStage(o,cross,null);
  if(role==="finder"&&!key)updateStage(o,"review_third_finder",null);
  delete o.extra;
  delete o.roles;
  if(next!==inherited){
    if(next==="both"&&!o.stages)o.extra="mistral";
    else o.roles=next;
  }
}

export class ReviewEditor{
  constructor(cx,read,custom){
    this.read=read;
    this.tab="run";this.page="Coverage";this.menu=null;
    this.inputs={};this.seq=0;
    for(const [key,placeholder] of Object.entries(fields)){
      const state=InputState.new({placeholder});
      state.on("change",(_,cx)=>{if(this.tab==="run")this.set(key,state.value().trim(),cx);});
      this.inputs[key]=state;
    }
    cx.spawn(async cx=>{
      try{
        this.cfg=await read("config");
        this.saved=this.cfg.defaults;
        this.run=copy(this.saved);this.defaults=copy(this.saved);
        this.check(cx);
      }catch(e){this.failure=e.message;}
      cx.notify();
    });
  }
  get o(){return this[this.tab];}
  set(k,v,cx){
    if(v)this.o[k]=v;else delete this.o[k];
    this.check(cx);
  }
  check(cx){
    this.menu=null;
    const n=++this.seq;
    this.valid=null;this.problem="";this.message="";
    const raw=JSON.stringify(this.o);
    cx.timer.after(90,cx=>{
      if(n!==this.seq)return;
      cx.spawn(async cx=>{
        try{
          const r=await this.read("preview",raw);
          if(n===this.seq){this.valid=raw;this.args=r.args;}
        }catch(e){if(n===this.seq)this.problem=e.message;}
        cx.notify();
      });
    });
    cx.notify();
  }
  validated(batch){
    if(this.tab!=="run"||!this.valid||this.valid!==JSON.stringify(this.run)||this.saving)return null;
    if(batch&&Object.keys(fields).some(k=>this.run[k]))return null;
    return this.run;
  }
  save(cx){
    if(this.tab!=="defaults"||!this.valid||this.saving)return;
    const raw=this.valid;
    this.saving=true;
    cx.spawn(async cx=>{
      try{
        await this.read("save-defaults",raw);
        const prev=this.saved;
        this.saved=JSON.parse(raw);
        if(eq(this.run,prev))this.run=copy(this.saved);
        this.message="Saved for future reviews";
      }catch(e){this.problem=e.message;}
      this.saving=false;cx.notify();
    });
  }
  tabs(button,line){
    return line().gap(3).children(["run","defaults"].map(k=>select("tab-"+k,k==="run"?"This review":"Defaults",this.tab===k,cx=>{
      if(this.cfg&&!this.saving){this.tab=k;this.check(cx);}
    })));
  }
  render(owner,ref,batch,local,ui){
    const {button,line,muted,text,fill,scroll,paragraph,mic}=ui;
    const t=theme(),cfg=this.cfg;
    if(!cfg)return muted(this.failure||"Loading workspace defaults…");
    const o=this.o,run=this.tab==="run",base=run?this.saved:{},custom=!!(o.stages||o.roles);
    const changed=!eq(o,base);
    const a=k=>assignment(cfg,o,k);
    const group=(id,label,values,value,action)=>line().gap(3).flex_wrap()
      .when(!!label,e=>e.child(muted(label).w(77)))
      .children(values.map(v=>{
        const [key,name]=Array.isArray(v)?v:[v,title(v)];
        return select(id+"-"+key,name,key===value,cx=>action(key,cx));
      }));
    const choices=(id,label,values)=>group(id,label,values,o[id]||"",(v,cx)=>this.set(id,v,cx));
    const layout=v_flex().flex_1().min_h(0).gap(9);
    if(run)layout.child(line().child(fill().child(Textarea.new(owner.input).h(50).px(10).py(6).rounded(8).border_1().border_color(t.input||t.border).bg(t.background).text_size(13))).child(mic(owner,owner.input)));
    else layout.child(muted("Applies to new reviews launched with ws-session. Workspace models and open reviews stay unchanged."));
    const profiles=Object.keys(cfg.plans).map(k=>[k,k?title(k):"Workspace"]);
    layout.child(line().flex_wrap().child(group("profile","Profile",profiles,o.profile||"",(v,cx)=>{
      for(const k of ["stages","roles","extra","model","harness"])delete o[k];
      this.set("profile",v,cx);
    })).child(fill())
      .child(choices("estimate","Estimate",[["5","$5"],["10","$10"],["20","$20"],["30","$30"],["","$50 default"]]))
      .when(changed,e=>e.child(select("reset",run?"Use defaults":"Reset to workspace",false,cx=>{
        this[this.tab]=copy(base);
        if(run)for(const input of Object.values(this.inputs))input.set_value("");
        this.check(cx);
      }))));
    const columns=h_flex().flex_1().min_h(0).items_start().gap(16);
    const left=scroll("workflow-models").h_full().min_w(0).gap(3);
    const role=roles(cfg,o),finding=role==="finder"||role==="both",judging=role==="judge"||role==="both";
    const legacy=!!(o.model||o.harness);
    const missingLead=custom&&!a("orchestrator").key;
    // A saved profile can pin effort. Keep its value, but list its model just once.
    const entries=Object.entries(cfg.models);
    const identity=m=>m.harness+"|"+m.model;
    const ids=new Map();
    for(const [id,m] of entries){
      const k=identity(m);
      if(!ids.has(k)||(!m.effort&&cfg.models[ids.get(k)].effort))ids.set(k,id);
    }
    const canonical=id=>cfg.models[id]?ids.get(identity(cfg.models[id])):id;
    const models=key=>entries.filter(([id,m])=>canonical(id)===id&&(!lead(key)||m.lead))
      .map(([id,m])=>[id,m.model,title(m.harness)]);
    left.child(line().px(6).h(28).child(muted("Stage").w(105)).child(fill().px(5).child(muted("Model")))
      .child(muted("Via").w(61)).child(muted("Effort").w(81))).child(rule());
    if(legacy)left.child(select("clear-legacy","Clear legacy settings to edit stages",false,cx=>{
      delete o.model;delete o.harness;this.check(cx);
    }));
    for(const [key,label,desc] of stages){
      if(key==="review_content_finder"&&o.scope!=="full")continue;
      const m=a(key),def=assignment(cfg,base,key),edited=!eq(m,def);
      const needsLead=key==="orchestrator"&&missingLead;
      const upper=key==="review_drafter"||key==="review_verifier"||key==="review_reflector";
      const inherited={...o};
      updateStage(inherited,key,null);
      const from=assignment(cfg,inherited,key),current=canonical(m.key);
      const options=models(key);
      if(!from.key)options.unshift(["inherit","Use session",""]);
      else if(o.stages?.[key]&&current===canonical(from.key)&&!cfg.plans[o.profile||""]?.[key])
        options.unshift(["inherit","Follow "+(key==="review_content_finder"?"Finder":key==="review_reflector"?"Judge":"Lead"),""]);
      const ink=needsLead?t.blocked:edited?t.accent:t.foreground;
      const row=line().px(6).h(30).child(text(label).font_medium().w(105).tooltip(desc));
      if(legacy)row.child(fill().truncate().child(m.model));
      else row.child(fill().child(picker(this,"model-"+key,label+" model",needsLead?"Choose lead":m.model,
        options,current||"inherit",(id,cx)=>{
          if(id===(current||"inherit"))return;
          updateStage(o,key,id==="inherit"||id===canonical(from.key)?null:{key:id});
          if(key==="review_finder")delete o.effort;
          this.check(cx);
        },{ink,up:upper,note:edited&&def.model!==m.model?(run?"Default":"Workspace")+" · "+def.model:""})));
      row.child(muted(title(m.harness)).w(61));
      const model=cfg.models[current],finder=key==="review_finder";
      if(!model||legacy||model.effort){
        row.child(muted(title(m.effort)).w(81).px(5));
      }else{
        const levels=model.variants||["low","medium","high","xhigh",...(m.harness==="claude"?["max"]:[])];
        const explicit=(finder&&o.effort)||o.stages?.[key]?.effort||cfg.models[m.key]?.effort;
        row.child(div().w(81).child(picker(this,"effort-"+key,label+" effort",title(m.effort),
          [["","Auto"],...levels.map(v=>[v,title(v)])],explicit||"",(v,cx)=>{
            if(v===(explicit||""))return;
            if(finder)delete o.effort;
            if(finder&&["medium","high","xhigh"].includes(v)){
              o.effort=v;
              if(o.stages?.[key])updateStage(o,key,from.key===current?null:{key:current});
            }else if(v)updateStage(o,key,{key:current,effort:v});
            else if(o.stages?.[key])updateStage(o,key,from.key===current?null:{key:current});
            this.check(cx);
          },{small:true,up:upper})));
      }
      left.child(row);
      if(!finder&&key!=="review_verifier")continue;
      const which=finder?"finder":"judge",active=finder?finding:judging,other=finder?judging:finding;
      const extra=a(cross),name=finder?"Second finder":"Second judge";
      const note=other?"Also changes the second "+(finder?"judge":"finder")+". Off disables only this role.":
        finder?"Another model looks for missed issues.":"Checks critical code batches independently.";
      const second=line().px(6).h(28).child(muted("↳ "+name.toLowerCase()).w(105));
      if(legacy)second.child(fill().child(muted(active?extra.model:"Off")));
      else second.child(fill().child(picker(this,"second-"+which,name,active?extra.model:"Off",
        [["","Off"],...models(cross)],active?canonical(extra.key):"",(id,cx)=>{
          if((!id&&!active)||(active&&id===canonical(extra.key)))return;
          secondModel(cfg,o,which,id);
          this.check(cx);
        },{ink:active?t.accent:t.muted,up:!finder,note})));
      second.child(muted(active?title(extra.harness):"").w(61))
        .child(muted(active?title(finder?m.effort:cfg.criticalEffort||m.effort):"").w(81).px(5));
      left.child(second);
      if(finder&&finding&&!legacy){
        const key="review_third_finder",chosen=o.stages?.[key]?.key,third=cfg.models[chosen];
        const available=models(key).filter(([,name])=>name!==m.model&&name!==extra.model);
        const row=line().px(6).h(28).child(muted("↳ third finder").w(105));
        row.child(fill().child(picker(this,"third-finder","Third finder",third?.model||"Off",
          [["","Off"],...available],canonical(chosen)||"",(id,cx)=>{
            updateStage(o,key,id?{key:id}:null);
            this.check(cx);
          },{ink:third?t.accent:t.muted,note:"One extra pass per bundle. Reads both angles. No judging."})));
        row.child(muted(third?title(third.harness):"").w(61))
          .child(muted(third?title(third.effort||m.effort):"").w(81).px(5));
        left.child(row);
      }
    }

    const widths=cfg.lines;
    const per=typeof widths==="number"?widths:widths[a("review_finder").model]||widths.default;
    const size=Math.round(per*cfg.bundles[o.width||"standard"]);
    const scope=o.scope||"normal",width=o.width||"standard";
    const flow=["Plan",o.stages?.review_third_finder?"Find · 3 models":finding?"Find · 2 models":"Find","Reflect",judging?"Judge + critical":"Judge","Draft"];
    left.child(rule()).child(line().gap(5).flex_wrap().pt(4).children(flow.flatMap((name,i)=>[
      ...(i?[muted("→")]:[]),text(name,12).font_medium().text_color(name.includes("+")?t.accent:t.foreground)])))
      .child(muted(title(scope)+"  ·  "+title(width)+"  ·  ~"+size+" lines per bundle"+(cfg.slots?"  ·  "+cfg.slots+" slots":"")))
      .child(paragraph("Checks  ·  "+(cfg.angles[scope]||[]).join(", ")).text_color(t.muted).text_size(12));
    const right=v_flex().flex_1().h_full().min_w(0).min_h(0).gap(7);
    right.child(group("page","",["Coverage","Runner"],this.page,(v,cx)=>{this.page=v;this.menu=null;cx.notify();})).child(rule());
    const body=scroll("review-"+this.page).gap(6);
    if(this.page==="Coverage"){
      body.child(group("size","Shortcut",[["quick","Quick  ·  Lean + Wide"]],
          o.scope==="lean"&&o.width==="wide"?"quick":"",(_,cx)=>{
          o.scope="lean";o.width="wide";
          this.check(cx);
        }))
        .child(choices("scope","Scope",["","lean","normal","full"]))
        .child(choices("width","Focus",["","tight","standard","wide"]))
        .child(choices("critical","Risk",[["","Auto"],["critical-path","Critical path"]]))
        .child(choices("source","Mode",[["","Standard"],["source-only","Source only"]]))
        .child(rule()).child(paragraph("Auto follows the PR plan, falling back to Normal and Standard. Quick selects Lean and Wide. Full includes claims and page checks.").text_size(12))
        .child(paragraph("Source only skips builds and reproductions. Select a profile and Lean or Normal.").text_color(t.muted).text_size(12));
    }else{
      if(run){
        body.child(text("Single PR only",13).font_semibold());
        for(const [k,label] of Object.entries(fields)){
          body.child(line().child(muted(label.split(" · ")[0]).w(100)).child(fill().child(Input.new(this.inputs[k]).h(30).px(8).rounded(6).border_1().border_color(t.border).bg(t.background))));
        }
      }
      body.child(text("Runner fallback",13).font_semibold());
      if(!o.profile&&!custom){
        body.child(group("model","Legacy",[["","Session"],...models("orchestrator").filter(([id])=>cfg.models[id].harness==="claude")],canonical(o.model)||"",(v,cx)=>this.set("model",v,cx)))
          .child(choices("harness","Harness",["",...cfg.harnesses]));
      }else body.child(muted("The selected profile supplies the models and harnesses."));
      body.child(paragraph("Spend and design exceptions require confirmation in chat. Publishing stays separate.").text_size(12).text_color(t.muted));
      if(this.valid)body.child(paragraph("/ws:review "+this.args.join(" ")+" "+(ref||"<PR>")).text_size(12));
    }
    if(this.page==="Coverage"){
      body.child(rule()).child(text("Extra passes",12).font_semibold())
        .child(paragraph("Choose a second finder to unlock a third. The third reads both angles once per bundle.").text_size(12).text_color(t.muted))
        .child(paragraph(finding&&judging?"Second finder and judge share "+a(cross).model+".":"The second judge only checks critical code batches and shares the second finder’s model.").text_size(12).text_color(finding&&judging?t.accent:t.muted));
    }
    layout.child(columns.child(left).child(div().w(1).h_full().bg(t.border)).child(right.child(body))).child(rule());
    const issue=this.problem||(run&&batch&&Object.keys(fields).some(k=>o[k])?"Commit pins and paths require one PR.":"");
    const hint=issue||this.message||(o.estimate?"Plan first · ask above $"+o.estimate+" per PR or if unpriced":"Ask above $50 projected per PR or if unpriced")+(batch&&run?"  ·  Confirm the list in chat":"");
    const footer=line().child(fill().child(paragraph(hint).text_size(12).text_color(issue?t.blocked:t.muted)));
    if(run){
      const disabled=!this.validated(batch)||!local||!!owner.voice||!owner.query.trim()||owner.query.length>4000;
      const start=mode=>()=>owner.start(mode,ref,batch);
      footer.child(button("plan","Preview plan   Ctrl ⇧ ↵",start("plan"),false,disabled))
        .child(button("launch",(batch?"Choose PRs":o.estimate?"Check & review":"Start review")+"   Ctrl ↵",start("review"),true,disabled));
    }else footer.child(button("save-defaults","Save defaults",(_,cx)=>this.save(cx),true,!this.valid||this.saving||eq(this.saved,o)));
    return layout.child(footer);
  }
}
