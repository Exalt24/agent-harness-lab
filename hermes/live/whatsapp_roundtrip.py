"""Drive one person-to-agent round trip through the WhatsApp Cloud gateway against the Graph stand-in.

It does what Meta does: first the subscription handshake (GET with hub.challenge), then a message
webhook (POST) whose body is signed with the app secret in X-Hub-Signature-256. The sender is a
made-up number in the 1555 range. Then it polls the stand-in for the text the agent sent back.

    python whatsapp_roundtrip.py "question" --gateway http://127.0.0.1:8090 --graph http://127.0.0.1:8791 \
        --app-secret <hex> --verify-token <token> --phone-id 100000000000001 --wa-id 15550001111
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def get(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def post(url: str, raw: bytes, headers: dict[str, str]) -> int:
    req = urllib.request.Request(url, data=raw, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def webhook_body(phone_id: str, wa_id: str, text: str, wamid: str) -> bytes:
    payload = {"object": "whatsapp_business_account", "entry": [{"id": "200000000000001", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"display_phone_number": "15550000000", "phone_number_id": phone_id},
        "contacts": [{"profile": {"name": "Test Person (made up)"}, "wa_id": wa_id}],
        "messages": [{"from": wa_id, "id": wamid, "timestamp": str(int(time.time())), "type": "text", "text": {"body": text}}]}}]}]}
    return json.dumps(payload).encode()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("text")
    ap.add_argument("--gateway", default="http://127.0.0.1:8090")
    ap.add_argument("--path", default="/whatsapp/webhook")
    ap.add_argument("--graph", default="http://127.0.0.1:8791")
    ap.add_argument("--app-secret", required=True)
    ap.add_argument("--verify-token", required=True)
    ap.add_argument("--phone-id", default="100000000000001")
    ap.add_argument("--wa-id", default="15550001111")
    ap.add_argument("--timeout", type=float, default=180)
    args = ap.parse_args()

    q = urllib.parse.urlencode({"hub.mode": "subscribe", "hub.verify_token": args.verify_token, "hub.challenge": "challenge-12345"})
    code, body = get(f"{args.gateway}{args.path}?{q}")
    print(f"handshake: HTTP {code}, challenge echoed: {body == 'challenge-12345'}")

    raw = webhook_body(args.phone_id, args.wa_id, args.text, f"wamid.INBOUND{int(time.time())}")
    bad = post(args.gateway + args.path, raw, {"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=" + "0" * 64})
    print(f"webhook with a wrong signature: HTTP {bad}")
    sig = "sha256=" + hmac.new(args.app_secret.encode(), raw, hashlib.sha256).hexdigest()
    ok = post(args.gateway + args.path, raw, {"Content-Type": "application/json", "X-Hub-Signature-256": sig})
    print(f"webhook with the right signature: HTTP {ok}")
    print(f"PERSON ({args.wa_id}): {args.text}")

    deadline = time.monotonic() + args.timeout
    while time.monotonic() < deadline:
        out = json.loads(get(args.graph + "/_test/state")[1])["outbound"]
        texts = [m for m in out if m.get("type") == "text" and m.get("to") == args.wa_id]
        if texts:
            print(f"AGENT  (to {args.wa_id}): {texts[-1]['text']['body']}")
            kinds = sorted({("text" if m.get("type") == "text" else m.get("status", "?")) for m in out})
            print("Graph API payload kinds the gateway sent:", ", ".join(kinds))
            return 0 if (code, bad, ok) == (200, 401, 200) else 1
        time.sleep(0.5)
    print(f"no answer within {args.timeout:.0f} s")
    return 1


if __name__ == "__main__":
    sys.exit(main())
