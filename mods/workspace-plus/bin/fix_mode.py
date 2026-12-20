"""Host side of fix mode: the own-PR loop of skills/review/own-pr.md.

The sandbox mounts the workspace read-only, so the host reads the pull
request and prepares what the loop writes: the branch's worktree, a base
worktree at the base branch's tip and the pull request's round folder."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

home = Path.home()
trees = home/".codex/worktrees"
TARGET = re.compile(r"([A-Za-z0-9-]+)/([A-Za-z0-9_.-]+)#([1-9][0-9]*)")


def gh(path):
    return json.loads(subprocess.check_output(["gh", "api", path], text=True))


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()


def pull(target):
    """The pull request a single owner/repo#n names, or None for anything else."""
    m = TARGET.fullmatch(target)
    if not m:
        return None
    owner, repo, n = m.groups()
    return gh(f"repos/{owner}/{repo}/pulls/{n}")


def own(pr):
    return pr["user"]["login"] == gh("user")["login"]


def remote(checkout, full):
    url = re.compile(rf"github\.com[:/]{re.escape(full)}(\.git)?$", re.I)
    for line in git(checkout, "remote", "-v").splitlines():
        name, address, kind = line.split()
        if kind == "(fetch)" and url.search(address):
            return name
    return None


def locate(root, full):
    # The first checkout with a remote on the repository, as review-start.sh picks it.
    for checkout in sorted((root/"projects").glob("*/checkout")):
        name = remote(checkout, full)
        if name:
            return checkout, name
    raise ValueError(f"No projects/*/checkout has a remote on {full}")


def head_tree(checkout, pr, folder):
    branch = pr["head"]["ref"]
    for block in git(checkout, "worktree", "list", "--porcelain").split("\n\n"):
        rows = dict(line.split(" ", 1) for line in block.splitlines() if " " in line)
        if rows.get("branch") == f"refs/heads/{branch}":
            path = Path(rows["worktree"])
            if not path.resolve().is_relative_to(trees):
                raise ValueError(f"{branch} is checked out at {path}, outside {trees}")
            return path
    fork = remote(checkout, pr["head"]["repo"]["full_name"])
    if not fork:
        raise ValueError(f"No remote of {checkout} on {pr['head']['repo']['full_name']}")
    git(checkout, "fetch", "--quiet", fork, branch)
    path = folder/checkout.parent.name
    if subprocess.run(["git", "-C", str(checkout), "show-ref", "--verify", "--quiet",
                       f"refs/heads/{branch}"]).returncode == 0:
        git(checkout, "worktree", "add", "--quiet", str(path), branch)
    else:
        git(checkout, "worktree", "add", "--quiet", "--track", "-b", branch, str(path), f"{fork}/{branch}")
    return path


def base_tree(checkout, canonical, pr, folder):
    base = pr["base"]["ref"]
    git(checkout, "fetch", "--quiet", canonical, base)
    tip = git(checkout, "rev-parse", f"{canonical}/{base}")
    path = folder/"base"
    if path.exists():
        if git(path, "status", "--porcelain"):
            raise ValueError(f"{path} has uncommitted edits")
        git(path, "checkout", "--quiet", "--detach", tip)
    else:
        git(checkout, "worktree", "add", "--quiet", "--detach", str(path), tip)
    return path


def round_folder(checkout, pr):
    reviews = checkout.parent/"reviews"
    # A folder named for the pull request, as review-start.sh picks it, else an older one whose overview names
    # it on its PR: line or one of whose rounds' comment opens on its link: another pull request it only
    # mentions is not its own.
    url = f"github.com/{pr['base']['repo']['full_name']}/pull/{pr['number']})"
    found = [p for p in sorted(reviews.glob(f"{pr['number']}-*")) if not p.name.endswith("-source-only")]
    if not found:
        found = sorted({*(o.parent for o in reviews.glob("*/overview.md")
                          if any(line.startswith("PR: ") and url in line
                                 for line in o.read_text(errors="replace").splitlines())),
                        *(c.parent.parent for c in reviews.glob("*/[0-9]*-*/comment_*.md")
                          if url in c.read_text(errors="replace").partition("\n")[0])})
        found = [p for p in found if not p.name.endswith("-source-only")]
    if len(found) > 1:
        raise ValueError("Several round folders: " + ", ".join(p.name for p in found))
    if found:
        path = found[0]
    else:
        # <number>-<3-4 words from the title>, per the layout in skills/review.md.
        title = re.sub(r"^\w+(\([^)]*\))?!?:\s*", "", pr["title"])
        words = re.findall(r"[a-z0-9]+", title.lower())[:4]
        path = reviews/"-".join([str(pr["number"]), *words])
        path.mkdir(parents=True)
    if path.is_symlink() or not path.is_dir():
        raise ValueError(f"{path} is not a plain folder")
    return path


