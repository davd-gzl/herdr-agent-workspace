"""Host launcher for local Herdr sessions. The broker and callback stay off the mount list."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
from approvals import register

here=Path(__file__).resolve().parent
broker=here/"session-broker"
home=Path.home()
history=home/".local/state/agent-workspace/chats"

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
exec "$@"
'''

def launch(address,agent,command,root,cap=None,review_root=None):
    if agent not in ("claude","codex","vibe"):raise ValueError("Unknown agent")
    history.mkdir(exist_ok=True,mode=0o700,parents=True)
    logs=Path(tempfile.mkdtemp(prefix=agent+"-",dir=history))
    work=logs/"work"
    work.mkdir()
    for name in {"claude":["projects","sessions"],"codex":["codex"],"vibe":["logs"]}[agent]:
        (logs/name).mkdir()
    args=[str(broker/"bin/agent-os"),"session"]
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
    if agent=="claude" and command[1:2]==["--resume"]:
        sid=command[command.index("--resume")+1]
        from review_chat import transcript
        old=transcript(root,sid)
        if not old:raise ValueError("Review transcript unavailable")
        dest=logs/"projects"/old.parent.name
        dest.mkdir()
        shutil.copyfile(old,dest/old.name)
    args.extend(["--ro",str(root),"--rw",str(logs),"--env","WS_LOGS","--env","WS_WORKDIR",
                 "--env","WS_ROOT","--env","WORKSPACE_ROOT"])
    if review_root:args.extend(["--ro",str(review_root)])
    if command[0]==str(here/"ws-budget"):args.extend(["--ro",command[0]])
    with register(address,agent,cap,logs) as hook:
        env=dict(os.environ,AGENT_OS_WS_ROOT=str(broker),AGENT_OS_ASK=str(hook),
                 WS_ROOT=str(root),WORKSPACE_ROOT=str(review_root or root),
                 WS_WORKDIR=str(work),WS_LOGS=str(logs),PATH=str(home/".local/bin")+":"+os.environ["PATH"])
        for key in ("AGENT_OS_GITHUB","WS_GRANTS","PYTHONPATH","PYTHONHOME","BASH_ENV"):
            env.pop(key,None)
        from vibe_login import session_login
        with session_login(vibe_path,args,env):
            child=subprocess.Popen([*args,"--","/bin/bash","-c",bootstrap,"session",agent,str(vibe_path),str(home),*command],
                                   cwd=root,env=env)
            while True:
                try:return child.wait()
                except KeyboardInterrupt:continue
