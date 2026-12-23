"""Shared review launcher options. User-selected profiles live outside the checkout."""
from pathlib import Path
from types import SimpleNamespace
import fcntl
import time
import hashlib
import json
import os
import re
import sys
import tempfile
import importlib.util
import shutil
import shlex
import subprocess

LEADS = ("orchestrator","review_planner","review_drafter")
STAGES = LEADS + ("review_finder","review_content_finder","review_reflector","review_verifier","review_cross_family","review_third_finder","review_second_judge")
CHOICES = {"judgeScope":("off","critical","all"),"leadMode":("separate","reuse"),"reflection":("always","auto"),"estimate":tuple(str(n) for n in range(1,50)),"scope":("lean","normal","full"),"width":("tight","standard","wide"),
           "effort":("medium","high","xhigh"),"extra":("mistral",),
           "source":("source-only",),"critical":("critical-path",),
           "roles":("off","finder","judge","both")}
TARGET = {"head":"--expect-head","base":"--base","output":"--output-root","guarantees":"--guarantees"}

def digest(data):
    return hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()[:16]

def location(root,kind):
    folder=os.environ.get("XDG_"+kind.upper()+"_HOME") or Path.home()/(".config" if kind=="config" else ".local/state")
    return Path(folder)/"agent-workspace"/"reviews"/digest(str(root.resolve()))

def defaults(root):
    f=location(root,"config")/"defaults.json"
    return json.loads(f.read_text()) if f.exists() else {}

def write(path,body):
    path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    with tempfile.NamedTemporaryFile(mode="w",dir=path.parent,delete=False) as f:
        json.dump(body,f,indent=2)
        f.write("\n")
    os.replace(f.name,path)

def current_skills(root):
    return (runner_scripts(root)/"change_flow.py").is_file()

def settings_file(root):
    if current_skills(root) and (root/"models.json").is_file():return root/"models.json"
    return root/("review.json" if (root/"review.json").is_file() else "models.json")

def runner_scripts(root):
    # A managed install can pin the review runner independently of the shared checkout.
    local=Path(__file__).resolve().parent/"review-runtime/scripts"
    if (root/"skills/scripts/change_flow.py").is_file():return root/"skills/scripts"
    staged=local.parent/"changes/scripts"
    if (staged/"change_flow.py").is_file():return staged
    return local if local.is_dir() else root/"skills/scripts"

def supports_prefill(root):
    path=runner_scripts(root)/"review-start.sh"
    return path.is_file() and "prefill) PREFILL=1" in path.read_text()

def catalog(root):
    scripts=runner_scripts(root)
    sys.path.insert(0,str(scripts))
    sys.dont_write_bytecode=True
    import models,review_profile
    data=getattr(models,"launch_models",models.load)(settings_file(root))
    if hasattr(models,"selectable_profiles"):
        return data,models.selectable_profiles(data,review=True),scripts/"workflows/review-pipeline.json",review_profile
    adapters=models.review_adapters(data.get("review_harnesses",{}))
    choices={}
    for name in data["profiles"]:
        p=models.profile(data,name)
        if p.get("ask") or not p.get("available",True):continue
        if p["harness"] not in (*models.REVIEW_HARNESSES,*adapters):continue
        choices[name]={k:p.get(k) for k in ("model","effort","harness","variants")}
        choices[name]["lead"]=p["harness"] in (*getattr(models,"REVIEW_LEADS",("claude","codex")),*adapters)
    return data,choices,scripts/"workflows/review-pipeline.json",review_profile

def supported_roles(resolver):
    if not hasattr(resolver,"STAGE_PARENTS"):return STAGES
    # The old third finder maps to the first member of the current panel.
    return (*resolver.STAGE_PARENTS,*resolver.OPTIONAL_STAGES,"review_third_finder")

