#!/usr/bin/python3 -I
"""Start a local sandbox or query the broker’s pending decisions."""
import json
import os
from pathlib import Path
import re
import signal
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

from review_options import prepare, defaults
import fix_mode

def start(address,agent, *prompt):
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
    elif agent=="claude" and len(prompt)==3 and prompt[0]=="review-chat":
        from review_chat import command as chat_command
        commands["claude"]=chat_command(root,prompt[1],prompt[2])
        prompt=[]
    elif agent=="claude" and len(prompt) in (2,3) and prompt[0] in ("plan","review","fix"):
        mode,query,*prefs=prompt
        if len(query)>4000 or not query.strip(): sys.exit("Invalid review request")
        opts=json.loads(prefs[0]) if prefs else defaults(root)
        single=re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*",query)
        # The user's own pull request takes the own-PR loop, which review-start.sh refuses.
        pr=fix_mode.pull(query) if single else None
        if mode=="fix" and not (pr and fix_mode.own(pr)):sys.exit("Fix mode takes one pull request of your own, owner/repo#number")
        if mode=="review" and pr and fix_mode.own(pr):mode="fix"
        link_review=mode in ("review","fix")
        words,review_root=prepare(root,opts,batch=not single,launch=True)
        settings="review.json" if review_root and (review_root/"review.json").is_file() else "models.json"
        # Someone else's pull request: review-start.sh works in a box holding a clone the host fetched.
        if mode in ("review","plan") and pr and not fix_mode.own(pr):
            review=fix_mode.review_box(root,query,pr)
        if mode=="fix":
            fix=fix_mode.prepare(root,pr)
            runner='"$WORKSPACE_ROOT/runner"' if review_root and (review_root/"runner").is_dir() else "./scripts"
            commands["claude"]+=["--append-system-prompt",
                f"Resolve review models from $WORKSPACE_ROOT/{settings}. Never combine --profile with --model or --harness. "
                "Do not edit the shared models file. "+fix_mode.instructions(fix,runner)]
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


if __name__=="__main__":
    try:
        cmd,*args=sys.argv[1:] or ["help"]
        if cmd=="start":
            address=uuid.uuid4().hex[:10]
            if args and args[0]=="--id-env":
                address=os.environ[args[1]]
                args=args[2:]
            sys.exit(start(address,*args))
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
