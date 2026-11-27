"""A local stand-in for the parts of the ClickUp REST API v2 that the task skill uses.

Written from ClickUp's public API reference: GET /team, GET /team/{id}/space, POST and GET on
/list/{id}/task, GET /task/{id}. The token goes in the Authorization header without a prefix, and
a missing or non pk_ token gets 401 with ECODE OAUTH_019, as the real API answers. Tasks live in
memory. Localhost only.

    python hermes/standins/clickup_standin.py --port 8791
"""
from __future__ import annotations

import argparse
import time
from typing import Any

from aiohttp import web

TEAM = {"id": "9000001", "name": "Stand-in Workspace"}
LIST_ID = "901000001"


def unauthorized() -> web.Response:
    return web.json_response({"err": "Token invalid", "ECODE": "OAUTH_019"}, status=401)


@web.middleware
async def need_token(request: web.Request, handler):  # type: ignore[no-untyped-def]
    if not request.headers.get("Authorization", "").startswith("pk_"):
        return unauthorized()
    return await handler(request)


def task_json(task: dict[str, Any]) -> dict[str, Any]:
    return {**task, "url": f"https://app.clickup.com/t/{task['id']}", "status": {"status": task["status"]}}


async def teams(request: web.Request) -> web.Response:
    return web.json_response({"teams": [TEAM]})


async def create_task(request: web.Request) -> web.Response:
    tasks: dict[str, dict[str, Any]] = request.app["tasks"]
    if request.match_info["list_id"] != LIST_ID:
        return web.json_response({"err": "List not found", "ECODE": "LIST_001"}, status=404)
    body = await request.json()
    if not body.get("name"):
        return web.json_response({"err": "Task name invalid", "ECODE": "INPUT_005"}, status=400)
    tid = f"86{len(tasks) + 1:06d}"
    task = {"id": tid, "name": body["name"], "description": body.get("description", ""), "priority": body.get("priority"),
            "status": "to do", "date_created": str(int(time.time() * 1000)), "list": {"id": LIST_ID}}
    tasks[tid] = task
    return web.json_response(task_json(task))


async def get_task(request: web.Request) -> web.Response:
    task = request.app["tasks"].get(request.match_info["task_id"])
    if not task:
        return web.json_response({"err": "Task not found", "ECODE": "ITEM_013"}, status=404)
    return web.json_response(task_json(task))


async def list_tasks(request: web.Request) -> web.Response:
    return web.json_response({"tasks": [task_json(t) for t in request.app["tasks"].values()]})


def make_app() -> web.Application:
    app = web.Application(middlewares=[need_token])
    app["tasks"] = {}
    app.router.add_get("/api/v2/team", teams)
    app.router.add_post("/api/v2/list/{list_id}/task", create_task)
    app.router.add_get("/api/v2/list/{list_id}/task", list_tasks)
    app.router.add_get("/api/v2/task/{task_id}", get_task)
    return app


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8791)
    args = ap.parse_args()
    web.run_app(make_app(), host="127.0.0.1", port=args.port, print=lambda *_: None)


if __name__ == "__main__":
    main()