def check_target(root,key,val):
    if key in ("head","base"):
        if not re.fullmatch("[0-9a-f]{40}" if key=="head" else "[0-9a-f]{7,40}",val):
            raise ValueError("Expected a 40-character head SHA" if key=="head" else "Use 7–40 hex digits for the base")
        return val
    path=(root/Path(val).expanduser()).resolve()
    if not re.fullmatch(r"/[A-Za-z0-9._+/-]+",str(path)):
        raise ValueError("Use a path without spaces or shell punctuation")
    if key=="output":
        if not path.is_dir() or path.is_relative_to("/tmp"):raise ValueError("Choose an existing output directory outside /tmp")
    else:
        if not path.is_file():raise ValueError("Choose an existing guarantees JSON file")
        rows=json.loads(path.read_text())
        if isinstance(rows,dict):rows=rows.get("guarantees")
        if not isinstance(rows,list):raise ValueError("Expected a JSON array of guarantees")
    return str(path)

def add_progress(folder):
    pipeline=folder/"workflows/review-pipeline.js"
    runner=folder/"workflows/run-local.mjs"
    source=pipeline.read_text()
    marker="withRunsOn({ label, phase: 'Verify', schema: VERDICTS,"
    script=runner.read_text()
    call="res = await cli.call({ model, variant, label, body, opts, run: (args, input) => run(h, args, input, label), stopped: () => !!dead[h] })"
    edits=[
        (call, "res = await progressCall(body => "+call.split("await ")[1]+", body, A.scratch, opts, say)\n    usageResult(label, h, res.usage, say)"),
        ("function run(h, args, input, label) {",
         "function run(h, args, input, label) {\n  const stream = usageStream(h, args, label, say)"),
        ("...args], ROOT, env, input, label)", "...args], ROOT, env, input, label, stream)"),
        ("input, label = 'shell step') {", "input, label = 'shell step', stream) {"),
        ("p.stdout.on('data', d => { out += d })",
         "if (stream) p.stdout.setEncoding('utf8').on('data', d => { out = stream(d) }).on('end', () => { out = stream('\\n') })\n"
         "    else p.stdout.on('data', d => { out += d })"),
        ("return hit.answer", "progressResult(opts, hit.answer, say)\n    return hit.answer"),
        ("saveFinderRecord(label, opts.record, answer)", "progressResult(opts, answer, say)\n  saveFinderRecord(label, opts.record, answer)"),
        ("import fs from 'node:fs'", "import fs from 'node:fs'\nimport {progressCall, progressResult, usageStream, usageResult} from './judge-progress.mjs'"),
    ]
    if source.count(marker)!=1 or any(script.count(key)!=1 for key,_ in edits):
        raise ValueError("Runner changed. Update the judge progress adapter before launching.")
    for key,value in edits:script=script.replace(key,value)
    pipeline.write_text(source.replace(marker,marker+" judgeBatch: SOURCE_ONLY ? null : {name,cs},"))
    runner.write_text(script)
    shutil.copy2(Path(__file__).with_name("judge-progress.mjs"),folder/"workflows/judge-progress.mjs")

def lead_progress(folder,source):
    # Retain the original runtime's prompt, sandbox and CLI resolution.
    file=source/"review-orchestrator.sh"
    if not file.is_file():return ()
    text=file.read_text()
    here='HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd -P)'
    output='--output-format json "${effort[@]}" --add-dir "${dirs[@]}")'
    if text.count(here)!=1 or text.count(output)!=1:return ()
    text=text.replace(here,here.replace("HERE=","LOCAL_RUNNER=")+"\nHERE="+shlex.quote(str(file.resolve().parent)))
    pipe='--output-format stream-json --verbose "${effort[@]}" --add-dir "${dirs[@]}" | node "$LOCAL_RUNNER/workflows/judge-progress.mjs" "$PHASE" "$ROUND" "$MODEL")'
    target=folder/file.name
    target.write_text(text.replace(output,pipe))
    target.chmod(0o700)
    return (file.name,)

OWN_REFUSAL="the user's own pull request takes the loop of skills/review/own-pr.md"

