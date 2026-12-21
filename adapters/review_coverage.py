"""A read-only index of the evidence saved for one review revision."""
import ast
import json
import os
from pathlib import Path
import re
import subprocess

from review_chat import round_path


def read(directory, name):
    path = directory/name
    if path.resolve() == path and path.is_file() and path.stat().st_size <= 8_000_000:
        return path.read_text(errors="replace")
    return ""


def record(directory, name):
    try:
        value = json.loads(read(directory, name))
        return value if isinstance(value, dict) else {}
    except (ValueError, OSError):
        return {}


def finder_topics(tree, key, detail):
    """Resolve the runner's numbered assignments, never infer a check from its outcome."""
    stages = [s for s in detail["stages"] if s["label"].startswith(("find:bound-", "find:topic:"))]
    if not stages:
        return
    directory = round_path(tree, key)
    if directory != tree/key:
        return
    rows = {}
    for line in read(directory, "run-local.log").splitlines():
        match = re.fullmatch(r"(find:bound-\d+:topic\d+(?:\+topic\d+)*), bound: group (.+), \d+ bounds?; .*", line)
        loose = re.fullmatch(r"(find:topic:topic\d+), topic: (.+); topic\d+", line)
        if match or loose:
            label, title = (match or loose).groups()
            rows[label] = title.strip()
    for stage in stages:
        label = stage["label"].split("@")[0]
        if label in rows:
            stage["topicTitle"] = rows[label]
    if not any(s["label"].startswith("find:bound-") for s in stages):
        return

    # The logged group names survive cleanup. Individual statements live in
    # the launch record or the matching own-PR setup, including during a run.
    packing = record(directory, "packing.json")
    sha, target = packing.get("sha"), packing.get("target")
    if not (target and isinstance(sha, str) and re.fullmatch("[0-9a-f]{40}", sha)
            and sha.startswith(directory.name.split("-")[-1])):
        return
    def assignments(args):
        if not isinstance(args, dict) or args.get("round_dir") not in (key, str(directory)):
            return {}
        if args.get("target", args.get("pr")) != target or args.get("sha", args.get("pr_head")) != sha:
            return {}
        topics = args.get("topics", [])
        groups = args.get("topic_groups", [])
        if not isinstance(groups, list) or not isinstance(topics, list):
            return {}
        # Number loose topics first, then the groups in runner order.
        loose = topics.copy()
        grouped = []
        for group in groups:
            lines = group.get("topics") if isinstance(group, dict) else None
            if not lines:
                continue
            if not isinstance(lines, list) or not all(isinstance(t, str) and t.strip() for t in lines):
                return {}
            grouped.append((group.get("group"), lines))
            for text in lines:
                if text in loose:
                    loose.remove(text)
        number = len(loose) + 1
        result = {}
        for i, (name, lines) in enumerate(grouped, 1):
            names = "+".join(f"topic{j}" for j in range(number, number + len(lines)))
            label = f"find:bound-{i}:{names}"
            if rows.get(label) and rows[label] == name:
                result[label] = [dict(number=j, text=text) for j, text in enumerate(lines, number)]
            number += len(lines)
        return result

    checks = assignments(record(directory, "launch.json").get("args"))
    if not checks and read(directory, "loop"):
        scratch = tree/".worktrees/scratch"
        if scratch.resolve() == scratch:
            for folder in scratch.glob("*"):
                if folder.is_symlink() or not folder.is_dir():
                    continue
                for name in ("args.json", "round/args.json"):
                    candidate = assignments(record(folder, name))
                    if candidate and checks and candidate != checks:
                        return  # Two competing setups. Keep only the logged titles.
                    checks = candidate or checks
    for stage in stages:
        label = stage["label"].split("@")[0]
        if label in checks:
            stage["topicChecks"] = checks[label]


def safe_file(name):
    return isinstance(name, str) and bool(name) and not re.search(r"[:\\\x00-\x1f]", name) and not (
        name.startswith("/") or any(part in ("", ".", "..") for part in name.split("/")))


