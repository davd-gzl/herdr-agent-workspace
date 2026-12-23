"""Read the local review runner's artifacts. Never import or run project code."""
import fcntl
import hashlib
import os
import subprocess
import json
import re
from pathlib import Path

root = Path.cwd()


def running(lock):
    # review-start.sh holds this exclusive lock throughout the run.
    if not lock.is_file():
        return False
    with lock.open("rb") as fd:
        try:
            fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
    return False


def token(value):
    return hashlib.sha256(str(value).encode()).hexdigest()[:24]


def workspaces():
    # A client supplies an opaque ID, never a directory to scan or execute.
    trees = {"": root}
    try:
        listing = subprocess.check_output(["git", "-C", str(root), "worktree", "list",
                                           "--porcelain", "-z"], stderr=subprocess.DEVNULL, timeout=2)
        for field in listing.split(b"\0"):
            if not field.startswith(b"worktree "):
                continue
            tree = Path(os.fsdecode(field[9:]))
            scratch = tree / ".worktrees/scratch"
            if (tree != root and tree.is_absolute() and scratch.is_dir() and scratch.resolve() == scratch
                    and (tree/"projects").resolve() == tree/"projects"):
                trees["tree/"+token(tree)+"/"] = tree
    except (OSError, subprocess.SubprocessError):
        pass
    return trees


def lock_owner(lock):
    st = lock.stat()
    key = (os.major(st.st_dev), os.minor(st.st_dev), st.st_ino)
    for line in Path("/proc/locks").read_text().splitlines():
        cols = line.split()
        if cols[1:4] != ["FLOCK", "ADVISORY", "WRITE"]:
            continue
        major, minor, inode = cols[5].split(":")
        if (int(major,16), int(minor,16), int(inode)) == key:
            return int(cols[4])


def execution(lock):
    # Only inspect the lock owner's ancestry and descendants. No prompts or environment.
    result = dict(session="Unknown", workers="Unknown")
    try:
        owner = lock_owner(lock)
        if not owner:
            return result
        def proc(pid):
            return Path("/proc", str(pid))
        def parent(pid):
            return int((proc(pid)/"stat").read_text().rsplit(") ",1)[1].split()[1])
        def namespaces(pid):
            return tuple(os.readlink(proc(pid)/"ns"/n) for n in ("mnt","pid"))
        def environment(pid):
            if namespaces(pid) == namespaces("self"):
                return "Host"
            while pid > 1:
                if (proc(pid)/"comm").read_text().strip() == "bwrap":
                    return "Sandbox"
                pid = parent(pid)
            return "Unknown"
        def agent(pid):
            name = (proc(pid)/"comm").read_text().strip()
            if name == "claude" or (re.fullmatch(r"\d+\.\d+\.\d+",name) and
                                    "/claude/versions/" in os.readlink(proc(pid)/"exe")):
                return "Claude"
            return {"codex":"Codex","vibe":"Vibe"}.get(name)
        pid = parent(owner)
        while pid > 1:
            name = agent(pid)
            if name:
                result.update(agent=name, session=environment(pid))
                break
            pid = parent(pid)
        todo, seen, workers = [owner], set(), []
        while todo:
            pid = todo.pop()
            if pid in seen:
                continue
            seen.add(pid)
            try:
                if pid != owner and agent(pid):
                    workers.append(environment(pid))
                    continue  # Commands run by an agent aren't additional review workers.
                for children in proc(pid).glob("task/*/children"):
                    todo.extend(map(int,children.read_text().split()))
            except (OSError, ValueError):
                continue
        if workers:
            result["workers"] = " · ".join((str(workers.count(k))+" " if len(workers)>1 else "")+k
                                             for k in sorted(set(workers)))
    except (OSError, ValueError, IndexError):
        pass
    return result


