#!/usr/bin/python3 -I
"""Start a local sandbox or query the broker’s pending decisions."""
import json
import os
from pathlib import Path
import re
import signal
import tempfile
import subprocess
import sys


here = Path(__file__).resolve().parent
sys.path.insert(0,str(here))
from approvals import api
from launch import launch, Hangup, on_hangup, outlive, history
import uuid
home=Path.home()
root=Path(os.environ.get("WS_ROOT",home/"Projects/agent-workspace"))
tools=home/".local/bin"

from review_options import prepare, defaults, lock_job, write
import fix_mode

def start(address,agent,*prompt):
    if agent=="claude" and len(prompt) in (2,3) and prompt[0]=="fix" and fix_mode.TARGET.fullmatch(prompt[1]):
        # Keep the same per-PR lock as Prefill until the interactive loop exits.
        with lock_job(root,prompt[1]) as lock:
            rc=start_session(address,agent,*prompt)
            path=Path(lock.name).with_name("job.json")
            if rc==0 and path.is_file():
                job=json.loads(path.read_text())
                if job.get("state") in ("ready","failed"):
                    write(path,{**job,"state":"handed_off"})
            return rc
    return start_session(address,agent,*prompt)


def start_session(address,agent,*prompt):
    provider=agent
    cap=None
    review_root=None
    fix=None
    review=None
    link_review=False
    commands = {"claude": ["claude"], "codex": ["codex", "--no-daemon"], "vibe": ["vibe"]}
    if agent=="budget" and len(prompt)==3 and prompt[0] in ("claude","vibe"):
        provider,cap=prompt[:2]
        commands["budget"]=[str(here/"ws-budget"),prompt[0],prompt[1],"--"]
        prompt=[prompt[2]]
    elif agent in ("claude","codex") and prompt and prompt[0]=="chat-options":
        opts=json.loads(prompt[1])
        if not isinstance(opts,list) or not all(isinstance(s,str) for s in opts):raise ValueError("Invalid options")
        commands[agent].extend(opts)
        prompt=prompt[2:]
    elif agent in commands and len(prompt)==2 and prompt[0]=="change":
        from review_options import runner_scripts
        scripts=runner_scripts(root)
        brief=subprocess.run([sys.executable,"-IB",str(scripts/"change_flow.py"),"launch",prompt[1]],
                             cwd=root,capture_output=True,text=True)
        if brief.returncode:sys.exit(brief.stderr.strip())
        plan=json.loads(brief.stdout)
        if (plan.get("harness") or "claude")!=agent:
            sys.exit("The lead changed. Reopen Changes.")
        model,effort=plan.get("model"),plan.get("effort")
        if model:
            if model.startswith("-") or not model.isprintable():sys.exit("Invalid lead model")
            commands[agent].extend(["--model",model])
        if effort:
            commands[agent].extend({"claude":["--effort",effort],"vibe":["--thinking",effort],
                                    "codex":["-c","model_reasoning_effort="+json.dumps(effort)]}[agent])
        prompt=[plan["prompt"]]
        if scripts!=root/"skills/scripts" and (scripts.parent/"change.md").is_file():
            # The workspace pin can lag the locally installed runner until its PR merges.
            section=(scripts.parent/"change.md").read_text().split("## Resume a change\n",1)[1].split("\n## ",1)[0]
            prompt[0]="Use this installed Resume a change section with skills/change.md.\n"+section+"\n"+prompt[0]
    elif agent=="claude" and len(prompt)==3 and prompt[0]=="review-chat":
        from review_chat import command as chat_command
        commands["claude"]=chat_command(root,prompt[1],prompt[2])
        prompt=[]
    elif agent=="claude" and len(prompt) in (2,3) and prompt[0] in ("plan","review","fix"):
        mode,query,*prefs=prompt
        if len(query)>4000 or not query.strip(): sys.exit("Invalid review request")
        opts=json.loads(prefs[0]) if prefs else defaults(root)
        single=re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*",query)
        # Only an explicit loop can start edits.
        pr=fix_mode.pull(query) if single else None
        own=bool(pr and fix_mode.own(pr))
        if mode=="fix" and not own:sys.exit("Fix mode takes one pull request of your own, owner/repo#number")
        if mode!="fix" and own:
            from review_options import current_skills
            if not current_skills(root):sys.exit("Use Review loop for edits or update Skills for read-only review")
        if mode=="fix" and opts.get("head") and opts["head"]!=pr["head"]["sha"]:
            sys.exit("The PR changed. Prefill the latest revision before starting fixes.")
        link_review=mode in ("review","fix")
        words,review_root=prepare(root,opts,batch=not single,launch=True)
        settings="review.json" if review_root and (review_root/"review.json").is_file() else "models.json"
        # Someone else's pull request: review-start.sh works in a box holding a clone the host fetched.
        if mode in ("review","plan") and own:words.insert(0,"--read-only")
        if mode in ("review","plan") and pr:
            review=fix_mode.review_box(root,query,pr)
        if mode=="fix":
            fix=fix_mode.prepare(root,pr)
            if opts.get("head") and fix_mode.git(fix["head"],"rev-parse","HEAD")!=opts["head"]:
                sys.exit("Your local branch differs from the PR. Check the worktree before starting fixes.")
            runner='"$WORKSPACE_ROOT/runner"' if review_root and (review_root/"runner").is_dir() else "./scripts"
            commands["claude"]+=["--append-system-prompt",
                f"Resolve review models from $WORKSPACE_ROOT/{settings}. Never combine --profile with --model or --harness. "
                "Do not edit the shared models file. "+fix_mode.instructions(fix,runner)+
                f" Before launching workers, stop and ask if the projection is missing, incomplete or above USD {opts.get('estimate','50')}. "
                "Keep design and round limits. Do not publish or mark the PR ready without separate approval."]
        elif review_root:
            entry='"$WORKSPACE_ROOT/runner/review-start.sh"' if (review_root/"runner").is_dir() else "./scripts/review-start.sh"
            commands["claude"]+=["--append-system-prompt",
                f"Resolve review models from $WORKSPACE_ROOT/{settings}. "
                f"For every plan, review and resume use {entry} with the requested flags and WORKSPACE_ROOT inherited. "
                "Never combine --profile with --model or --harness. Do not edit the shared models file."]
        if mode=="plan":words.append("plan")
        command=" ".join(["/ws:review",*words])
        estimate=opts.get("estimate") if mode=="review" else None
        if estimate:
            target=query if single else "<approved PR>"
            command=(f"Follow the workspace /ws:review workflow. First run {command} plan {target} and show the tables and projected cost. "
                     f"If the estimate is missing, incomplete, or above USD {estimate}, stop and ask me before starting that review. "
                     f"Only if the estimate is at most USD {estimate}, proceed with {command} {target}. "
                     "Keep all runner approval gates. Do not approve exceptions.")
        if single:
            prompt=[command if estimate else command+" "+query]
        else:
            prompt=[f"Prepare a {mode} batch. Resolve the request below into an exact list of repository and PR numbers. "
                    "Ask me about any ambiguous repository, period or scope. Show me the list and ask for my confirmation before starting. "
                    "List any pull request I authored apart: it takes fix mode, which I start with its owner/repo#number alone. "
                    "Do not run or publish anything until I confirm the list. After confirmation use "
                    +command+" separately for each approved PR. Treat this as the target description only: "+json.dumps(query)]
    elif prompt and (agent != "claude" or len(prompt) != 1 or not re.fullmatch(
            r"/ws:review (?:plan )?[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*", prompt[0])):
        sys.exit("Expected /ws:review [plan] owner/repo#number")
    if link_review:
        from review_chat import start_record,end_record
        sid,record=start_record(root,query if single else None)
        commands[agent]+=["--session-id",sid]
    if fix:
        stub=home/"Projects/agent-os/libexec/inside/ws-stub"
        if stub.is_file() and "--update-pr" in stub.read_text():
            pos=commands[agent].index("--append-system-prompt")+1
            commands[agent][pos]+=(
                " When a push and an edit to its existing PR are both requested, prepare the final pr-body.md first. "
                "Use ws-push <checkout> <branch> --update-pr <change-dir> for a single approval. "
                "Check ws-status --wait before reporting either outcome. Never queue a second PR edit.")
    before=fix_mode.pending(root,(fix or review)["rounds"]) if fix or review else set()
    held=fix_mode.hold_box(review["box"]) if review else None
    try:
        # A closed pane signals this process: the exit step below still runs, in a process that outlives it.
        if fix or review:on_hangup()
        return launch(address,provider,commands[agent]+list(prompt),root,cap,review_root,fix=fix,review=review)
    except Hangup as e:
        outlive(e.chat,history/f"exit-{address}.log")
        return 129
    finally:
        if fix or review:
            for s in (signal.SIGHUP,signal.SIGTERM):signal.signal(s,signal.SIG_IGN)
        if link_review:end_record(record)
        # What the read-only workspace refused the chat: its rounds' catalog record and commit.
        if fix or review:
            try:fix_mode.finish_rounds(root,(fix or review)["rounds"],query,before)
            except (OSError,ValueError,subprocess.CalledProcessError) as e:print(f"Round folder left uncommitted: {e}")
        # Then the review's box, which only this chat's round folder outlives.
        if review:
            try:fix_mode.remove_box(root,review["box"],held)
            except (OSError,ValueError) as e:print(f"Box left in place: {e}")


