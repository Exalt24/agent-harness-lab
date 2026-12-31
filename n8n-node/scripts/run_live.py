"""Runs the node inside a real n8n with a real Postgres and the real Gemini API, then scores the rows against the answer key.

Needs Docker and GEMINI_API_KEY. Builds nothing into an image: the compiled node is mounted into n8n's custom
folder. Everything it starts is removed at the end unless --keep is given.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NET, DB, N8N = "stmtx-net", "stmtx-db", "stmtx-n8n"
IMAGE = "n8nio/n8n:2.49.8"
PORT = 5699


def run(*args, check=True, stdin=None):
    done = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", input=stdin, timeout=600)
    if check and done.returncode:
        raise SystemExit(f"{' '.join(args[:4])} failed: {done.stderr[-800:]}")
    return done.stdout


def sql(text):
    return run("docker", "exec", "-i", DB, "psql", "-U", "postgres", "-d", "statements", "-At", "-F", "|", "-v", "ON_ERROR_STOP=1", stdin=text)


def remove():
    run("docker", "rm", "-f", "-v", N8N, DB, check=False)
    run("docker", "network", "rm", NET, check=False)


def upload(path):
    boundary = uuid.uuid4().hex
    mime = "application/pdf" if path.suffix == ".pdf" else "image/png"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"data\"; filename=\"{path.name}\"\r\nContent-Type: {mime}\r\n\r\n").encode()
    body += path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}/webhook/statements", data=body,
                                     headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return json.loads(response.read() or b"{}")


def wait_for(probe, seconds, what):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if probe():
                return
        except Exception:
            pass
        time.sleep(0.5)
    raise SystemExit(f"{what} did not come up")


def score(key, lines):
    """Compares what landed in Postgres with the answer key, field by field."""
    total = right = 0
    loaded = {}
    for row in sql("select s.file_name, s.account_last4, s.opening, s.closing, t.line_no, t.posted_on, t.description, t.amount "
                   "from statements s join transactions t on t.statement_id = s.id order by 1, 5;").splitlines():
        name, last4, opening, closing, number, day, text, amount = row.split("|")
        loaded.setdefault(name, {"head": (last4, float(opening), float(closing)), "rows": []})["rows"].append((day, text, float(amount)))
    for name, got in sorted(loaded.items()):
        truth = key[name]
        want_head = (truth["account_last4"], truth["opening_balance"], truth["closing_balance"])
        want_rows = [(t["date"], t["description"], t["amount"]) for t in truth["transactions"]]
        pairs = list(zip(want_head, got["head"]))
        for want, have in zip(want_rows, got["rows"]):
            pairs += list(zip(want, have))
        ok = sum(1 for want, have in pairs if want == have)
        expected = 3 + 3 * len(want_rows)
        total += expected
        right += ok
        lines.append(f"{name}: {ok} of {expected} fields match, {len(got['rows'])} of {len(want_rows)} lines")
    return right, total


def main():
    key_value = os.environ.get("GEMINI_API_KEY") or sys.exit("set GEMINI_API_KEY")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "make_samples.py"), str(ROOT / "samples")], check=True, timeout=120)
    subprocess.run([sys.executable, str(ROOT / "scripts" / "make_workflows.py")], check=True, timeout=120)
    key = json.loads((ROOT / "samples" / "answer_key.json").read_text(encoding="utf-8"))
    lines = []
    remove()
    with tempfile.TemporaryDirectory() as temp:
        secrets = Path(temp)
        (secrets / "credentials.json").write_text(json.dumps([
            {"id": "gemini-key", "name": "Gemini", "type": "geminiKey", "data": {"apiKey": key_value, "baseUrl": ""}},
            {"id": "stmt-db", "name": "Statements DB", "type": "postgres",
             "data": {"host": DB, "port": 5432, "database": "statements", "user": "postgres", "password": "local-only", "ssl": "disable"}},
        ]), encoding="utf-8")
        try:
            run("docker", "network", "create", NET)
            run("docker", "run", "-d", "--name", DB, "--network", NET, "-e", "POSTGRES_PASSWORD=local-only", "-e", "POSTGRES_DB=statements", "postgres:17")
            wait_for(lambda: "1" in run("docker", "exec", DB, "psql", "-h", "127.0.0.1", "-U", "postgres", "-d", "statements", "-Atc", "select 1", check=False), 90, "Postgres")
            sql((ROOT / "sql" / "schema.sql").read_text(encoding="utf-8"))
            start = ("n8n import:credentials --input=/seed/credentials.json && n8n import:workflow --input=/work/errors.json && "
                     "n8n import:workflow --input=/work/intake.json && n8n publish:workflow --id=statement-errors && "
                     "n8n publish:workflow --id=statement-intake && exec n8n start")
            run("docker", "run", "-d", "--name", N8N, "--network", NET, "-p", f"127.0.0.1:{PORT}:5678",
                "-e", "N8N_DIAGNOSTICS_ENABLED=false", "-e", f"N8N_ENCRYPTION_KEY={uuid.uuid4().hex}",
                "-e", "N8N_CUSTOM_EXTENSIONS=/custom",
                "-v", f"{ROOT / 'dist'}:/custom:ro", "-v", f"{ROOT / 'workflows'}:/work:ro", "-v", f"{secrets}:/seed:ro",
                "--entrypoint", "/bin/sh", IMAGE, "-c", start)
            wait_for(lambda: "Activated workflow \"Statement intake\"" in run("docker", "logs", N8N, check=False) or urllib.request.urlopen(f"http://127.0.0.1:{PORT}/healthz", timeout=2).status == 200, 240, "n8n")
            wait_for(lambda: "statement-intake" in run("docker", "exec", N8N, "n8n", "list:workflow", "--active=true", "--onlyId", check=False), 120, "the intake workflow")
            names = sorted(n for n in key if not n.endswith("_scan.png"))
            scans = sorted(n for n in key if n.endswith("_scan.png"))
            # The scans hold the same statements as two PDFs, so their rows go in first and the PDFs after them load nothing twice.
            for name in scans + names:
                reply = upload(ROOT / "samples" / name)
                reply = reply[0] if isinstance(reply, list) else reply
                lines.append(f"upload {name}: {json.dumps(reply)[:220]}")
                time.sleep(6)  # fixed-wait-ok: pacing for the free tier's requests per minute, there is nothing to poll
            right, total = score(key, lines)
            lines.append(f"fields matching the answer key: {right} of {total}")
            lines.append("statements loaded: " + sql("select count(*) from statements;").strip())
            lines.append("held for review: " + sql("select file_name || ' ' || problems::text from review_queue order by id;").strip())
            lines.append("workflow errors: " + sql("select count(*) from workflow_errors;").strip())
            # A broken database must end in the error table's sibling: n8n runs the error workflow. Prove the path with a bad load.
            sql("alter table transactions rename to transactions_moved;")
            try:
                upload(ROOT / "samples" / "march.pdf")
            except Exception as error:
                lines.append(f"upload with the table missing: {type(error).__name__}")
            wait_for(lambda: sql("select count(*) from workflow_errors;").strip() != "0", 120, "the error workflow")
            sql("alter table transactions_moved rename to transactions;")
            lines.append("failure recorded by the error workflow: " + sql("select workflow || ' | ' || node || ' | ' || message from workflow_errors order by id desc limit 1;").strip())
            lines.append("report:\n" + sql((ROOT / "sql" / "report.sql").read_text(encoding="utf-8")).strip())
        finally:
            if "--keep" not in sys.argv:
                remove()
    record = "\n".join(lines) + "\n"
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "docs" / "live_run.txt").write_text(record, encoding="utf-8")
    print(record)


if __name__ == "__main__":
    main()