def own_projection(script):
    """Build a planner with no worker or drafting path for the author's PR."""
    guard='[ "$AUTHOR" != "$(gh api user --jq .login)" ] || { echo "review-start: '+OWN_REFUSAL+'" >&2; exit 2; }'
    setup='${PLAN:+--plan-only} --scope "$SCOPE" --preset "$PRESET" --own-pr no'
    end='  [ -z "$PLAN" ] || exit 0'
    if any(script.count(k)!=1 for k in (guard,setup,end,"printf ':: prefill %s")) or not (
            script.index(guard)<script.index(setup)<script.index("printf ':: prefill %s")<script.index(end)):
        raise ValueError("Runner changed. Check the own-PR planner.")
    check='[ "$PREFILL" = 1 ] && [ -n "$AUTHOR" ] && [ "$AUTHOR" = "$(gh api user --jq .login)" ] || { echo "review-start: expected planning for your own PR" >&2; exit 2; }'
    return (script.split(end)[0].replace(guard,check)
            .replace(setup,'--plan-only --scope "$SCOPE" --preset "$PRESET" --own-pr yes')
            +'  exit 0\nfi\nexit 2\n')


def local_runner(root,folder,third,custom=False,own_plan=False):
    """Build the optional runner only in an isolated profile, never in the checkout."""
    source=runner_scripts(root)
    copied=("review_profile.py","review-plan.py","review-setup.sh","review-start.sh",
            "workflows/review-pipeline.js","workflows/run-local.mjs")
    (folder/"workflows").mkdir(parents=True)
    lead=lead_progress(folder,source)
    for directory in ("","workflows"):
        for path in (source/directory).iterdir():
            rel=path.relative_to(source)
            if str(rel) in ("workflows","__pycache__","workflows/__pycache__"):continue
            if str(rel) in lead:continue
            if str(rel) in copied:shutil.copy2(path,folder/rel)
            else:(folder/rel).symlink_to(path)
    if third:
        patch=Path(__file__).with_name("third-finder-v2.patch" if supports_prefill(root) else "third-finder.patch")
        result=subprocess.run(["patch","--batch","--forward","--fuzz=0","-p1","-i",str(patch)],
                              cwd=folder,capture_output=True)
        if result.returncode:raise ValueError("Runner changed. Update the third finder extension or turn it off.")
    if custom and supports_prefill(root):
        # The sandbox mounts the workspace, not a directory of dangling
        # symlinks. Only the host profile resolver needs this run's settings.
        start=folder/"review-start.sh"
        script=start.read_text()
        marker='selected=$(python3 "$HERE/review_profile.py" "$CONFIG"'
        if script.count(marker)!=1:raise ValueError("Runner changed. Check the review profile reader.")
        local='CONFIG=$HERE/../'+settings_file(root).name+'\n'
        start.write_text(script.replace(marker,local+marker))
    if own_plan:
        start=folder/"review-start.sh"
        start.write_text(own_projection(start.read_text()))
    add_progress(folder)
    copied+=lead+("workflows/judge-progress.mjs",)
    spec=importlib.util.spec_from_file_location("local_profile",folder/"review_profile.py")
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module,digest([str(source),*((folder/key).read_text() for key in copied)])

