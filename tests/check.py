"""Offline smoke tests. No model calls or repository operations."""
import fcntl
import json
import os
import pty
import select
import termios
from pathlib import Path
import re
import shutil
import signal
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
import launch
import snapshot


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
        if name == "sheet":
            assert node["type"]=="row"
            assert [c["id"] for c in node["children"]]==["conversation-view","panel"]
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
    subprocess.run(["node", root / "tests/refresh.mjs"], check=True)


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


def check_resize():
    # A detached command has the terminal descriptors but no foreground group.
    # Simulate managed launch without a broker, credential or provider.
    probe = """
import os, signal
def resized(*_):
    width = os.get_terminal_size(1).columns
    # The next SIGWINCH can arrive while a buffered print is still flushing.
    os.write(1, str(width).encode())
    if width == 108:
        raise SystemExit(0)
signal.signal(signal.SIGWINCH, resized)
os.write(1, b'ready')
signal.alarm(5)
while True:
    signal.pause()
"""
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / ".claude").mkdir()
        master, slave = pty.openpty()
        try:
            termios.tcsetwinsize(master, (30, 120))
            argv = ["/bin/bash", "-c", launch.bootstrap, "session", "claude", "", "",
                    sys.executable, "-IB", "-c", probe]
            with subprocess.Popen(argv, env={"HOME": tmp, "WS_LOGS": tmp, "PATH": "/usr/bin:/bin"},
                                  start_new_session=True, stdin=slave, stdout=slave) as child:
                def expect(value):
                    assert select.select([master], [], [], 2)[0], f"Missing terminal update {value}"
                    assert os.read(master, 128).strip() == value
                expect(b"ready")
                for width in (71, 108):
                    termios.tcsetwinsize(master, (30, width))
                    expect(str(width).encode())
                assert child.wait(timeout=5) == 0
        finally:
            os.close(slave)
            os.close(master)


def check_profiles():
    from unittest.mock import patch
    import review_options as options
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"XDG_CONFIG_HOME":tmp}):
        data={"tasks":{"orchestrator":{"try":["example"]}},"review_profiles":{"standard":{}}}
        catalog=(data,{"example":{"lead":True}},None,None)
        ws=Path(tmp)/"project"
        prefs={"scope":"full","estimate":"10"}
        with patch.object(options,"catalog",return_value=catalog):
            def create(name,values):
                options.handle(ws,"save-profile",json.dumps({"name":name,"options":values}))
            create("Full check",prefs)
            for name,values in (("full CHECK",{}),("Standard",{}),("../example",{}),
                                ("head",{"head":"a"*40}),("dir",{"output":"out"}),("bad",{"width":"invalid"})):
                try:create(name,values)
                except ValueError:pass
                else:raise AssertionError(name)
            assert options.handle(ws,"profile","Full check")==prefs
            assert options.defaults(ws)=={} and not options.saved_profiles(ws.parent)
            assert options.saved_profiles(ws)=={"Full check":prefs}