def review(tree, key):
    directory = round_path(tree, key)
    if directory != tree/key:
        raise ValueError("Review directory moved")
    args = record(directory, "launch.json").get("args", {})
    # Own-PR rounds are assembled without a launch file. Only use artifacts
    # pinned to this exact round. Never run the saved assembly command.
    if not (directory/"launch.json").exists() and read(directory, "loop"):
        result = record(directory, "result.json")
        head = result.get("sha")
        if not isinstance(head, str) or not re.fullmatch(r"[a-f0-9]{40}", head):
            raise ValueError("Missing fix revision")
        args = dict(pr_head=head, round_dir=key, file_kinds={})
        base = re.search(r"(?:^|\s)--sha "+head+r" --base ([a-f0-9]{40})(?:\s|$)", str(result.get("assemble", "")))
        if base:
            args["base_sha"] = base[1]
        packing = record(directory, "packing.json")
        if packing.get("sha") == head and packing.get("target") == result.get("target"):
            for bundle in packing.get("bundles", []):
                for name in bundle.get("files", []):
                    if safe_file(name):
                        args["file_kinds"][name] = "code" if bundle.get("label") == "code" else "other"
    sha = args.get("pr_head", "")
    if not (args.get("round_dir") == key and re.fullmatch("[a-f0-9]{40}", sha or "")
            and sha.startswith(directory.name.split("-")[-1])):
        raise ValueError("No matching launch")
    return directory, args, sha