def prepare(root, pr):
    full = pr["base"]["repo"]["full_name"]
    checkout, canonical = locate(root, full)
    folder = trees/(pr["base"]["repo"]["name"].replace("-", "") + str(pr["number"]))
    folder.mkdir(parents=True, exist_ok=True)
    return {
        "target": f"{full}#{pr['number']}",
        "head": head_tree(checkout, pr, folder),
        "base": base_tree(checkout, canonical, pr, folder),
        "rounds": round_folder(checkout, pr),
    }


def review_box(root, target, pr):
    """Host side of a review of someone else's pull request, for review-start.sh in the sandbox: the
    checkout fetched here, where git holds the login, as review-start.sh fetches it, and the pull
    request's box, .worktrees/box/<owner>-<repo>-<n>, holding a clone of the checkout, into which the
    sandbox's git fetches from the read-only checkout, and every worktree, lock and cache the review
    writes. The sandbox writes the clone's config and hooks, so the host runs no git in the box and no
    review tool of the host's reads it: the host only makes it, and makes the clone while it is missing."""
    owner, repo, n = TARGET.fullmatch(target).groups()
    checkout, canonical = locate(root, pr["base"]["repo"]["full_name"])
    git(checkout, "fetch", "--quiet", canonical, pr["base"]["ref"], f"+pull/{n}/head:refs/remotes/{canonical}/pr-{n}")
    box = root/".worktrees/box"/f"{owner}-{repo}-{n}"
    box.mkdir(parents=True, exist_ok=True)
    clone = box/"clone"
    if not clone.exists():
        subprocess.check_call(["git", "clone", "--quiet", "--shared", "--no-checkout", str(checkout), str(clone)])
    # review-start.sh writes the reviews index once per project; only the round folder is writable inside.
    index = checkout.parent/"reviews/README.md"
    if not index.exists():
        index.parent.mkdir(parents=True, exist_ok=True)
        full = pr["base"]["repo"]["full_name"]
        index.write_text(f"# Reviews\n\nReview rounds on [{full}](https://github.com/{full}).\n")
    # Made for a plan too, so a review started from the same chat has it.
    return {"clone": clone, "box": box, "rounds": round_folder(checkout, pr)}


