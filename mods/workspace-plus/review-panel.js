import {Refresh,reviewFolder} from "./refresh.js";
import {div} from "gpui-kit";
import {h_flex,v_flex} from "gpui-base";
import {checking,run,settings,shared,setShared,terminals} from "herdr";
import {modelName,sessionDetails,readRound,checkAuthor,yourPR,show,openReviewTerminal,reviewData,stageGroups,judgeInfo,taskName,uiFont,tokens,jobStatus,decisionChoices,chatTip} from "./dialog.js";
import {openProgress,phase,elapsed} from "./progress.js";

const requestKey = "workspace.reviewPanel";
const duration = n => n == null ? "" : n ? n+"m" : "<1m";
const sameTarget = (name,ref) => name.toLowerCase()===ref.toLowerCase();

// A scratch directory is named owner-repo-number before the first log is written.
// Never substitute another PR or a previous round while waiting for the log.
function matching(rows,request) {
  const refs=request.refs??[];
  return rows.filter(r=>{
    if(request.path)return r.path===request.path;
    if(request.run)return r.run===request.run;
    if(request.start && !((r.logStart??r.time*1000)>=request.start))return false;
    return !refs.length || refs.some(ref=>sameTarget(r.name,ref) ||
      sameTarget(r.name.replace(/[\/#]/g,"-"),ref.replace(/[\/#]/g,"-")) && (!r.path || !ref.includes("/")));
  });
}

export class ReviewPanel {
  constructor(cx,node) {
    this.node=node;
    this.updates=new Refresh();
    if(checking())return;
    cx.timer.every(1000,cx=>this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    if(this.busy)return;
    if(this.node("review-progress")?.hidden || shared("workspace.detailOpen")?.until>Date.now()){
      this.updates?.stop();
      return;
    }
    const req=shared(requestKey)??{};
    const token=JSON.stringify(req);
    if(token!==this.token) {
      this.token=token;
      this.path=req.path;
      this.detail=this.row=this.error=null;
      this.options=[];
      cx.notify();
    }
    const settled=this.detail && !this.error && !this.detail.active &&
      ["report","finished","stopped","failed"].includes(this.detail.status);
    if(this.updates&&!this.updates.due(token,reviewFolder(this.path),settled?30000:1000))return;
    const previous=this.detail;
    this.busy=true;
    cx.spawn(async cx=>{
      try {
        let path=this.path, row=this.row, options=[];
        if(!path && req.run){
          // The full review browser also lists reviews outside the sidebar's recent five.
          const early=await readRound("early/"+req.run);
          path=early.next;
          row=path?null:early;
        }else if(!path) {
          // A unique exact match is already in the sidebar's live index.
          const live=shared("workspace.activeReviews")??[];
          const known=req.refs?.length===1&&!req.start?matching(live,req):[];
          const rows=known.length===1&&known[0].path?known:matching((await readRound("live")).reviews,req);
          // A batch or unqualified command must not silently follow a different chat.
          if((req.start && req.refs?.length!==1) || (rows.length>1 && (req.start || rows[1].active))) {
            options=rows;
          } else row=rows[0];
          path=row?.path;
        }
        const detail=path ? await readRound(path) : null;
        if(JSON.stringify(shared(requestKey)??{})!==token)return;
        if((path && !req.path) || (!path && row?.run && !req.run)){
          const selected={...req,path,run:row?.run??req.run};
          setShared(requestKey,selected);
          this.token=JSON.stringify(selected);
        }
        if(settled&&JSON.stringify(previous)===JSON.stringify(detail))return;
        this.path=path;
        this.row=row;
        this.detail=detail;
        if(detail?.target)checkAuthor(detail.target.repo+"#"+detail.target.number,cx);
        this.options=options;
        this.error=null;
      } catch {
        if(JSON.stringify(shared(requestKey)??{})===token)
          this.error="Couldn’t refresh the review log. Retrying…";
      } finally {
        this.busy=false;
        if(!previous||this.detail!==previous||this.error)cx.notify();
      }
    });
  }

  render(t) {
    const req=shared(requestKey)??{}, refs=req.refs??[];
    const current=this.token===JSON.stringify(req);
    const row=current && this.row;
    const r=current && (this.detail || (row?.documents?reviewData(row):null));
    const green=settings().dark?"#61cf93":"#107648";
    const label=(s,color=t.muted)=>div().text_size(11.5).text_color(color).child(String(s));
    const line=()=>h_flex().w_full().items_center().gap(6).flex_none();
    const title=(s,hint=s)=>div().min_w(0).flex_1().truncate().font_medium().child(s).tooltip(hint);
    const link=(id,click)=>line().id("rp-"+id).cursor_pointer().rounded(5).px(5).py(2)
      .hover(s=>s.bg(t.hover)).on_click(click);
    const path=current?(this.path || (row?.run?"early/"+row.run:null)):null;
    const open=(page,focus)=>show("detail",path,page,focus);
    const reference=ref=>line().px(5).py(2)
      .child(title((yourPR(ref)?"Your PR · ":"")+ref.split("/").pop(),ref).font_bold())
      .when(!!path,e=>e.child(label(this.chatPending?"Opening…":"Open Claude Code",t.accent).id("rp-chat").cursor_pointer().py(3)
        .tooltip(chatTip()).hover(s=>s.underline()).on_click((e,cx)=>openReviewTerminal(this,path,r||row||{name:ref},cx,null,e?.modifiers?.shift))));
    const body=v_flex().id("review-scroll-"+(r?this.path:"pending")).flex_1().min_h(0)
      .px(7).py(5).gap(2).overflow_y_scrollbar().mode("hover");
    const root=v_flex().when(!!uiFont,e=>e.font_family(uiFont)).size_full().min_w(0).bg(t.background).text_color(t.foreground).text_size(12)
      .child(line().h(31).pl(13).pr(6).border_b(1).border_color(t.border)
        .child(title("Review progress").font_bold())
        .when(!!path,e=>e.child(label("Full review ›",t.accent).id("rp-full").cursor_pointer()
          .hover(s=>s.underline()).on_click(()=>open("Plan"))))
        .child(div().id("close-review").px(7).py(2).rounded(5).text_size(16).text_color(t.muted)
          .cursor_pointer().hover(s=>s.bg(t.hover)).on_click(()=>run("layout.hide",{id:"review-progress"})).child("×")));
    if(current && this.error)body.child(label(this.error,t.blocked).px(5));
    if(path&&this.chatError?.path===path)body.child(label(this.chatError.message,t.blocked).px(5));
    const location=(data,active)=>{
      if(active)for(const value of sessionDetails(data))body.child(label(value).px(5));
      if(data.worktree)body.child(label("Worktree · "+data.worktree).px(5).py(2));
    };
    if(!r){
      const choices=current?this.options??[]:[];
      const term=req.terminal && terminals().find(t=>t.address===req.terminal);
      const status=choices.length?"Select a review":row?.stage || (req.run?"Run no longer listed":null) ||
        (term?.status==="blocked"?"Needs input in chat":req.start?"Waiting for the runner log":"No active review");
      if(row || refs.length===1)body.child(reference(row?.name||refs[0]));
      if(row?.title)body.child(line().px(5).child(title(row.title)));
      const timer=row?.active && row.started ? elapsed({elapsed_ms:Math.max(0,Date.now()-row.started*1000)}) : "";
      body.child(line().px(5).py(4).child(title(status).when(status==="Needs decision",e=>e.text_color(t.blocked))).child(label(timer,t.accent)));
      if(row){
        location(row,row.active && !this.error);
        if(row.detail&&status!=="Needs decision")body.child(label(row.detail).px(5).pt(6));
      }
      for(const [i,choice] of choices.entries())body.child(link("choice-"+i,()=>openProgress({path:choice.path,run:choice.run,refs:[choice.name],start:req.start}))
        .child(title([choice.name,choice.worktree].filter(Boolean).join(" · "))).child(label(phase(choice))));
      if(req.start && !choices.length && !row)body.child(label("Progress appears when a local run is recorded.").px(5));
      return root.child(body);
    }

    const ref=r.target?r.target.repo+"#"+r.target.number:row?.name??refs[0]??r.project;
    const live=(r.status==="running" || r.active) && !this.error;
    const status=this.error?"Last snapshot":live?phase({active:true,stage:r.documents?r.stage:"Running",phase:r.phase,jobs:r.stages.filter(s=>s.state==="running")}):
      r.fix?.verdict?"Fix review · "+r.fix.verdict:({report:"Report saved",finished:"Finished",failed:"Failed",stopped:"Stopped",idle:"Idle"}[r.status]??r.status);
    const color=live?t.accent:r.fix?.verdict==="APPROVE"?green:r.fix?.verdict==="REQUEST CHANGES"||["failed","stopped","Stopped","Needs decision"].includes(r.status)?t.blocked:r.status==="report"?green:t.muted;
    body.child(reference(ref))
      .child(line().px(5).child(div().flex_1().min_w(0).font_semibold().line_height("17px").child((r.title||"").replaceAll("\x60",""))))
      .child(label([status,duration(r.span),
        r.recordedUSD?(r.recordedUSD.estimated?"≈$":"$")+r.recordedUSD.amount.toFixed(2)+(r.recordedUSD.priced<r.recordedUSD.total?" partial":""):""].filter(Boolean).join(" · "),color).px(5).py(2));
    if(r.status==="Needs decision"){
      const plan=r.documents?.["plan.md"];
      const choice=decisionChoices(plan);
      if(choice){
        for(const o of choice.options)body.child(v_flex().px(5).py(3).flex_none()
          .child(div().font_bold().line_height("17px").child(o.title))
          .when(o.action,e=>e.child(div().text_color(t.muted).line_height("16px").child(o.action))));
      }else{
        const question=/^\*\*Your call:\*\*\s*([^\n?]+\?)/m.exec(plan??"")?.[1];
        if(question)body.child(div().px(5).py(4).font_semibold().line_height("17px").child(question.replace(/^./,c=>c.toUpperCase())));
      }
    }
    location(r,live);
    if(r.failure)body.child(label(r.failure,t.blocked).px(5));
    // The monitor is a vertical workflow. Each row opens that job in the timeline.
    for(const [i,[stage,kinds]] of stageGroups(r).entries()) {
      const jobs=r.stages.filter(s=>kinds.includes(s.kind))
        .sort((a,b)=>Number(b.state==="running")-Number(a.state==="running"));
      body.child(div().h(1).bg(t.border).flex_none());
      for(const [j,s] of jobs.entries()){
        const judge=s.kind==="judge"?judgeInfo(s,r):null;
        const name=judge?judge.scope+(s.state!=="running"&&judge.count!=="—"?" · "+judge.workload:""):taskName(s,r);
        const subject=live && judge?.current?"Now "+judge.current:null;
        const [state,ink]=jobStatus(s.state,t,this.error);
        const running=state==="Running";
        const parts=s.state==="cached"?[]:[["input_tokens","in"],["cache_read_input_tokens","cache read"],
          ["cache_creation_input_tokens","cache write"],["output_tokens","out"]].filter(([k])=>Number.isFinite(s[k]));
        const breakdown=parts.map(([k,name])=>tokens(s[k])+" "+name).join(" · ");
        const usage=parts.length?tokens(parts.reduce((n,[k])=>n+s[k],0))+" tokens":"";
        const info=[s.model,breakdown].filter(Boolean).join(" · ");
        const task=name&&name.toLowerCase()!==stage.toLowerCase()?name:"";
        body.child(link("job-"+i+"-"+j,()=>open("Workflow",{stage,job:s.label}))
          .when(running,e=>e.bg(t.selected).border_l(2).border_color(t.accent).pl(3))
          .accessibility_label([stage,task,state,info].filter(Boolean).join(" · "))
          .child(v_flex().min_w(0).flex_1().gap(1)
            .child(line().items_start().gap(4)
              .child(div().w(43).flex_none().font_bold().text_color(t.accent).child(j?"":stage))
              .child(div().flex_1().min_w(0).font_semibold().line_height("16px").tooltip([stage,task].filter(Boolean).join(" · ")).child(task))
              .child(label(s.state==="cached"||this.error&&s.state==="running"?"":elapsed(s).replace("—",""),running?t.accent:t.muted).flex_none()))
            .when(!!subject,e=>e.child(label(subject,judge.current?t.accent:t.muted).truncate().tooltip(subject)))
            .when(!!info||s.state!=="done",e=>e.child(line().gap(6).tooltip([state,info].filter(Boolean).join(" · "))
              .when(s.state!=="done",e=>e.child(label(state,ink).font_semibold().flex_none()))
              .child(label(modelName(s.model)).min_w(0).flex_1().truncate())
              .when(!!usage,b=>b.child(label(usage,t.foreground).flex_none()))))
            .when(!!judge&&running&&judge.count!=="—",e=>e.child(label(judge.workload,t.accent)))
            .when(!!s.note,e=>e.child(label(s.note)))));
      }
    }
    body.child(div().h(1).bg(t.border).my(4).flex_none());
    if(r.findings.length)body.child(link("findings",()=>open("Findings")).child(title("Findings · "+r.findings.length)).child(label("›")));
    for(const page of [...(r.bounds?.length?["Bounds"]:[]),"Configuration","Artifacts"])
      body.child(link(page,()=>open(page)).child(title(({Bounds:"Coverage",Configuration:"Settings",Artifacts:"Files"})[page])).child(label("›")));
    return root.child(body);
  }
}
