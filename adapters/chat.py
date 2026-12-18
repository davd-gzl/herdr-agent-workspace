"""Read only the transcript tied to this local agent process."""
import json, os, re, sys
from pathlib import Path
from collections import deque

home = Path.home()
uuid = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")


def read(path):
    try:
        return json.loads(path.read_bytes())
    except (OSError, ValueError):
        return {}


def children(pid):
    # Follow the local shell, optional master launcher and CLI processes only.
    live = {pid}
    scanned=set()
    for _ in range(16):
        for p in live - scanned:
            scanned.add(p)
            try:
                ids = " ".join(f.read_text() for f in Path(f"/proc/{p}/task").glob("*/children")).split()
                for n in ids:
                    if Path(f"/proc/{n}/comm").read_text().strip() in {
                        "ws-session","session.py","session.sh","model.sh","agent-os","bwrap","unshare","claude","codex","vibe-rs","vibe","vibe-app-server","python3","python","node","fish","bash","sh","zsh"
                    }:
                        live.add(int(n))
            except OSError:
                pass
    return live


def locate(app, pid):
    ids = children(pid)
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from approvals import sessions
    scoped=[Path(row["logs"]) for _,row in sessions() if row["pid"] in ids]
    if len(scoped)>1:return "",None
    base=scoped[0] if scoped else None
    # Match only namespace PIDs of this terminal's descendants, only
    # against this sandbox's own records. Host PID numbers differ.
    local=set()
    if base:
        for child in ids:
            try:
                ns=next(l for l in Path(f"/proc/{child}/status").read_text().splitlines() if l.startswith("NSpid:"))
                if len(ns.split())>2:local.add(int(ns.split()[-1]))
            except (OSError,StopIteration,ValueError):pass
    else:local=ids
    matches = {}
    if app=="claude-code":
        directory=base or home/".claude"
        for p in local:
            info=read(directory/f"sessions/{p}.json")
            sid=info.get("sessionId","")
            if info.get("pid")==p and uuid.fullmatch(sid):
                matches[sid]=next((directory/"projects").glob("*/"+sid+".jsonl"),None)
    elif app=="vibe":
        directory=base or home/".vibe"
        for path in (directory/"logs/session/active").glob("*.lock.json"):
            info=read(path)
            sid=info.get("session_id","")
            if info.get("process_id") in local and uuid.fullmatch(sid):
                matches[sid]=directory/"logs/session/unified"/sid
    elif app=="codex":
        locks=set()
        for line in Path("/proc/locks").read_text().splitlines():
            a=line.split()
            if len(a)>5 and a[1]=="FLOCK" and a[4].isdigit() and int(a[4]) in ids:
                major,minor,inode=a[5].split(":")
                locks.add((os.makedev(int(major,16),int(minor,16)),int(inode)))
        directory=base/"codex" if base else home/".codex"
        for f in (directory/"thread-writer-locks").glob("*.lock"):
            if not uuid.fullmatch(f.stem): continue
            st=f.stat()
            if (st.st_dev,st.st_ino) in locks:
                matches[f.stem]=next((directory/"sessions").glob("*/*/*/*-"+f.stem+".jsonl"),None)
    if len(matches)!=1:return "",None
    sid,path=next(iter(matches.items()))
    if path and (path.resolve()!=path or not path.is_relative_to(directory)):return "",None
    return sid,path


def tail(path):
    with path.open("rb") as f:
        if f.seek(0,2)>4*1024*1024:
            f.seek(-4*1024*1024,2)
            f.readline()
        else:
            f.seek(0)
        for line in f:
            try: yield json.loads(line)
            except ValueError: pass


