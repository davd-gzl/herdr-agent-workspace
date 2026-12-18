import {run, setShared, shared, spaces, panes, terminals} from "herdr";

const key = "workspace.pendingReviews";

export function openProgress(request) {
  if (request) setShared("workspace.reviewPanel",request);
  run("layout.show",{id:"review-progress"});
}

// Until there is a runner record, the only thing we know about is the chat.
// Keep free-form batch instructions out of shared layout state.
export function followReview(space, name, ref, batchRefs=[]) {
  const start = Date.now();
  openProgress({refs:ref?[ref]:batchRefs, start});
  const pending = shared(key) ?? [];
  const prior = space.tabs.map(t=>t.id);
  setShared(key, [...pending, {space:space.id, name, ref, prior, start}]);
}

export function pendingReviews(reviews) {
  const pending = shared(key) ?? [];
  if (!pending.length) return [];
  const rows = [], next = [], assigned = new Set();
  for (const launch of pending) {
    const tabs = spaces().find(s=>s.id===launch.space)?.tabs ?? [];
    const tab = tabs.find(t=>launch.id ? t.id===launch.id :
      t.name===launch.name && !launch.prior.includes(t.id) && !assigned.has(t.id));
    if (!tab) {
      if (!launch.id && Date.now()-launch.start < 10000) next.push(launch);
      continue;
    }
    assigned.add(tab.id);
    const found = launch.ref && reviews.some(r=>r.time*1000>=launch.start &&
      (r.name===launch.ref || (!r.path && r.name===launch.ref.replace(/[\/#]/g,"-"))));
    if (found) continue;
    const pane = panes().find(p=>p.tab===tab.id);
    const term = pane && terminals().find(t=>t.address===pane.terminal);
    if (term && (term.state!=="live" || ["idle","done"].includes(term.status))) continue;
    const row = {space:launch.space, id:tab.id, name:launch.name, ref:launch.ref, start:launch.start};
    next.push(row);
    rows.push({...row, status:term?.status==="blocked" ? "Needs input" :
      !term ? "Opening chat" : launch.ref ? "Waiting for runner" : "Batch chat"});
  }
  if (JSON.stringify(next)!==JSON.stringify(pending)) setShared(key,next);
  return rows;
}

export function elapsed(s,now=new Date()) {
  const seconds=stamp=>stamp.split(":").reduce((n,x)=>n*60+Number(x),0);
  const end=s.ended??(s.state==="running"?now.toISOString().slice(11,19):null);
  let total;
  if(Number.isFinite(s.elapsed_ms))total=Math.round(s.elapsed_ms/1000);
  else if(s.started && end)total=(seconds(end)-seconds(s.started)+86400)%86400;
  else return s.minutes==null?"—":s.minutes?s.minutes+"m":s.state==="cached"?"0s":"<1m";
  return total<60?total+"s":Math.floor(total/60)+"m "+String(total%60).padStart(2,"0")+"s";
}

const phases = {plan:"Planning",planner:"Planning",find:"Finding",finder:"Finding",
  reflect:"Reflecting",reflector:"Reflecting",judge:"Judging",verify:"Verifying",
  verifier:"Verifying",assemble:"Assembling",draft:"Drafting",drafter:"Drafting"};

export function phase(row) {
  if (!row.active || !["Running","Finding","Verifying"].includes(row.stage)) return row.stage;
  const jobs = [...new Set((row.jobs??[]).map(job=>job.kind))];
  const logged = row.phase?.trim();
  const name = logged || (jobs.length===1 ? jobs[0] : "");
  return phases[name.toLowerCase()] ?? (name || row.stage);
}