def prepare(root,o,batch=False,launch=False,save=False,own_plan=False):
    data,models,pipeline,resolver=catalog(root)
    if not isinstance(o,dict) or set(o)-set(CHOICES)-set(TARGET)-{"profile","stages","model","harness","finders","finderEfforts"}:
        raise ValueError("Unknown review option")
    if set(TARGET)&set(o) and (batch or save):raise ValueError("Paths and commit pins need a single PR")
    for key,valid in CHOICES.items():
        if key in o and o[key] not in valid:raise ValueError("Invalid "+key)
    profile=o.get("profile","")
    profiles=data.setdefault("review_profiles",{})
    if profile and (not resolver.NAME.fullmatch(profile) or profile not in profiles):raise ValueError("Unknown review profile")
    stages=o.get("stages",{})
    if not isinstance(stages,dict) or set(stages)-set(supported_roles(resolver)):raise ValueError("Unknown stage")
    native=current_skills(root)
    if not native and ("finderEfforts" in o or "finders" in o or "judgeScope" in o or "review_second_judge" in stages):
        raise ValueError("Update Skills before using independent review roles")
    adaptive=supports_prefill(root) and not o.get("source") and not (o.get("model") or o.get("harness"))
    if not adaptive and ("leadMode" in o or "reflection" in o):raise ValueError("Choose a standard review with a compatible runner")
    custom=bool("finderEfforts" in o or "finders" in o or o.get("judgeScope") or stages or o.get("roles") or o.get("leadMode") or o.get("reflection"))
    if (custom or profile) and ("model" in o or "harness" in o):
        raise ValueError("Model and harness flags require the workspace profile without stage overrides")
    overlay=dict(profiles.get(profile,{}))
    tasks=data.get("tasks",{})
    for role in supported_roles(resolver):
        if role not in stages:continue
        edit=stages[role]
        if not isinstance(edit,dict) or not edit or set(edit)-{"key","effort"}:raise ValueError("Invalid stage choice")
        key=edit.get("key")
        if key not in models or (role in getattr(resolver,"LEAD_STAGES",LEADS) and not models[key]["lead"]):raise ValueError("Choose an available model for "+role)
        assignment={"try":[key]}
        if "effort" in edit:
            allowed=models[key].get("levels",models[key]["variants"] or ["low","medium","high","xhigh","max"])
            if (not native and role in ("review_cross_family","review_third_finder")) or edit["effort"] not in allowed:
                raise ValueError("Unsupported effort for "+role)
            if models[key]["effort"]:
                # A profile-level effort wins over task settings. Give only this
                # role a private copy so an override never changes its siblings.
                override="local-"+digest([role,key,edit["effort"]])
                data["profiles"][override]={**data["profiles"][key],"effort":edit["effort"]}
                assignment["try"]=[override]
            assignment["effort"]=edit["effort"]
        if role=="review_cross_family":
            inherited=overlay.get(role,tasks.get(role,{}) if settings_file(root).name=="review.json" else {})
            if inherited.get("roles"):assignment["roles"]=inherited["roles"]
        overlay[role]=assignment
    if "roles" in o:
        role="review_cross_family"
        assignment=dict(overlay.get(role,tasks.get(role,{})))
        if not assignment.get("try") and o["roles"]!="off":raise ValueError("Choose a second model")
        assignment.pop("roles",None)
        if o["roles"]!="off":assignment["roles"]=["finder","judge"] if o["roles"]=="both" else [o["roles"]]
        if assignment.get("try"):overlay[role]=assignment
    third="review_third_finder" in stages
    if native:
        # The stock runner accepts a finder panel and an independent judge.
        panel=o.get("finders")
        if third:
            panel=[stages["review_third_finder"]["key"]]
            overlay.pop("review_third_finder")
            third=False
        twin=overlay.get("review_cross_family",{})
        if "finder" not in twin.get("roles",[]) and not o.get("extra"):
            panel=[]
        if panel is not None:
            if not isinstance(panel,list) or any(not isinstance(k,str) or k not in models for k in panel):
                raise ValueError("Choose available extra finders")
            efforts=o.get("finderEfforts",{})
            if not isinstance(efforts,dict):raise ValueError("Invalid finder efforts")
            primary=overlay.get("review_finder",tasks.get("review_finder",{}))
            passes=[next((data["profiles"][k]["model"] for k in spec.get("try",[]) if k in data["profiles"]),None)
                    for spec in (primary,twin)] if "finder" in twin.get("roles",[]) else []
            passes.extend(models[k]["model"] for k in panel)
            if len(passes)!=len(set(passes)):raise ValueError("Choose a different model for each finder")
            resolved=[]
            for k in panel:
                if k not in efforts:
                    resolved.append(k)
                    continue
                allowed=models[k].get("levels",models[k]["variants"] or ["low","medium","high","xhigh","max"])
                if efforts[k] not in allowed:raise ValueError("Unsupported finder effort")
                override="local-"+digest(["extra",k,efforts[k]])
                data["profiles"][override]={**data["profiles"][k],"effort":efforts[k]}
                resolved.append(override)
            overlay["review_extra_finders"]={"panel":resolved}
        judge=overlay.get("review_second_judge",tasks.get("review_second_judge"))
        if "judgeScope" in o or judge:
            if "judge" in twin.get("roles",[]):
                overlay["review_cross_family"]={**twin,"roles":["finder"]} if "finder" in twin["roles"] else {"try":twin["try"]}
            if o.get("judgeScope")=="off":
                overlay.pop("review_second_judge",None)
                tasks=dict(tasks)
                tasks.pop("review_second_judge",None)
            elif judge:
                overlay["review_second_judge"]={**judge,"scope":o.get("judgeScope",judge.get("scope","critical"))}
                primary=overlay.get("review_verifier",tasks.get("review_verifier",{}))
                def model(spec):
                    return next((data["profiles"][k]["model"] for k in spec.get("try",[]) if k in data["profiles"]),None)
                if model(judge)==model(primary):raise ValueError("Choose a different model for the second judge")
            else:raise ValueError("Choose a second judge")
    if third and o.get("extra"):
        overlay.setdefault("review_cross_family",dict(tasks.get("review_cross_family",{})))["roles"]=["finder","judge"]
    if adaptive:
        # Older Opus presets set High on every task. Treat it as a baseline
        # only in automatic mode, without editing the workspace's assignments.
        policy=dict(overlay.get("defaults",{}))
        if "adaptive" not in policy and "adaptive" not in data.get("review_defaults",{}):
            policy["adaptive"]=[]
            for k in ("finder","verifier","reflector"):
                role="review_"+k
                task=overlay.get(role,tasks.get(role,{}))
                selected=next((models[name] for name in task.get("try",[]) if name in models),{})
                if not stages.get(role,{}).get("effort") and (selected.get("effort") or task.get("effort")) in (None,"high"):
                    policy["adaptive"].append(k)
        else:
            policy["adaptive"]=[k for k in policy.get("adaptive",data.get("review_defaults",{}).get("adaptive",[]))
                                if not stages.get("review_"+k,{}).get("effort")]
        if "leadMode" in o:policy["reuse_lead"]=o["leadMode"]=="reuse"
        if "reflection" in o:policy["always_reflect"]=o["reflection"]=="always"
        overlay["defaults"]=policy
        custom=True
    if custom:
        if not overlay.get("orchestrator") and not tasks.get("orchestrator"):
            raise ValueError("Choose a lead model for custom stages")
        profile="local-"+digest([data,overlay,o.get("effort")])
        profiles[profile]=overlay
        data["tasks"]={**tasks,"orchestrator":overlay.get("orchestrator",tasks.get("orchestrator"))}
    if "source" in o and (not profile or o.get("scope") not in ("lean","normal")):
        raise ValueError("Source only needs a profile and Lean or Normal scope")
    if "output" in o and not o.get("source"):raise ValueError("Output directory is only for Source only")
    args=[]
    view=None
    instrument=launch and not o.get("source")
    if native and profile and not overlay.get("orchestrator") and not tasks.get("orchestrator"):
        raise ValueError("Choose a lead model")
    if profile or instrument:
        with tempfile.TemporaryDirectory() as tmp:
            if third or instrument:
                folder=Path(tmp)/"runner"
                resolver,revision=local_runner(root,folder,third,custom,own_plan)
            if third:
                original=profiles.pop(profile)
                profile+="-"+revision
                profiles[profile]=original
            if profile:args+=["--profile",profile]
            file=settings_file(root)
            if custom or native:
                file=Path(tmp)/file.name
                write(file,data)
            if profile:resolver.resolve(SimpleNamespace(models=file,pipeline=pipeline,name=profile,head="",effort=o.get("effort"),harness=None))
            if (third or instrument) and launch:
                view=location(root,"state")/("progress-"+digest([profile,revision,data]))
                view.mkdir(parents=True,exist_ok=True,mode=0o700)
                with tempfile.TemporaryDirectory(dir=view) as prepared:
                    ready=Path(prepared)/"runner"
                    shutil.copytree(folder,ready,symlinks=True)
                    if not (view/"runner").exists():
                        try:ready.rename(view/"runner")
                        except OSError:
                            if not (view/"runner").is_dir():raise
                    for path in folder.rglob("*"):
                        target=view/"runner"/path.relative_to(folder)
                        if path.is_symlink():
                            if not target.is_symlink() or target.readlink()!=path.readlink():raise ValueError("Runner link changed")
                        elif path.is_file() and (target.is_symlink() or target.read_bytes()!=path.read_bytes()):
                            raise ValueError("Runner file changed")
        if (custom or instrument) and launch:
            # Keep the path used by launch.json and the runner's scratch records valid on resume.
            view=view or location(root,"state")/profile
            view.mkdir(parents=True,exist_ok=True,mode=0o700)
            for item in ("projects",".worktrees","scripts","skills","workspace.json","AGENTS.md","CLAUDE.md","workspace.md","opencode.json"):
                if not (root/item).exists():continue
                try:(view/item).symlink_to(root/item)
                except FileExistsError:
                    if not (view/item).is_symlink() or (view/item).resolve()!=(root/item).resolve():raise ValueError("Workspace link changed")
            write(view/settings_file(root).name,data)
    if "model" in o:
        chosen=models.get(o["model"])
        if not chosen or chosen["harness"]!="claude":raise ValueError("Legacy orchestration uses Claude")
        args+=["--model",chosen["model"]]
    if "harness" in o:
        if o["harness"] not in resolver.HARNESSES:raise ValueError("Invalid fallback harness")
        args+=["--harness",o["harness"]]
    for key,flag in TARGET.items():
        if key in o:args+=[flag,check_target(root,key,o[key])]
    args.extend(o[k] for k in ("scope","width","effort","extra","source","critical") if k in o)
    return args,view

