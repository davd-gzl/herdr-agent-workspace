"""Host launcher for local Herdr sessions. The broker and callback stay off the mount list."""
from pathlib import Path
from contextlib import nullcontext
import os
import signal
import subprocess
import sys
import tempfile
import time
from approvals import register, sessions

here=Path.home()/".local/share/agent-workspace"
home=Path.home()
history=home/".local/state/agent-workspace/chats"


def check_mounts(paths, extra=()):
    # Each Herdr agent gets exactly one writable host tree, recorded as logs.
    # Reject both a writable ancestor and a writable part of a trusted tree.
    writable = [Path(row["logs"]) for _, row in sessions()] + list(extra)
    for mount in writable:
        rw = mount.resolve()
        for path in paths:
            trusted = path.resolve()
            if trusted.is_relative_to(rw) or rw.is_relative_to(trusted):
                raise ValueError(f"Refusing {path}: overlaps writable session directory {mount}")


class Hangup(BaseException):
    """The chat's pane closed. `chat` is the chat's process, which may still be stopping."""
    chat = None


def on_hangup():
    """The first SIGHUP or SIGTERM, which herdr sends as it closes a pane, raises Hangup; the rest are ignored."""
    def hangup(signum, frame):
        for s in (signal.SIGHUP, signal.SIGTERM):
            signal.signal(s, signal.SIG_IGN)
        raise Hangup(signum)
    for s in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(s, hangup)


def wait_chat(chat, wait):
    """The chat's exit status through Ctrl-C. A Hangup leaves with the chat's process."""
    while True:
        try:
            return wait()
        except KeyboardInterrupt:
            continue
        except Hangup as e:
            e.chat = chat
            raise


def alive(pid):
    try:
        return Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()[0] != "Z"
    except (OSError, IndexError):
        return False


def outlive(chat, log, grace=30):
    """Herdr kills a closed pane's program a second after its SIGHUP, too soon for a chat's exit step.
    This process exits, and a child in a session of its own returns, its output in `log`, once the chat
    has stopped: stopped with SIGTERM after `grace` seconds, then with SIGKILL."""
    if os.fork():
        os._exit(128 + signal.SIGHUP)
    os.setsid()
    log.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    out = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
    for fd in (1, 2):
        os.dup2(out, fd)
    sys.stdout, sys.stderr = open(1, "w", buffering=1, closefd=False), open(2, "w", buffering=1, closefd=False)
    if chat:
        for stop, wait in ((None, grace), (signal.SIGTERM, 10), (signal.SIGKILL, 10)):
            if stop and alive(chat.pid):
                os.kill(chat.pid, stop)
            deadline = time.monotonic() + wait
            while alive(chat.pid) and time.monotonic() < deadline:
                time.sleep(0.2)
            if not alive(chat.pid):
                break


def broker_paths():
    workspace = home/"Projects/agent-workspace"
    # The workspace switches and the async runner may land separately.
    if not (workspace/"tools/switches/bin/ws-push").is_file():
        workspace = here/"session-broker"
    checkout = home/"Projects/agent-os"
    candidates = [checkout, here/"session-broker"]
    if (checkout/".git").exists() and not any((p/"libexec/inside/ws-status").is_file() for p in candidates):
        try:
            listing = subprocess.check_output(["git", "-C", str(checkout), "worktree", "list", "--porcelain"], text=True)
        except subprocess.CalledProcessError as exc:
            raise ValueError("Could not read agent-os worktrees. Check the session broker installation.") from exc
        for tree in listing.split("\n\n"):
            if "branch refs/heads/session-broker" in tree.splitlines():
                candidates.append(Path(tree.splitlines()[0].removeprefix("worktree ")))
    for path in candidates:
        if (path/"libexec/inside/ws-status").is_file() and (path/"libexec/session.sh").is_file():
            return path/"bin/agent-os", workspace
    raise ValueError("Install agent-os with asynchronous session support (ws-status)")