def review_title(folder,rd):
    # Planning writes the PR description even if the design check stops the run.
    description=folder/"description.md"
    if description.is_file() and not description.is_symlink():
        try:
            with description.open(encoding="utf-8",errors="replace") as f:
                line=f.readline(512)
            if line.startswith("# ") and line[2:].strip():
                return " ".join(line[2:].split())
        except OSError:
            pass
    return re.sub(r"^\d+-", "", rd.parent.name).replace("-", " ")


def early(folder, tree, target, active, launch):
    # Design checks can finish before a main runner log exists.
    for filename, stage in (("judge-args.json","Design judge"), ("plan-args.json","Planning")):
        path = folder/filename
        if not path.is_file() or path.is_symlink() or path.stat().st_mtime < launch:
            continue
        data = json.loads(path.read_bytes())
        repo = data.get("repo","")
        prefix = repo.replace("/","-")+"-"
        number = target.removeprefix(prefix)
        if not target.startswith(prefix) or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo) or not number.isdigit():
            continue
        rd = tree/data["round_dir"]
        if rd.name.startswith(".planning."):
            rd = rd.parent
        if (rd.resolve()!=rd or not rd.is_relative_to(tree/"projects") or
                not re.fullmatch(r"projects/[^/]+/reviews/[^/]+/\d+-[a-f0-9]+",str(rd.relative_to(tree)))):
            continue
        # A plan can move to the main workspace while its original scratch
        # stays linked. Match the exact round and full revision before reading.
        key = rd.relative_to(tree)
        moved = False
        if not active and tree != root and not rd.exists():
            saved = root/key
            profile = saved/"review-profile.json"
            sha = data.get("sha")
            if (not isinstance(sha,str) or not re.fullmatch("[0-9a-f]{40}",sha)
                    or not sha.startswith(rd.name.split("-")[-1])
                    or not rd.parent.name.startswith(number+"-")
                    or profile.resolve()!=profile or not profile.is_file()
                    or profile.stat().st_size>512000 or json.loads(profile.read_bytes()).get("head")!=sha):
                continue
            rd = saved
            moved = True
        if not active and (rd/"run-local.log").exists():
            continue
        steps = []
        for label, file in (("Plan","plan.metrics.json"), ("Design judge","design.metrics.json")):
            metrics = rd/file
            if not metrics.is_file() or metrics.is_symlink() or (active and label==stage and metrics.stat().st_mtime<launch):
                continue
            info = json.loads(metrics.read_bytes())
            steps.append(dict(name=label,model=info.get("model"),effort=info.get("effort"),
                              elapsed_ms=info.get("elapsed_ms"),state="done"))
        if not active and not steps:
            continue
        if not active:
            stage = steps[-1]["name"]+" ended"
            # Only an explicit hold in the saved plan establishes a decision.
            plan = rd/"plan.md"
            if plan.is_file() and not plan.is_symlink():
                with plan.open("rb") as source:
                    if b"on hold until you decide" in source.readline(512).lower():
                        stage = "Needs decision"
        return dict(name=repo+"#"+number, stage=stage, stageStarted=path.stat().st_mtime,
                    active=active, time=launch, steps=steps, title=review_title(folder,rd), roundKey=str(key),moved=moved,
                    detail="Main runner log not started" if active else "No main runner log recorded")
    if active:
        return dict(name=target, stage="Setup", active=True, time=launch, detail="Preparing review")