def check_background_jobs():
    from unittest.mock import patch
    import review_options as api
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"XDG_STATE_HOME":tmp}):
        workspace=Path(tmp)/"workspace"
        workspace.mkdir()
        view=Path(tmp)/"profile"
        scripts=view/"runner"
        scripts.mkdir(parents=True)
        runner=scripts/"review-start.sh"
        target="example/repo#41"
        fixture={"target":target,"scope":"lean","width":"wide","head":"a"*40,"cost":6}
        runner.write_text("""#!/bin/sh
test "$WORKSPACE_ROOT" = "$PWD" && test -d "$PWD" && test -f "$PWD/workspace.flag" || exit 2
printf '%s\\n' "$@" > flags
while [ ! -e released ]; do sleep 0.03; done
case "$*" in
 *prefill*) echo ':: prefill """+json.dumps(fixture)+"""';;
 *--expect-head*) echo ":: workers projects/example/reviews/41-change/1-aaaaaaaaa";;
 *) echo "review-start: above limit"; exit 4;;
esac
""")
        (workspace/"workspace.flag").touch()
        runner.chmod(0o700)
        def wait_for(state):
            end=time.monotonic()+4
            while time.monotonic()<end:
                rows=api.jobs(workspace)
                if len(rows)==1 and rows[0]["state"]==state:return rows[0]
                time.sleep(.03)
            raise AssertionError(rows)
        with patch.object(api,"supports_prefill",return_value=True), patch.object(api,"pull_info",return_value=(False,fixture["head"])) as info, \
                patch.object(api,"prepare",return_value=([],view)) as prepare:
            api.enqueue(workspace,"prefill",target,'{"estimate":"10"}')
            wait_for("planning")
            for mode,ref in [("review",target),("review",target+" --past-ceiling"),("post",target)]:
                try:api.enqueue(workspace,mode,ref,"{}")
                except ValueError:pass
                else:raise AssertionError((mode,ref))
            (workspace/"released").touch()
            job=wait_for("ready")
            assert job["plan"]==fixture
            assert (workspace/"flags").read_text().splitlines()==["--ceiling","10","prefill",target]
            prepare.return_value=(["--expect-head",fixture["head"],"full"],view)
            api.enqueue(workspace,"review",target,'{"scope":"full"}')
            wait_for("finished")
            assert (workspace/"flags").read_text().splitlines()==["--ceiling","50","--expect-head",fixture["head"],"full",target]
            prepare.return_value=([],view)
            api.enqueue(workspace,"review",target,"{}")
            assert wait_for("decision")["reason"]=="budget"
            path=next(api.location(workspace,"state").glob("jobs/*/job.json"))
            api.write(path,{**job,"state":"planning"})
            assert api.jobs(workspace)[0]["state"]=="failed"
            # Historical own-PR failures have settings but no Claude session.
            old={**job,"state":"failed","message":api.OWN_REFUSAL}
            api.write(path,old)
            failed=api.jobs(workspace)[0]
            assert failed["reason"]=="own" and failed["own"] and "No chat" in failed["message"]
            assert json.loads(path.read_text())==old
            info.return_value=True,fixture["head"]
            with patch.object(api.os,"fork",side_effect=AssertionError("must open a terminal instead")):
                assert api.enqueue(workspace,"loop",target,"{}")=={"route":"fix","head":fixture["head"]}
                try:api.enqueue(workspace,"loop",target,json.dumps({"head":"b"*40}))
                except ValueError as e:assert "changed" in str(e)
                else:raise AssertionError("accepted a stale plan")
            api.enqueue(workspace,"prefill",target,"{}")
            assert prepare.call_args.kwargs["own_plan"]
            assert wait_for("ready")["own"]
            assert (workspace/"flags").read_text().splitlines()==["--ceiling","50","prefill",target]

            with patch.object(api,"current_skills",return_value=True):
                prepare.return_value=(["--profile","custom","full"],view)
                api.enqueue(workspace,"review",target,'{"scope":"full"}')
                wait_for("finished")
                assert (workspace/"flags").read_text().splitlines()==[
                    "--ceiling","50","--read-only","--expect-head",fixture["head"],"--profile","custom","full",target]

        # A projection for the author's own PR cannot fall through to review workers.
        script="""AUTHOR=dev
PREFILL=$1
gh(){ echo dev; }
[ "$AUTHOR" != "$(gh api user --jq .login)" ] || { echo "review-start: the user's own pull request takes the loop of skills/review/own-pr.md" >&2; exit 2; }
if true; then
  echo ${PLAN:+--plan-only} --scope "$SCOPE" --preset "$PRESET" --own-pr no
  printf ':: prefill %s' plan
  [ -z "$PLAN" ] || exit 0
fi
echo workers
"""
        plan=api.own_projection(script)
        assert "workers" not in plan
        for arg,rc in (("1",0),("",2)):
            run=subprocess.run(["bash","-s","--",arg],input=plan,text=True,capture_output=True)
            assert run.returncode==rc and ("--plan-only" in run.stdout)==(rc==0)
            if not rc:assert "--own-pr yes" in run.stdout
        try:api.own_projection(script.replace("exit 0","exit 1"))
        except ValueError:pass
        else:raise AssertionError("unrecognized runner accepted")