# Only logs and the session work directory are persistent. No agent config
# directory from the host is mounted, even for a resumed chat.
bootstrap=r'''
set -eu
case "$1" in
  claude)
    ln -s "$WS_LOGS/projects" "$HOME/.claude/projects"
    ln -s "$WS_LOGS/sessions" "$HOME/.claude/sessions"
    ;;
  codex)
    export CODEX_HOME="$WS_LOGS/codex"
    ln -s "$HOME/.codex/auth.json" "$CODEX_HOME/auth.json"
    ;;
  vibe)
    export PATH="$2:$PATH"
    mkdir -p "$HOME/.vibe" "$HOME/.config/python_keyring"
    printf '%s\n' '[backend]' "keyring-path=$WS_VIBE_LOGIN" 'default-keyring=vibe_keyring.SessionKeyring' > "$HOME/.config/python_keyring/keyringrc.cfg"
    for f in "$3"/.vibe/*; do
      [ ! -f "$f" ] || cp "$f" "$HOME/.vibe/"
    done
    ln -s "$WS_LOGS/logs" "$HOME/.vibe/logs"
    ;;
esac
shift 3
# The sandbox has its own session, so the terminal only signals the host
# process group on resize. Notify this interactive CLI from inside its sandbox.
if [[ -t 0 && -t 1 && "$1" != */ws-budget ]]; then
    /usr/bin/python3 -IS -c '
import os, signal, sys, time
parent = int(sys.argv[1])
try:
    size = os.get_terminal_size(1)
    while os.getppid() == parent:
        time.sleep(0.15)
        current = os.get_terminal_size(1)
        if current != size and os.getppid() == parent:
            os.kill(parent, signal.SIGWINCH)
            size = current
except OSError:
    pass
' "$$" &
fi
exec "$@"
'''