def vibe(folder):
    entries={}
    generation=read(folder/"CURRENT").get("generation","")
    if re.fullmatch(r"\d+",generation):
        manifest=read(folder/"generations"/generation/"manifest.json")
        for key in manifest.get("projection_state",{}).get("chunks",[])[-12:]:
            if not re.fullmatch(r"[0-9a-f]{64}",key): continue
            for entry in read(folder/"chunks"/(key+".json")):
                entries[entry["id"]]=entry
    for f in sorted((folder/"journal").glob("*.jsonl"))[-2:]:
        for row in tail(f):
            if row.get("type")!="projection_delta": continue
            for op in row["payload"]["delta"]:
                e=op.get("entry")
                if e: entries[e["id"]]=e
                elif op.get("op")=="remove": entries.pop(op.get("id"),None)
    for e in sorted(entries.values(),key=lambda x:x.get("createdAt",0)):
        if e.get("type")=="effect": yield "tool",str(e.get("title") or "Tool")[:150]
        if e.get("type")=="message":
            yield e.get("role"),"\n".join(c.get("text","") for c in e.get("content",[]) if c.get("type")=="text")


def messages(app,path):
    if app=="vibe":
        yield from vibe(path)
        return
    rows=tail(path)
    if app=="codex":
        # Some Codex releases emit both response items and legacy events.
        rows=list(rows)
        recorded={p.get("role") for row in rows if row.get("type")=="response_item"
                  for p in [row.get("payload",{})] if p.get("type")=="message"}
    for row in rows:
        if app=="claude-code":
            role=row.get("type")
            if role not in ("user","assistant") or row.get("isMeta") or row.get("isSidechain"): continue
            parts=row.get("message",{}).get("content",[])
            if isinstance(parts,str): yield role,parts
            else:
                for part in parts:
                    if part.get("type")=="text": yield role,part.get("text","")
                    elif part.get("type")=="tool_use":
                        args=part.get("input",{})
                        yield "tool",part["name"]+"  "+str(args.get("file_path") or args.get("description") or "")[:170]
        elif row.get("type")=="event_msg":
            p=row.get("payload",{})
            if p.get("type") in ("user_message","agent_message"):
                role="user" if p["type"]=="user_message" else "assistant"
                if role not in recorded: yield role,p.get("message","")
        elif row.get("type")=="response_item":
            p=row.get("payload",{})
            if p.get("type")=="message" and p.get("role") in ("user","assistant"):
                for part in p.get("content",[]):
                    if part.get("type") not in ("input_text","output_text"): continue
                    text=part.get("text","")
                    if p["role"]=="user" and text.lstrip().startswith((
                        "# AGENTS.md instructions for ","<environment_context>",
                        "<send_user_message_question_reply>","<permissions instructions>",
                        "<turn_aborted>","<skill>")): continue
                    yield p["role"],text
            elif p.get("type") in ("function_call","custom_tool_call"):
                yield "tool",p.get("name","Tool")


def chat(app,pid):
    sid,path=locate(app,pid)
    items=deque(maxlen=60)
    if path and path.exists():
        for role,text in messages(app,path):
            if role not in ("user","assistant","tool") or not text or not text.strip(): continue
            if role=="user" and text.lstrip().startswith(("<system-reminder>","<local-command-","<command-name>","<task-notification>")): continue
            if role=="tool" and items and items[-1][0]=="tool":
                items[-1][1].append(text)
            else:
                items.append([role,[text[:24000]]])
    return dict(id=sid,items=list(items))


if __name__=="__main__":
    result={}
    if len(sys.argv)==3 and sys.argv[1] in ("--codex-log","--claude-log"):
        sid,path=locate("codex" if sys.argv[1]=="--codex-log" else "claude-code",int(sys.argv[2]))
        print(json.dumps([sid,str(path) if path else None]));sys.exit()
    for arg in sys.argv[1:]:
        address,app,pid=arg.split(":")
        try: result[address]=chat(app,int(pid))
        except (OSError,ValueError,TypeError,KeyError,AttributeError): result[address]=dict(id="",items=[],error=True)
    print(json.dumps(result))