def saved_profiles(root):
    folder=location(root,"config")/"profiles"
    result={}
    for path in sorted(folder.glob("*.json")):
        record=json.loads(path.read_text())
        result[record["name"]]=record["options"]
    return result

def save_profile(root,name,options):
    if not isinstance(name,str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}",name) or name!=name.strip():
        raise ValueError("Use 1–40 letters, numbers, spaces, dots, dashes or underscores. Start with a letter or number.")
    data,models,_,_=catalog(root)
    if name.lower() in {"workspace",*(k.lower() for k in data.get("review_profiles",{}))}:
        raise ValueError("That name belongs to a workspace profile")
    prepare(root,options,save=True)
    overlay=data.get("review_profiles",{}).get(options.get("profile"),{})
    lead=overlay.get("orchestrator",data.get("tasks",{}).get("orchestrator",{}))
    if not (options.get("model") or options.get("stages",{}).get("orchestrator")
            or any(k in models and models[k]["lead"] for k in lead.get("try",[]))):
        raise ValueError("Choose a lead model before saving a profile")
    folder=location(root,"config")/"profiles"
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    # Publish the complete file once, even when two editors save the same name.
    with tempfile.NamedTemporaryFile(mode="w",dir=folder) as f:
        json.dump({"name":name,"options":options,"catalog":digest(data)},f,indent=2)
        f.flush()
        try:os.link(f.name,folder/(digest(name.lower())+".json"))
        except FileExistsError:raise ValueError("A profile with this name already exists") from None
    return {"name":name,"options":options}

