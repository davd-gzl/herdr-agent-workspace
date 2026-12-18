"""Shared review launcher options. User-selected profiles live outside the checkout."""
from pathlib import Path
from types import SimpleNamespace
import hashlib
import json
import os
import re
import sys
import tempfile
import importlib.util
import shutil
import subprocess

LEADS = ("orchestrator","review_planner","review_drafter")
STAGES = LEADS + ("review_finder","review_content_finder","review_reflector","review_verifier","review_cross_family","review_third_finder")
CHOICES = {"estimate":tuple(str(n) for n in range(1,50)),"scope":("lean","normal","full"),"width":("tight","standard","wide"),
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

def catalog(root):
    scripts=root/"skills/scripts"
    sys.path.insert(0,str(scripts))
    sys.dont_write_bytecode=True
    import models,review_profile
    data=models.load(root/"models.json")
    adapters=models.review_adapters(data.get("review_harnesses",{}))
    choices={}
    for name in data["profiles"]:
        p=models.profile(data,name)
        if p.get("ask") or not p.get("available",True):continue
        if p["harness"] not in (*models.REVIEW_HARNESSES,*adapters):continue
        choices[name]={k:p.get(k) for k in ("model","effort","harness","variants")}
        choices[name]["lead"]=p["harness"] in ("claude","codex",*adapters)
    return data,choices,scripts/"workflows/review-pipeline.json",review_profile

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
        (call, "res = await progressCall(body => "+call.split("await ")[1]+", body, A.scratch, opts, say)"),
        ("return hit.answer", "progressResult(opts, hit.answer, say)\n    return hit.answer"),
        ("saveFinderRecord(label, opts.record, answer)", "progressResult(opts, answer, say)\n  saveFinderRecord(label, opts.record, answer)"),
        ("import fs from 'node:fs'", "import fs from 'node:fs'\nimport {progressCall, progressResult} from './judge-progress.mjs'"),
    ]
    if source.count(marker)!=1 or any(script.count(key)!=1 for key,_ in edits):
        raise ValueError("Runner changed. Update the judge progress adapter before launching.")
    for key,value in edits:script=script.replace(key,value)
    pipeline.write_text(source.replace(marker,marker+" judgeBatch: SOURCE_ONLY ? null : {name,cs},"))
    runner.write_text(script)
    shutil.copy2(Path(__file__).with_name("judge-progress.mjs"),folder/"workflows/judge-progress.mjs")

def local_runner(root,folder,third):
    """Build the optional runner only in an isolated profile, never in the checkout."""
    source=root/"skills/scripts"
    copied=("review_profile.py","review-plan.py","review-setup.sh","review-start.sh",
            "workflows/review-pipeline.js","workflows/run-local.mjs")
    (folder/"workflows").mkdir(parents=True)
    for directory in ("","workflows"):
        for path in (source/directory).iterdir():
            rel=path.relative_to(source)
            if str(rel) in ("workflows","__pycache__","workflows/__pycache__"):continue
            if str(rel) in copied:shutil.copy2(path,folder/rel)
            else:(folder/rel).symlink_to(path)
    if third:
        patch=Path(__file__).with_name("third-finder.patch")
        result=subprocess.run(["patch","--batch","--forward","--fuzz=0","-p1","-i",str(patch)],
                              cwd=folder,capture_output=True)
        if result.returncode:raise ValueError("Runner changed. Update the third finder extension or turn it off.")
    add_progress(folder)
    copied+=("workflows/judge-progress.mjs",)
    spec=importlib.util.spec_from_file_location("local_profile",folder/"review_profile.py")
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module,digest([(folder/key).read_text() for key in copied])

