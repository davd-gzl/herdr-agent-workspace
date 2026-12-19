"""Register the managed chat with Herdr Core. Never replay a launch prompt."""
import base64
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys
import time
from subprocess import TimeoutExpired

PROGRAM = Path(__file__).resolve().with_name("ws-session")
APPS = {"claude": "claude-code", "codex": "codex", "vibe": "vibe"}


def report(token, argv):
    def encode(value):
        return base64.b64encode(str(value).encode()).decode("ascii")

    body = f"pid={os.getpid()}:time={int(time.time())}:"
    if argv:
        body += "argv=" + ",".join(map(encode, argv)) + ":cwd=" + encode(Path.cwd())
    else:
        body += "clear=1"
    mac = hashlib.sha256(f"{body}:{token}".encode()).hexdigest()
    return f"\033]7577;{body}:mac={mac}\033\\".encode()


def wait(child, token, address, agent, logs, root, review_root):
    if not token or address != os.getenv("HC_TERMINAL_ID") or not os.isatty(1):
        return child.wait()
    from chat import locate
    previous = None
    while child.poll() is None:
        try:
            # The short-lived chat adapter prepends its own import path.
            paths = sys.path[:]
            try:
                sid, path = locate(APPS[agent], os.getpid())
            finally:
                sys.path[:] = paths
            if path and path.is_relative_to(logs) and path.exists():
                argv = [PROGRAM, "recover", address, agent, sid, path.relative_to(logs.parent),
                        root, review_root or "-"]
                if argv != previous:
                    os.write(1, report(token, argv))
                    previous = argv
            elif sid and previous and sid != previous[4]:
                os.write(1, report(token, None))
                previous = None
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            # CLI registration files may be between writes during a switch.
            pass
        try:
            child.wait(timeout=2)
        except TimeoutExpired:
            pass
    if previous and child.returncode >= 0:
        os.write(1, report(token, None))
    return child.returncode


def restore(address, agent, sid, relative, root, review):
    from launch import launch, history
    from chat import uuid
    from approvals import sessions
    if not address or address != os.getenv("HC_TERMINAL_ID") or not uuid.fullmatch(sid):
        raise ValueError("Wrong terminal or conversation")
    if any(row["address"] == address for _, row in sessions()):
        raise ValueError("Terminal already has a managed agent")
    path = history / relative
    parts = Path(relative).parts
    if (agent not in APPS or not parts or not re.fullmatch(agent + r"-[\w-]+", parts[0])
            or not path.is_relative_to(history) or path.resolve(strict=True) != path):
        raise ValueError("Invalid chat history")
    if agent == "claude":
        valid = len(parts) == 4 and parts[1] == "projects" and path.name == sid+".jsonl"
        command = ["claude", "--resume", sid]
    elif agent == "codex":
        valid = (len(parts) == 7 and parts[1:3] == ("codex", "sessions")
                 and path.name.endswith("-"+sid+".jsonl"))
        command = ["codex", "--no-daemon", "resume", sid]
    else:
        valid = parts[1:] == ("logs", "session", "unified", sid)
        command = ["vibe", "--resume", sid]
    if not valid or not (path.is_dir() if agent == "vibe" else path.is_file()):
        raise ValueError("Missing conversation")
    return launch(address, agent, command, Path(root), review_root=None if review == "-" else Path(review),
                  source=(path, Path(*parts[1:])))


def copy_chat(source, logs):
    path, relative = source
    dest = logs / relative
    dest.parent.mkdir(parents=True, exist_ok=True)
    if path.is_dir():
        if any(item.is_symlink() for item in path.rglob("*")):
            raise ValueError("Unexpected link in Vibe conversation")
        shutil.copytree(path, dest, symlinks=True)
    else:
        shutil.copyfile(path, dest)