def check_own_session():
    from unittest.mock import patch
    import session as client
    import fix_mode
    import review_options as api
    target="example/sample#7"
    prefs={"head":"a"*40,"estimate":"12","profile":"custom"}
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"XDG_STATE_HOME":tmp}):
        workspace=Path(tmp)/"project"
        fix={"target":target,"rounds":workspace/"rounds","head":workspace/"head","base":workspace/"base"}
        pr={"head":{"sha":prefs["head"]}}
        with patch.object(client,"root",workspace),patch.object(client,"launch",return_value=0) as launch_cli, \
                patch.object(client,"prepare",return_value=(["--profile","custom"],None)) as prepare, \
                patch.object(fix_mode,"pull",return_value=pr),patch.object(fix_mode,"own",return_value=False) as own, \
                patch.object(fix_mode,"prepare",return_value=fix) as tree,patch.object(fix_mode,"git",return_value=prefs["head"]), \
                patch.object(fix_mode,"pending"),patch.object(fix_mode,"finish_rounds"),patch.object(client,"on_hangup"), \
                patch.object(client.signal,"signal"):
            # Exercise the actual command handed to the managed session without opening an agent.
            for app,flags in (("claude",["--effort","high"]),("vibe",["--thinking","high"]),
                              ("codex",["-c",'model_reasoning_effort="high"'])):
                plan=dict(model="sample",harness=app,effort="high",prompt="Do the work")
                result=subprocess.CompletedProcess([],0,json.dumps(plan))
                with patch.object(client.subprocess,"run",return_value=result) as run:
                    assert client.start("t1",app,"change","{}")==0
                    assert run.call_args.args[0][-2:]==["launch","{}"]
                    cmd=[app]+(["--no-daemon"] if app=="codex" else [])
                    assert launch_cli.call_args.args[:3]==("t1",app,cmd+["--model","sample",*flags,plan["prompt"]])
                    launch_cli.reset_mock()
                    try:client.start("t1","vibe" if app=="claude" else "claude","change","{}")
                    except SystemExit:pass
                    else:raise AssertionError("stale lead accepted")
                    launch_cli.assert_not_called()
            def start(head):
                return client.start("t1","claude","fix",target,json.dumps({**prefs,"head":head}))
            for is_own,head in ((False,prefs["head"]),(True,"b"*40)):
                own.return_value=is_own
                try:start(head)
                except SystemExit:pass
                else:raise AssertionError("ownership and revision must match")
            tree.assert_not_called()
            launch_cli.assert_not_called()
            path=api.location(workspace,"state")/"jobs"/api.digest(target)/"job.json"
            api.write(path,{"target":target,"state":"failed","message":api.OWN_REFUSAL})
            assert start(prefs["head"])==0 and not api.jobs(workspace)
            prepare.assert_called_once_with(workspace,prefs,batch=False,launch=True)
            assert launch_cli.call_args.kwargs["fix"]==fix
            args=launch_cli.call_args.args[2]
            assert "--session-id" in args and args[-1]=="/ws:review --profile custom "+target
            assert "USD 12" in args[2] and "--own-pr yes --loop" in args[2]