def git(repo, *args):
    return subprocess.check_output(["git", "--no-replace-objects", "-C", str(repo), *args],
        env=dict(os.environ, GIT_NO_LAZY_FETCH="1", GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1"),
        timeout=5, stderr=subprocess.DEVNULL)


def repository(tree, directory, args, sha):
    # Only the project's checkout or its own local review tree. Never follow a
    # repository path supplied by a report, and never substitute the current HEAD.
    candidates = [directory.parents[2]/"checkout"]
    work = Path(args.get("head_worktree") or ".")
    if work.is_absolute() and work.is_relative_to(tree/".worktrees/scratch") and work.name == "head":
        candidates.append(work)
    for repo in candidates:
        if repo.resolve() != repo or not (repo/".git").exists():
            continue
        try:
            if git(repo, "cat-file", "-t", sha).strip() == b"commit":
                return repo
        except (OSError, subprocess.SubprocessError):
            continue


def launch_info(tree, key, detail):
    """Use this revision's saved launch, never today's model defaults or a worker."""
    directory = tree/key
    if read(directory, "loop"):
        detail["mode"] = "Fix"
    suffix = directory.name.split("-")[-1]
    profile = record(directory, "review-profile.json")
    args = record(directory, "launch.json").get("args") or {}
    if not isinstance(args, dict):
        args = {}
    for head, source in ((profile.get("head"), profile.get("orchestrator")), (args.get("pr_head"), args)):
        if not (isinstance(head, str) and re.fullmatch("[a-f0-9]{40}", head) and head.startswith(suffix)):
            continue
        if source is args and args.get("round_dir") != str(key):
            continue
        model = source.get("model") if isinstance(source, dict) else None
        if isinstance(model, str) and model.strip():
            detail["launchModel"] = model.strip()
            break
    if "launchModel" not in detail and "claims.md" in detail.get("files", []) and not detail.get("mode"):
        # Older reviews often retain only the assembled record.
        claims_header(directory, detail, record(directory, "result.json"))


def matches_target(value, ref):
    if not isinstance(value, str) or not value.strip():
        return False
    # Branch reviews have no PR. Their complete target still has to match the record.
    if not ref:
        return True
    repo, number = re.escape(str(ref.get("repo"))), re.escape(str(ref.get("number")))
    return bool(re.fullmatch(r"(?:"+repo+r"#|https://github\.com/"+repo+r"/pull/)"+number+r"(?:[ ,][^\r\n]*)?", value))


def claims_header(directory, detail, result):
    """Match the saved title to its complete target, round number and revision."""
    number, suffix = directory.name.split("-", 1)
    claims = read(directory, "claims.md")
    header = re.match(r"# Claims: ([^\n]+) round (\d+), ([a-f0-9]{7,40})\b([^\n]*)", claims)
    if not header or header[2] != number:
        return
    if not matches_target(header[1], detail.get("target")):
        return
    if result:
        sha = result.get("sha")
        if not (result.get("target")==header[1] and isinstance(sha,str) and re.fullmatch("[a-f0-9]{40}",sha)
                and sha.startswith(suffix) and sha.startswith(header[3])):
            return
    else:
        # Before result.json the directory and the heading used short hashes.
        if not (suffix.startswith(header[3]) or header[3].startswith(suffix)):
            return
    model = re.match(r", ([\w./:-]+), ", header[4])
    if model:
        detail.setdefault("launchModel", model[1])
    preset = re.search(r", ([a-z-]+) review\s*$", header[4])
    settings = detail.get("config", {}).get("settings", [])
    if preset and not any(x.get("key") == "preset" for x in settings):
        settings.append(dict(key="preset", value=preset[1]))
    return claims


def applied_changes(claims):
    """The Applied table links finding numbers to commits, not to retest results."""
    section = re.search(r"^## Applied[ \t]*\n(.*?)(?=^## |\Z)", claims, re.M | re.S)
    if not section:
        return {}
    rows = [cells(line) for line in section[1].splitlines() if line.strip().startswith("|")]
    if not rows or rows[0][:2] != ["Commit", "Findings"]:
        return {}
    changes = {}
    for row in rows[2:]:
        if len(row) < 2 or not re.fullmatch(r"[a-f0-9]{7,40}", row[0].strip("\x60")):
            continue
        for value in row[1].split(","):
            number = value.strip().lstrip("#")
            if number.isdigit():
                changes.setdefault(number, []).append(row[0].strip("\x60"))
    return changes


def fix_summary(tree, key, detail):
    """Use the recorded local outcome, never infer publication or passing CI."""
    directory, args, sha = review(tree, key)
    result = record(directory, "result.json")
    # The reader resolves the leading repo#PR. Follow-up rounds append a
    # description. The complete target must still match the claims heading.
    if not (read(directory, "loop") and result.get("sha") == sha
            and matches_target(result.get("target"), detail.get("target"))):
        return
    claims = claims_header(directory, detail, result)
    fix = detail["fix"] = {"revision":sha}
    if detail.get("titleFrom") == "slug":
        repo = repository(tree, directory, args, sha)
        if repo:
            try:
                subject = git(repo, "show", "--no-patch", "--no-show-signature", "--format=%s", sha).decode("utf8", "replace").strip()
            except (OSError, subprocess.SubprocessError):
                subject = ""
            if subject and not subject.startswith("snapshot: uncommitted work over "):
                detail.update(title=subject, titleFrom="commit")
    if not claims or detail.get("status") != "finished" or result.get("stopped"):
        return
    applied = applied_changes(claims)
    if applied:
        fix["applied"] = applied
    verdict = re.search(r"^Verdict: (APPROVE|REQUEST[_ ]CHANGES|NEEDS[_ ]DISCUSSION|COMMENT)\b[. ,:;-]*(.*)$",
                        claims.split("\n## ",1)[0], re.M)
    if verdict:
        fix.update(verdict=verdict[1].replace("_"," "), reason=verdict[2].strip())
    if fix.get("verdict") == "APPROVE" and re.search(r"^`round stop`: [^\n]*\. No fix to apply\.$", claims, re.M):
        fix["reason"] = "No fix to apply."
    checks = re.search(r"^Local checks at ([a-f0-9]{7,40}):[ \t]*(.+?)(?=\n\s*\n|\n#|\Z)", claims, re.M | re.S)
    if checks and sha.startswith(checks[1]):
        fix["checks"] = " ".join(checks[2].split())


def blob(repo, sha, path):
    if not repo or not safe_file(path):
        return
    info = git(repo, "ls-tree", "-zl", sha, "--", path).split(b"\0")[0]
    if not info:
        return
    attrs, name = info.split(b"\t", 1)
    mode, kind, object_id, size = attrs.split()
    if mode not in (b"100644", b"100755") or kind != b"blob" or os.fsdecode(name) != path or int(size) > 2_000_000:
        return
    return git(repo, "cat-file", "blob", object_id.decode()).decode("utf8", "replace")


def revision_source(tree, key, path, line):
    directory, args, sha = review(tree, key)
    related = {b.get("file") for b in record(directory, "result.json").get("bounds", []) if isinstance(b, dict)}
    if (path not in args.get("file_kinds", {}) and path not in related) or not re.fullmatch(r"[1-9]\d*", line):
        raise ValueError("No reviewed source")
    repo = repository(tree, directory, args, sha)
    value = blob(repo, sha, path)
    if not value or "\x00" in value or int(line) > len(value.splitlines()):
        raise ValueError("No reviewed source")
    result = dict(value=value, revision=sha, line=int(line))
    # The editor needs an on-disk copy. Only offer one with identical bytes.
    local = repo/path
    if (local.resolve() == local and local.is_file() and local.stat().st_size <= 2_000_000
            and local.read_bytes() == value.encode()):
        result["path"] = str(local)
    return result


def python_spans(code):
    spans = []
    def visit(node, prefix=""):
        for child in ast.iter_child_nodes(node):
            parent = prefix
            if isinstance(child, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                name = prefix + child.name
                if not isinstance(child, ast.ClassDef):
                    first = min([child.lineno] + [d.lineno for d in child.decorator_list])
                    spans.append(dict(name=name, line=first, end=child.end_lineno))
                parent = name + "."
            visit(child, parent)
    visit(ast.parse(code))
    return spans


def go_spans(sources):
    if not sources:
        return {}
    # Compile only this bundled parser from the standard library, offline.
    parser = Path(__file__).with_name("review_functions.go").resolve()
    env = {k: os.environ[k] for k in ("PATH", "HOME", "GOCACHE", "XDG_CACHE_HOME") if k in os.environ}
    env.update(GOENV="off", GO111MODULE="off", GOPROXY="off", GOWORK="off", GOTOOLCHAIN="local", CGO_ENABLED="0")
    try:
        return json.loads(subprocess.check_output(["go", "run", str(parser)], cwd=parser.parent,
            env=env, input=json.dumps(sources).encode(), timeout=30, stderr=subprocess.DEVNULL))
    except (subprocess.SubprocessError, ValueError, OSError):
        return {}


def ranges(repo, base, head, name):
    patch = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "-U0",
                base, head, "--", name)
    if b"\nBinary files " in patch:
        return None
    lines, removed = set(), set()
    for start, old, first, count in re.findall(rb"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", patch, re.M):
        removed.update(range(int(start), int(start)+int(old or 1)))
        lines.update(range(int(first), int(first)+int(count or 1)))
    return lines, removed


def function_at(functions, line):
    return min((f for f in functions if f["line"] <= line <= f["end"]),
               key=lambda f: f["end"]-f["line"], default=None)


def map_sources(repo, args, sha, files, measured):
    base = args.get("base_sha", "")
    if not repo or not re.fullmatch("[a-f0-9]{40}", base or ""):
        return
    go, changed, before, budget = {}, {}, {}, 12_000_000
    for name, item in files.items():
        if item["kind"] not in ("code", "related") or budget <= 0:
            continue
        try:
            source = blob(repo, sha, name)
            if source is None:
                if not git(repo, "ls-tree", "-z", sha, "--", name) and git(repo, "ls-tree", "-z", base, "--", name):
                    diff = ranges(repo, base, sha, name)
                    if diff is not None:
                        item.update(deleted=True, added=0, removed=len(diff[1]))
                continue
            budget -= len(source)
            diff = ranges(repo, base, sha, name)
            if diff is None:
                continue
            lines, removed = diff
            changed[name] = diff
            item.update(added=len(lines), removed=len(removed))
            if name.endswith(".py"):
                item["functions"] = python_spans(source)
            elif name.endswith(".go"):
                go[name] = source
            if removed:
                old = blob(repo, base, name)
                if old is not None and name.endswith(".py"):
                    before[name] = python_spans(old)
                elif old is not None and name.endswith(".go"):
                    go["base:"+name] = old
        except (ValueError, OSError, SyntaxError, RecursionError, subprocess.SubprocessError):
            continue
    for name, functions in go_spans(go).items():
        if name.startswith("base:"):
            before[name[5:]] = functions
        else:
            files[name]["functions"] = functions
    for name, (lines, removed) in changed.items():
        item = files[name]
        funcs = item.get("functions", [])
        for fn in funcs:
            fn["added"] = 0
        # Match deletions by unique qualified name, never by the next line
        # in the new file. A removed function cannot own a current rule.
        prior = before.get(name, [])
        by_name = {}
        for fn in funcs:
            by_name[fn["name"]] = None if fn["name"] in by_name else fn
        for line in removed:
            old = function_at(prior, line)
            if old and (fn := by_name.get(old["name"])) and sum(x["name"] == old["name"] for x in prior) == 1:
                fn["removed"] = fn.get("removed", 0)+1
        data = measured.get(name, {})
        hit = set(data.get("executed_lines", []))
        miss = set(data.get("missing_lines", []))
        for line in lines:
            fn = function_at(funcs, line)
            if fn:
                fn["added"] += 1
            if (line in hit) != (line in miss):
                key = "hit" if line in hit else "miss"
                for obj in [item] + ([fn] if fn else []):
                    obj[key] = obj.get(key, 0) + 1


def cells(line):
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", line.strip()[1:-1])]


def locations(text, files, sha):
    links = re.findall(r"/blob/([a-f0-9]{7,40})/([^#)\s]+)#L(\d+)", text)
    if links:
        return [(name, int(n)) for rev, name, n in links if name in files and sha.startswith(rev)]
    refs = []
    for name, n in re.findall(r"([\w./+-]+):(\d+)", text):
        matches = [path for path in files if path == name or path.endswith("/"+name)]
        if len(matches) == 1:
            refs.append((matches[0], int(n)))
    return refs


def completeness(text, files, sha):
    title = re.search(r"^# Claims: .*?\bround \d+, ([a-f0-9]{7,40})\b", text, re.M)
    if title and not sha.startswith(title[1]):
        return []
    section = re.search(r"^## Completeness[ \t]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not section:
        return []
    aliases = dict(re.findall(r"(?i)runs? marked \x60([^\x60\n]+)\x60 (?:are|is) \[\x60([^\x60\n]+)\x60\]", section[1]))
    notes, active = [], False
    for line in section[1].splitlines():
        if not line.strip().startswith("|") or not line.rstrip().endswith("|"):
            active = False
            continue
        row = cells(line)
        if len(row) not in (4, 5):
            active = False
            continue
        if row[0].lower() in ("bound", "property", "guarantee"):
            # Earlier rounds put the source at the start of the bound.
            active = len(row) if (row[1].lower() in (("source",) if len(row) == 5 else ("found by","finder"))
                                  and "evidence" in row[-2].lower() and "open" in row[-1].lower()) else False
        elif active == len(row) and not re.fullmatch(r"[-: ]+", row[0]):
            if active == 4:
                combined, who, evidence, todo = row
                source, sep, rule = combined.partition(", ")
                if not sep:
                    rule, source = combined, ""
            else:
                rule, source, who, evidence, todo = row
            if re.fullmatch(r"[0-9, and]+", who):
                who = ("Finders " if "," in who or " and " in who else "Finder ") + who
            checks = locations(source, files, sha)
            cited = {name: path for name, path in aliases.items() if "\x60"+name+"\x60" in evidence}
            notes.append(dict(rule=rule, source=source, refs=checks, who=who, evidence=evidence, todo=todo, cited=cited))
    return notes


def present(text):
    return isinstance(text, str) and text.strip().lower().rstrip(".") not in ("", "none", "n/a", "-", "—", "unknown")


def assess(item, sha):
    """Notes and a test name alone cannot verify a property."""
    evidence, todo = item.get("evidence", ""), item.get("todo", "")
    runs = [r for r in item.get("runs", []) if isinstance(r, dict) and r.get("head") == sha
            and r.get("obligation") == item["rule"] and r.get("command") and r.get("tool")
            and r.get("version") and "assumptions" in r and r.get("scope") == "full"]
    results = {r.get("result") for r in runs}
    if "fail" in results:
        return ("Contradicted", "Checks disagree on this revision." if "pass" in results else
                "A recorded check failed for this property.", "Reproduce the failing case and compare the expected and observed results.")
    if present(todo) and not re.match(r"^none(?:;| on | run$|$)", todo, re.I):
        why = "The final review left a check open." if present(evidence) or "pass" in results else "The review records an open check without supporting evidence."
        if re.search(r"\b(branch|version|revision)\b|\x60[^ ]+/v\d+", todo, re.I):
            why = "The cited checks do not establish behavior on the required version."
            if todo.startswith("whether "):
                todo = "Confirm " + re.sub(r", or (row \d+['’]s test) run there$", r", or run \1 there", todo)
            else:
                todo = "Repeat the cited check for " + todo if todo.startswith("the ") else "Check " + todo
            todo = todo.rstrip(".") + "."
        elif re.search(r"\brow \d+", todo):
            why = todo[0].upper() + todo[1:].rstrip(".") + "."
            question = re.fullmatch(r"(wh\w+\b.+) is (row \d+)\.?", todo, re.I)
            if question:
                why = "The rule does not establish " + question[1] + " (" + question[2] + ")."
            todo = "Record the expected and observed outcomes for the linked case at this revision."
        return ("Partial" if present(evidence) or "pass" in results else "Unverified", why, todo)
    if "pass" in results:
        return ("Verified", "", "")
    if not present(evidence):
        return ("Unverified", "No supporting result was recorded.",
                "Exercise this rule at the reviewed revision and record the expected and actual outcomes.")
    missed = re.search(r"([^.!?\n]+?) (?:was|were) not rerun\b", evidence, re.I)
    if missed:
        scope = missed[1].strip().rstrip(".")
        return ("Partial", "The recorded result covers only the cases rerun.",
                "Repeat " + scope[0].lower() + scope[1:] + " on this revision.")
    if re.search(r"\b(unverified|not tested|not run|not checked|not exercised|untested|could not)\b", evidence, re.I):
        return ("Partial", "The evidence describes a limit on what was checked.",
                "Repeat the missing check at this revision and capture its result.")
    if item.get("cited") or re.search(r"\b(test_\w+|suite|ran|passed|tests?|Test[A-Z]\w+|row \d+['’]s run)\b", evidence):
        return ("Test cited", "The report cites a test. Its full run record is missing.",
                "Link the exact case, revision, command and outcome.")
    return ("Inspected", "Only a review note is available.",
            "Check both sides of the rule and record the observed behavior at this revision.")


def index(tree, key):
    directory, args, sha = review(tree, key)
    result = record(directory, "result.json")
    if result.get("sha", sha) != sha:
        raise ValueError("Mismatched review result")
    files = {path: dict(path=path, kind=kind) for path, kind in args.get("file_kinds", {}).items() if safe_file(path)}
    reports = {}
    for bound in result.get("bounds", []):
        path, line = bound.get("file"), bound.get("line")
        if not safe_file(path) or not isinstance(line, int) or line <= 0:
            continue
        files.setdefault(path, dict(path=path, kind="related"))
        reports.setdefault((path, line), []).append(bound)
    items = completeness(read(directory, "claims.md"), files, sha)
    # A source line may have several distinct rules. Never transfer a verdict
    # from one to another or count a second finder as an independent property.
    linked = set()
    for item in items:
        item["notes"] = []
        item["related"] = sorted({int(n) for n in re.findall(r"\b(?:row|candidate)\s+#?(\d+)\b", item["evidence"], re.I)})
        for ref in item["refs"]:
            linked.add(ref)
            for bound in reports.get(ref, []):
                item["notes"].append(bound)
                if bound.get("guards") == item["rule"]:
                    item.setdefault("runs", []).extend(bound.get("runs", []))
    for ref, group in reports.items():
        if ref in linked:
            continue
        for bound in group:
            notes = bound.get("reports", [])
            values = [str(note[k]) for note in notes for k in ("settled_by","evidence") if present(note.get(k))]
            items.append(dict(rule=bound.get("guards") or bound.get("statement") or "Unnamed bound",
                              refs=[ref], notes=[bound], evidence="\n".join(dict.fromkeys(values)),
                              todo=bound.get("check", ""), runs=bound.get("runs", [])))
    plan = record(directory, "plan.json")
    guarantees = args.get("guarantees") or plan.get("guarantees") or []
    for g in guarantees:
        if not isinstance(g, dict) or not g.get("statement"):
            continue
        match = next((item for item in items if item["rule"] == g["statement"]), None)
        if not match:
            match = dict(rule=g["statement"], refs=[], todo=g.get("evidence", ""))
            items.append(match)
        match.update(project=True, files=g.get("files", []), proposed=g.get("formal_proof", []))
    coverage = record(directory, "coverage.json")
    measured = coverage.get("files", {}) if coverage.get("head") == sha else {}
    repo = repository(tree, directory, args, sha)
    map_sources(repo, args, sha, files, measured)
    for i, item in enumerate(items):
        item["state"], item["why"], item["next"] = assess(item, sha)
        for name, line in item["refs"]:
            f = files[name]
            fn = function_at(f.get("functions", []), line)
            for target in ([f, fn] if fn else [f]):
                ids = target.setdefault("ids", [])
                if i not in ids:
                    ids.append(i)
            if not fn:
                f.setdefault("other", []).append(i)
        if not item["refs"]:
            item["project"] = True
    for f in files.values():
        if "functions" in f:
            f["functions"] = [fn for fn in f["functions"] if fn["added"] or fn.get("removed") or fn.get("ids")]
    thin = record(directory, "thin.json")
    tasks = thin.get("cells", []) if thin.get("head",sha) == sha else []
    for task in tasks:
        followup = task.get("settled", "")
        task["open"] = not present(followup) or bool(re.match(r"^(unreadable|unresolved|open|not |unable|blocked)", followup, re.I))
    return dict(revision=sha, files=list(files.values()), items=items, tasks=tasks,
                catalog=result.get("catalog_hits", []), tests=record(directory, "candidates/tests.json").get("candidates", []))