def merged_range(parents):
    """First-parent history of a single connected tip. Never guess the PR base."""
    tips=set(parents).difference(p for row in parents.values() for p in row)
    if len(tips)!=1:return
    tip=current=tips.pop()
    merges=[]
    path=[]
    while current in parents:
        path.append(current)
        row=parents[current]
        if len(row)>1:merges.append(row)
        if not row:break
        current=row[0]
    if merges and len(merges[0])==2:
        return dict(tip=tip,base=merges[0][1],direct=len(path)-len(merges),
                    merges=len(merges),imported=len(parents)-len(path))


def push_diff(request,selected=None,*,summary=False):
    """Read the commits the broker listed, never a moving branch or working tree."""
    item=api("details",request)
    title=re.fullmatch(r"Push to ([\w.-]+/[\w.-]+) \((?:private|PUBLIC)\), branch [\w./-]+(?: then update [\w.-]+/[\w.-]+#\d+ \((?:private|PUBLIC)\))?",item["title"])
    log=re.search(r"(?:^|\n)Commits:\n(.*?)\n\nFiles \(\d+\):\n",item["details"],re.S)
    if item["id"]!=request or not title or not log:raise ValueError("No push details")
    commits=[]
    held=False
    for line in log[1].splitlines():
        if re.fullmatch(r"and \d+ more the default branch already holds",line):
            held=True
            continue
        match=re.fullmatch(r"([0-9a-f]{4,40})(?: (.*))?",line)
        if not match:raise ValueError("No new commits to preview")
        commits.append((match[1],match[2] or ""))
    compare=selected is not None and selected.startswith("base-")
    if selected is not None and not compare:
        commits=[entry for entry in commits if entry[0]==selected]
        if len(commits)!=1:raise ValueError("Commit not listed in this push")
    if not commits or len(commits)>250:raise ValueError("Cannot preview this commit list")
    env=dict(os.environ,GIT_NO_LAZY_FETCH="1",GIT_OPTIONAL_LOCKS="0",GIT_TERMINAL_PROMPT="0")
    # Only host checkouts. No path from an agent or a patch enters a command.
    for repo in (root,root/"skills",*sorted((root/"projects").glob("*/checkout"))):
        if repo.resolve()!=repo or not (repo/".git").exists():continue
        try:
            if not fix_mode.remote(repo,title[1]):continue
            git=["git","--no-pager","--no-replace-objects","-C",str(repo),"-c","log.showSignature=false"]
            flags=["--no-ext-diff","--no-textconv","--no-color","--ignore-submodules=none"]
            def read(*args):
                return subprocess.check_output([*git,*args],env=env,stderr=subprocess.DEVNULL,
                                               timeout=5).decode(errors="replace").splitlines()
            ids=[sha+"^{commit}" for sha,_ in commits]
            rows=read("show","--no-walk=unsorted","-s","--format=%H %P%x09%s",*ids,"--")
            if len(rows)!=len(commits):continue
            parents={}
            for line,(sha,subject) in zip(rows,commits):
                hashes,_,message=line.partition("\t")
                oid,*rest=hashes.split()
                if not oid.startswith(sha) or message!=subject:break
                if not all(re.fullmatch("[0-9a-f]{40}",k) for k in (oid,*rest)):break
                parents[oid]=rest
            if len(parents)!=len(commits):continue
            full=list(parents)
            if compare or summary:
                info=merged_range(parents)
                if not info:
                    if summary:return {}
                    raise ValueError("No single merge base")
                base,tip=info["base"],info["tip"]
                if summary:
                    refs=read("for-each-ref","--points-at",base,"--format=%(refname:short)","refs/remotes")
                    branches={ref.split("/",1)[1] for ref in refs if "/" in ref and not ref.endswith("/HEAD")}
                    if len(branches)==1:info["branch"]=branches.pop()
                    stats=read("diff",*flags,"--numstat",base,tip,"--")
                    counts=[line.split("\t")[:2] for line in stats]
                    info["files"]=len(counts)
                    if counts and all(a.isdecimal() and b.isdecimal() for a,b in counts):
                        info.update(added=sum(int(a) for a,b in counts),removed=sum(int(b) for a,b in counts))
                    return info
                if selected!="base-"+base+"-"+tip:raise ValueError("Comparison changed")
                header=f"Compared with the last merged parent: {base}..{tip}\nThis excludes the merged history. See the full push for every commit."
                command=["diff",*flags,base,tip,"--"]
            else:
                header=("Listed commits for "+item["title"]+"\n"+
                        ("Excludes commits already on the default branch.\n" if held else "")+
                        "Merge commits compare against their first parent.")
                command=["show",*flags,"--no-walk=unsorted","--format=medium","--diff-merges=first-parent",*full,"--"]
            with tempfile.NamedTemporaryFile(dir=os.environ.get("XDG_RUNTIME_DIR") or None,
                    prefix="push-"+full[0][:9]+"-",suffix=".diff",delete=False) as out:
                try:
                    out.write((header+"\n\n").encode())
                    out.flush()
                    subprocess.run([*git,*command],env=env,stdout=out,stderr=subprocess.DEVNULL,check=True,timeout=8)
                    if api("details",request)!=item:raise ValueError("Request changed")
                    os.fchmod(out.fileno(),0o400)
                    return {"path":out.name,"held":held}
                except BaseException:
                    os.unlink(out.name)
                    raise
        except (subprocess.SubprocessError,OSError):continue
    raise ValueError("Listed commits unavailable in local checkouts")


