"""Host launcher for local Herdr sessions. The broker and callback stay off the mount list."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
from approvals import register

here=Path.home()/".local/share/agent-workspace"
home=Path.home()
history=home/".local/state/agent-workspace/chats"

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

def launch(address,agent,command,root,cap=None,review_root=None,source=None):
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
    if source:
        import recovery
        recovery.copy_chat(source, logs)
    elif agent=="claude" and command[1:2]==["--resume"]:
        sid=command[command.index("--resume")+1]
        from review_chat import transcript
        old=transcript(root,sid)
        if not old:raise ValueError("Review transcript unavailable")
        dest=logs/"projects"/old.parent.name
        dest.mkdir()
        shutil.copyfile(old,dest/old.name)
    args.extend(["--ro",str(root),"--rw",str(logs),"--env","WS_LOGS","--env","WS_WORKDIR",
                 "--env","WS_ROOT","--env","WORKSPACE_ROOT"])
    cwd = Path.cwd()
    if not cwd.is_relative_to(root):
        if cwd.is_relative_to(home/"Projects") and cwd != home/"Projects":
            args.extend(["--ro", str(cwd)])
        else:
            cwd = root
    if review_root:args.extend(["--ro",str(review_root)])
    if command[0]==str(here/"ws-budget"):args.extend(["--ro",command[0]])
    # The callback must still exist when the broker outlives register().
    hook = Path(__file__).resolve().with_name("herdr-ask")
    installed = home/".local/bin/herdr-ask"
    if installed.resolve() == hook:
        hook = installed
    with register(address,agent,cap,logs):
        env=dict(os.environ,AGENT_OS_WS_ROOT=str(workspace),AGENT_OS_ASK=str(hook),
                 WS_ROOT=str(root),WORKSPACE_ROOT=str(review_root or root),
                 WS_WORKDIR=str(work),WS_LOGS=str(logs),PATH=str(home/".local/bin")+":"+os.environ["PATH"])
        for key in ("AGENT_OS_GITHUB","PYTHONPATH","PYTHONHOME","BASH_ENV"):
            env.pop(key,None)
        token = env.pop("OSC7577_TOKEN", None)
        from vibe_login import session_login
        with session_login(vibe_path,args,env):
            child=subprocess.Popen([*args,"--","/bin/bash","-c",bootstrap,"session",agent,str(vibe_path),str(home),*command],
                                   cwd=cwd,env=env)
            while True:
                try:
                    if token and cap is None and command[0] == agent:
                        import recovery
                        return recovery.wait(child, token, address, agent, logs, root, review_root)
                    return child.wait()
                except KeyboardInterrupt:continue
