"""Provide one Vibe session its own saved login, without mounting the desktop bus."""
from contextlib import contextmanager
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
from threading import Thread


def serve(fd):
    # This process runs under Vibe's Python, outside the sandbox. There is
    # no request protocol. Only Vibe's configured provider is resolved.
    from vibe.utils.api_keys import resolve_api_key

    with socket.socket(fileno=fd) as listener:
        listener.settimeout(30)
        try:
            peer, _ = listener.accept()
        finally:
            Path(listener.getsockname()).unlink(missing_ok=True)
    with peer:
        key = resolve_api_key("MISTRAL_API_KEY")
        if key:
            peer.sendall(key.encode("utf-8"))


@contextmanager
def session_login(vibe_bin, args, env):
    if not vibe_bin:
        yield
        return
    runtime = Path("/run/user") / str(os.getuid())
    with tempfile.TemporaryDirectory(dir=runtime, prefix="vibe-") as folder:
        path = Path(folder)
        shutil.copyfile(Path(__file__).with_name("vibe_keyring.py"), path/"vibe_keyring.py")
        host = dict(env)
        if (runtime/"bus").is_socket():
            host.setdefault("DBUS_SESSION_BUS_ADDRESS", "unix:path=" + str(runtime/"bus"))
        env.pop("MISTRAL_API_KEY", None)
        env["WS_VIBE_LOGIN"] = folder
        args.extend(["--ro", folder, "--env", "WS_VIBE_LOGIN"])
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(str(path/"login"))
            listener.listen(1)
            fd = listener.fileno()
            server = subprocess.Popen(
                [vibe_bin/"python", "-IB", __file__, str(fd)], pass_fds=(fd,),
                env=host, cwd=Path.home(), stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        # Reap the short-lived helper while an interactive chat stays open.
        waiter = Thread(target=server.wait, daemon=True)
        waiter.start()
        try:
            yield
        finally:
            if server.poll() is None:
                server.terminate()
            waiter.join()


if __name__ == "__main__":
    serve(int(sys.argv[1]))
