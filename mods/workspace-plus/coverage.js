import {div} from "gpui-kit";
import {v_flex,h_flex} from "gpui-base";
import {theme,settings} from "herdr";

// Count a property once, even when several finders or locations mention it.
const priority=["Contradicted","Unverified","Partial","Inspected","Test cited","Verified"];
const attention=item=>item.state!=="Verified";
const rank=item=>priority.indexOf(item.state);
const statusLabel=state=>({"Test cited":"Test cited · run missing",Inspected:"Review note only",Unverified:"No result",Contradicted:"Check failed"}[state]??state);
const countLabel=(n,one,many=one+"s")=>n+" "+(n===1?one:many);
const baseName=f=>f.split("/").pop();
const distinct=values=>[...new Set(values)];
function tone(state,t){
  if(state==="Contradicted")return t.blocked;
  if(state==="Verified")return settings().dark?"#61cf93":"#107648";
  if(state==="Test cited")return t.accent;
  if(state==="Inspected")return t.muted;
  return settings().dark?"#ffbf69":"#995000";
}
export function coverageStats(data){
  const code=data.files.filter(f=>f.kind==="code");
  const changed=code.flatMap(f=>f.functions??[]).filter(fn=>fn.added||fn.removed);
  const missing=changed.filter(fn=>!fn.ids?.length).length;
  const gaps=data.items.filter(attention).length;
  const tasks=data.tasks.filter(task=>task.open).length;
  const tests=code.reduce((n,f)=>n+(f.hit??0)+(f.miss??0),0);
  const hits=code.reduce((n,f)=>n+(f.hit??0),0);
  return {code,changed,missing,gaps,tasks,tests,hits,firstGap:data.items.filter(attention).sort((a,b)=>rank(a)-rank(b))[0]};
}

