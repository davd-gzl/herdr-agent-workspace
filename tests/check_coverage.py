"""Exercise the coverage adapter with local snapshots, without launching a review."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/"adapters"))
import review_coverage as cov


def check():
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp)
        repo = tree/"projects/demo/checkout"
        repo.mkdir(parents=True)
        def git(*args):
            return subprocess.check_output(["git", "-C", repo, *args], text=True).strip()
        git("init", "-q")
        def save():
            git("add", ".")
            git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
                "-c", "core.hooksPath=/dev/null", "commit", "-qm", "fixture")
            return git("rev-parse", "HEAD")
        (repo/"queue.py").write_text("def clear():\n    n = 0\n    return 1\n")
        (repo/"old.py").write_text("def old(): pass\n")
        base = save()
        (repo/"old.py").unlink()
        (repo/"queue.py").write_text("def clear():\n    return 1\n\nclass Queue:\n    async def add(self):\n        return 2\n")
        (repo/"jobs.go").write_text("package jobs\ntype Q struct{}\nfunc (q *Q) Put(){\n//line ignored:30\n}\n")
        sha = save()
        key = "projects/demo/reviews/1-queue/1-"+sha[:9]
        folder = tree/key
        folder.mkdir(parents=True)
        def write(name, value):
            (folder/name).write_text(json.dumps(value))
        args = dict(pr_head=sha, base_sha=base, round_dir=key,
                    file_kinds={"queue.py":"code","jobs.go":"code","old.py":"code","guide.md":"doc"},
                    guarantees=[dict(statement="Keep order",files=["queue.py","jobs.go"],evidence="Compare their outputs.")])
        write("launch.json", {"args":args})
        props = [dict(file="queue.py",line=6,guards="Two entries",reports=[dict(finder=n)]) for n in (1,2)]
        write("result.json",dict(sha=sha,bounds=props))
        write("coverage.json",dict(head=sha,files={"queue.py":dict(executed_lines=[1,5],missing_lines=[6])}))
        write("thin.json",dict(head=sha,cells=[dict(unit="Docs",settled="Read at head"),dict(unit="Retries")]))
        (folder/"claims.md").write_text("## Completeness\n\n| Property | Source | Found by | Evidence | Check still open |\n"
            "| --- | --- | --- | --- | --- |\n| Two entries | queue.py:6 | both | Test passed | Verify retries |\n"
            "| One insert | jobs.go:3 | finder 1 | The call site | none |\n")
        def load():
            return json.loads(subprocess.check_output([root/"adapters/ws-reviews","coverage",key],
                env=dict(os.environ,WS_ROOT=str(tree))))
        data = load()
        assert [p["state"] for p in data["items"]] == ["Partial","Inspected","Unverified"]
        assert data["items"][0]["next"] == "Verify retries" and len(data["items"][0]["notes"]) == 2
        assert data["items"][2]["project"] and [t["open"] for t in data["tasks"]]==[False,True]
        code, go, old, docs = data["files"]
        assert old["deleted"] and old["removed"] == 1 and "functions" not in docs
        assert code["hit"] == code["miss"] == 1
        clear, add = code["functions"]
        assert clear["removed"] == 1 and clear["added"] == 0
        assert add["name"] == "Queue.add" and add["ids"] == [0] and add["miss"] == add["hit"] == 1
        if shutil.which("go"):
            assert go["functions"] == [dict(name="Q.Put",line=3,end=5,ids=[1],added=3)]
        assert cov.revision_source(tree,key,"queue.py","6")["path"] == str(repo/"queue.py")
        (repo/"queue.py").write_text("changed")
        saved = cov.revision_source(tree,key,"queue.py","6")
        assert "path" not in saved and "return 2" in saved["value"]
        assert not cov.safe_file("../secret") and not cov.safe_file("/a.txt")
        assert not cov.locations("queue.py:2", {"a/queue.py":{},"b/queue.py":{}}, sha)
        assert not cov.locations("[queue.py:2](/blob/aaaaaaa/queue.py#L2)", {"queue.py":{}}, "b"*40)
        write("coverage.json",dict(head=base,files={"queue.py":dict(executed_lines=[6])}))
        write("thin.json",dict(head=base,cells=[dict(unit="Earlier")]))
        stale=load()
        assert "hit" not in stale["files"][0] and not stale["tasks"]
        proof = dict(command="check",tool="checker",assumptions=[],version="1",head=sha,
                     obligation="Two entries",scope="full",result="pass")
        item = dict(rule="Two entries",runs=[proof])
        assert cov.assess(item,sha)[0]=="Verified"
        assert cov.assess(item,base)[0]=="Unverified"
        assert cov.assess(dict(item,todo="Read the caller"),sha)[0]=="Partial"
        assert cov.assess(dict(item,evidence="test_queue passed",runs=[]),sha)[0]=="Test cited"
        assert cov.assess(dict(item,runs=[proof,dict(proof,result="fail")]),sha)[0]=="Contradicted"
        assert cov.assess(dict(item,runs=[dict(proof,scope="sample")]),sha)[0]=="Unverified"
        write("result.json",dict(sha=base,bounds=props))
        try:
            cov.index(tree,key)
        except ValueError:
            pass
        else:
            raise AssertionError("mixed revision data")
    print("Coverage mapping, evidence and revision checks passed")


if __name__ == "__main__":
    check()
