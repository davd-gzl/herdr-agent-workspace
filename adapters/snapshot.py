"""Read the local review runner's artifacts. Never import or run project code."""
import fcntl
import json
import re
from pathlib import Path

root = Path.cwd()
scratch = root / ".worktrees/scratch"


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


def review(folder):
    lock = folder / ".review.lock"
    active = running(lock)
    launch = lock.stat().st_mtime if active else 0
    args = folder / "round/args.json"
    updated = args.stat().st_mtime if args.is_file() else 0
    parts = folder.relative_to(scratch).parts
    target = parts[0]
    if parts[1:-1] in (("preview",), ("source-only","preview")):
        if active:
            return dict(name=target, stage="Planning", active=True, time=launch, detail="Plan only")
        return
    if active and updated < launch:
        plan = folder/"plan-args.json"
        if plan.is_file() and plan.stat().st_mtime >= launch:
            return dict(name=target, stage="Planning", active=True, time=launch, detail="Preparing the review plan")
        return dict(name=target, stage="Setup", active=True, time=launch, detail="Preparing review")
    if not updated:
        return
    data = json.loads(args.read_text())
    rd = (root / data["round_dir"]).resolve()
    if not rd.is_relative_to(root) or not rd.is_dir():
        return
    name = data.get("pr") or target
    def written(path):
        return path.is_file() and path.stat().st_size and path.stat().st_mtime >= launch
    if active and not written(rd/"run-local.log"):
        return dict(name=name, stage="Setup", active=True, time=launch, detail="Waiting for runner log")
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
    title = re.sub(r"^\d+-", "", rd.parent.name).replace("-", " ")
    return dict(name=name, stage=stage, active=active, time=stamp, title=title,
                detail=f"{candidates} candidate files · {verdicts} verdict files", path=str(rd.relative_to(root)))


def reviews():
    items = []
    for base in ("*", "*/source-only"):
        for pattern in (base, base + "/profiles/*/*", base + "/preview/*"):
            for folder in scratch.glob(pattern):
                try:
                    item = review(folder)
                    if item:
                        items.append(item)
                except (OSError, ValueError, KeyError, TypeError):
                    continue  # A run may be replacing its files.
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
    print(json.dumps(dict(reviews=reviews(), decisions=list(pending()))))
