import {div} from "gpui-kit";
import {h_flex,v_flex} from "gpui-base";
import {checking,run,settings,shared,setShared,terminals} from "herdr";
import {readRound,show,stageGroups,judgeInfo} from "./dialog.js";
import {openProgress,phase,elapsed} from "./progress.js";

const requestKey = "workspace.reviewPanel";
const duration = n => n == null ? "" : n ? n+"m" : "<1m";
const finished = s => s.state==="done" || s.state==="cached";
const failed = s => s.state==="died" || s.state==="stopped";
const sameTarget = (name,ref) => name.toLowerCase()===ref.toLowerCase();

// A scratch directory is named owner-repo-number before the first log is written.
// Never substitute another PR or a previous round while waiting for the log.
function matching(rows,request) {
  const refs=request.refs??[];
  return rows.filter(r=>{
    if(request.path)return r.path===request.path;
    if(request.start && !((r.logStart??r.time*1000)>=request.start))return false;
    return !refs.length || refs.some(ref=>sameTarget(r.name,ref) ||
      sameTarget(r.name.replace(/[\/#]/g,"-"),ref.replace(/[\/#]/g,"-")) && (!r.path || !ref.includes("/")));
  });
}

export class ReviewPanel {
  constructor(cx,node) {
    this.node=node;
    if(checking())return;
    cx.timer.every(1000,cx=>this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    if(this.busy || this.node("review-progress")?.hidden)return;
    const req=shared(requestKey)??{};
    const token=JSON.stringify(req);
    if(token!==this.token) {
      this.token=token;
      this.path=req.path;
      this.detail=this.row=this.error=null;
      this.options=[];
      cx.notify();
    }
    if(this.detail && ["report","finished","stopped","failed"].includes(this.detail.status) &&
        Date.now()-(this.polled??0)<4000)return;
    this.polled=Date.now();
    this.busy=true;
    cx.spawn(async cx=>{
      try {
        let path=this.path, row=this.row, options=[];
        if(!path) {
          const rows=matching((await readRound("live")).reviews,req);
          // A batch or unqualified command must not silently follow a different chat.
          if((req.start && req.refs?.length!==1) || (rows.length>1 && (req.start || rows[1].active))) {
            options=rows;
          } else row=rows[0];
          path=row?.path;
        }
        const detail=path ? await readRound(path) : null;
        if(JSON.stringify(shared(requestKey)??{})!==token)return;
        if(path && !req.path){
          const selected={...req,path};
          setShared(requestKey,selected);
          this.token=JSON.stringify(selected);
        }
        this.path=path;
        this.row=row;
        this.detail=detail;
        this.options=options;
        this.error=null;
      } catch {
        if(JSON.stringify(shared(requestKey)??{})===token)
          this.error="Couldn’t refresh the review log. Retrying…";
      } finally {
        this.busy=false;
        cx.notify();
      }
    });
  }

  render(t) {
    const req=shared(requestKey)??{}, refs=req.refs??[];
    const current=this.token===JSON.stringify(req);
    const r=current && this.detail;
    const row=current && this.row;
    const green=settings().dark?"#61cf93":"#107648";
    const label=(s,color=t.muted)=>div().text_size(11.5).text_color(color).child(String(s));
    const line=()=>h_flex().w_full().items_center().gap(6).flex_none();
    const title=s=>div().min_w(0).flex_1().truncate().font_medium().child(s).tooltip(s);
    const link=(id,click)=>line().id("rp-"+id).cursor_pointer().rounded(5).px(5).py(2)
      .hover(s=>s.bg(t.hover)).on_click(click);
    const open=(page,focus)=>show("detail",this.path,page,focus);
    const body=v_flex().id("review-scroll-"+(r?this.path:"pending")).flex_1().min_h(0)
      .px(7).py(5).gap(2).overflow_y_scrollbar().mode("hover");
    const root=v_flex().size_full().min_w(0).bg(t.background).text_color(t.foreground).text_size(12)
      .child(line().h(31).pl(13).pr(6).border_b(1).border_color(t.border)
        .child(title("Review progress"))
        .when(!!r,e=>e.child(label("Timeline ›",t.accent).id("rp-table").cursor_pointer()
          .hover(s=>s.underline()).on_click(()=>open("Workflow"))))
        .child(div().id("close-review").px(7).py(2).rounded(5).text_size(16).text_color(t.muted)
          .cursor_pointer().hover(s=>s.bg(t.hover)).on_click(()=>run("layout.hide",{id:"review-progress"})).child("×")));
    if(current && this.error)body.child(label(this.error,t.blocked).px(5));
    if(!r){
      const choices=current?this.options??[]:[];
      const term=req.terminal && terminals().find(t=>t.address===req.terminal);
      const status=choices.length?"Select a review":row?.stage ||
        (term?.status==="blocked"?"Needs input in chat":req.start?"Waiting for the runner log":"No active review");
      if(refs.length===1)body.child(line().px(5).child(title(refs[0])));
      body.child(label(status).px(5).py(4));
      if(row?.detail)body.child(label(row.detail).px(5));
      for(const [i,choice] of choices.entries())body.child(link("choice-"+i,()=>openProgress({path:choice.path,refs:[choice.name],start:req.start}))
        .child(title(choice.name)).child(label(phase(choice))));
      if(req.start && !choices.length && !row)body.child(label("Progress appears when a local run is recorded.").px(5));
      return root.child(body);
    }

    const ref=r.target?r.target.repo+"#"+r.target.number:row?.name??refs[0]??r.project;
    const live=r.status==="running" && !this.error;
    const running=r.stages.filter(s=>s.state==="running").length;
    const done=r.stages.filter(finished).length, stopped=r.stages.filter(failed).length;
    const status=this.error?"Last snapshot":live?phase({active:true,stage:"Running",phase:r.phase,jobs:r.stages.filter(s=>s.state==="running")}):
      ({report:"Report saved",finished:"Finished",failed:"Failed",stopped:"Stopped",idle:"Idle"}[r.status]??r.status);
    const color=live?t.accent:["failed","stopped"].includes(r.status)?t.blocked:t.muted;
    body.child(line().px(5).py(2).child(title(ref)).child(label(status,color)))
      .child(div().px(5).flex_none().text_size(13).font_semibold().child(r.title))
      .child(label([done+" done",running+" running",stopped?stopped+" stopped":"",duration(r.span),
        r.recordedUSD?"$"+r.recordedUSD.amount.toFixed(2)+(r.recordedUSD.priced<r.recordedUSD.total?" partial":""):""].filter(Boolean).join(" · ")).px(5).py(2));
    if(r.failure)body.child(label(r.failure,t.blocked).px(5));
    if(r.last && !live)body.child(label(r.last.replace(/^(\d\d:\d\d:\d\d done \S+).*/,"$1").replace(/(\S{30})(?=\S)/g,"$1\u200b")).px(5).flex_none());
    body.child(div().h(1).bg(t.border).my(4).flex_none());
    for(const [i,[stage,kinds]] of stageGroups(r).entries()) {
      const jobs=r.stages.filter(s=>kinds.includes(s.kind))
        .sort((a,b)=>Number(b.state==="running")-Number(a.state==="running"));
      const active=jobs.filter(s=>s.state==="running").length;
      const hasDraft=stage==="Draft" && r.files.some(f=>/^(?:comment|draft)[_.-]/i.test(f));
      const tone=active?t.accent:jobs.some(failed)?t.blocked:jobs.length||hasDraft?green:t.dim;
      const summary=jobs.length?jobs.filter(finished).length+"/"+jobs.length+" done":
        stage==="Plan"?"":hasDraft?"Open draft":"No draft yet";
      body.child(link("stage-"+i,()=>open("Workflow",{stage})).when(active>0,e=>e.bg(t.selected))
        .child(div().size(7).rounded_full().flex_none().bg(tone)).child(title(stage))
        .child(label(summary,tone)).child(label("›")));
      for(const [j,s] of jobs.entries()){
        const judge=s.kind==="judge"?judgeInfo(s,r):null;
        const name=judge?judge.scope:s.name===s.kind||s.name===stage?"":s.name;
        const subject=judge && live && s.state==="running"?
          judge.current?"Now "+judge.current:"Current candidate not reported":null;
        const info=[s.model||"Model unrecorded",s.effort,s.attempts>1?s.attempts+" attempts":""].filter(Boolean).join(" · ");
        body.child(link("job-"+i+"-"+j,()=>open("Workflow",{stage,job:s.label})).pl(8)
          .child(v_flex().min_w(0).flex_1().pl(9).gap(1).border_l(1).border_color(s.state==="running"?t.accent:t.border)
            .child(line().child(title(name||info)).child(label([s.state==="done"?"":s.state,this.error && s.state==="running"?"":elapsed(s)].filter(Boolean).join(" · "),
              s.state==="running"?t.accent:failed(s)?t.blocked:t.muted)))
            .when(!!subject,e=>e.child(label(subject,judge.current?t.accent:t.muted).truncate().tooltip(subject)))
            .when(!!judge,e=>e.child(line()
              .child(label([judge.role==="Judge"?"":judge.role,info].filter(Boolean).join(" · ")).min_w(0).flex_1().truncate())
              .child(label(judge.workload,s.state==="running"?t.accent:t.foreground).font_semibold().flex_none())))
            .when(!judge && !!name,e=>e.child(label(info)))
            .when(!!s.note,e=>e.child(label(s.note)))));
      }
    }
    body.child(div().h(1).bg(t.border).my(4).flex_none())
      .child(link("findings",()=>open("Findings")).child(title("Findings · "+r.findings.length)).child(label("›")))
      .child(label(r.candidates+" candidate "+(r.candidates===1?"file":"files")+" · "+r.verdicts+" verdict "+(r.verdicts===1?"file":"files")).px(5));
    for(const [i,f] of r.findings.entries())body.child(link("finding-"+i,()=>open("Findings",{finding:f.index}))
      .child(title("#"+f.index+"  "+f.title)).child(label(f.state.toLowerCase(),f.state==="CONFIRMED"?green:t.muted)));
    for(const page of ["Bounds","Configuration","Artifacts"])body.child(link(page,()=>open(page))
      .child(title(page+(page==="Bounds"?" · "+r.bounds.length:""))).child(label("›")));
    return root.child(body);
  }
}
