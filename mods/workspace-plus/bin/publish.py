"""Host-only inbox. Each live callback owns an independent private reply pipe."""
import fcntl
import json
import os
from pathlib import Path
import re
import select
import tempfile
import time
import uuid

import approvals as legacy

base = legacy.base
previous_api = legacy.api


def owner():
    # The broker strips terminal environment variables. Associate it while
    # its launcher is alive, but never depend on that launcher for a reply.
    sessions = {s["pid"]: s["address"] for _, s in legacy.sessions()}
    pid = os.getppid()
    for _ in range(8):
        if pid in sessions:
            return sessions[pid]
        if pid <= 1:
            break
        try:
            pid = int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            break
    return ""


def ask(title, details):
    if not title or len(details.encode()) > 100_000:
        return 1
    legacy.private()
    broker = os.getppid()
    key = uuid.uuid4().hex
    with tempfile.TemporaryDirectory(dir=base, prefix="ask-"+key+"-") as tmp:
        folder = Path(tmp)
        os.mkfifo(folder/"reply", 0o600)
        fd = os.open(folder/"reply", os.O_RDWR | os.O_NONBLOCK)
        try:
            (folder/"details").write_text(details, encoding="utf8")
            meta = dict(id=key, title=title, address=owner(), created=time.monotonic_ns())
            # Publish only after the preview and pipe are ready. The lock dies
            # with this process even on SIGKILL, so stale entries stay hidden.
            with (folder/"new").open("x") as record:
                fcntl.flock(record, fcntl.LOCK_EX)
                record.write(json.dumps(meta))
                record.flush()
                (folder/"new").rename(folder/"pending")
                return wait_for_reply(fd, broker)
        finally:
            os.close(fd)


def wait_for_reply(fd, broker):
    while broker == os.getppid():
        if select.select([fd], [], [], 1)[0]:
            answer = os.read(fd, 16)
            return 0 if answer == b"allow" and broker == os.getppid() else 1
    return 1


def pending():
    for folder in base.glob("ask-*-*"):
        try:
            with (folder/"pending").open() as record:
                try:
                    fcntl.flock(record, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError:
                    yield folder, json.load(record)
        except (ValueError, KeyError, OSError):
            continue


def api(command, *args):
    legacy.private()
    if command == "list":
        rows = previous_api("list")
        by_address = {r["address"]: r for r in rows}
        for _, item in pending():
            address = item.pop("address")
            if address not in by_address:
                address = ""
            if address not in by_address:
                row = dict(address="", agent="broker", requests=[])
                by_address[address] = row
                rows.append(row)
            by_address[address]["requests"].append(item)
        return rows

    if not args or not re.fullmatch("[0-9a-f]{32}", args[0]):
        raise ValueError("Invalid request")
    for folder, item in pending():
        if item["id"] != args[0]:
            continue
        if command == "details" and len(args) == 1:
            return dict(item, details=(folder/"details").read_bytes().decode())
        if command == "decide" and args[1:] in (("allow",), ("deny",)):
            # One writer wins, even across overlapping sidebar/dialog clicks.
            fd = os.open(folder/"reply", os.O_WRONLY | os.O_NONBLOCK)
            try:
                (folder/"pending").rename(folder/"answered")
                os.write(fd, args[1].encode())
            finally:
                os.close(fd)
            return {"answered": item["id"]}
        raise ValueError("Invalid decision")
    return previous_api(command, *args)