def check_push_diff():
    from unittest.mock import patch
    import session
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"XDG_RUNTIME_DIR":tmp}):
        project=Path(tmp).resolve()
        def git(*args):
            return subprocess.check_output(["git","-C",str(project),"-c","core.hooksPath=/dev/null",
                "-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false",*args],text=True).strip()
        git("init","--quiet")
        git("remote","add","origin","https://github.com/example/repo.git")
        file=project/"value.txt"
        file.write_text("one\n")
        git("add","value.txt")
        git("commit","--quiet","-m","First")
        file.write_text("two\n")
        git("commit","-qam","Second")
        line=git("log","--oneline","-1","--no-decorate")
        file.write_text("not submitted\n")
        git("commit","-qam","Third")
        item=dict(id="q",title="Push to example/repo (private), branch demo",
                  details=f"Commits:\n{line}\n\nFiles (1):\nvalue.txt")
        with patch.object(session,"root",project),patch.object(session,"api",return_value=item) as read:
            result=session.push_diff("q")
            diff=Path(result["path"]).read_text()
            assert "+two" in diff and "-one" in diff and "not submitted" not in diff
            assert all(call.args==("details","q") for call in read.call_args_list)
            item["title"]+=" then update team/widget#12 (private)"
            item["details"]+="\n\nPR edit after push\n== pr-body.md\nTarget: https://github.com/team/widget/pull/12\n"
            sha=line.split()[0]
            first=git("log","--oneline","-1","--no-decorate","HEAD~2")
            item["details"]=item["details"].replace(line,line+"\n"+first)
            assert Path(result["path"]).stat().st_mode&0o777==0o400
            only=session.push_diff("q",sha)
            assert Path(only["path"]).read_text().partition("\n")[2]==diff.partition("\n")[2]
            both=Path(session.push_diff("q")["path"]).read_text()
            assert "+one" in both and "+two" in both and "not submitted" not in both
            for unrelated in [git("rev-parse","--short","HEAD"),sha[:4],"--all"]:
                try:session.push_diff("q",unrelated)
                except ValueError:pass
                else:raise AssertionError("Unlisted commit accepted")
            assert all(call.args==("details","q") for call in read.call_args_list)
            item["details"]=item["details"].replace("Second","Wrong subject")
            try:session.push_diff("q")
            except ValueError:pass
            else:raise AssertionError("Wrong commit accepted")

            # A stale fork gains a side branch through a merge. The short comparison
            # includes only what differs from that merged parent, including earlier edits.
            original=git("branch","--show-current")
            git("checkout","-qb","side","HEAD~1")
            (project/"other").write_text("from side\n")
            git("add","other")
            git("commit","-qm","Side work")
            base=git("rev-parse","HEAD")
            git("update-ref","refs/remotes/origin/develop",base)
            git("checkout","-q",original)
            git("merge","--quiet","--no-ff","-m","Merge side","side")
            file.write_text("final\n")
            git("commit","-qam","Local work")
            tip=git("rev-parse","HEAD")
            log=git("log","--oneline","--no-decorate","side^..HEAD")
            item["details"]=f"Commits:\n{log}\n\nFiles (2):\nother\nvalue.txt"
            info=session.push_diff("q",summary=True)
            assert info==dict(base=base,tip=tip,direct=2,merges=1,imported=1,
                              branch="develop",files=1,added=1,removed=1),info
            delta=Path(session.push_diff("q",f"base-{base}-{tip}")["path"]).read_text()
            assert "+final" in delta and "-two" in delta and "from side" not in delta
            try:session.push_diff("q",f"base-{tip}-{base}")
            except ValueError:pass
            else:raise AssertionError("Mismatched endpoints accepted")
            assert all(call.args==("details","q") for call in read.call_args_list)


def check_reviews():
    # Two independent sessions can review the same target before a log exists, the second from a
    # sandboxed review's box.
    with tempfile.TemporaryDirectory() as tmp:
        first, second = (Path(tmp)/name for name in ("first","second"))
        def start(tree, box=False):
            folder = tree/(".worktrees/box/example-project-12/scratch" if box else ".worktrees/scratch/example-project-12")
            folder = folder/"profiles/small/head"
            folder.mkdir(parents=True)
            rd = tree/"projects/example/reviews/12-change/1-aaaaaaa"
            rd.mkdir(parents=True)
            lock = (folder/".review.lock").open("w")
            fcntl.flock(lock,fcntl.LOCK_EX)
            (folder/"description.md").write_text("# fix(core): handle missing values\n\nDetails")
            (folder/"judge-args.json").write_text(json.dumps(dict(repo="example/project",round_dir=str(rd))))
            return lock,folder,rd
        a,folder,rd = start(first)
        b,boxed,_ = start(second, box=True)
        with a,b:
            rows = snapshot.latest(snapshot.reviews(first)+snapshot.reviews(second))
            assert len(rows)==2 and rows[0]["run"]!=rows[1]["run"]
            assert all(r["active"] and r["stage"]=="Design judge" and "path" not in r for r in rows)
            assert all(r["title"]=="fix(core): handle missing values" for r in rows)
            key = snapshot.reviews(first)[0]["run"]
            route="early/"+key
            assert not snapshot.reviews(second,key)
            assert "roundKey" not in snapshot.reviews(first)[0]
            (rd/"plan.md").write_text("Example plan")
            (rd/"design-comment.md").symlink_to(rd/"plan.md")
            def request(arg):
                return subprocess.run([root/"adapters/ws-reviews",arg],text=True,capture_output=True,
                                      env=dict(os.environ,WS_ROOT=str(first)))
            assert request("early/missing").returncode
            assert any(r.get("run")==key for r in json.loads(request("runs").stdout))
            assert json.loads(request(route).stdout)["documents"]=={"plan.md":"Example plan"}
            (folder/"round").mkdir()
            (folder/"round/args.json").write_text(json.dumps(dict(pr="example/project#12",
                round_dir=str(rd.relative_to(first)))))
            (rd/"run-local.log").write_text("11:25:00 start find:example on example\n")
            row = snapshot.reviews(first)[0]
            assert row["run"]==key and row["path"]==str(rd.relative_to(first))
            assert json.loads(request(route).stdout)=={"next":row["path"]}
        assert not snapshot.reviews(first)[0]["active"]
        assert not snapshot.reviews(second)
        other=second/"projects/example/reviews/12-change/1-aaaaaaa"
        (other/"design.metrics.json").write_text("{}")
        assert snapshot.reviews(second)[0]["stage"]=="Design judge ended"
        (other/"plan.md").write_text("**Design: doubtful. The round is on hold until you decide.**")
        assert snapshot.reviews(second)[0]["stage"]=="Needs decision"
        # An archived plan can move independently of its linked checkout.
        from unittest.mock import patch
        saved = Path(tmp)/"main"/other.relative_to(second)
        saved.parent.mkdir(parents=True)
        other.rename(saved)
        record=boxed/"judge-args.json"
        record.write_text(json.dumps(dict(repo="example/project",round_dir=str(other),sha="a"*40)))
        profile=saved/"review-profile.json"
        with patch.object(snapshot,"root",Path(tmp)/"main"):
            profile.write_text(json.dumps({"head":"a"*39+"b"}))
            assert not snapshot.reviews(second)
            profile.write_text(json.dumps({"head":"a"*40}))
            item,=snapshot.reviews(second)
            assert item["moved"] and item["stage"]=="Needs decision" and not item["active"]