def review(folder, tree, scratch):
    lock = folder / ".review.lock"
    active = running(lock)
    launch = lock.stat().st_mtime if lock.is_file() else 0
    args = folder / "round/args.json"
    updated = args.stat().st_mtime if args.is_file() else 0
    # Under .worktrees: scratch/<target>/..., or a sandboxed review's box/<target>/scratch/..., read the same.
    parts = folder.relative_to(scratch).parts
    parts = parts[1:] if parts[0] == "scratch" else parts[1:2] + parts[3:]
    target = parts[0]
    if parts[1:-1] in (("preview",), ("source-only","preview")):
        if active:
            return dict(name=target, stage="Planning", active=True, time=launch, detail="Plan only")
        return
    if (active and updated < launch) or not updated:
        return early(folder, tree, target, active, launch)
    data = json.loads(args.read_text())
    rd = (tree / data["round_dir"]).resolve()
    if not rd.is_relative_to(tree/"projects") or not rd.is_dir():
        return
    name = data.get("pr") or target
    def written(path):
        return path.is_file() and path.stat().st_size and (not active or path.stat().st_mtime >= launch)
    if active and not written(rd/"run-local.log"):
        return dict(name=name, stage="Setup", active=True, time=launch, detail="Waiting for runner log",
                    title=review_title(folder,rd), roundKey=str(rd.relative_to(tree)))
    candidates, verdicts = (sum(bool(written(f)) for f in (rd / sub).glob("*.json"))
                             for sub in ("candidates", "verdicts"))
    result = rd / "result.json"
    report = rd / "report.md"
    draft = next((p for p in rd.glob("comment*.md") if written(p)), None)
    stage = "Running" if active else "Incomplete"
    if written(result):
        try:
            stopped = json.loads(result.read_text()).get("stopped")
            stage = "Stopped" if stopped else "Results"
        except json.JSONDecodeError:
            stage = "Writing" if active else "Incomplete"
    elif active:
        stage = "Verifying" if verdicts else "Finding" if candidates else "Running"
    if stage != "Stopped":
        if written(report):
            stage = "Drafting" if active else "Report"
        elif draft:
            stage = "Draft"
        elif written(rd / "claims.md"):
            stage = "Assembled"
    stamp = max([updated] + [p.stat().st_mtime for p in (result, report, draft) if p and written(p)])
    title = review_title(folder,rd)
    return dict(name=name, stage=stage, active=active, time=stamp, title=title,
                detail=f"{candidates} candidate files · {verdicts} verdict files", path=str(rd.relative_to(tree)))


def reviews(tree=root, requested=None, *, with_folder=False):
    items = []
    scratch = tree/".worktrees"
    for base in ("scratch/*", "scratch/*/source-only", "box/*/scratch", "box/*/scratch/source-only"):
        for pattern in (base, base + "/profiles/*/*", base + "/preview/*"):
            for folder in scratch.glob(pattern):
                try:
                    if folder.resolve() != folder:
                        continue
                    lock = folder/".review.lock"
                    if lock.is_symlink():
                        continue
                    run = token((folder,lock.stat().st_mtime_ns)) if lock.is_file() else None
                    if requested is not None and requested != run:
                        continue
                    item = review(folder, tree, scratch)
                    if not item:
                        continue
                    if run:
                        if run != token((folder,lock.stat().st_mtime_ns)):
                            continue
                        item["run"] = run
                    if requested is None:
                        item.pop("roundKey",None)
                    if item["active"]:
                        item.update(execution(lock))
                        item["started"] = lock.stat().st_mtime
                    if with_folder:item["_folder"]=folder
                    items.append(item)
                except (OSError, ValueError, KeyError, TypeError):
                    continue  # A run may be replacing its files.
    return items


def latest(items):
    items.sort(key=lambda r: (r["active"], r["time"]), reverse=True)
    live = [r for r in items if r["active"]]
    seen = {r["name"] for r in live}
    recent = []
    for item in items:
        if item["name"] not in seen:
            recent.append(item)
            seen.add(item["name"])
    return live + recent[:5]


def pending():
    # Same answer convention as scripts/review-queue pending_decisions().
    rows = [r for r in (root / "review/decisions.md").read_text().splitlines() if r.startswith("| D")]
    answered = set(re.findall(r"\banswers (D\d+)", "\n".join(rows)))
    for row in reversed(rows):
        cols = [s.strip() for s in re.split(r"(?<!\\)\|", row)]
        if len(cols) >= 8 and "pending review" in row and cols[1] not in answered:
            yield dict(id=cols[1], date=cols[2], change=cols[3].strip("[").split("]")[0],
                       call=cols[4], pick=cols[5])


if __name__ == "__main__":
    print(json.dumps(dict(reviews=latest(reviews()), decisions=list(pending()))))