def hold_box(box):
    """A shared lock on the box for as long as the chat runs, so another chat's end leaves it in place."""
    fd = os.open(box/".chat.lock", os.O_RDONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    fcntl.flock(fd, fcntl.LOCK_SH)
    return fd


def remove_box(root, box, held):
    """Once a review chat ends, its box goes, clone, worktrees, scratch and Go caches, unless another chat
    on the same pull request still holds it: what the review keeps is in its round folder. The sandbox
    wrote the box, so nothing in it is followed: rmtree unlinks each link, and a folder a test left
    read-only is opened to its owner first."""
    box = Path(box)
    if box.parent != root/".worktrees/box" or box.is_symlink() or box.resolve() != box:
        raise ValueError(f"Refusing {box}: not a plain folder under .worktrees/box")
    def writable(func, path, exc):
        if func not in (os.unlink, os.rmdir):
            raise exc
        os.chmod(os.path.dirname(path), 0o700)
        func(path)
    try:
        try:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(f"Kept {box.relative_to(root)}: another chat on this pull request still uses it")
            return
        shutil.rmtree(box, onexc=writable)
    finally:
        os.close(held)
    print(f"Removed {box.relative_to(root)}")


def pending(root, folder):
    """Each path under the round folder git shows as changed or untracked."""
    if not folder:
        return set()
    rel = str(Path(folder).relative_to(root))
    return {line[3:] for line in git(root, "status", "--porcelain", "--untracked-files=all", "--", rel).splitlines()}


def finish_rounds(root, folder, target, before):
    """Once a review chat ends, the host takes the two steps its read-only workspace refused: each round
    the chat added is recorded in its project's catalog sources, as review-start.sh records it, and what
    the chat wrote in the round folder is committed, never pushed. Only what was not pending as the chat
    started, `before`: another session's uncommitted work there stays its own. Nothing the chat added
    names .git* or is a link: git would run the config such a file names, so the folder is then left."""
    if not folder:
        return
    folder = Path(folder)
    rel = str(folder.relative_to(root))
    added = sorted(pending(root, folder) - before)
    if not added:
        return
    if pending(root, folder) & before:
        print(f"Left out of the commit, pending before the chat started: {', '.join(sorted(pending(root, folder) & before))}")
    # Read from the disk, since git status lists no nested repository.
    tracked = set(git(root, "ls-files", "--", rel).splitlines())
    planted = [str(p.relative_to(root)) for p in folder.rglob("*")
               if (p.name.startswith(".git") or p.is_symlink()) and str(p.relative_to(root)) not in tracked | before]
    if planted:
        print(f"Left {rel} uncommitted: the chat added {', '.join(planted)}")
        return
    catalog = folder.parent.parent/"catalog.md"
    sources = catalog.with_suffix(".sources.json")
    # Edits another session left in the sources file stay out of this commit, and so does this record then.
    clean = sources.is_file() and not git(root, "status", "--porcelain", "--", str(sources.relative_to(root)))
    for rd in sorted({folder/Path(p).relative_to(rel).parts[0] for p in added}):
        # A round this chat made: review-start.sh's own record step failed in the sandbox.
        prefix = str(rd.relative_to(root)) + "/"
        if rd.is_dir() and (rd/"result.json").is_file() and catalog.is_file() and \
                not git(root, "ls-files", "--", prefix) and not any(p.startswith(prefix) for p in before):
            subprocess.run([str(root/"scripts/catalog-sources.py"), "record", str(catalog), str(rd/"result.json"), str(rd)],
                           cwd=root, stdout=subprocess.DEVNULL)
    paths = [*added, *([str(sources.relative_to(root))] if clean else [])]
    if sources.is_file() and not clean:
        print(f"{sources.relative_to(root)} held edits of its own, so it stays uncommitted")
    git(root, "add", "--", *paths)
    if subprocess.run(["git", "-C", str(root), "diff", "--cached", "--quiet", "--", *paths]).returncode:
        message = f"{folder.parent.parent.name} #{target.rsplit('#', 1)[1]}: review rounds from the herdr review chat"
        git(root, "commit", "--quiet", "-m", message, "--", *paths)
        print(f"Committed {rel}; not pushed")


def instructions(fix, runner):
    return (f"Fix mode: {fix['target']} is the user's own pull request, so this chat runs the own-PR loop of "
            "skills/review/own-pr.md, and review-start.sh, which refuses it, is not used. "
            f"The branch's worktree is {fix['head']}: report its uncommitted state, an unfinished merge included, "
            "before any other step, and commit the fixes there. "
            f"The base worktree is {fix['base']}, detached at the base branch's tip. "
            f"Round directories go under {fix['rounds']}, and the scratch under $WS_WORKDIR. "
            "An author sandbox cannot lay its overlay on a worktree mounted here, so test runs and rounds read "
            "plain clones of the two worktrees under $WS_WORKDIR at the same commits. "
            f"Run each round's setup with {runner}/review-setup.sh and its run with "
            f"{runner}/workflows/run-local.mjs, passing --own-pr yes --loop to the setup. "
            "Push only through ws-push. Everything else in the workspace is read-only here.")
