"""Offline smoke tests. No model calls or repository operations."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

root = Path(__file__).resolve().parents[1]
mods = root / "mods"
sys.dont_write_bytecode = True
sys.path[:0] = [str(mods / "workspace-plus/bin"), str(root / "adapters")]
import approvals
import publish


def check_layout():
    data = json.loads((root / "layouts/agent-workspace-plus.json").read_text())
    mode = data["options"]["agent_mode"]
    assert mode["default"] == "standalone"
    assert {item["value"] for item in mode["choices"]} == {"workspace", "standalone"}
    assert mode["set"] == {"standalone": {"desk": {"hidden": True}, "review-progress": {"hidden": True}}}
    ids = set()

    def walk(node):
        name = node.get("id")
        if name:
            assert name not in ids, name
            ids.add(name)
        if name == "review-split":
            assert node["type"] == "row"
            assert [c["id"] for c in node["children"]] == ["sheet", "review-progress"]
            assert node["children"][1]["hidden"]
        if name == "conversation-view":
            assert node["active"] == "main"
            assert [c["id"] for c in node["children"]] == ["main", "start"]
            assert node["children"][1]["content"] == {"mod":"workspace-plus","props":{"start":True}}
        assert not str(name).startswith("talk-")
        assert not {"terminal", "owner_tab", "owner_pane"}.intersection(
            node.get("content", {}).get("props", {}))
        for child in node.get("children", []):
            walk(child)

    walk(data)
    assert {"desk", "conversation-view", "main", "desk-bar", "panel-body", "review-split", "review-progress"} <= ids
    palette = json.loads((mods / "workspace-plus/mod.json").read_text())["palette"]
    shortcuts = json.loads((root / "keys.json").read_text())["layout:agent-workspace-plus"]
    assert set(shortcuts.values()) <= {item["command"] for item in palette}
    for path in (*mods.rglob("*.js"), *root.glob("adapters/*.mjs")):
        subprocess.run(["node", "--check", path], check=True)
        for module in re.findall(r'from ["\'](\./[^"\']+)["\']', path.read_text()):
            assert (path.parent / module).is_file(), (path, module)
    for path in (*mods.rglob("*.py"), *root.glob("adapters/*.py"),
                 *root.glob("adapters/ws-*"), *mods.glob("workspace-plus/bin/*")):
        if path.is_file():
            compile(path.read_bytes(), str(path), "exec")
    subprocess.run(["node", root / "tests/chat.mjs"], check=True)
    subprocess.run(["node", root / "tests/start.mjs"], check=True)
    subprocess.run(["node", root / "tests/progress.mjs"], check=True)


def check_missing_broker():
    # A managed launch in an empty home must stop before invoking any CLI.
    with tempfile.TemporaryDirectory() as tmp:
        host = Path(tmp) / ".local/share/agent-workspace"
        host.parent.mkdir(parents=True)
        host.symlink_to(root / "adapters")
        for agent in ("claude", "codex", "vibe"):
            result = subprocess.run(
                [sys.executable, "-IB", mods / "workspace-plus/bin/ws-session", "start", agent],
                env={"HOME": tmp, "PATH": "/usr/bin:/bin"}, cwd=tmp,
                capture_output=True, text=True, timeout=5,
            )
            assert result.returncode != 0
            assert result.stderr.strip() == "Install agent-os with asynchronous session support (ws-status)", result.stderr


def check_inbox():
    # Redirect both implementations before making a single request.
    with tempfile.TemporaryDirectory() as tmp:
        approvals.base = publish.base = Path(tmp) / "inbox"
        approvals.private()
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = {name: pool.submit(publish.ask, name, name + " details")
                    for name in ("First", "Second")}
            try:
                for _ in range(200):
                    pending = {r["title"]: r["id"] for group in publish.api("list")
                               for r in group["requests"]}
                    if len(pending) == 2:
                        break
                    time.sleep(.01)
                assert set(pending) == set(jobs)
                assert publish.api("details", pending["First"])["details"] == "First details"
                publish.api("decide", pending["Second"], "deny")
                assert jobs["Second"].result(timeout=2) == 1 and not jobs["First"].done()
                publish.api("decide", pending["First"], "allow")
                assert jobs["First"].result(timeout=2) == 0
                assert not publish.api("list")
            finally:
                for group in publish.api("list"):
                    for item in group["requests"]:
                        publish.api("decide", item["id"], "deny")


if __name__ == "__main__":
    check_layout()
    check_missing_broker()
    check_inbox()
    print("Layout, shortcuts and isolated approval checks passed")
    if shutil.which("herdr-app"):
        for mod in sorted(mods.iterdir()):
            if (mod / "mod.json").is_file():
                subprocess.run(["herdr-app", "check", mod], check=True)
    else:
        print("Skipped native checks because herdr-app is missing")
