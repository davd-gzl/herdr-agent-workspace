import {div} from "gpui-kit";
import {v_flex,InputState,TextareaState} from "gpui-base";
import {theme} from "herdr";
import {modelIcon,picker,modelMenu,stageToggle,optionGroup,composer,stageTable,stageRow,effortPicker,editorColumns} from "./editor.js";
import {dayMonth} from "./dates.js";

const interactive=["claude","codex","vibe"];
const docTitle=name=>name==="README.md"?"Overview":name==="pr-body.md"?"PR draft":
  name.replace(/\.md$/,"").replace(/[-_]/g," ").replace(/^./,s=>s.toUpperCase());

export class Changes{
  constructor(p,cx,read,checkAuthor){
    this.read=read;this.archive=p.archive;this.item=p.item;this.key=p.path||p.item?.key;
    this.expanded={};this.useLead=false;this.review="";this.path="auto";this.panel="default";this.stages={};
    this.planning="all";this.limit=60;
    this.input=this.archive?InputState.new({placeholder:"Filter by project, PR number or change"}):
      TextareaState.new({rows:2,placeholder:p.item?"Optional instructions…":"Issue, PR, branch, finding or task…"});
    this.input.on("change",(_,cx)=>{this.limit=60;cx.notify();});
    if(!p.path) this.input.focus();
    cx.spawn(async cx=>{
      try{
        if(p.path){
          this.item=await read("changes","detail",p.path);
          if(this.item.pr)checkAuthor?.(this.item.pr,cx,read);
          this.pages=Object.keys(this.item.documents);
          if(this.item.rules.length)this.pages.push("rules");
          this.page=this.pages.includes("plan.md")?"plan.md":this.pages[0];
        }else{
          this.cfg=await read("changes",p.archive?"index":"config");
          this.panel=this.cfg.defaultPanel||"default";
        }
      }catch(e){this.error=e.message;}
      cx.notify();
    });
  }
  select(page,cx){
    if(!page)return;
    this.page=page;this.sections=4;cx.notify();
  }
  refresh(cx){
    const item=this.item;
    this.status="Checking…";
    cx.spawn(async cx=>{
      try{
        const r=await this.read("changes","status",item.pr);
        this.status=[r.state==="OPEN"&&r.isDraft?"Draft":r.state,r.reviewDecision,r.mergeStateStatus,r.headRefOid.slice(0,8)].filter(Boolean).join(" · ");
      }catch{this.status="Could not read PR status";}
      cx.notify();
    });
  }
  history(ui){
    const {line,fill,scroll,muted,button,tableHead,cell,dataRow,show}=ui;
    const query=this.input.value().trim().toLowerCase();
    const rows=this.cfg.items.filter(r=>[r.key,r.title,r.pr,r.status].join(" ").toLowerCase().includes(query));
    const t=theme();
    return v_flex().flex_1().min_h(0).gap(6)
      .child(line().child(fill().child(ui.field(this.input))).child(muted(rows.length+" changes")))
      .child(tableHead().child(cell("Updated",78)).child(cell("Project",135)).child(cell("Title"))
        .child(cell("Pull request",180)).child(cell("Status")))
      .when(!rows.length,e=>e.child(muted(query?"No matching changes.":"No saved changes.")))
      .child(scroll("changes-"+query).gap(1).children(rows.slice(0,this.limit).map(r=>
        dataRow(r.key,()=>show("work",r.key,"Plan",{back:true})).h(27)
          .child(cell(dayMonth(r.updated*1000),78).text_color(t.muted))
          .child(cell(r.key.split("/")[0],135)).child(cell(r.title.replace(/^Change: /i,"")).font_semibold().text_color(t.accent))
          .child(cell(r.pr,180)).child(cell(r.status).text_color(t.muted))))
        .when(rows.length>this.limit,e=>e.child(button("more-changes","Show more",(_,cx)=>{this.limit+=60;cx.notify();}))));
  }
  detail(ui){
    const {line,fill,scroll,muted,text,button,paragraph,prose,sectionTabs}=ui;
    const item=this.item,t=theme(),page=this.page;
    const layout=v_flex().gap(4).flex_1().min_h(0);
    const meta=line().flex_wrap().child(item.pr?ui.prLink(item.pr):text(item.key,14).text_color(t.muted));
    if(item.pr)meta.child(button("pr-state",this.status||"Check PR status",(_,cx)=>this.refresh(cx),false,this.status==="Checking…"));
    if(item.latest)meta.child(button("open-review","Open review · "+item.rounds+(item.rounds===1?" round":" rounds"),
      ()=>ui.show("detail",item.latest,"Plan",{changeBack:true})));
    layout.child(meta);
    if(item.status&&!this.status)layout.child(paragraph(item.status));
    const notice=(label,s,color)=>line().items_start().child(text(label).font_bold().w(98).text_color(color)).child(fill().child(paragraph(s)));
    if(item.calls.length)layout.child(notice("Needs you",item.calls[0],t.blocked));
    else if(item.tasks)layout.child(notice((item.tasks-item.todo.length)+"/"+item.tasks+" steps",item.todo[0]||"Ready to verify",t.accent));
    else layout.child(notice("Next step",item.reason,t.accent));
    if(!page)return layout;
    layout.child(sectionTabs(item.calls.length>1?["calls",...this.pages]:this.pages,page,name=>name==="calls"?"Other decisions · "+(item.calls.length-1):name==="rules"?"Invariants "+item.rules.length:name==="decision.md"&&item.panelRounds?"Decision · "+([item.decision,item.panelRounds+" rounds"].filter(Boolean).join(" · ")):docTitle(name),
      (name,cx)=>this.select(name,cx)));
    const body=scroll("change-"+item.key+page).gap(3).pr(10);
    if(page==="calls"){
      for(const call of item.calls.slice(1))body.child(paragraph(call).py(5).border_b(1).border_color(t.border));
    }else if(page==="rules"){
      for(const g of item.rules)body.child(v_flex().gap(4).py(5).border_b(1).border_color(t.border)
        .child(paragraph(g.id+" · "+g.statement).font_bold()).child(paragraph(g.evidence)));
    }else{
      const md=item.documents[page].replace(/^# [^\n]+\n/,"").replace(/^PR: .+\n/,"").trim();
      const groups=md.split(/\n(?=## )/);
      for(const [i,section] of groups.slice(0,this.sections||4).entries())body.child(prose("change-"+item.key+page+i,section,t));
      if(groups.length>(this.sections||4))body.child(button("more-sections","Read more",(_,cx)=>{this.sections=(this.sections||4)+6;cx.notify();}));
    }
    return layout.child(body);
  }
  assignments(ui){
    const {muted,text}=ui,t=theme(),cfg=this.cfg;
    const left=stageTable(ui),{models,canonical}=modelMenu(cfg);
    const stages=Object.entries(cfg.stages),hot=this.path==="hotfix";
    const toggle=(id,label,tip)=>stageToggle(ui,"group-"+id,label,!!this.expanded[id],tip,
      open=>{this.menu=null;this.expanded[id]=open;});
    const render=(role,task,label,parent)=>{
      const edit=this.stages[role],key=edit?.key||task.key,model=cfg.models[key];
      const share=parent&&!edit||role==="build"&&this.useLead;
      const others=stages.filter(([id,s])=>id!==role&&(s.parent||id)===(task.parent||role))
        .map(([id,s])=>cfg.models[this.stages[id]?.key||s.key]?.model);
      const options=models(role).filter(([id,name])=>!others.includes(name)&&
        (role!=="plan"||interactive.includes(cfg.models[id].harness)));
      if(parent)options.unshift(["","Use "+parent,"Same agent"]);
      if(role==="build")options.unshift(["","Use lead","Same agent"]);
      const display=share?"Use "+(parent||"lead"):model?.model||(task.configured?"Choose model":"Session default");
      const select=picker(this,"model-"+role,task.label+" model",display,options,share?"":canonical(key),id=>{
        if(role==="build")this.useLead=!id;
        if(!id)delete this.stages[role];
        else if(!share&&id===canonical(key))return;
        else if(!parent&&id===task.key)delete this.stages[role];
        else this.stages[role]={key:id};
      },{model:true,display:ui.modelName?.(display),ink:edit?t.accent:share?t.muted:t.foreground,
        note:parent?"Choosing a model gives this task its own agent.":"",up:!!task.parent||role==="cold_read"});
      const effort=model&&!share?effortPicker(this,"effort-"+role,task.label,model,
        edit?.effort||model.effort||task.effort,edit?.effort,v=>{
          if(!parent&&!v&&key===task.key)delete this.stages[role];
          else this.stages[role]=v?{key,effort:v}:{key};
        },role==="cold_read"||!!task.parent):muted("");
      left.child(stageRow(ui,label,select,share?null:model?.harness,effort));
    };
    for(const [role,task] of stages){
      if(task.parent||hot&&["build","fix_review"].includes(role))continue;
      const children=Object.entries(task.children||{});
      const others=stages.filter(([,s])=>s.parent===role);
      const open=this.expanded[role];
      const tip=children.map(([,label])=>label).concat(others.map(([,s])=>s.label)).join(" · ");
      const split=children.filter(([child])=>this.stages[child]).length;
      const label=tip?toggle(role,task.label,tip):text(task.label).font_bold();
      render(role,task,label);
      if(open)for(const [child,name] of children){
        render(child,{label:name},muted("↳ "+name),role==="plan"||this.useLead?"lead":"builder");
      }
      for(const [id,s] of others){
        if(open)render(id,s,muted("↳ "+s.label));
      }
      if(!open&&(split||others.length)){
        const details=[...children.filter(([child])=>this.stages[child]),...others.map(([id,s])=>[id,s.label])]
          .map(([id,name])=>{
            const value=cfg.models[this.stages[id]?.key||cfg.stages[id]?.key]?.model||"Choose model";
            return name+" · "+(ui.modelName?.(value)||value);
          });
        left.child(muted(details.join("    ")).pl(18).text_size(11.5));
      }
    }
    return left;
  }
  request(goal,action="start"){
    const stages={...this.stages};
    if(this.path==="hotfix"){
      for(const [id,task] of Object.entries(this.cfg.stages)){
        if(["build","fix_review"].includes(task.parent||id)){
          delete stages[id];
          for(const child of Object.keys(task.children||{}))delete stages[child];
        }
      }
    }
    return {goal,key:this.key||"",action,planning:this.planning,path:this.path,stages,panel:this.panel,
      review:this.review,useLead:this.useLead,revision:this.cfg.revision};
  }
  render(ui){
    const {line,fill,muted,text,button,paragraph}=ui;
    const t=theme(),cfg=this.cfg,item=this.item;
    if(ui.detail&&item)return this.detail(ui);
    if(!cfg)return muted(this.error||"Reading workspace…");
    if(this.archive)return this.history(ui);
    const left=this.assignments(ui);
    const hot=this.path==="hotfix",lead=cfg.models[this.stages.plan?.key||cfg.stages.plan.key];
    const invalid=lead&&!interactive.includes(lead.harness)||!lead&&cfg.stages.plan.configured;
    const group=(id,label,options)=>optionGroup(ui,id,label,options,this[id],(v,cx)=>{this[id]=v;cx.notify();});
    const right=ui.scroll("change-options").h_full().min_w(0).gap(7);
    const rule=()=>div().h(1).bg(t.border);
    const separate=m=>!lead?.family||m.family!==lead.family;
    const members=(cfg.members?.[this.panel]||[]).filter(separate);
    const missing=(cfg.unavailable?.[this.panel]||[]).filter(separate);
    const accepted=item?.decision==="accepted"&&!item.open;
    right.child(group("path","Size",Object.entries(cfg.paths))).child(rule());
    if(accepted)right.child(line().gap(9).child(text("Planning").font_bold())
      .child(text("Design accepted").text_color(t.accent)))
      .child(paragraph(item.reason||"Resume from the recorded decision."));
    else{
      right.child(group("planning","Planning",[["all","All families"],["lead","Lead only"]]));
      if(this.planning==="lead"){
        right.child(paragraph("Required design decisions still come to you.").text_size(12).text_color(t.muted));
      }else{
        if(cfg.panels.length>1)right.child(group("panel","Preset",cfg.panels.map(k=>k==="default"?[k,"Standard"]:k)));
        right.child(muted("The lead consults these models for new design decisions"));
        for(const m of members){
          const model=cfg.models[m.key],icon=modelIcon(model.model);
          right.child(line().gap(7).px(5).h(24)
            .when(!!icon,e=>e.child(icon.size(15).flex_none()))
            .child(fill().child(text(ui.modelName?.(model.model)||model.model).truncate().tooltip(model.model)))
            .child(text(m.effort?m.effort[0].toUpperCase()+m.effort.slice(1):"Auto").font_semibold().w(58)));
        }
        for(const m of missing)right.child(paragraph(m.key+" · "+m.reason).text_size(12).text_color(t.blocked));
        if(!members.length)right.child(paragraph("No independent model available. Required decisions stay open.").text_color(t.blocked));
      }
    }
    right.child(rule());
    if(cfg.reviews?.length&&!hot)right.child(group("review","Final review",[["","Workspace"],...cfg.reviews]));
    right.child(div().h(1).bg(t.border)).child(paragraph(hot?
      "The lead builds and tests. A fresh reader checks the whole diff.":
      this.useLead?"The lead also handles the build. Independent checks keep a fresh context.":
      this.path==="feature"?"Independent parts can use separate builders. The lead integrates their work.":
      "One builder implements the change, tests it and runs local CI.").text_size(12).text_color(t.muted));
    const goal=this.input.value().trim();
    const existing=ui.existing?.(this.key,item?.pr||goal);
    const go=(action,cx)=>{
      if(this.busy||existing||disabled)return;
      this.busy=true;this.error="";cx.notify();
      cx.spawn(async cx=>{
        try{
          await ui.start(this.request(goal,action),
            (item?.pr||item?.title||goal).slice(0,72),lead?.harness||"claude");
        }catch(e){this.busy=false;this.error=e.message||"Could not open the workspace session.";cx.notify();}
      });
    };
    this.submit=go;
    const disabled=this.busy||!!invalid||!!this.voice||(!goal&&!item)||goal.length>4000;
    const issue=this.error||(invalid?"Choose a supported lead model.":"")||(goal.length>4000?"Use at most 4,000 characters.":"");
    return v_flex().flex_1().min_h(0).gap(9)
      .when(!!item,e=>e.child(paragraph(item.title).font_bold()))
      .child(composer(ui,this,this.input)).child(editorColumns(left,right)).child(div().h(1).bg(t.border))
      .when(!!existing,e=>e.child(line().child(fill().child(muted("This change is already open. Continue in its chat.")))
        .child(button("return-change","Open chat",()=>ui.rejoin(existing),true))))
      .when(!existing,e=>e.child(line().child(fill().child(paragraph(issue||"Start continues until you need to decide. Publishing stays separate.")
        .text_size(12).text_color(issue?t.blocked:t.muted)))
        .child(button("plan-change","Plan only",(_,cx)=>go("plan",cx),false,disabled)
          .tooltip("Plan without editing project code · Ctrl Shift Enter"))
        .child(button("start-change",this.busy?"Opening…":"Start",(_,cx)=>go("start",cx),true,disabled)
          .tooltip("Resume the first unfinished step · Ctrl Enter"))));
  }
}
