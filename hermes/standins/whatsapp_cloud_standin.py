"""A local stand-in for the part of Meta's WhatsApp Business Cloud API (Graph API) that a bot calls.

Written from Meta's public documentation: POST /{version}/{phone-number-id}/messages with a Bearer
access token sends a message (text, or a status update that marks a message read or shows typing)
and answers `{"messaging_product": "whatsapp", "contacts": [...], "messages": [{"id": "wamid..."}]}`.
A missing or wrong token gets Graph error 190. Every outbound payload is kept for a test to read.
Localhost only. The inbound side, a signed webhook POST, is made by live/whatsapp_roundtrip.py, not here.

    python hermes/standins/whatsapp_cloud_standin.py --port 8791 --phone-id 100000000000001 --token EAAstandin
"""
from __future__ import annotations

import argparse
import itertools
from typing import Any

from aiohttp import web

_ids = itertools.count(1)


def graph_error(status: int, code: int, message: str) -> web.Response:
    return web.json_response({"error": {"message": message, "type": "OAuthException", "code": code, "fbtrace_id": "stand-in"}}, status=status)


async def messages(request: web.Request) -> web.Response:
    cfg = request.app["cfg"]
    if request.headers.get("Authorization") != f"Bearer {cfg['token']}":
        return graph_error(401, 190, "Invalid OAuth access token - Cannot parse access token")
    if request.match_info["phone_id"] != cfg["phone_id"]:
        return graph_error(400, 100, f"Unsupported post request. Object with ID '{request.match_info['phone_id']}' does not exist")
    body: dict[str, Any] = await request.json()
    if body.get("messaging_product") != "whatsapp":
        return graph_error(400, 100, "(#100) The parameter messaging_product is required.")
    request.app["outbound"].append(body)
    if body.get("status") == "read":   # a read receipt, possibly with a typing indicator, has no new message
        return web.json_response({"success": True})
    to = str(body.get("to", ""))
    return web.json_response({"messaging_product": "whatsapp", "contacts": [{"input": to, "wa_id": to}],
                              "messages": [{"id": f"wamid.STANDIN{next(_ids):06d}"}]})


async def state(request: web.Request) -> web.Response:
    return web.json_response({"outbound": request.app["outbound"]})


def make_app(phone_id: str, token: str) -> web.Application:
    app = web.Application()
    app["cfg"] = {"phone_id": phone_id, "token": token}
    app["outbound"] = []
    app.router.add_post("/{version}/{phone_id}/messages", messages)
    app.router.add_get("/_test/state", state)
    return app


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8791)
    ap.add_argument("--phone-id", default="100000000000001")
    ap.add_argument("--token", default="EAAstandin")
    args = ap.parse_args()
    web.run_app(make_app(args.phone_id, args.token), host="127.0.0.1", port=args.port, print=lambda *_: None)


if __name__ == "__main__":
    main()