def handle(root,command,raw="{}"):
    if command=="save-profile":
        record=json.loads(raw)
        return save_profile(root,record["name"],record["options"])
    if command=="profile":
        options=saved_profiles(root).get(raw)
        if options is None:raise ValueError("Unknown saved profile")
        prepare(root,options,save=True)
        return options
    if command=="config":
        data,models,pipeline,resolver=catalog(root)
        cfg=json.loads(pipeline.read_text())
        cfg=resolver.models.review_workspace(cfg,root)
        plans={}
        for name,overlay in {"":{},**data.get("review_profiles",{})}.items():
            plan={}
            for role,spec in (data["tasks"]|overlay).items():
                if role not in supported_roles(resolver):continue
                key=next((k for k in spec["try"] if k in models),None)
                plan[role]={"key":key,"effort":spec.get("effort"),"roles":(spec if settings_file(root).name=="review.json" else overlay.get(role,{})).get("roles",[])}
            if current_skills(root):
                plan["finders"]=[k for k in overlay.get("review_extra_finders",data["tasks"].get("review_extra_finders",{})).get("panel",[]) if k in models]
                if "review_second_judge" in plan:
                    plan["review_second_judge"]["scope"]=(data["tasks"]|overlay)["review_second_judge"].get("scope","critical")
            plans[name]=plan
        alias=None
        try:
            value=json.loads((Path.home()/".claude/settings.json").read_bytes()).get("model")
            if isinstance(value,str) and re.fullmatch(r"[\w.\[\]-]{1,50}",value):alias=value
        except (ValueError,OSError):pass
        changed=[]
        for saved in (location(root,"config")/"profiles").glob("*.json"):
            record=json.loads(saved.read_text())
            if record.get("catalog")!=digest(data):changed.append(record["name"])
        return {"stageParents":getattr(resolver,"STAGE_PARENTS",None),"leadStages":getattr(resolver,"LEAD_STAGES",LEADS),
                "native":current_skills(root),"changed":changed,"prefill":supports_prefill(root),"session":alias,"plans":plans,"models":models,"defaults":defaults(root),"harnesses":resolver.HARNESSES,
                "savedProfiles":saved_profiles(root),
                "efforts":{"review_"+k:v.get("effort") for k,v in cfg.items() if isinstance(v,dict)},
                "lines":cfg["finder"]["bundle_lines"],"slots":cfg.get("slots"),"bundles":{name:cfg["presets"][p]["finder"]["bundle_scale"]
                           for name,p in (("tight","heavy"),("standard","standard"),("wide","light"))},
                "angles":cfg["finder"]["scopes"],"criticalEffort":cfg["verifier"].get("effort_critical")}
    o=json.loads(raw)
    args,_=prepare(root,o,save=command=="save-defaults")
    if command=="save-defaults":write(location(root,"config")/"defaults.json",o)
    return {"args":args}


