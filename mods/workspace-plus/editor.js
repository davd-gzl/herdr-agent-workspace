import {div,image,svg} from "gpui-kit";
import {h_flex,v_flex,Input,InputState,Textarea,Popover} from "gpui-base";
import {theme} from "herdr";

const content=["review_content_finder","Content","Checks claims and rendered pages.","review_finder"];
const stages=[
  ["orchestrator","Lead","Coordinates the review. Plan and Draft follow this model unless changed."],
  ["review_planner","Plan","Sizes the change and identifies the guarantees to check."],
  ["review_finder","Finder","Reads each bundle and proposes findings."],
  ["review_reflector","Reflect","Groups findings and checks for missed cases.","review_verifier"],
  ["review_verifier","Judge","Checks grouped findings. Critical batches use the runner’s critical effort."],
  ["review_drafter","Draft","Writes the review report after verification."]
];
const fields={head:"Expected head · 40 hex digits",base:"Base commit · 7–40 hex digits",guarantees:"Guarantees · path to JSON",output:"Output directory · source only"};
const copy=o=>JSON.parse(JSON.stringify(o));
const title=v=>v==="xhigh"?"XHigh":v?v[0].toUpperCase()+v.slice(1):"Auto";
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const lead=(cfg,k)=>(cfg.leadStages||["orchestrator","review_planner","review_drafter"]).includes(k);
const cross="review_cross_family";
const rule=()=>div().h(1).flex_none().bg(theme().border);
const select=(id,label,active,fn)=>h_flex().id(id).flex_none().h(27).items_center().px(8).rounded(6).text_size(12)
  .when(active,e=>e.bg(theme().selected).font_semibold()).text_color(active?theme().accent:theme().foreground)
  .cursor_pointer().hover(s=>s.bg(theme().hover)).on_click((_,cx)=>fn(cx)).child(label);
