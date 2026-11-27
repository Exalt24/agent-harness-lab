"""A local stand-in for the parts of Slack that Hermes Agent's Slack gateway talks to.

Written from Slack's public documentation (Socket Mode, apps.connections.open, the Web API
methods chat.postMessage, conversations.history, auth.test and friends). It keeps channels and
messages in memory, speaks the Socket Mode envelope protocol over a WebSocket, and records every
Web API call so a test can read them back. It listens on localhost only. A bot call must carry an
xoxb- bearer value and the socket ticket call an xapp- value, as Slack requires.

    python hermes/standins/slack_standin.py --port 8790 [--scopes chat:write,channels:history,...]

With --scopes the stand-in answers `missing_scope` the way Slack does, so a token with fewer scopes
than a client needs shows up as a failed call.

Test control routes (not part of Slack):
    POST /_test/say     {"channel": "C...", "user": "U...", "text": "...", "thread_ts": "..."}
    GET  /_test/state   channels, messages and the call log
    POST /_test/reset   empty the channels and the call log
"""
from __future__ import annotations

import argparse
import json
import time
from typing import Any

from aiohttp import WSMsgType, web

TEAM_ID = "T0STANDIN"
BOT_USER = "U0HERMES"
BOT_ID = "B0HERMES"
APP_ID = "A0STANDIN"

DEFAULT_CHANNELS = {
    "C0GENERAL": "general",
    "C0CLIENTS": "client-issues",
    "C0FINANCE": "finance",
    "C0FOLLOWUP": "follow-up",
}
DEFAULT_USERS = {
    BOT_USER: {"name": "hermes", "real_name": "Hermes Agent", "is_bot": True},
    "U0MAYA": {"name": "maya", "real_name": "Maya (made up)", "is_bot": False},
    "U0LEO": {"name": "leo", "real_name": "Leo (made up)", "is_bot": False},
    "U0FOUNDER": {"name": "founder", "real_name": "Founder (made up)", "is_bot": False},
}


# Which bot scope lets a Web API method through (any one of the listed scopes is enough), from the
# method pages of Slack's documentation. A method that is not listed needs no scope here.
METHOD_SCOPES: dict[str, tuple[str, ...]] = {
    "chat.postMessage": ("chat:write",),
    "chat.update": ("chat:write",),
    "conversations.history": ("channels:history", "groups:history", "im:history", "mpim:history"),
    "conversations.replies": ("channels:history", "groups:history", "im:history", "mpim:history"),
    "conversations.list": ("channels:read", "groups:read", "im:read", "mpim:read"),
    "conversations.info": ("channels:read", "groups:read", "im:read", "mpim:read"),
    "users.conversations": ("channels:read", "groups:read", "im:read", "mpim:read"),
    "users.info": ("users:read",),
    "users.list": ("users:read",),
    "reactions.add": ("reactions:write",),
    "files.upload": ("files:write",),
    "agents.sessions.setStatus": ("assistant:write",),
}


class State:
    def __init__(self, scopes: set[str] | None = None) -> None:
        self.scopes = scopes   # None lets every method through, a set enforces METHOD_SCOPES
        self.channels: dict[str, str] = dict(DEFAULT_CHANNELS)
        self.messages: dict[str, list[dict[str, Any]]] = {c: [] for c in self.channels}
        self.calls: list[dict[str, Any]] = []
        self.sockets: list[web.WebSocketResponse] = []
        self.acks: list[str] = []
        self._ts = time.time()
        self._env = 0

    def next_ts(self) -> str:
        self._ts += 0.001
        return f"{self._ts:.6f}"

    def next_env(self) -> str:
        self._env += 1
        return f"env-{self._env:04d}"


def ok(**extra: Any) -> web.Response:
    return web.json_response({"ok": True, **extra})


def err(code: str) -> web.Response:
    return web.json_response({"ok": False, "error": code})


async def read_params(request: web.Request) -> dict[str, Any]:
    if request.method == "GET":
        return dict(request.query)
    if "application/json" in request.headers.get("Content-Type", ""):
        body = await request.json()
        return body if isinstance(body, dict) else {}
    data = await request.post()
    return {k: v for k, v in data.items()}