def check_review_box():
    # A review chat's box goes once its last chat ends, following no link the sandbox left in it.
    import fix_mode
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp).resolve()
        outside = tmp/"outside"
        outside.mkdir()
        (outside/"kept").write_text("kept")
        box = tmp/".worktrees/box/example-project-12"
        (box/"scratch/head").mkdir(parents=True)
        (box/"scratch/link").symlink_to(outside)
        (box/"scratch/head/f").write_text("x")
        (box/"scratch/head").chmod(0o500)
        first, second = fix_mode.hold_box(box), fix_mode.hold_box(box)
        fix_mode.remove_box(tmp, box, first)
        assert box.is_dir()
        fix_mode.remove_box(tmp, box, second)
        assert not box.exists() and (outside/"kept").read_text() == "kept"
        for bad in (tmp/"elsewhere", tmp/".worktrees/box/link"):
            bad.symlink_to(outside) if bad.name == "link" else bad.mkdir()
            try:
                fix_mode.remove_box(tmp, bad, os.open(os.devnull, os.O_RDONLY))
                raise AssertionError(f"{bad} removed")
            except ValueError:
                assert bad.exists()


def check_hangup():
    # Herdr closes a pane with SIGHUP, SIGTERM half a second later, then SIGKILL: the chat's exit step
    # still runs, once the chat has stopped.
    script = r'''
import subprocess, sys
from pathlib import Path
sys.path[:0] = sys.argv[1:3]
import launch
marker = Path(sys.argv[3])
try:
    launch.on_hangup()
    chat = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    # Do not send SIGHUP until wait_chat can attach the child to Hangup.
    def wait_until_closed():
        print("ready", flush=True)
        return chat.wait()
    launch.wait_chat(chat, wait_until_closed)
except launch.Hangup as e:
    launch.outlive(e.chat, marker.with_suffix(".log"), grace=1)
    print("exit step")
    marker.with_suffix(".tmp").write_text(f"chat alive: {launch.alive(e.chat.pid)}")
    marker.with_suffix(".tmp").replace(marker)
'''
    with tempfile.TemporaryDirectory() as tmp:
        marker = Path(tmp)/"marker"
        proc = subprocess.Popen([sys.executable, "-IBc", script, str(mods/"workspace-plus/bin"), str(root/"adapters"),
                                 str(marker)], stdout=subprocess.PIPE, text=True, start_new_session=True)
        assert proc.stdout.readline() == "ready\n"
        for sig in (signal.SIGHUP, signal.SIGTERM, signal.SIGKILL):
            proc.send_signal(sig)
            time.sleep(0.5)
        proc.wait()
        deadline = time.monotonic() + 15
        while not marker.exists() and time.monotonic() < deadline:
            time.sleep(0.2)
        assert marker.exists(), "no exit step after the hangup"
        assert marker.read_text() == "chat alive: False", marker.read_text()
        assert marker.with_suffix(".log").read_text() == "exit step\n"