function assignment(cfg,o,k){
  const base=cfg.plans[o.profile||""]||{};
  const own=o.stages?.[k]||base[k];
  const parent=stageList(cfg).find(row=>row[0]===k)?.[3]||(k!=="orchestrator"&&lead(cfg,k)?"orchestrator":null);
  if(!own&&parent)return assignment(cfg,o,parent);
  const key=own?.key||(k==="orchestrator"?o.model:null);
  const m=cfg.models[key];
  const auto=cfg.prefill&&!o.source&&!o.model&&!o.harness&&["review_finder","review_verifier","review_reflector"].includes(k)&&
    !o.stages?.[k]?.effort&&(!m?.effort||m.effort==="high")&&(!own?.effort||own.effort==="high");
  const effort=k===cross?"Linked":k==="review_finder"&&o.effort||auto&&"Auto"||o.stages?.[k]?.effort||m?.effort||own?.effort||cfg.efforts[k]||"Auto";
  return {key,model:m?.model||(cfg.session?"Session · "+cfg.session:"Session"),harness:m?.harness||"claude",effort};
}
// Only inherited stages share a control. A pinned stage stays visible even
// when it happens to match the lead, because editing the lead won't move it.
function hasLeadOverrides(cfg,o){
  return (cfg.leadStages||["review_planner","review_drafter"]).filter(k=>k!=="orchestrator").some(k=>o.stages?.[k]||cfg.plans[o.profile||""]?.[k]);
}
function roles(cfg,o){
  const r=cfg.plans[o.profile||""]?.[cross]?.roles||[];
  return o.extra?"both":o.roles||(r.length===2?"both":r[0]||"off");
}
export function modelIcon(model){
  const id=model.toLowerCase().split("/").pop();
  if(/^(claude|opus|sonnet|haiku)/.test(id))return image("icons/claude.svg");
  if(/^(gpt|codex|o[1-9])/.test(id))return image("icons/codex.svg");
  const path="mods/workspace-plus/brands/";
  if(/^(mistral|ministral|codestral|devstral|magistral|mixtral)/.test(id))return image(path+"mistral-color.svg");
  if(id.startsWith("deepseek"))return image(path+"deepseek-color.svg");
  if(/^(zai|glm|zhipu)/.test(id))return svg(path+"zai.svg").text_color(theme().foreground);
  return null;
}
export function picker(editor,id,label,value,items,selected,apply,style={}){
  const icon=style.model&&modelIcon(value);
  const t=theme(),open=editor.menu===id;
  const trigger=h_flex().id("select-"+id).w_full().min_w(0).h(27).px(5).gap(4).items_center().rounded(5)
    .accessibility_label(label+" · "+value).when(!!style.model,e=>e.tooltip(value)).cursor_pointer().hover(e=>e.bg(t.hover))
    .when(open,e=>e.bg(t.selected))
    .when(!!icon,e=>e.child(icon.size(15).flex_none()))
    .child(div().min_w(0).flex_1().truncate().text_size(12).text_color(style.ink||t.foreground).child(style.display||value))
    .child(svg("mods/chat/icons/chevron-down.svg").size(12).flex_none().text_color(t.muted));
  const list=v_flex().id("options-"+id).max_h(240).overflow_y_scrollbar().w(style.small?160:294).p(4).rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg()
    .child(div().px(9).py(5).text_size(11.5).font_medium().text_color(t.muted).child(label))
    .children(items.map(([key,name,tag])=>h_flex().id(id+"-"+key).h(28).flex_none().px(8).gap(6).items_center()
      .cursor_pointer().rounded(5).hover(s=>s.bg(t.hover)).text_size(12.5).text_color(t.foreground)
      .on_click((_,cx)=>{cx.stop_propagation();editor.menu=null;apply(key,cx);cx.notify();})
      .child(div().w(13).text_color(t.accent).child(key===selected?"✓":""))
      .when(!!style.model&&!!modelIcon(name),e=>e.child(modelIcon(name).size(15).flex_none()))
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
    if(!cfg.native&&next==="both"&&!o.stages)o.extra="mistral";
    else o.roles=next;
  }
}

function stageList(cfg){
  if(!cfg.stageParents)return cfg.native?[...stages,content]:stages;
  const known=new Map([...stages,content].map(row=>[row[0],row]));
  return Object.entries(cfg.stageParents).map(([key,parent])=>{
    const [,label,tip]=known.get(key)||[key,title(key.replace(/^review_/,"").replaceAll("_"," ")),""];
    return [key,label,tip||label,parent];
  });
}
export function modelMenu(cfg){
  const entries=Object.entries(cfg.models);
  const identity=m=>m.harness+"|"+m.model;
  const ids=new Map();
  for(const [id,m] of entries){
    const k=identity(m);
    if(!ids.has(k)||(!m.effort&&cfg.models[ids.get(k)].effort))ids.set(k,id);
  }
  const canonical=id=>cfg.models[id]?ids.get(identity(cfg.models[id])):id;
  // Preserve saved IDs when editing effort. Only new choices follow the catalog.
  const replacements=new Map();
  for(const [,m] of entries){
    const next=cfg.models[m.supersededBy];
    if(next&&identity(next)!==identity(m))replacements.set(identity(m),next);
  }
  const models=key=>entries.filter(([id,m])=>{
    const eligible=p=>p&&(!lead(cfg,key)||p.lead);
    return canonical(id)===id&&eligible(m)&&!eligible(replacements.get(identity(m)));
  })
    .map(([id,m])=>[id,m.model,title(m.harness)]);
  return {models,canonical};
}
export function optionGroup(ui,id,label,values,value,action){
  return ui.line().gap(3).flex_wrap()
    .when(!!label,e=>e.child(ui.text(label).font_bold().w(77)))
    .children(values.map(v=>{
      const [key,name]=Array.isArray(v)?v:[v,title(v)];
      return select(id+"-"+key,name,key===value,cx=>action(key,cx));
    }));
}
export function composer(ui,owner,input){
  const t=theme();
  return ui.line().child(ui.fill().child(Textarea.new(input).h(50).px(10).py(6).rounded(8)
    .border_1().border_color(t.input||t.border).bg(t.background).text_size(13))).child(ui.mic(owner,input));
}
export function stageToggle(ui,id,label,open,tip,toggle){
  return ui.text((open?"▾  ":"▸  ")+label).font_bold().id(id).cursor_pointer()
    .text_color(theme().accent).tooltip(tip).on_click((_,cx)=>{toggle(!open);cx.notify();});
}
export function stageTable(ui){
  return ui.scroll("workflow-models").h_full().min_w(0).gap(3).child(ui.line().px(6).h(28)
    .child(ui.muted("Stage").w(105)).child(ui.fill().px(5).child(ui.muted("Model")))
    .child(ui.muted("App").w(61)).child(ui.muted("Effort").w(81))).child(rule());
}
export function stageRow(ui,label,model,harness,effort){
  return ui.line().px(6).h(30).child(label.w(105)).child(ui.fill().child(model))
    .child(ui.muted(harness?title(harness):"").w(61)).child(div().w(81).child(effort));
}
export function effortPicker(editor,id,label,model,display,selected,apply,up=false,automatic="Auto"){
  const levels=model.levels||model.variants||["low","medium","high","xhigh",...(model.harness==="claude"?["max"]:[])];
  return picker(editor,id,label+" effort",title(display),
    [["",automatic],...levels.map(v=>[v,title(v)])],selected||"",apply,{small:true,up});
}
export function editorColumns(left,right){
  return h_flex().flex_1().min_h(0).items_start().gap(16)
    .child(left).child(div().w(1).h_full().bg(theme().border)).child(right);
}

export class ReviewEditor{
  constructor(cx,read,custom,job,guarantees){
    this.read=read;
    this.tab="run";this.page=custom?"Advanced":"Coverage";this.menu=null;
    this.inputs={};this.seq=0;
    this.names={};
    this.profileName=InputState.new({placeholder:"Profile name"});
    this.profileName.on("change",(_,cx)=>{this.profileError="";cx.notify();});
    this.profileName.on("submit",(_,cx)=>this.createProfile(cx));
    for(const [key,placeholder] of Object.entries(fields)){
      const state=InputState.new({placeholder});
      state.on("change",(_,cx)=>{if(this.tab==="run")this.set(key,state.value().trim(),cx);});
      this.inputs[key]=state;
    }
    cx.spawn(async cx=>{
      try{
        this.cfg=await read("config");
        this.saved=this.cfg.defaults;
        this.run=copy(job?.options||this.saved);this.defaults=copy(this.saved);
        if(guarantees){this.run.guarantees=guarantees;this.inputs.guarantees.set_value(guarantees);this.page="Advanced";}
        if(job){
          if(job.plan){
            const {head,scope,width}=job.plan;
            this.run.head=head;
            if(["lean","normal","full"].includes(scope))this.run.scope=scope;
            if(["wide","standard","tight","light","heavy"].includes(width))this.run.width=({light:"wide",heavy:"tight"})[width]||width;
          }
          for(const [k,input] of Object.entries(this.inputs))if(this.run[k])input.set_value(this.run[k]);
          this.proposal=copy(this.run);
        }
        this.profiles=this.cfg.savedProfiles||{};
        this.names.run=this.names.defaults=this.savedName=Object.keys(this.profiles)
          .find(name=>eq(this.saved,this.profiles[name])&&Object.keys(this.saved).some(k=>k!=="profile"));
        if(job)this.names.run=Object.keys(this.profiles).find(name=>eq(this.reusable(),this.profiles[name]));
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
  reusable(){
    const options=copy(this.o);
    for(const k of Object.keys(fields))delete options[k];
    return options;
  }
  createProfile(cx){
    const name=this.profileName.value().trim();
    if(!this.naming||!name||this.saving||!this.valid)return;
    const options=this.reusable();
    this.saving=true;
    cx.spawn(async cx=>{
      try{
        await this.read("save-profile",JSON.stringify({name,options}));
        this.profiles[name]=options;
        this.names[this.tab]=name;
        this.naming=false;
        this.message="Saved profile · "+name;
      }catch(e){this.profileError=e.message;}
      this.saving=false;cx.notify();
    });
  }
  profile(v,cx){
    this.showLeadStages=false;
    if(v.startsWith("all:")&&!this.saving){
      const key=v.slice(4),o=this.o;
      delete this.names[this.tab];
      o.stages=Object.fromEntries(stageList(this.cfg).map(([role])=>[role,{key}]));
      o.finders=[];delete o.finderEfforts;o.judgeScope="off";o.roles="off";
      delete o.extra;delete o.effort;delete o.leadMode;
      this.check(cx);return;
    }
    if(this.saving)return;
    if(v.startsWith("saved:")){
      const name=v.slice(6),options=copy(this.profiles[name]);
      for(const k of Object.keys(fields))if(this.o[k])options[k]=this.o[k];
      this[this.tab]=options;
      this.names[this.tab]=name;
      this.check(cx);
      return;
    }
    if(!this.names[this.tab]&&v===(this.o.profile||"")&&!this.cfg.native)return;
    delete this.names[this.tab];
    for(const k of ["finderEfforts","finders","judgeScope","leadMode","stages","roles","extra","model","harness","effort"])delete this.o[k];
    this.set("profile",v,cx);
  }
  check(cx){
    this.menu=null;
    const n=++this.seq;
    this.valid=null;this.problem="";this.message="";
    if(!assignment(this.cfg,this.o,"orchestrator").key){
      this.problem="Choose a lead model or a profile with a lead before starting.";
      cx.notify();return;
    }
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
    if(this.naming||this.tab!=="run"||!this.valid||this.valid!==JSON.stringify(this.run)||this.saving)return null;
    if(batch&&Object.keys(fields).some(k=>this.run[k]))return null;
    return this.run;
  }
  save(cx){
    if(this.naming||this.tab!=="defaults"||!this.valid||this.saving)return;
    const raw=this.valid;
    this.saving=true;
    cx.spawn(async cx=>{
      try{
        await this.read("save-defaults",raw);
        const prev=this.saved;
        this.saved=JSON.parse(raw);
        this.savedName=this.names.defaults;
        if(eq(this.run,prev)){this.run=copy(this.saved);this.names.run=this.savedName;}
        if(raw===JSON.stringify(this.o))this.message="Saved for future reviews";
      }catch(e){this.problem=e.message;}
      this.saving=false;cx.notify();
    });
  }
  tabs(button,line){
    return line().gap(3).children(["run","defaults"].map(k=>select("tab-"+k,k==="run"?"This review":"Defaults",this.tab===k,cx=>{
      if(this.cfg&&!this.saving){this.naming=false;this.tab=k;this.showLeadStages=false;this.check(cx);}
    })));
  }
  render(owner,ref,batch,local,ui){
    const {button,line,muted,text,fill,scroll,paragraph,mic}=ui;
    const t=theme(),cfg=this.cfg;
    if(!cfg)return muted(this.failure||"Loading workspace defaults…");
    const o=this.o,run=this.tab==="run",base=this.saved,custom=!!(o.stages||o.roles);
    const changed=!eq(o,base);
    const a=k=>assignment(cfg,o,k);
    const group=(...args)=>optionGroup(ui,...args);
    const choices=(id,label,values)=>group(id,label,values,o[id]||"",(v,cx)=>this.set(id,v,cx));
    const layout=v_flex().flex_1().min_h(0).gap(9);
    const job=run&&owner.p?.job,plan=job?.plan;
    const automatic=cfg.prefill&&!o.source&&!batch;
    if(job){
      const edited=!eq(this.proposal,o);
      const banner=v_flex().gap(4).px(9).py(8).rounded(6).bg(t.raised);
      const titleRow=line().child(text(job.target,14).font_bold())
        .child(muted(plan?.head?.slice(0,9)||"")).child(fill());
      if(job.state==="ready"){
        titleRow.child(text(edited?"Original estimate":"Estimated cost").text_color(t.muted))
          .child(text(plan.cost!=null?"$"+plan.cost:"Unavailable",14).font_bold());
      }else if(job.reason!=="own")titleRow.child(text(job.state==="decision"?"Needs decision":"Failed",13).font_bold().text_color(t.blocked));
      if(plan?.round)titleRow.child(button("inspect-plan","Read plan",()=>owner.inspectPlan()));
      banner.child(titleRow);
      const why=job.reason==="design"?plan?.why:job.message||plan?.sizing_reason||plan?.why;
      if(why)banner.child(paragraph(why).text_size(13));
      if(job.log&&job.reason!=="own")banner.child(muted("Runner log · "+job.log));
      layout.child(banner);
    }else if(run)layout.child(composer(ui,owner,owner.input));
    else layout.child(muted("Applies to new reviews launched with ws-session. Workspace models and open reviews stay unchanged."));
    const name=this.names[this.tab],current=name?"saved:"+name:o.profile||"";
    if(name&&cfg.changed?.includes(name))layout.child(text("Workspace models changed or this profile predates model tracking. Check the assignments before reuse.").text_color(t.blocked));
    const profiles=Object.keys(cfg.plans).map(k=>[k,k?title(k):"Workspace","Built-in"]);
    for(const key of Object.keys(this.profiles).sort())profiles.push(["saved:"+key,key,cfg.changed?.includes(key)?"Check models":"Saved"]);
    const {models,canonical}=modelMenu(cfg);
    const rows=stageList(cfg);
    const legacy=!!(o.model||o.harness);
    const native=cfg.native&&!legacy;
    if(native)for(const [id,name,app] of models("orchestrator"))profiles.push(["all:"+id,name,"All stages · "+app]);
    const allKeys=native&&o.stages&&rows.map(([key])=>o.stages[key]?.key);
    const unified=allKeys?.[0]&&new Set(allKeys).size===1&&roles(cfg,o)==="off"&&o.judgeScope==="off"&&
      !(o.finders??cfg.plans[o.profile||""]?.finders??[]).length&&!o.stages?.review_third_finder;
    const label=name?name+(eq(this.reusable(),this.profiles[name])?"":" · edited"):unified?cfg.models[allKeys[0]]?.model+" · all":title(o.profile||"Workspace")+(o.stages?" · edited":"");
    const profileRow=line().flex_wrap().child(muted("Profile").w(69))
      .child(div().w(172).child(picker(this,"profile","Review profile",label,profiles,unified&&!name?"all:"+allKeys[0]:current,(v,cx)=>this.profile(v,cx),{note:native?"All stages uses one model and disables extra passes.":""})))
      .child(select("add-profile","+ Profile",this.naming,cx=>{
        if(this.saving)return;
        this.naming=!this.naming;this.profileError="";this.menu=null;
        if(this.naming){this.profileName.set_value("");this.profileName.focus();}
        cx.notify();
      })).child(fill());
    const basePlan=cfg.plans[o.profile||""]||{};
    layout.child(profileRow
      .child(choices("estimate","Ask above",[["5","$5"],["10","$10"],["20","$20"],["30","$30"],["","$50 default"]]))
      .when(changed,e=>e.child(select("reset",run?"Use defaults":"Revert changes",false,cx=>{
        this[this.tab]=copy(base);this.names[this.tab]=this.savedName;
        if(job&&plan)this.run.head=plan.head;
        if(run)for(const [key,input] of Object.entries(this.inputs))input.set_value(this.run[key]||"");
        this.check(cx);
      }))));
    if(this.naming)layout.child(line().flex_wrap()
      .child(Input.new(this.profileName).w(198).h(30).px(9).rounded(6).border_1().border_color(t.accent).bg(t.background))
      .child(button("create-profile","Save profile",(_,cx)=>this.createProfile(cx),true,!this.valid||this.saving||!this.profileName.value().trim()))
      .child(button("cancel-profile","Cancel",(_,cx)=>{this.naming=false;cx.notify();},false,this.saving))
      .child(fill().child(paragraph(this.profileError||"Saves models, coverage and estimate. PRs, pins and paths stay in this review.").text_size(12).text_color(this.profileError?t.blocked:t.muted))));
    const left=stageTable(ui);
    const role=roles(cfg,o),finding=role==="finder"||role==="both",judging=role==="judge"||role==="both";
    const missingLead=!a("orchestrator").key;
    if(legacy)left.child(select("clear-legacy","Clear legacy settings to edit stages",false,cx=>{
      delete o.model;delete o.harness;this.check(cx);
    }));
    let judgeSettings;
    // A blanket selection pins every role for the runner. Keep the shared
    // control until Plan or Draft actually differs from the lead.
    const linked=unified&&["review_planner","review_drafter"].every(k=>o.stages[k]&&eq(o.stages[k],o.stages.orchestrator));
    const pinned=legacy||(!linked&&hasLeadOverrides(cfg,o));
    const separate=pinned||this.showLeadStages;
    for(const [key,label,desc,parent] of rows){
      if(!separate&&key!=="orchestrator"&&lead(cfg,key))continue;
      if(key==="review_content_finder"&&this.page!=="Advanced"&&!basePlan[key]&&(!o.stages?.[key]||unified))continue;
      const m=a(key),def=assignment(cfg,base,key),edited=!eq(m,def);
      const needsLead=key==="orchestrator"&&missingLead;
      const upper=key==="review_drafter"||key==="review_verifier"||key==="review_reflector";
      const inherited={...o};
      updateStage(inherited,key,null);
      const from=assignment(cfg,inherited,key),current=canonical(m.key);
      const options=models(key);
      if(!from.key&&key!=="orchestrator")options.unshift(["inherit","Use session",""]);
      else if(o.stages?.[key]&&!cfg.plans[o.profile||""]?.[key]&&(parent||lead(cfg,key)&&key!=="orchestrator"))
        options.unshift(["inherit","Follow "+(key==="review_reflector"?"Judge":"Lead"),""]);
      const ink=needsLead?t.blocked:edited?t.accent:t.foreground;
      const sharedLead=key==="orchestrator"&&!pinned;
      const stage=sharedLead?stageToggle(ui,"lead-stages",separate?"Lead":"Plan + Draft",separate,
        separate?"Use one control for Plan and Draft":"Set Plan and Draft separately",
        open=>{this.showLeadStages=open;this.menu=null;}):text(label).font_bold().tooltip(desc);
      const applyLead=()=>{
        if(!linked||!sharedLead||separate)return;
        for(const role of ["review_planner","review_drafter"]){
          const source=o.stages?.orchestrator||(basePlan[role]?basePlan.orchestrator:null);
          updateStage(o,role,source?{...source}:null);
        }
      };
      const control=legacy?text(m.model).truncate():picker(this,"model-"+key,sharedLead&&!separate?"Plan + Draft model":label+" model",needsLead?"Choose lead":m.model,
        options,current||"inherit",(id,cx)=>{
          if(id===(current||"inherit"))return;
          updateStage(o,key,id==="inherit"||id===canonical(from.key)?null:{key:id});
          if(key==="review_finder")delete o.effort;
          applyLead();
          if(lead(cfg,key))delete o.leadMode;
          this.check(cx);
        },{model:true,ink,up:upper,note:edited&&def.model!==m.model?"Saved · "+def.model:""});
      let effort;
      const model=cfg.models[current],finder=key==="review_finder";
      if(!model||legacy||model.effort&&!cfg.prefill){
        effort=muted(title(m.effort)).px(5);
      }else{
        const explicit=(finder&&o.effort)||o.stages?.[key]?.effort||(!cfg.prefill&&cfg.models[m.key]?.effort);
        const auto={...o};
        if(finder)delete auto.effort;
        if(auto.stages?.[key])updateStage(auto,key,from.key===current?null:{key:current});
        const inheritedEffort=assignment(cfg,auto,key).effort;
        const automatic=inheritedEffort==="Auto"?"Auto":"Auto · "+title(inheritedEffort);
        effort=effortPicker(this,"effort-"+key,sharedLead&&!separate?"Plan + Draft":label,model,m.effort,explicit,(v,cx)=>{
            if(v===(explicit||""))return;
            if(finder)delete o.effort;
            if(finder&&["medium","high","xhigh"].includes(v)){
              o.effort=v;
              if(o.stages?.[key])updateStage(o,key,from.key===current?null:{key:current});
            }else if(v)updateStage(o,key,{key:current,effort:v});
            else if(o.stages?.[key])updateStage(o,key,auto.stages?.[key]);
            applyLead();
            this.check(cx);
          },upper,automatic);
      }
      left.child(stageRow(ui,stage,control,m.harness,effort));
      if(!finder&&key!=="review_verifier")continue;
      if(unified&&this.page!=="Advanced")continue;
      const which=finder?"finder":"judge",active=finder?finding:judging,other=finder?judging:finding;
      if(native){
        const judge="review_second_judge";
        const list=o.finders??(o.stages?.review_third_finder?[o.stages.review_third_finder.key]:basePlan.finders||[]);
        const scope=o.judgeScope||basePlan[judge]?.scope||(judging?"critical":"off");
        const second=finder?(finding?a(cross).key:null):scope==="off"?null:a(judge).key||(judging?a(cross).key:null);
        const extraRow=(id,label,chosen,available,apply,stage)=>{
          const model=cfg.models[chosen],value=canonical(chosen);
          const control=picker(this,id,label,model?.model||"Off",[["","Off"],...available],value||"",apply,
            {model:true,ink:model?t.accent:t.muted,up:!finder});
          const selected=stage?o.stages?.[stage]?.effort:o.finderEfforts?.[chosen];
          const level=selected||model?.effort||basePlan[stage]?.effort||"Auto";
          const effortControl=model?effortPicker(this,id+"-effort",label,model,level,selected,(effort,cx)=>{
              if(stage)updateStage(o,stage,{key:chosen,...(effort?{effort}:{})});
              else{
                o.finders=[...list];o.finderEfforts??={};
                if(effort)o.finderEfforts[chosen]=effort;else delete o.finderEfforts[chosen];
              }
              this.check(cx);
            },!finder):muted("");
          left.child(stageRow(ui,muted(label),control,model?.harness,effortControl));
        };
        const available=models(cross).filter(([,model])=>model!==m.model);
        extraRow("second-"+which,finder?"↳ second finder":"↳ second judge",second,available.filter(([id])=>!finder||!list.map(canonical).includes(id)),(id,cx)=>{
          if(id===(canonical(second)||""))return;
          if(finder){
            secondModel(cfg,o,which,id);
            if(!id){o.finders=[];delete o.finderEfforts;}
          }else{
            updateStage(o,judge,id?{key:id}:null);
            o.judgeScope=id?(scope==="off"?"critical":scope):"off";
          }
          this.check(cx);
        },finder?cross:judge);
        if(!finder&&second)judgeSettings=group("judgeScope","Checks",[["critical","Critical batches"],["all","All code batches"]],scope,(v,cx)=>this.set("judgeScope",v,cx));
        if(finder&&second){
          for(const [i,chosen] of (list.length&&this.page!=="Advanced"?list:[...list,null]).entries()){
            const choices=available.filter(([id])=>id!==canonical(second)&&(!list.map(canonical).includes(id)||id===canonical(chosen)));
            if(!chosen&&!choices.length)continue;
            extraRow("extra-"+i,i===0?"↳ third finder":chosen?"↳ finder "+(i+3):"+ Finder",chosen,choices,(id,cx)=>{
              if(id===(canonical(chosen)||""))return;
              if(o.finderEfforts)delete o.finderEfforts[chosen];
              o.finders=[...list];o.finders.splice(i,1,...(id?[id]:[]));
              updateStage(o,"review_third_finder",null);this.check(cx);
            });
          }
        }
        continue;
      }
      const extra=a(cross),name=finder?"Second finder":"Second judge";
      const note=other?"Also changes the second "+(finder?"judge":"finder")+". Off disables only this role.":
        finder?"Another model looks for missed issues.":"Checks critical code batches independently.";
      const second=line().px(6).h(28).child(muted("↳ "+name.toLowerCase()).w(105));
      if(legacy)second.child(fill().child(muted(active?extra.model:"Off")));
      else second.child(fill().child(picker(this,"second-"+which,name,active?extra.model:"Off",
        [["","Off"],...models(cross).filter(([,model])=>model!==m.model)],active?canonical(extra.key):"",(id,cx)=>{
          if((!id&&!active)||(active&&id===canonical(extra.key)))return;
          secondModel(cfg,o,which,id);
          this.check(cx);
        },{model:true,ink:active?t.accent:t.muted,up:!finder,note})));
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
          },{model:true,ink:third?t.accent:t.muted,note:"One extra pass per bundle. Reads both angles. No judging."})));
        row.child(muted(third?title(third.harness):"").w(61))
          .child(muted(third?title(third.effort||m.effort):"").w(81).px(5));
        left.child(row);
      }
    }

    const widths=cfg.lines;
    const per=typeof widths==="number"?widths:widths[a("review_finder").model]||widths.default;
    const size=Math.round(per*cfg.bundles[o.width||"standard"]);
    const scope=o.scope||"normal",width=o.width||"standard";
    const third=cfg.models[o.stages?.review_third_finder?.key]?.model;
    const second=a(cross).model,first=a("review_finder").model;
    if((finding&&first===second)||(judging&&a("review_verifier").model===second)||(third&&[first,second].includes(third)))
      left.child(paragraph("A model is repeated across passes. Choose another model for an independent check.").text_color(t.blocked));
    const levels=cfg.models[a("review_finder").key]?.variants;
    const riskLabel=(level)=>{
      const ranks=["low","medium","high","xhigh","max"];
      const actual=levels?.length?levels.find(v=>ranks.indexOf(v)>=ranks.indexOf(level))||levels[levels.length-1]:level;
      return actual==="xhigh"?"Extra high":title(actual);
    };
    if(automatic&&!legacy)left.child(rule())
      .child(paragraph(a("review_finder").effort==="Auto"?
        `Finder effort by risk  ·  Cold → ${riskLabel("medium")}    Warm → ${riskLabel("high")}    Hot → ${riskLabel("xhigh")}`:
        "All bundles use "+title(a("review_finder").effort)+" effort.").text_size(12).text_color(t.muted));
    else left.child(rule())
      .child(paragraph((o.scope?title(scope):"Auto scope")+"  ·  "+(o.width?title(width):"Auto focus")+
        (Number.isFinite(size)?"  ·  ~"+size+" lines per bundle"+(o.width?"":" at Standard"):"")+(cfg.slots?"  ·  "+cfg.slots+" slots":"")).text_color(t.muted).text_size(12))
      .child(paragraph((o.scope?"Checks":"Normal fallback")+"  ·  "+(cfg.angles[scope]||[]).join(", ")).text_color(t.muted).text_size(12));
    const right=v_flex().flex_1().h_full().min_w(0).min_h(0).gap(7);
    right.child(group("page","",["Coverage","Advanced"],this.page,(v,cx)=>{this.page=v;this.menu=null;cx.notify();})).child(rule());
    const body=scroll("review-"+this.page).gap(6);
    const coverage={lean:"Critical issues and warnings only.",normal:"Checks the diff, including changed docs and architecture decisions (ADRs).",full:"Adds craft, written claims and rendered pages to the same finders."};
    const description=coverage[o.scope]||"The planner sets scope and focus from the diff.";
    const focus=o.width&&Number.isFinite(size)?" About "+size+" lines per bundle.":"";
    if(this.page==="Coverage"){
      body.when(!job,e=>e.child(group("size","Shortcut",[["quick","Quick  ·  Lean + Wide"]],
          o.scope==="lean"&&o.width==="wide"?"quick":"",(_,cx)=>{
          o.scope="lean";o.width="wide";
          this.check(cx);
        })))
        .child(choices("scope","Scope",["","lean","normal","full"]))
        .child(choices("width","Focus",["","tight","standard","wide"]))
        .child(choices("critical","Risk",[["","Auto"],["critical-path","Critical path"]]))
        .child(choices("source","Mode",[["","Standard"],["source-only","Source only"]]))
        .child(rule()).child(paragraph(o.source?"Source only skips builds and reproductions. Choose a profile and Lean or Normal.":
          description+focus).text_size(12).text_color(t.muted).tooltip((cfg.angles[scope]||[]).join(", ")));
    }else{
      if(automatic&&!legacy){
        body.when(a("review_planner").harness==="claude"&&a("review_planner").model===a("review_drafter").model,e=>e.child(choices("leadMode","Plan + Draft",[["","Default"],["reuse","Reuse lead"],["separate","Separate"]])))
          .child(choices("reflection","Reflect",[["","Default"],["auto","If needed"],["always","Always"]])).child(rule());
      }
      if(run){
        body.child(text("Single PR only",13).font_semibold());
        for(const [k,label] of Object.entries(fields)){
          if(k==="head"&&plan)continue;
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
    if(judgeSettings)body.child(rule()).child(judgeSettings);
    if(!native&&this.page==="Coverage"&&(third||judging)){
      body.child(rule());
      if(third)body.child(paragraph("The third finder checks both angles once per bundle.").text_size(12).text_color(t.muted));
      if(judging)body.child(paragraph(finding?"Critical batches get a second judge using the second finder’s model.":"The second judge checks critical batches only.").text_size(12).text_color(t.muted));
    }
    layout.child(editorColumns(left,right.child(body))).child(rule());
    const issue=this.problem||(run&&owner.query.length>4000?"Use at most 4,000 characters.":run&&batch&&Object.keys(fields).some(k=>o[k])?"Commit pins and paths require one PR.":"");
    const hint=issue||this.message||(job?.own&&job.state!=="decision"?"Your PR · Prefill only plans. Review loop can edit your branch across rounds.":"")||(automatic&&run?(job?(job.state==="decision"?"Resolve the hold in chat. Approval stays separate.":"Changes apply to this PR only. Start checks the revision and budget again."):"Prefill runs the planner only. Open Reviews to edit and start when ready."):"")||(o.estimate?"Plan first · ask above $"+o.estimate+" per PR or if unpriced":"Ask above $50 projected per PR or if unpriced")+(batch&&run?"  ·  Confirm the list in chat":"");
    const footer=line().child(fill().child(paragraph(hint).text_size(12).text_color(issue?t.blocked:t.muted)));
    if(run){
      const disabled=owner.started||!this.validated(batch)||!local||!!owner.voice||!owner.query.trim()||owner.query.length>4000;
      const start=mode=>(_,cx)=>owner.start(mode,ref,batch,cx);
      if(!job||job.state==="failed"||job.own&&job.state==="ready")footer.child(button("plan",automatic?job&&job.reason!=="own"?job.stale||job.own&&job.state==="ready"?"Plan latest revision":"Retry plan":"Prefill":"Preview plan",start("plan"),false,disabled).tooltip("Ctrl Shift Enter"));
      if(automatic&&ref&&(!job||job.own&&!job.stale&&job.reason!=="design"))footer.child(button("loop","Review loop",start("loop"),false,disabled).tooltip("Your PR only · edit and recheck the branch"));
      if(job?.reason!=="design"&&!job?.stale)footer.child(button("launch",batch?"Choose PRs":"Start review",start("review"),true,disabled).tooltip("Ctrl Enter"));
    }else footer.child(button("save-defaults","Save defaults",(_,cx)=>this.save(cx),true,this.naming||!this.valid||this.saving||eq(this.saved,o)));
    return layout.child(footer);
  }
}