def jobs(root):
    """A lock distinguishes a running job from one interrupted by a restart."""
    rows=[]
    for path in (location(root,"state")/"jobs").glob("*/job.json"):
        try:
            with (path.parent/"lock").open("a") as lock:
                active=False
                try:fcntl.flock(lock,fcntl.LOCK_SH|fcntl.LOCK_NB)
                except BlockingIOError:active=True
                row=json.loads(path.read_text())
                if not active and row["state"] in ("planning","starting","running"):
                    row.update(state="failed",message="Interrupted. Retry with the saved settings.")
                if row.get("message")==OWN_REFUSAL:
                    row.update(own=True,reason="own",message="No chat started. Your PR uses the fix workflow.")
                if row["state"]=="handed_off" or active and row.get("own") and row["state"] in ("ready","failed"):continue
                rows.append(row)
        except (OSError,ValueError,KeyError):continue
    return rows


def sidebar_jobs(rows,pending):
    labels={"planning":"Planning","starting":"Starting","ready":"Ready to start","failed":"Failed","decision":"Needs decision"}
    for job in pending:
        if job["state"] not in labels:continue
        name=job["target"]
        if job["state"]=="failed" and any(r.get("path") and not r.get("worktree") and
                r["name"].lower()==name.lower() and r["time"]>job["updated"]/1000 for r in rows):continue
        current=next((r for r in rows if not r.get("worktree") and r["name"].lower()==name.lower()
                      and (r.get("active") or abs(r["time"]-job["updated"]/1000)<5)),None)
        if current and current.get("path") and current["active"]:continue
        if current is None:
            current={"name":name}
            rows.append(current)
        current.update(time=job["updated"]/1000,active=job["state"] in ("planning","starting"),
                       stage="Start fixes" if job.get("reason")=="own" else labels[job["state"]],job=job)


