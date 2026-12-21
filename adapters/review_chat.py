"""Match a review round to a local Claude Code transcript without exposing chat text."""
from pathlib import Path
from contextlib import contextmanager
import fcntl,json,os,pty,re,subprocess,time,uuid
from review_options import digest,location,write

SID=re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")
def logs(root):
    return Path.home()/".claude/projects"/re.sub("[^a-zA-Z0-9]","-",str(root.resolve()))

def transcript(root,sid):
    if not SID.fullmatch(sid):return None
    folder=logs(root)
    history=Path.home()/".local/state/agent-workspace/chats"
    options=[folder/(sid+".jsonl"),*history.glob("claude-*/projects/"+folder.name+"/"+sid+".jsonl")]
    return max((p for p in options if p.resolve()==p and p.is_file()),key=lambda p:p.stat().st_mtime_ns,default=None)


def link_transcript(source, dest):
    """Expose only the selected transcript, with the same bytes and identity in both homes."""
    if (not SID.fullmatch(source.stem) or source.name != source.stem+".jsonl" or
            dest.name != source.name or source.resolve()!=source or not source.is_file() or
            source.stat().st_uid!=os.getuid() or dest.parent.resolve()!=dest.parent):
        raise ValueError("Invalid Claude conversation")
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        os.link(source,dest,follow_symlinks=False)
    except FileExistsError:
        if dest.is_symlink() or not source.samefile(dest):
            raise ValueError("Two histories exist for this chat. Neither was replaced.") from None
    except OSError as exc:
        raise ValueError("Cannot share this conversation across these folders. No copy was made.") from exc


@contextmanager
def handoff(root,sid):
    """Serialize two simultaneous opens before Claude registers its process."""
    if not SID.fullmatch(sid):
        raise ValueError("Invalid session ID")
    folder=location(root,"state")/"sessions"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (folder/(sid+".lock")).open("a") as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:raise ValueError("This conversation is already opening in Herdr.") from None
        if active(sid):raise ValueError("Finish the active Claude session before switching apps.")
        yield


def desktop(root,key,sid):
    """A local, user-requested handoff. Never launch another chat as a fallback."""
    if not SID.fullmatch(sid) or origin(root,key)!=sid:
        raise ValueError("Could not verify this review’s conversation.")
    with handoff(root,sid):
        path=transcript(root,sid)
        if not path:raise ValueError("Conversation unavailable.")
        link_transcript(path,logs(root)/path.name)
        # Claude rejects --desktop on redirected stdio. This command only
        # opens the native app and exits. Never relay input or a prompt.
        master,terminal=pty.openpty()
        try:
            result=subprocess.run(["claude","--desktop","--resume",sid],cwd=root,
                                  stdin=terminal,stdout=terminal,stderr=terminal,timeout=15)
        except (OSError,subprocess.TimeoutExpired) as exc:
            raise ValueError("Claude Desktop could not be reached.") from exc
        finally:
            os.close(terminal)
            os.close(master)
        if result.returncode:
            raise ValueError("Claude could not open this session in Desktop. Check that the session has ended and Desktop is available.")
    return {"opened":True}

def round_path(root,key):
    if not re.fullmatch(r"projects/[A-Za-z0-9_.-]+/reviews/[A-Za-z0-9_.-]+/[0-9]+-[a-f0-9]{7,40}",key):
        raise ValueError("Invalid review path")
    path=(root/key).resolve()
    if not path.is_dir() or not path.is_relative_to((root/"projects").resolve()):raise ValueError("Missing review")
    return path

def active(sid):
    from approvals import sessions
    from chat import locate
    for _,row in sessions():
        if row["agent"]=="claude" and locate("claude-code",row["pid"])[0]==sid:return row["pid"]
    for f in (Path.home()/".claude/sessions").glob("*.json"):
        try:
            pid=int(f.stem)
            meta=json.loads(f.read_bytes())
            if meta.get("sessionId")==sid and meta.get("pid")==pid and Path("/proc",str(pid)).exists():return pid
        except (ValueError,OSError):pass

def start_record(root,target):
    sid=str(uuid.uuid4())
    path=location(root,"state")/"launches"/(sid+".json")
    write(path,{"target":target,"start":time.time()})
    return sid,path