def check_review_source():
    from contextlib import chdir, redirect_stdout
    from io import StringIO
    import runpy
    from unittest.mock import patch
    with tempfile.TemporaryDirectory() as tmp, chdir(tmp):
        tree = Path.cwd()
        key = "projects/example/reviews/12-change/1-aaaaaaa"
        folder = tree / ".worktrees/scratch/example"
        head = folder / "head"
        (head/".git").mkdir(parents=True)
        (head/"a file.py").write_text("first\nsecond")
        (head/"alias").symlink_to(head/"a file.py")
        (tree/key).mkdir(parents=True)
        args = dict(round_dir=key, scratch=str(folder/"round/job"), pr_head="a"*40)
        (tree/key/"launch.json").write_text(json.dumps(dict(args=args)))
        def request(file, line, revision=b"a"*40, blob=b"original"):
            def git(cmd, **kw):
                if cmd[3]=="worktree":return b""
                assert cmd[:3]==["git","-C",str(head)]
                if cmd[3:]==["rev-parse","HEAD"]:return revision
                if cmd[3:]==["rev-parse","--verify",args["pr_head"]+":"+file]:return b"original"
                assert cmd[3:]==["hash-object","--no-filters","--",file]
                return blob
            output=StringIO()
            with patch.dict(os.environ,WS_ROOT=str(tree)), patch.object(sys,"path",sys.path.copy()), \
                 patch.object(sys,"argv",["ws-reviews","source",key,file,str(line)]), \
                 patch.object(subprocess,"check_output",git), redirect_stdout(output):
                runpy.run_path(str(root/"adapters/ws-reviews"))
            return json.loads(output.getvalue())
        assert request("a file.py",2)==dict(path=str(head/"a file.py"),line=2,revision=args["pr_head"])
        for params in [("alias",1),("../head/a file.py",1),("a file.py",0),("a file.py",3),
                       ("a file.py",1,b"b"*40),("a file.py",1,b"a"*40,b"changed")]:
            try:request(*params)
            except SystemExit as error:assert error.code
            else:raise AssertionError(params)



def check_recovery():
    from unittest.mock import patch
    import recovery
    sid = "11111111-1111-4111-8111-111111111111"
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, HC_TERMINAL_ID="t1"), \
            patch.object(launch, "history", Path(tmp)), patch.object(approvals, "sessions", return_value=[]), \
            patch.object(launch, "launch") as start:
        for agent, tail, argv in [
            ("claude", f"projects/test/{sid}.jsonl", ["claude", "--resume", sid]),
            ("codex", f"codex/sessions/2026/12/19/rollout-{sid}.jsonl", ["codex", "--no-daemon", "resume", sid]),
            ("vibe", f"logs/session/unified/{sid}", ["vibe", "--resume", sid]),
        ]:
            relative = f"{agent}-one/{tail}"
            source = Path(tmp)/relative
            record = source/"CURRENT" if agent == "vibe" else source
            record.parent.mkdir(parents=True)
            record.write_text("original")
            recovery.restore("t1", agent, sid, relative, tmp, "-")
            start.assert_called_once_with("t1", agent, argv, Path(tmp), review_root=None,
                                          source=(source, Path(tail)))
            if agent!="claude":
                recovery.copy_chat(start.call_args.kwargs["source"], Path(tmp)/"new")
                assert (Path(tmp)/"new"/record.relative_to(Path(tmp)/(agent+"-one"))).read_text() == "original"
            start.reset_mock()
            for addr, key in [("t2", sid), ("t1", "2"+sid[1:])]:
                try:
                    recovery.restore(addr, agent, key, relative, tmp, "-")
                except ValueError:
                    pass
                else:
                    raise AssertionError("Mismatched terminal or session accepted")
            start.assert_not_called()