if __name__=="__main__":
    try:
        cmd,*args=sys.argv[1:] or ["help"]
        if cmd=="start":
            address=uuid.uuid4().hex[:10]
            if args and args[0]=="--id-env":
                address=os.environ[args[1]]
                args=args[2:]
            sys.exit(start(address,*args))
        elif cmd=="push-summary" and len(args)==1:print(json.dumps(push_diff(args[0],summary=True)))
        elif cmd=="push-diff" and len(args) in (1,2):print(json.dumps(push_diff(*args)))
        elif cmd=="list":
            from approvals import sessions
            from chat import locate
            result=api("list")
            running={r["address"]:r for _,r in sessions()}
            for row in result:
                current=running.get(row["address"])
                if not current or not re.fullmatch("t[a-z0-9]+",row["address"]):continue
                app="claude-code" if row["agent"]=="claude" else row["agent"]
                try:row["ready"]=bool(locate(app,current["pid"])[0])
                except (ValueError,TypeError,OSError,KeyError,AttributeError):row["ready"]=False
            print(json.dumps(result))
        elif cmd in ("details","decide"):print(json.dumps(api(cmd,*args)))
        else:sys.exit("ws-session start claude|codex|vibe  •  list  •  details ID  •  decide ID allow|deny")
    except (KeyError,ValueError,OSError,IndexError) as e:sys.exit(str(e))