def end_record(path):
    data=json.loads(path.read_bytes())
    write(path,{**data,"end":time.time()})

def evidence(path,key,target,started=False):
    match=None
    if target:
        repo,n=target.rsplit("#",1)
        match=re.compile(re.escape(repo)+r"(?:#|/pull/)"+n+r"(?![0-9])",re.I)
    launch=seen=False
    with path.open("rb") as stream:
        for line in stream:
            if b'"tool_use"' not in line or not (b"review-start.sh" in line or key.encode() in line):continue
            try:row=json.loads(line)
            except ValueError:continue
            if row.get("type")!="assistant" or row.get("sessionId")!=path.stem or row.get("isSidechain"):continue
            for part in row.get("message",{}).get("content",[]):
                if not isinstance(part,dict) or part.get("type")!="tool_use":continue
                args=part.get("input",{})
                text=str(args)
                if key in text:seen=True
                command=args.get("command","") if part.get("name")=="Bash" else args.get("content","") if part.get("name")=="Write" else ""
                if match and "review-start.sh" in command and match.search(command):launch=True
                if key in command and re.search(r"(?:review-setup\.sh|run-local\.mjs|review-start\.sh)\s",command):return True
                if (seen or started) and launch:return True
    return False

def origin(root,key):
    path=round_path(root,key)
    log=path/"launch.json"
    if log.is_symlink():return None
    if log.is_file():
        args=json.loads(log.read_bytes()).get("args",{})
        if args.get("round_dir")!=key:return None
    else:
        log=next((path/k for k in ("result.json","run-local.log","claims.md") if (path/k).is_file() and not (path/k).is_symlink()),path)
        args=json.loads(log.read_bytes()) if log.name=="result.json" else {}
    target=args.get("target","")
    if not isinstance(target,str) or not re.fullmatch(r"[\w.-]+/[\w.-]+#[1-9]\d*",target):target=""
    index=location(root,"state")/"sessions"/(digest([key,target,log.stat().st_mtime_ns])+".json")
    folder=logs(root)
    if index.is_file():
        sid=json.loads(index.read_bytes())
        if transcript(root,sid):return sid
    stamp=log.stat().st_mtime
    hits=[]
    for record in (location(root,"state")/"launches").glob("*.json"):
        sid=record.stem
        if not SID.fullmatch(sid) or record.is_symlink():continue
        meta=json.loads(record.read_bytes())
        if meta.get("target") not in (target,None) or not meta["start"]<=stamp<=meta.get("end",time.time()):continue
        file=transcript(root,sid)
        if file and evidence(file,key,target,True):hits.append(sid)
    if len(hits)==1:
        write(index,hits[0])
        return hits[0]
    hits=[]
    # Only parse transcripts with this exact round path. The workspace may hold years of chat logs.
    candidates=subprocess.run(["/usr/bin/rg","--no-config","--fixed-strings","--files-with-matches","--max-depth","1",
                               "--glob","*.jsonl","--",key,str(folder)],capture_output=True,text=True)
    if candidates.returncode!=0:return None
    for file in map(Path,candidates.stdout.splitlines()):
        if file.parent!=folder or not SID.fullmatch(file.stem) or file.is_symlink():continue
        st=file.stat()
        if st.st_mtime<stamp-86400 or getattr(st,"st_birthtime",0)>stamp+86400:continue
        if evidence(file,key,target):hits.append(file.stem)
        if len(hits)>1:return None
    if len(hits)==1:
        write(index,hits[0])
        return hits[0]

def lookup(root,key,*terminals):
    sid=origin(root,key)
    if not sid:return {"kind":"context"}
    pid=active(sid)
    if not pid:return {"kind":"resume","id":sid}
    from chat import children
    for entry in terminals:
        name,process=entry.split(":")
        if re.fullmatch("t[a-z0-9]+",name) and process.isdigit() and pid in children(int(process)):
            return {"kind":"focus","terminal":name,"id":sid}
    return {"kind":"external","id":sid}

def command(root,key,sid):
    round_path(root,key)
    if not SID.fullmatch(sid) or origin(root,key)!=sid:raise ValueError("Review chat could not be verified")
    if active(sid):raise ValueError("Review chat is already running")
    return ["claude","--resume",sid]