export function coverageView(data,view,ui){
  const {text,muted,fill,line,scroll,paragraph,prose,separator,locationLink,button}=ui;
  const t=theme(),stats=coverageStats(data);
  const narrow=!view.wide;
  const mode=view.coverageFilter??(stats.gaps||stats.tasks?"Needs attention":stats.missing?"Unmapped":"All");
  const focus=mode==="Needs attention",unmapped=mode==="Unmapped";
  const byId=id=>data.items[id];
  const issues=group=>(group.ids??[]).filter(id=>attention(byId(id))).length;
  const order=group=>(group.ids??[]).reduce((best,id)=>{
    const item=byId(id);
    return Math.min(best,item===stats.firstGap?-1:rank(item));
  },priority.length);
  const noRule=f=>(f.functions??[]).filter(fn=>(fn.added||fn.removed)&&!fn.ids?.length);
  const groups=data.files.filter(f=>f.kind==="code"||f.ids?.length);
  const visible=groups.filter(f=>unmapped?noRule(f).length:
    !focus||issues(f)).sort((a,b)=>order(a)-order(b)||issues(b)-issues(a)||noRule(b).length-noRule(a).length||a.path.localeCompare(b.path));
  const project=data.items.filter(x=>x.project&&(!focus||attention(x))).sort((a,b)=>rank(a)-rank(b));
  const showProject=!unmapped&&(project.length||stats.tasks||!focus);
  const topProject=focus&&!view.coverageFile&&stats.firstGap?.project&&!stats.firstGap.refs?.length;
  const chosen=showProject&&(view.coverageFile==="project"||topProject)?null:
    visible.find(f=>f.path===view.coverageFile)??visible[0];
  const box=v_flex().min_h(0).h_full().flex_1().gap(6).pt(3);
  const top=line().w_full().py(3).gap(5).flex_wrap().min_h(32);
  for(const filter of ["Needs attention","All","Unmapped"]){
    const active=mode===filter;
    const n=filter==="Needs attention"?stats.gaps+stats.tasks:filter==="All"?data.items.length:stats.missing;
    const label=({"All":"All rules","Unmapped":"Functions without rules"}[filter]??filter)+(n?"  "+n:"");
    top.child(button("coverage-"+filter,label,(_,cx)=>{
      view.coverageFilter=filter;view.coverageFile=null;view.coverageFold=new Set();cx.notify();
    },active).h(27).tooltip(filter==="Unmapped"?"Changed functions with no linked bound":filter==="All"?"All recorded properties":"Open or disputed properties"));
  }
  const mapped=stats.changed.length-stats.missing;
  const metric=stats.changed.length?mapped+" of "+stats.changed.length+" changed functions linked to a rule":
    countLabel(stats.code.length,"code file");
  const testInfo=stats.tests?"Tests reached "+stats.hits+"/"+stats.tests+" measured lines":"Test coverage unmeasured";
  box.child(top.child(fill()).child(muted(metric).tooltip("Counted only where function ranges are available"))
    .child(muted("·")).child(muted(testInfo).tooltip("Executed lines and review notes are counted separately.")));
  const list=scroll("coverage-files-"+mode).gap(2).pr(7).mode("always").w_full().min_w(0);
  const pane=scroll("coverage-detail-"+mode+"-"+(chosen?.path??"project")).gap(3).pr(9).pb(10).mode("always").min_w(0);
  const makeRow=(id,selected,fn)=>line().id(id).w_full().min_w(0).gap(7).px(8).py(6).rounded(5)
    .when(selected,e=>e.bg(t.selected)).hover(e=>e.bg(t.hover)).cursor_pointer().on_click(fn);
  const link=(name,n,key,label)=>locationLink(text(label||baseName(name)+":"+n,12).font_medium(),view,key,name,n);
  const fold=(key,open,body)=>{
    const expanded=view.coverageFold?.has(key)?!open:open;
    return body(expanded,(_,cx)=>{
      view.coverageFold??=new Set();
      if(view.coverageFold.has(key))view.coverageFold.delete(key);else view.coverageFold.add(key);
      cx.notify();
    });
  };
  const pick=path=>(_,cx)=>{view.coverageFile=path;view.coverageFold=new Set();cx.notify();};
  const title=(label,count)=>line().gap(6).px(6).py(3).child(text(label,13).font_bold()).child(fill())
    .when(!!count,e=>e.child(muted(String(count))));
  if(showProject){
    list.child(makeRow("scope-project",!chosen,pick("project")).child(text("Project",13).font_bold()).child(fill())
      .child(muted(stats.tasks?countLabel(stats.tasks,"open task"):"Catalog & review tasks")));
  }
  if(visible.length)list.child(title(unmapped?"Files with unmapped functions":"Files",visible.length));
  for(const [i,f] of visible.entries()){
    const row=makeRow("scope-"+i,chosen===f,pick(f.path));
    const ids=f.ids??[],name=baseName(f.path);
    const label=visible.some(other=>other!==f&&baseName(other.path)===name)?f.path:name;
    const graph=line().w_full().gap(2).h(5).rounded(3);
    const tips=[];
    for(const state of priority){
      const n=ids.filter(id=>byId(id).state===state).length;
      if(!n)continue;
      tips.push(n+" "+state.toLowerCase());
      graph.child(div().w((99*n/ids.length)+"%").h(5).rounded(2).bg(tone(state,t)));
    }
    const needs=issues(f);
    const info=f.deleted?"Removed":unmapped?countLabel(noRule(f).length,"function"):
      needs?needs+" of "+ids.length+" open":ids.length?countLabel(ids.length,"rule"):"No rule";
    const upper=line().w_full().gap(4).child(fill().child(paragraph(label).font_semibold()))
      .child(text(info,12).text_color(needs&&!unmapped?tone("Partial",t):t.muted));
    const changed=(f.functions??[]).filter(fn=>fn.added||fn.removed);
    const metric=changed.length?(changed.length-noRule(f).length)+"/"+changed.length+" changed functions linked":"";
    row.tooltip([f.path,...tips].join(" · ")).child(v_flex().flex_1().min_w(0).gap(4).child(upper)
      .when(!narrow&&!unmapped&&stats.code.length>1&&!!metric,e=>e.child(muted(metric)))
      .when(!!ids.length&&!unmapped,e=>e.child(graph)));
    list.child(row);
  }
  if(!narrow&&visible.length&&!unmapped){
    const legend=line().gap(9).flex_wrap().px(7).py(6);
    for(const state of priority)if(visible.some(f=>f.ids?.some(id=>byId(id).state===state)))
      legend.child(line().gap(4).child(div().size(7).rounded(4).bg(tone(state,t))).child(muted(statusLabel(state))));
    list.child(legend);
  }
  if(chosen&&!unmapped&&!narrow){
    const aliases=new Map((chosen.ids??[]).flatMap(id=>Object.entries(byId(id).cited??{})));
    for(const [name,path] of aliases)list.child(line().px(7).child(text(name,12).font_bold())
      .child(fill().child(paragraph(path).text_color(t.muted).text_size(12))));
  }
  const field=(label,value,key,ink=t.muted)=>{
    if(!value)return;
    pane.child(h_flex().items_start().flex_none().gap(7).px(6).w_full()
      .child(text(label,12).font_semibold().line_height("22px").w(66).text_color(ink))
      .child(fill().child(prose(key,String(value),t,view).max_w("100%"))));
  };
  function scope(files,key,refs=[]){
    const linked=new Set([chosen?.path,...refs.map(([path])=>path)]);
    const paths=distinct((Array.isArray(files)?files:[files]).filter(p=>typeof p==="string"&&p&&!linked.has(p)));
    if(!paths.length)return;
    const row=line().flex_wrap().gap(7).px(6)
      .child(text(refs.length?"Also in":"Applies to",12).font_semibold().w(66).text_color(t.muted));
    for(const [i,path] of paths.entries()){
      const label=paths.some(p=>p!==path&&baseName(p)===baseName(path))?path:baseName(path);
      if(data.files.some(f=>f.path===path&&!f.deleted))row.child(link(path,1,key+"-"+i,label));
      else row.child(text(label,12).tooltip(path));
    }
    pane.child(row);
  }
  let sharedReason;
  function property(item,key){
    const color=tone(item.state,t);
    fold(key,true,(open,toggle)=>{
      const head=makeRow(key,false,toggle).items_start().py(3).gap(6)
        .child(muted(open?"▾":"▸")).child(fill().child(paragraph(item.rule.replaceAll("\x60","")).font_bold()))
        .when(!sharedReason||!attention(item),e=>e.child(text(statusLabel(item.state),12).font_semibold().text_color(color)
          .tooltip(item.why||"Check recorded for this revision")));
      pane.child(head);
      if(!open)return;
      const more=line().gap(9).px(6).flex_wrap();
      for(const [j,[path,n]] of item.refs.entries())more.child(link(path,n,key+"-"+j,path===chosen?.path?"L"+n:null));
      if(item.who&&!item.notes?.length)more.child(muted(item.who));
      const who=item.who?.replace(/^./,c=>c.toUpperCase())||"Finder notes";
      if(item.notes?.length)more.child(text((view.coverageFold?.has(key+"-more")?"▾ ":"▸ ")+who,12)
        .id(key+"-more").text_color(t.accent).cursor_pointer().on_click((_,cx)=>{
          view.coverageFold??=new Set();
          if(view.coverageFold.has(key+"-more"))view.coverageFold.delete(key+"-more");else view.coverageFold.add(key+"-more");
          cx.notify();
        }));
      for(const index of item.related??[]){
        const f=view.data?.findings?.find(x=>x.index===index);
        if(f)more.child(text(["Finding #"+index,f.band,f.state].filter(Boolean).join(" · "),12)
          .id(key+"-finding-"+index).font_semibold().text_color(t.accent).cursor_pointer().tooltip(f.title||"Read the finding")
          .on_click((_,cx)=>{view.select("Findings",cx);view.item=index;}));
      }
      if(item.refs.length||item.who||item.related?.length)pane.child(more);
      if(!item.refs.length&&item.source)field("Source",item.source,key+"-src");
      scope(item.files,key+"-scope",item.refs);
      if(attention(item)){
        if(item.why!==sharedReason)field("Why",item.why,key+"-why",color);
        field("To verify",item.next,key+"-next",t.accent);
      }else if(item.todo&&!/^none\.?$/i.test(item.todo))field("Limits",item.todo,key+"-limits");
      if(item.evidence!==item.why&&item.evidence!==item.next)field("Evidence",item.evidence,key+"-e");
      for(const [j,p] of (item.proposed??[]).entries())field("Proposed",[p.tool,p.obligation,p.assumptions].filter(Boolean).join(" · "),key+"-p"+j);
      for(const [j,run] of (item.runs??[]).entries())
        field("Check",[run.result,run.command,run.version,run.head?.slice(0,9),run.assumptions].filter(Boolean).join(" · "),key+"-r"+j);
      if(view.coverageFold?.has(key+"-more")){
        for(const [j,bound] of item.notes.entries()){
          if(bound.guards!==item.rule)field("Rule",bound.guards,key+"-n"+j);
          for(const [k,rep] of (bound.reports??[]).entries()){
            const note=distinct([rep.evidence,rep.settled_by].filter(Boolean)).join(" · ");
            field("Finder "+(rep.finder??""),note||"No evidence recorded",key+"-n"+j+"-"+k);
          }
        }
      }
      pane.child(separator());
    });
  }

  if(chosen){
    const f=chosen;
    const info=line().flex_wrap().gap(8).py(3).px(5)
      .child(fill().child(paragraph(f.path).font_bold().text_size(14)));
    if(f.kind==="related")info.child(muted("Outside diff"));
    else if(f.added!=null)info.child(muted("+"+f.added+" / −"+f.removed).tooltip("Added and removed lines at the reviewed revision"));
    if(f.hit||f.miss)info.child(muted("Tests "+(f.hit??0)+"/"+((f.hit??0)+(f.miss??0))));
    pane.child(info).child(separator());
    const reasons=distinct((f.ids??[]).map(byId).filter(attention).map(x=>x.why));
    if(!unmapped&&reasons.length===1&&reasons[0]&&issues(f)>1){
      sharedReason=reasons[0];
      field("Why open",sharedReason,"shared-reason",tone("Partial",t));
      pane.child(separator());
    }
    if(f.deleted)pane.child(muted("File removed in this revision."));
    else if(!f.functions)pane.child(muted("Function ranges unavailable for this revision."));
    const scopes=[...(f.functions??[])];
    if(f.other?.length)scopes.push({name:"Elsewhere in this file",ids:distinct(f.other)});
    scopes.sort((a,b)=>order(a)-order(b)||issues(b)-issues(a)||(a.line??0)-(b.line??0));
    const used=new Set();
    for(const [j,fn] of scopes.entries()){
      const ids=(fn.ids??[]).filter(id=>!focus||attention(byId(id))).sort((a,b)=>priority.indexOf(byId(a).state)-priority.indexOf(byId(b).state));
      if(unmapped&&ids.length||focus&&!ids.length)continue;
      const key="func-"+j;
      fold(key,!!issues(fn)||unmapped||scopes.length===1,(open,toggle)=>{
        const bar=makeRow(key,false,ids.length?toggle:(_,cx)=>ui.openLocation(view,{file:f.path,line:fn.line},cx)).bg(t.raised).gap(6).py(4);
        if(ids.length)bar.child(muted(open?"▾":"▸"));
        bar.child(fill().child(paragraph(fn.name).font_bold()));
        if(fn.line)bar.child(link(f.path,fn.line,key,"L"+fn.line+"–"+fn.end));
        if(fn.added||fn.removed)bar.child(muted([fn.added?"+"+fn.added:"",fn.removed?"−"+fn.removed:""].filter(Boolean).join(" ")).tooltip("Lines added and removed in this function"));
        else if(fn.line)bar.child(muted("Unchanged"));
        if(fn.hit||fn.miss)bar.child(muted("Tests "+(fn.hit??0)+"/"+((fn.hit??0)+(fn.miss??0))));
        if(ids.length)bar.child(muted(countLabel(ids.length,"rule")));
        else if(!unmapped)bar.child(muted("No rule"));
        pane.child(bar);
        if(!open)return;
        for(const id of ids)if(!used.has(id)){
          used.add(id);property(byId(id),"rule-"+id);
        }
      });
    }
    if(unmapped)pane.child(paragraph("Open a function to see what changed. No rule was recorded for these edits.").text_color(t.muted).px(6));
  }else if(showProject){
    for(const [i,item] of project.entries())property(item,"project-"+i);
    const tasks=data.tasks.filter(task=>!focus||task.open).sort((a,b)=>Number(b.open)-Number(a.open));
    if(tasks.length)pane.child(title("Review tasks",tasks.length));
    for(const [i,task] of tasks.entries()){
      pane.child(paragraph(task.unit||task.section).font_bold().px(6));
      scope(task.files,"task-files"+i);
      field("Gap",task.why,"task-why"+i);
      field("Follow-up",task.settled,"task-end"+i);
      pane.child(separator());
    }
    if(!focus){
      if(data.catalog.length)pane.child(title("Catalog matches",data.catalog.length));
      for(const [i,hit] of data.catalog.entries()){
        pane.child(paragraph(hit.catalog_line).px(6));
        pane.child(line().px(6).child(link(hit.file,hit.line,"catalog-"+i))
          .child(muted([hit.state,hit.index?"Finding #"+hit.index:""].filter(Boolean).join(" · "))));
      }
      if(data.tests.length)pane.child(title("Test review",data.tests.length));
      for(const [i,note] of data.tests.entries()){
        pane.child(paragraph(note.summary).font_semibold());
        field("To verify",note.verify_by,"test-"+i);
      }
      const others=data.files.filter(f=>!["code","related"].includes(f.kind));
      if(others.length)pane.child(title("Tests and documentation",others.length));
      for(const [i,file] of others.entries())pane.child(line().px(6).child(link(file.path,1,"other-"+i)).child(muted(file.kind)));
    }
  }else pane.child(paragraph(unmapped?"No unmapped functions in the available source.":"No open checks recorded."));
  if(narrow){
    box.child(v_flex().w_full().flex_none().h(Math.min(186,34+visible.length*47+(showProject?34:0))).child(list))
      .child(separator()).child(pane);
  }else box.child(h_flex().flex_1().min_h(0).gap(10)
    .child(v_flex().h_full().w("30%").flex_none().border_r(1).border_color(t.border).child(list))
    .child(v_flex().h_full().min_w(0).flex_1().child(pane)));
  return box;
}
