#!/usr/bin/python3 -I
"""One host-only response socket per broker call. Neither the log nor the spool is an approval."""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import select
import socket
import sys
import tempfile
import time
import uuid

base = Path(f"/run/user/{os.getuid()}/ws-approvals")
timeout = 600

def private():
    base.mkdir(mode=0o700, exist_ok=True)
    st=base.lstat()
    if base.is_symlink() or st.st_uid!=os.getuid() or st.st_mode & 0o077:
        raise PermissionError("Unsafe approval directory")

def read(folder):
    try:
        with (folder/"session").open() as f:
            try:
                fcntl.flock(f,fcntl.LOCK_SH|fcntl.LOCK_NB)
            except BlockingIOError:
                return json.load(f)
    except (OSError,ValueError):
        pass

@contextlib.contextmanager
def register(address,agent,cap,logs):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}",address):
        raise ValueError("Bad terminal ID")
    private()
    with tempfile.TemporaryDirectory(prefix="s-",dir=base) as tmp:
        folder=Path(tmp)
        with (folder/"session").open("x+") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            json.dump(dict(address=address,agent=agent,cap=cap,pid=os.getpid(),logs=str(logs)),lock)
            lock.flush()
            # The broker passes no terminal environment to its callback.
            hook=folder/"herdr-ask"
            hook.symlink_to(Path.home()/".local/bin/herdr-ask")
            yield hook

def sessions():
    for folder in base.glob("s-*"):
        row=read(folder)
        if row: yield folder,row

def ask(title,details):
    private()
    folder=Path(sys.argv[0]).absolute().parent
    scoped=folder.parent==base
    if scoped and not read(folder):return 1
    if not scoped:folder=base
    if not title or len(details.encode())>100000:return 1
    parent=os.getppid()
    deadline=time.monotonic()+timeout
    key=uuid.uuid4().hex
    path=base/key
    record=folder/(key+".json")
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(str(path))
        try:
            listener.listen(2)
            data=dict(id=key,title=title,details=details,deadline=deadline)
            tmp=record.with_suffix(".new")
            tmp.write_text(json.dumps(data))
            tmp.replace(record)
            while parent==os.getppid() and (not scoped or read(folder)):
                remaining=deadline-time.monotonic()
                if remaining<=0:return 1
                if not select.select([listener],[],[],min(.5,remaining))[0]:continue
                with listener.accept()[0] as conn:
                    conn.settimeout(1)
                    answer=conn.recv(16)
                    if answer not in (b"allow",b"deny"):return 1
                    if time.monotonic()>=deadline or os.getppid()!=parent or (scoped and not read(folder)):
                        return 1
                    conn.sendall(b"ok")
                    return 0 if answer==b"allow" else 1
        finally:
            record.unlink(missing_ok=True)
            path.unlink(missing_ok=True)
    return 1

def requests(folder):
    for file in folder.glob("*.json"):
        try:
            item=json.loads(file.read_bytes())
            if item["deadline"]>time.monotonic() and (base/item["id"]).is_socket():
                yield item
        except (ValueError,OSError,KeyError):
            continue

def api(command,*args):
    private()
    groups=list(sessions())+[(base,dict(address="",agent="broker"))]
    result=[]
    for folder,row in groups:
        waiting=[]
        for item in requests(folder):
            key=item["id"]
            if command=="details" and args==(key,):return item
            if command=="decide" and args in ((key,"allow"),(key,"deny")):
                with socket.socket(socket.AF_UNIX) as client:
                    client.settimeout(2)
                    client.connect(str(base/key))
                    client.sendall(args[1].encode())
                    if client.recv(2)!=b"ok":raise ValueError("Decision expired")
                    return {"answered":key}
            item.pop("details")
            item["seconds"]=max(0,int(item.pop("deadline")-time.monotonic()))
            waiting.append(item)
        if waiting or folder!=base:
            result.append({k:row.get(k) for k in ("address","agent","cap")} | {"requests":waiting})
    if command=="list":return result
    raise ValueError("Request no longer pending")

if __name__=="__main__":
    try:sys.exit(ask(*sys.argv[1:]))
    except Exception:sys.exit(1)