def check_installed_reader():
    # An uninstalled checkout can use the trusted local reader. Node must
    # never have to probe a missing bundled directory under --permission.
    with tempfile.TemporaryDirectory() as tmp:
        home=Path(tmp)
        tree=home/"workspace"
        (tree/"projects").mkdir(parents=True)
        for name in ("ws-reviews","round.mjs","findings.mjs"):
            shutil.copy(root/"adapters"/name,home/name)
        env=dict(os.environ,HOME=tmp,WS_ROOT=str(tree))
        reader=home/".local/share/agent-workspace/review-reader/rounds.ts"
        reader.parent.mkdir(parents=True)
        reader.write_text("export const findRounds=()=>[];")
        assert json.loads(subprocess.check_output([home/"ws-reviews","history"],env=env))==[]


def check_handoff():
    from contextlib import nullcontext
    from unittest.mock import patch
    import review_chat as chat
    sid="11111111-1111-4111-8111-111111111111"
    key="projects/sample/reviews/demo/1-abcdef012"
    with tempfile.TemporaryDirectory() as tmp:
        tree=Path(tmp)/"project"
        (tree/key).mkdir(parents=True)
        history=Path(tmp)/".local/state/agent-workspace/chats"
        cli=Path(tmp)/"claude"
        cli.write_text('#!/bin/sh\n[ -t 0 ] && [ -t 1 ] || exit 2\nprintf "%s\\n" "$@" > "$HOME/request"\n')
        cli.chmod(0o700)
        with patch.dict(os.environ,HOME=tmp,PATH=tmp,OSC7577_TOKEN="",XDG_STATE_HOME=tmp), \
                patch.object(launch,"history",history),patch.object(approvals,"sessions",return_value=[]), \
                patch.object(chat,"origin",return_value=sid):
            native=chat.logs(tree)/(sid+".jsonl")
            source=history/"claude-one/projects"/native.parent.name/native.name
            source.parent.mkdir(parents=True)
            source.write_text("one\n")
            def refused():
                try:chat.desktop(tree,key,sid)
                except ValueError:return
                raise AssertionError("unexpected Desktop handoff")
            with patch.object(chat,"active",return_value=42):refused()
            with chat.handoff(tree,sid):refused()
            assert not native.exists() and not (Path(tmp)/"request").exists()
            assert chat.desktop(tree,key,sid)=={"opened":True}
            assert (Path(tmp)/"request").read_text().splitlines()==["--desktop","--resume",sid]
            assert source.samefile(native)
            with native.open("a") as f:f.write("two\n")
            command=chat.command(tree,key,sid)
            assert command==["claude","--resume",sid]
            with patch.object(launch,"broker_paths",return_value=(tree/"runner",tree)), \
                    patch.object(launch,"register",return_value=nullcontext()),patch.object(launch,"check_mounts"), \
                    patch.object(subprocess,"Popen") as popen:
                popen.return_value.wait.return_value=0
                assert launch.launch("t1","claude",command,tree)==0
                resumed=Path(popen.call_args.kwargs["env"]["WS_LOGS"])/"projects"/native.parent.name/native.name
                assert resumed.samefile(native) and resumed.read_text()=="one\ntwo\n"
                assert popen.call_args.args[0][-3:]==command
            with resumed.open("a") as f:f.write("three\n")
            assert native.read_text()=="one\ntwo\nthree\n"
            native.unlink()
            native.write_text("different\n")
            try:chat.link_transcript(source,native)
            except ValueError:pass
            else:raise AssertionError("divergent transcript replaced")
            assert native.read_text()=="different\n" and resumed.samefile(source)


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
    check_profiles()
    check_background_jobs()
    check_own_session()
    check_push_diff()
    check_reviews()
    check_review_box()
    check_hangup()
    check_review_source()
    subprocess.run([sys.executable, "-IB", root/"tests/check_coverage.py"], check=True)
    check_resize()
    check_recovery()
    check_installed_reader()
    check_handoff()
    check_inbox()
    print("Layout, shortcuts and isolated approval checks passed")
    if shutil.which("herdr-app"):
        for mod in sorted(mods.iterdir()):
            if (mod / "mod.json").is_file():
                subprocess.run(["herdr-app", "check", mod], check=True)
    else:
        print("Skipped native checks because herdr-app is missing")
