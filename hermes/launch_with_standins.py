"""Run the real `hermes` command with vendor API addresses pointed at local stand-ins.

Hermes' gateway adapters are unmodified. The only change is in this process, and only for the
variables that are set:

  SLACK_API_BASE       slack_sdk's base client takes this address (slack_sdk accepts a base_url
                       argument; the adapter never passes one), for Web API and Socket Mode.
  GRAPH_API_BASE       outbound calls of the WhatsApp Business Cloud adapter to graph.facebook.com
                       are sent to this address instead (the adapter has a module constant for it).

Both must be localhost addresses: this launcher exists for stand-ins and refuses anything else.
Everything the adapter does after that, the handshake, the event routing, the agent turn and
the reply, is Hermes' own code.

    SLACK_API_BASE=http://127.0.0.1:8790/api/ python hermes/launch_with_standins.py gateway run

Run it with the Python of the Hermes install, so that hermes_cli, slack_sdk and httpx import.
"""
from __future__ import annotations

import os
import sys
from urllib.parse import urlsplit


def local_only(name: str, value: str) -> str:
    if not value.startswith(("http://127.0.0.1:", "http://localhost:")):
        sys.exit(f"{name} must be a localhost address, this launcher is for stand-ins only")
    return value


def point_slack_sdk_at(base: str) -> None:
    from slack_sdk.web.async_base_client import AsyncBaseClient
    from slack_sdk.web.base_client import BaseClient

    if not base.endswith("/"):
        base += "/"
    for cls in (AsyncBaseClient, BaseClient):
        original = cls.__init__

        def patched(self, *args, __original=original, **kwargs):  # type: ignore[no-untyped-def]
            kwargs["base_url"] = base
            __original(self, *args, **kwargs)

        cls.__init__ = patched  # type: ignore[method-assign]


def point_graph_api_at(base: str) -> None:
    import httpx

    target = urlsplit(base)
    original = httpx.AsyncClient.send

    async def send(self, request, *args, **kwargs):  # type: ignore[no-untyped-def]
        if request.url.host == "graph.facebook.com":
            request.url = request.url.copy_with(scheme=target.scheme, host=target.hostname, port=target.port)
            request.headers["Host"] = f"{target.hostname}:{target.port}"
        return await original(self, request, *args, **kwargs)

    httpx.AsyncClient.send = send  # type: ignore[method-assign]


def main() -> None:
    slack = os.environ.get("SLACK_API_BASE")
    graph = os.environ.get("GRAPH_API_BASE")
    if not slack and not graph:
        sys.exit("set SLACK_API_BASE or GRAPH_API_BASE, there is nothing to point at")
    if slack:
        point_slack_sdk_at(local_only("SLACK_API_BASE", slack))
    if graph:
        point_graph_api_at(local_only("GRAPH_API_BASE", graph))
    from hermes_cli.main import main as hermes_main

    sys.argv = ["hermes", *sys.argv[1:]]
    hermes_main()


if __name__ == "__main__":
    main()