def run_job(path,job,command,root):
    def save(state,**extra):
        job.update(state=state,updated=int(time.time()*1000),**extra)
        write(path,job)
    try:
        # The runner owns sandboxing, design and spend checks. It ends at a private draft.
        with (path.parent/"runner.log").open("w") as log, subprocess.Popen(
                command,cwd=root,env=dict(os.environ,WORKSPACE_ROOT=str(root)),
                stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors="replace") as process:
            last=""
            for line in process.stdout:
                log.write(line)
                if line.startswith((":: prefill ",":: decision ")):
                    plan=json.loads(line.split(" ",2)[2])
                    if re.fullmatch("[a-f0-9]{40}",plan.get("head","")):
                        job["plan"]=plan
                if line.startswith(":: held "):
                    job["held"]=True
                if line.startswith(":: workers "):
                    save("running",round=line.strip().split(" ",2)[2])
                if line.startswith("review-start: "):last=line.strip()[14:][:300]
            rc=process.wait()
        if job.get("held"):save("decision",reason="held",message="Review held. Inspect the private report.")
        elif rc==0 and job["mode"]=="prefill" and "plan" in job:save("ready")
        elif rc==0 and job["mode"]=="review":save("finished")
        elif rc in (4,5):save("decision",message=last,reason="design" if rc==5 else "budget")
        else:save("failed",message=last or "No result. Check the local runner log.",stale=last.startswith("expected "),log=str(log.name))
    except (OSError,ValueError,TypeError) as error:
        save("failed",message=str(error)[:300])


def pull_info(target):
    repo,num=target.split("#")
    owner,name=repo.split("/")
    query="query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){viewerDidAuthor headRefOid}}}"
    try:
        result=subprocess.run(["gh","api","graphql","-f","query="+query,"-f","owner="+owner,"-f","name="+name,"-F","n="+num],
                              capture_output=True,text=True,timeout=15,check=True)
        pr=json.loads(result.stdout)["data"]["repository"]["pullRequest"]
        if type(pr["viewerDidAuthor"]) is bool and re.fullmatch("[0-9a-f]{40}",pr["headRefOid"]):
            return pr["viewerDidAuthor"],pr["headRefOid"]
    except (OSError,subprocess.SubprocessError,ValueError,KeyError,TypeError):pass
    raise ValueError("Couldn’t verify the PR author and revision. Check the PR link and GitHub access.")


def lock_job(root,target):
    folder=location(root,"state")/"jobs"/digest(target.lower())
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    lock=(folder/"lock").open("a")
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        lock.close()
        raise ValueError("Already running. Open Reviews to track it.") from None
    return lock


def enqueue(root,mode,target,raw):
    # Accept only a single PR and typed options. No command, approval flag or
    # executable path can be supplied by a client.
    if mode not in ("prefill","review","loop") or not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*",target):
        raise ValueError("Enter one PR link or owner/repository#number")
    opts=json.loads(raw)
    if not isinstance(opts,dict) or not supports_prefill(root) or opts.get("source"):raise ValueError("This runner cannot prefill a standard review")
    with lock_job(root,target) as lock:
        path=Path(lock.name).with_name("job.json")
        own,head=pull_info(target)
        native=current_skills(root)
        if mode=="loop" and not own:raise ValueError("Review loop requires your own PR")
        if own and mode=="review" and not native:
            raise ValueError("Update Skills for read-only review or use Review loop for edits")
        if mode=="loop":
            prepare(root,opts)
            if opts.get("head",head)!=head:
                raise ValueError("This PR changed. Prefill the latest revision before starting fixes.")
            return {"route":"fix","head":head}
        args,view=prepare(root,opts,launch=True,own_plan=own and not native)
        command=[str(view/"runner/review-start.sh"),"--ceiling",opts.get("estimate","50")]
        if native:
            command.append("--read-only")
            if not opts.get("head"):command.extend(["--expect-head",head])
        command.extend(args)
        if mode=="prefill":command.append("prefill")
        command.append(target)
        job=dict(target=target,options=opts,mode=mode,own=own,state="planning" if mode=="prefill" else "starting",
                 updated=int(time.time()*1000))
        write(path,job)
        if os.fork()==0:
            try:
                os.setsid()
                with open(os.devnull,"r+") as sink:
                    for fd in (0,1,2):os.dup2(sink.fileno(),fd)
                run_job(path,job,command,root)
            finally:os._exit(0)
    return job