def prepare(root,o,batch=False,launch=False,save=False):
    data,models,pipeline,resolver=catalog(root)
    if not isinstance(o,dict) or set(o)-set(CHOICES)-set(TARGET)-{"profile","stages","model","harness"}:
        raise ValueError("Unknown review option")
    if set(TARGET)&set(o) and (batch or save):raise ValueError("Paths and commit pins need a single PR")
    for key,valid in CHOICES.items():
        if key in o and o[key] not in valid:raise ValueError("Invalid "+key)
    profile=o.get("profile","")
    profiles=data.setdefault("review_profiles",{})
    if profile and (not resolver.NAME.fullmatch(profile) or profile not in profiles):raise ValueError("Unknown review profile")
    stages=o.get("stages",{})
    if not isinstance(stages,dict) or set(stages)-set(STAGES):raise ValueError("Unknown stage")
    custom=bool(stages or o.get("roles"))
    if (custom or profile) and ("model" in o or "harness" in o):
        raise ValueError("Model and harness flags require the workspace profile without stage overrides")
    overlay=dict(profiles.get(profile,{}))
    tasks=data.get("tasks",{})
    for role in STAGES:
        if role not in stages:continue
        edit=stages[role]
        if not isinstance(edit,dict) or not edit or set(edit)-{"key","effort"}:raise ValueError("Invalid stage choice")
        key=edit.get("key")
        if key not in models or (role in LEADS and not models[key]["lead"]):raise ValueError("Choose an available model for "+role)
        assignment={"try":[key]}
        if "effort" in edit:
            allowed=models[key]["variants"] or ["low","medium","high","xhigh","max"]
            if role in ("review_cross_family","review_third_finder") or models[key]["effort"] or edit["effort"] not in allowed:
                raise ValueError("Unsupported effort for "+role)
            assignment["effort"]=edit["effort"]
        if role=="review_cross_family" and overlay.get(role,{}).get("roles"):assignment["roles"]=overlay[role]["roles"]
        overlay[role]=assignment
    if "roles" in o:
        role="review_cross_family"
        assignment=dict(overlay.get(role,tasks.get(role,{})))
        if not assignment.get("try"):raise ValueError("Choose a second model")
        assignment.pop("roles",None)
        if o["roles"]!="off":assignment["roles"]=["finder","judge"] if o["roles"]=="both" else [o["roles"]]
        overlay[role]=assignment
    third="review_third_finder" in stages
    if third and o.get("extra"):
        overlay.setdefault("review_cross_family",dict(tasks.get("review_cross_family",{})))["roles"]=["finder","judge"]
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
    if profile or instrument:
        with tempfile.TemporaryDirectory() as tmp:
            if third or instrument:
                folder=Path(tmp)/"runner"
                resolver,revision=local_runner(root,folder,third)
            if third:
                original=profiles.pop(profile)
                profile+="-"+revision
                profiles[profile]=original
            if profile:args+=["--profile",profile]
            file=root/"models.json"
            if custom:
                file=Path(tmp)/"models.json"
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
            write(view/"models.json",data)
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

def handle(root,command,raw="{}"):
    if command=="config":
        data,models,pipeline,resolver=catalog(root)
        cfg=json.loads(pipeline.read_text())
        cfg=resolver.models.review_workspace(cfg,root)
        plans={}
        for name,overlay in {"":{},**data.get("review_profiles",{})}.items():
            plan={}
            for role,spec in (data["tasks"]|overlay).items():
                if role not in STAGES:continue
                key=next((k for k in spec["try"] if k in models),None)
                plan[role]={"key":key,"effort":spec.get("effort"),"roles":overlay.get(role,{}).get("roles",[])}
            plans[name]=plan
        alias=None
        try:
            value=json.loads((Path.home()/".claude/settings.json").read_bytes()).get("model")
            if isinstance(value,str) and re.fullmatch(r"[\w.\[\]-]{1,50}",value):alias=value
        except (ValueError,OSError):pass
        return {"session":alias,"plans":plans,"models":models,"defaults":defaults(root),"harnesses":resolver.HARNESSES,
                "efforts":{"review_"+k:v.get("effort") for k,v in cfg.items() if isinstance(v,dict)},
                "lines":cfg["finder"]["bundle_lines"],"slots":cfg.get("slots"),"bundles":{name:cfg["presets"][p]["finder"]["bundle_scale"]
                           for name,p in (("tight","heavy"),("standard","standard"),("wide","light"))},
                "angles":cfg["finder"]["scopes"],"criticalEffort":cfg["verifier"].get("effort_critical")}
    o=json.loads(raw)
    args,_=prepare(root,o,save=command=="save-defaults")
    if command=="save-defaults":write(location(root,"config")/"defaults.json",o)
    return {"args":args}
