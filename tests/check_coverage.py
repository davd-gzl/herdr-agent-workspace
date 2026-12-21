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
        legacy = ("# Claims: Example round 1, "+sha[:9]+"\n## Completeness\n"
                  "| Bound | Found by | Evidence | Check still open |\n| --- | --- | --- | --- |\n"
                  "| `queue.py:6`, one entry | 1, 2 | Test passed for row 4. The extended suite was not rerun | none |\n")
        items = cov.completeness(legacy, {"queue.py":{}}, sha)
        assert len(items)==1 and items[0]["refs"]==[("queue.py",6)] and items[0]["rule"]=="one entry"
        assert cov.assess(items[0],sha)[0]=="Partial" and "extended suite" in cov.assess(items[0],sha)[2]
        assert not cov.completeness(legacy, {"queue.py":{}}, "0"*40)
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
        # A live group can have only its packing, log and exact scratch setup.
        group = "find:bound-1:topic2+topic3"
        (folder/"run-local.log").write_text(group+", bound: group Queue order, 2 bounds; bound topic2, bound topic3\n"
              "find:topic:topic1, topic: Check retries; topic1\n")
        (folder/"loop").write_text("test")
        write("packing.json", dict(sha=sha, target="example/demo#1"))
        setup = dict(target="example/demo#1", round_dir=key, sha=sha, topics=["Check retries", "Keep order", "Drop once"],
                     topic_groups=[dict(group="Queue order", topics=["Keep order", "Drop once"])])
        scratch = tree/".worktrees/scratch/demo/round"
        scratch.mkdir(parents=True)
        def topics():
            stages = [dict(label=group+"@example"), dict(label="find:topic:topic1@example")]
            cov.finder_topics(tree, key, dict(stages=stages))
            assert stages[0]["topicTitle"] == "Queue order" and stages[1]["topicTitle"] == "Check retries"
            return stages[0].get("topicChecks")
        assert topics() is None
        for wrong in [dict(sha=base), dict(target="example/demo#2"), dict(round_dir=key+"x")]:
            (scratch/"args.json").write_text(json.dumps({**setup, **wrong}))
            assert topics() is None
        (scratch/"args.json").write_text(json.dumps(setup))
        assert topics() == [dict(number=2, text="Keep order"), dict(number=3, text="Drop once")]
        (scratch.parent/"args.json").write_text(json.dumps({**setup, "topics":["Check retries", "Keep order", "Other"], "topic_groups":[dict(group="Queue order", topics=["Keep order", "Other"])]}))
        assert topics() is None
        write("launch.json", dict(args=setup))
        assert topics()[1]["text"] == "Drop once"
        # Fix rounds do not have launch.json. Final evidence supersedes missing finder notes.
        (folder/"launch.json").unlink()
        (folder/"loop").write_text("own PR")
        target="example/demo#1"
        write("result.json",dict(sha=sha,target=target,bounds=props,assemble="round assemble --sha "+sha+" --base "+base+" --risk local"))
        write("packing.json",dict(sha=sha,target=target,bundles=[dict(label="code",files=["queue.py","jobs.go"])]))
        (folder/"claims.md").write_text("# Claims: "+target+" round 1, "+sha[:9]+", example, light review\n\n"
            "Verdict: APPROVE. No change needed.\n\n## Completeness\n"
            "| Bound | Finder | Evidence | Still open |\n| --- | --- | --- | --- |\n"
            "| `queue.py:6`, Two entries | 1 | row 2's run passed | none |\n\n"
            "Local checks at "+sha[:9]+": Two tests passed.\n")
        detail=dict(titleFrom="slug",status="finished",target=dict(repo="example/demo",number=1),config=dict(settings=[]))
        cov.fix_summary(tree,key,detail)
        assert detail["fix"]==dict(revision=sha,verdict="APPROVE",reason="No change needed.",checks="Two tests passed.")
        assert detail["title"]=="fixture" and detail["config"]["settings"][0]["value"]=="light"
        fixed=load()
        assert [i["state"] for i in fixed["items"]]==["Test cited"]
        assert fixed["files"][0]["added"] and fixed["files"][0]["functions"]
        assert detail["launchModel"]=="example"
        original=(folder/"claims.md").read_text()
        result=json.loads((folder/"result.json").read_bytes())
        for recorded,valid in [(target+", fixes from the prior round",True),(target+"0",False),
                               ("https://github.com/example/demo/pull/1",True),("other/demo#1",False)]:
            write("result.json",{**result,"target":recorded})
            (folder/"claims.md").write_text(original.replace(target,recorded)+
                "\n## Applied\n| Commit | Findings |\n| --- | --- |\n| \x60ab12345\x60 | 1, #2 |\n")
            page=dict(target=detail["target"],status="finished",config=dict(settings=[]))
            cov.launch_info(tree,key,page)
            cov.fix_summary(tree,key,page)
            assert page["mode"]=="Fix"
            if valid:
                assert page["fix"]["applied"]=={"1":["ab12345"],"2":["ab12345"]}
                assert page["launchModel"]=="example"
            else:
                assert "fix" not in page and "launchModel" not in page
        write("result.json",result)
        (folder/"claims.md").write_text(original)
        for head,expected in [(sha,"saved"),(base,None)]:
            write("review-profile.json",dict(head=head,orchestrator=dict(model="saved")))
            page={}
            cov.launch_info(tree,key,page)
            assert page.get("launchModel")==expected
        (folder/"claims.md").write_text((folder/"claims.md").read_text().replace(sha[:9],base[:9]))
        cov.fix_summary(tree,key,detail)
        assert detail["fix"]==dict(revision=sha)
        write("result.json",dict(sha=base,target=target))
        try:
            cov.index(tree,key)
        except ValueError:
            pass
        else:
            raise AssertionError("mixed fix revisions")
    print("Coverage mapping, evidence and revision checks passed")


if __name__ == "__main__":
    check()