def bearer(request: web.Request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth[7:] if auth.lower().startswith("bearer ") else ""


async def api(request: web.Request) -> web.Response:
    state: State = request.app["state"]
    method = request.match_info["method"]
    params = await read_params(request)
    token = bearer(request) or str(params.get("token", ""))
    state.calls.append({"method": method, "params": {k: v for k, v in params.items() if k != "token"},
                        "token_kind": token.split("-")[0] if token else ""})

    if method == "apps.connections.open":
        if not token.startswith("xapp-"):
            return err("not_authed")
        return ok(url=f"ws://127.0.0.1:{request.app['port']}/link/?ticket=stand-in")
    if not token.startswith("xoxb-"):
        return err("not_authed")

    needed = METHOD_SCOPES.get(method)
    if needed and state.scopes is not None and not state.scopes.intersection(needed):
        state.calls[-1]["error"] = "missing_scope"
        return web.json_response({"ok": False, "error": "missing_scope", "needed": ",".join(needed), "provided": ",".join(sorted(state.scopes))})

    if method == "auth.test":
        return ok(url="https://stand-in.slack.invalid/", team="Stand-in Workspace", user="hermes", team_id=TEAM_ID,
                  user_id=BOT_USER, bot_id=BOT_ID, is_enterprise_install=False)
    if method == "chat.postMessage":
        channel = str(params.get("channel", ""))
        if channel not in state.messages:
            return err("channel_not_found")
        msg: dict[str, Any] = {"type": "message", "user": BOT_USER, "bot_id": BOT_ID, "text": str(params.get("text", "")),
                               "ts": state.next_ts()}
        if params.get("thread_ts"):
            msg["thread_ts"] = str(params["thread_ts"])
        state.messages[channel].append(msg)
        return ok(channel=channel, ts=msg["ts"], message=msg)
    if method == "chat.update":
        channel = str(params.get("channel", ""))
        for m in state.messages.get(channel, []):
            if m["ts"] == str(params.get("ts")):
                m["text"] = str(params.get("text", m["text"]))
                return ok(channel=channel, ts=m["ts"], text=m["text"])
        return err("message_not_found")
    if method == "conversations.history":
        channel = str(params.get("channel", ""))
        if channel not in state.messages:
            return err("channel_not_found")
        limit = int(params.get("limit", 100))
        msgs = [m for m in state.messages[channel] if "thread_ts" not in m or m["thread_ts"] == m["ts"]]
        return ok(messages=list(reversed(msgs))[:limit], has_more=False)
    if method == "conversations.replies":
        channel = str(params.get("channel", ""))
        ts = str(params.get("ts", ""))
        return ok(messages=[m for m in state.messages.get(channel, []) if m["ts"] == ts or m.get("thread_ts") == ts], has_more=False)
    if method == "conversations.list":
        return ok(channels=[{"id": c, "name": n, "is_channel": True, "is_member": True} for c, n in state.channels.items()],
                  response_metadata={"next_cursor": ""})
    if method == "conversations.info":
        channel = str(params.get("channel", ""))
        if channel not in state.channels:
            return err("channel_not_found")
        return ok(channel={"id": channel, "name": state.channels[channel], "is_channel": True, "is_member": True})
    if method == "users.info":
        uid = str(params.get("user", ""))
        u = DEFAULT_USERS.get(uid)
        if not u:
            return err("user_not_found")
        return ok(user={"id": uid, "team_id": TEAM_ID, "name": u["name"], "real_name": u["real_name"], "is_bot": u["is_bot"],
                        "profile": {"display_name": u["name"], "real_name": u["real_name"]}})
    if method == "users.list":
        return ok(members=[{"id": k, "name": v["name"], "real_name": v["real_name"], "is_bot": v["is_bot"]} for k, v in DEFAULT_USERS.items()],
                  response_metadata={"next_cursor": ""})
    if method == "team.info":
        return ok(team={"id": TEAM_ID, "name": "Stand-in Workspace", "domain": "stand-in"})
    return ok()


async def socket(request: web.Request) -> web.WebSocketResponse:
    state: State = request.app["state"]
    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    state.sockets.append(ws)
    await ws.send_json({"type": "hello", "num_connections": 1, "connection_info": {"app_id": APP_ID},
                        "debug_info": {"host": "stand-in", "build_number": 1, "approximate_connection_time": 3600}})
    async for msg in ws:
        if msg.type == WSMsgType.TEXT:
            try:
                data = json.loads(msg.data)
            except ValueError:
                continue
            if isinstance(data, dict) and "envelope_id" in data:
                state.acks.append(data["envelope_id"])
    if ws in state.sockets:
        state.sockets.remove(ws)
    return ws


def message_event(channel: str, user: str, text: str, thread_ts: str | None, ts: str) -> dict[str, Any]:
    ev: dict[str, Any] = {"type": "message", "channel": channel, "user": user, "text": text, "ts": ts, "event_ts": ts,
                          "team": TEAM_ID, "channel_type": "im" if channel.startswith("D") else "channel"}
    if thread_ts:
        ev["thread_ts"] = thread_ts
    return ev


async def say(request: web.Request) -> web.Response:
    state: State = request.app["state"]
    body = await request.json()
    channel, user, text = str(body["channel"]), str(body["user"]), str(body["text"])
    thread_ts = body.get("thread_ts")
    state.messages.setdefault(channel, [])
    ts = state.next_ts()
    msg: dict[str, Any] = {"type": "message", "user": user, "text": text, "ts": ts}
    if thread_ts:
        msg["thread_ts"] = str(thread_ts)
    state.messages[channel].append(msg)
    if not body.get("deliver", True):
        return web.json_response({"ok": True, "ts": ts, "delivered": 0})
    events = [message_event(channel, user, text, thread_ts, ts)]
    if f"<@{BOT_USER}>" in text:
        mention = message_event(channel, user, text, thread_ts, ts)
        mention["type"] = "app_mention"
        events.append(mention)
    delivered = 0
    for ev in events:
        envelope = {"envelope_id": state.next_env(), "type": "events_api", "accepts_response_payload": False,
                    "payload": {"team_id": TEAM_ID, "api_app_id": APP_ID, "event": ev, "type": "event_callback",
                                "event_id": "Ev" + state.next_env(), "event_time": int(time.time()),
                                "authorizations": [{"enterprise_id": None, "team_id": TEAM_ID, "user_id": BOT_USER,
                                                    "is_bot": True, "is_enterprise_install": False}],
                                "is_ext_shared_channel": False}}
        for ws in list(state.sockets):
            await ws.send_json(envelope)
            delivered += 1
    return web.json_response({"ok": True, "ts": ts, "delivered": delivered})


async def dump_state(request: web.Request) -> web.Response:
    state: State = request.app["state"]
    return web.json_response({"channels": state.channels, "messages": state.messages, "calls": state.calls,
                              "sockets": len(state.sockets), "acks": state.acks})


async def reset(request: web.Request) -> web.Response:
    """Empty every channel and the call log, keep the connected sockets."""
    state: State = request.app["state"]
    state.messages = {c: [] for c in state.channels}
    state.calls.clear()
    state.acks.clear()
    return web.json_response({"ok": True})


def make_app(port: int, scopes: set[str] | None = None) -> web.Application:
    app = web.Application()
    app["state"] = State(scopes)
    app["port"] = port
    app.router.add_post("/api/{method}", api)
    app.router.add_get("/api/{method}", api)
    app.router.add_get("/link/", socket)
    app.router.add_post("/_test/say", say)
    app.router.add_get("/_test/state", dump_state)
    app.router.add_post("/_test/reset", reset)
    return app


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8790)
    ap.add_argument("--scopes", help="comma separated bot scopes the token holds, for example chat:write,channels:history; default is all")
    args = ap.parse_args()
    scopes = {x.strip() for x in args.scopes.split(",") if x.strip()} if args.scopes else None
    web.run_app(make_app(args.port, scopes), host="127.0.0.1", port=args.port, print=lambda *_: None)


if __name__ == "__main__":
    main()