def launch(address,agent,command,root,cap=None,review_root=None,source=None,fix=None,review=None):
    if agent not in ("claude","codex","vibe"):raise ValueError("Unknown agent")
    runner, workspace = broker_paths()
    history.mkdir(exist_ok=True,mode=0o700,parents=True)
    logs=Path(tempfile.mkdtemp(prefix=agent+"-",dir=history))
    work=logs/"work"
    work.mkdir()
    for name in {"claude":["projects","sessions"],"codex":["codex"],"vibe":["logs"]}[agent]:
        (logs/name).mkdir()
    args=[str(runner),"session"]
    vibe_path=""
    if agent=="vibe":
        vibe_path=(home/".local/bin/vibe").resolve(strict=True).parent
        python=(vibe_path/"python").readlink()
        if not python.is_absolute():python=(vibe_path/python).resolve(strict=True)
        args.extend(["--ro",str(vibe_path.parent),"--ro",str(python.parent.parent)])
        for name in ("auth_mechanism.json","oidc_tokens.json","oidc_tokens.sealed.json","config.toml","trusted_folders.toml","cache.toml"):
            path=home/".vibe"/name
            if path.is_file() and not path.is_symlink():
                args.extend(["--ro",str(path)])
    else:
        args.append("--"+agent)
    args.extend(["--ro",str(root),"--rw",str(logs),"--env","WS_LOGS","--env","WS_WORKDIR",
                 "--env","WS_ROOT","--env","WORKSPACE_ROOT"])
    cwd = Path.cwd()
    if not cwd.is_relative_to(root):
        if cwd.is_relative_to(home/"Projects") and cwd != home/"Projects":
            args.extend(["--ro", str(cwd)])
        else:
            cwd = root
    if review_root:args.extend(["--ro",str(review_root)])
    # The review root's runner/ links point into the pinned runtime, when installed.
    if review_root and (here/"review-runtime").is_dir():args.extend(["--ro",str(here/"review-runtime")])
    # Fix mode: the branch's and the base's worktrees, the pull request's round folder, and the
    # shared per-run Go caches the round's test sandboxes write, chosen over private ones for disk.
    # A review of someone else's pull request: its box, which holds the host's clone and, through
    # SANDBOX_STATE, the per-run Go caches its test sandboxes write, so no host run binds one the session
    # planted and the host deletes them with the box, and its round folder. The warm Go cache stays
    # read-only with the workspace in both:
    # the host's setup and test sandboxes follow what it holds, so a link planted there would reach
    # the host's files.
    rounds=[]
    if fix or review:
        for tree in (fix["head"],fix["base"]) if fix else ():
            Path(tree).resolve().relative_to((home/".codex/worktrees").resolve())
            args.extend(["--worktree",str(tree)])
        folder=(fix or review)["rounds"]
        if folder:
            folder=Path(folder)
            if folder.is_symlink() or folder.resolve().parent.parent.parent!=(root/"projects").resolve() \
                    or folder.resolve().parent.name!="reviews":
                raise ValueError(f"Refusing {folder}: not a projects/<repo>/reviews/<slug> folder")
            rounds.append(folder)
        caches=[] if review else [root/".worktrees/sandbox"]
        box=[Path(review["box"])] if review else []
        for path in box:
            if path.parent!=root/".worktrees/box":raise ValueError(f"Refusing {path}: not under .worktrees/box")
        for cache in caches+box:
            cache.mkdir(parents=True,exist_ok=True)
            if cache.is_symlink() or cache.resolve()!=cache.absolute():raise ValueError(f"Refusing {cache}: not a plain folder")
        rounds+=caches+box
        for path in rounds:args.extend(["--rw",str(path)])
        if review:args.extend(["--env","REVIEW_CLONE","--env","SANDBOX_STATE"])
    if command[0]==str(here/"ws-budget"):args.extend(["--ro",command[0]])
    # The callback must still exist when the broker outlives register().
    hook = Path(__file__).resolve().with_name("herdr-ask")
    installed = home/".local/bin/herdr-ask"
    if installed.resolve() == hook:
        hook = installed
    guard=nullcontext()
    sid=command[2] if agent=="claude" and command[1:2]==["--resume"] and len(command)>2 else None
    if sid:
        from review_chat import handoff,transcript,link_transcript
        guard=handoff(root,sid)
    with guard, register(address,agent,cap,logs):
        if sid:
            old=source[0] if source else transcript(root,sid)
            if not old or old.stem!=sid:raise ValueError("Review transcript unavailable")
            link_transcript(old,logs/"projects"/old.parent.name/old.name)
        elif source:
            import recovery
            recovery.copy_chat(source,logs)
        env=dict(os.environ,AGENT_OS_WS_ROOT=str(workspace),AGENT_OS_ASK=str(hook),
                 WS_ROOT=str(root),WORKSPACE_ROOT=str(review_root or root),
                 WS_WORKDIR=str(work),WS_LOGS=str(logs),PATH=str(home/".local/bin")+":"+os.environ["PATH"])
        if review:env.update(REVIEW_CLONE=str(review["clone"]),SANDBOX_STATE=str(Path(review["box"])/"sandbox"))
        for key in ("AGENT_OS_GITHUB","PYTHONPATH","PYTHONHOME","BASH_ENV"):
            env.pop(key,None)
        token = env.pop("OSC7577_TOKEN", None)
        from vibe_login import session_login
        with session_login(vibe_path,args,env):
            # Fix mode's folders are the only writable trees inside the workspace: none of what the host runs.
            check_mounts([runner.parent.parent, workspace/"scripts", workspace/"skills", workspace/"tools", hook], rounds)
            child=subprocess.Popen([*args,"--","/bin/bash","-c",bootstrap,"session",agent,str(vibe_path),str(home),*command],
                                   cwd=cwd,env=env)
            if token and cap is None and command[0] == agent:
                import recovery
                return wait_chat(child, lambda: recovery.wait(child, token, address, agent, logs, root, review_root))
            return wait_chat(child, child.wait)
