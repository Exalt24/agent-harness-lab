"""The Slack stand-in, the Slack CLI and the Socket Mode envelope flow, all on localhost."""
import asyncio
import json
import os
import unittest
import urllib.request

import aiohttp

from helpers import Served  # first: it puts the standins and tools folders on the import path

import slack_cli
import slack_standin

BOT = "xoxb-test"


def post_json(url: str, body: dict) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode())


class WebApi(unittest.TestCase):
    def test_post_then_history_round_trip_through_the_cli(self):
        with Served(slack_standin.make_app(0)) as s:
            base = s.base + "/api/"
            body = slack_cli.call("chat.postMessage", {"channel": "C0FINANCE", "text": "total $0.42"}, token=BOT, base=base)
            self.assertTrue(body["ts"])
            hist = slack_cli.call("conversations.history", {"channel": "C0FINANCE"}, token=BOT, base=base)
            self.assertEqual([m["text"] for m in hist["messages"]], ["total $0.42"])
            self.assertIn("total $0.42", slack_cli.render_history(hist["messages"]))

    def test_unknown_channel_and_missing_token_are_refused_like_slack_does(self):
        with Served(slack_standin.make_app(0)) as s:
            base = s.base + "/api/"
            with self.assertRaises(SystemExit) as e:
                slack_cli.call("chat.postMessage", {"channel": "C0NOPE", "text": "x"}, token=BOT, base=base)
            self.assertIn("channel_not_found", str(e.exception))
            with self.assertRaises(SystemExit) as e:
                slack_cli.call("chat.postMessage", {"channel": "C0FINANCE", "text": "x"}, token="not-a-bot-token", base=base)
            self.assertIn("not_authed", str(e.exception))

    def test_socket_ticket_needs_an_app_token_not_a_bot_token(self):
        with Served(slack_standin.make_app(0)) as s:
            with self.assertRaises(SystemExit):
                slack_cli.call("apps.connections.open", {}, token=BOT, base=s.base + "/api/")
            ok = slack_cli.call("apps.connections.open", {}, token="xapp-test", base=s.base + "/api/")
            self.assertTrue(ok["url"].startswith("ws://127.0.0.1:"))

    def test_a_channel_name_instead_of_an_id_is_refused_before_any_call(self):
        for bad in ("follow-up", "#general", "c0lower", "C1"):
            with self.assertRaises(SystemExit) as e:
                slack_cli.main(["post", bad, "text"])
            self.assertIn("not a channel id", str(e.exception))

    def test_a_bare_member_id_becomes_a_real_mention_and_nothing_else_changes(self):
        self.assertEqual(slack_cli.mention_ids("@U0MAYA when can you do this?"), "<@U0MAYA> when can you do this?")
        self.assertEqual(slack_cli.mention_ids("<@U0LEO> already fine, mail a@b.com and @channel stay"), "<@U0LEO> already fine, mail a@b.com and @channel stay")
        self.assertEqual(slack_cli.mention_ids("ping @U0LEO and @U0MAYA."), "ping <@U0LEO> and <@U0MAYA>.")
        self.assertEqual(slack_cli.mention_ids("<U0MAYA> lost its at sign, <@U0LEO> kept it"), "<@U0MAYA> lost its at sign, <@U0LEO> kept it")

    def test_history_lists_oldest_first_and_marks_replies(self):
        text = slack_cli.render_history([
            {"ts": "2.0", "user": "U2", "text": "second", "thread_ts": "1.0"},
            {"ts": "1.0", "user": "U1", "text": "first"},
        ])
        self.assertEqual(text.splitlines(), ["[1.0] U1: first", "[2.0] U2 (reply): second"])


class Scopes(unittest.TestCase):
    def test_a_token_without_the_scope_gets_missing_scope_and_one_with_it_does_not(self):
        with Served(slack_standin.make_app(0, {"chat:write", "channels:history"})) as s:
            base = s.base + "/api/"
            slack_cli.call("chat.postMessage", {"channel": "C0FINANCE", "text": "ok"}, token=BOT, base=base)
            slack_cli.call("conversations.history", {"channel": "C0FINANCE"}, token=BOT, base=base)
            with self.assertRaises(SystemExit) as e:
                slack_cli.call("users.info", {"user": "U0MAYA"}, token=BOT, base=base)
            self.assertIn("missing_scope", str(e.exception))
            with self.assertRaises(SystemExit):
                slack_cli.call("conversations.list", {}, token=BOT, base=base)

    def test_any_one_scope_of_a_method_is_enough_and_unlisted_methods_need_none(self):
        with Served(slack_standin.make_app(0, {"im:history"})) as s:
            base = s.base + "/api/"
            slack_cli.call("conversations.history", {"channel": "C0FINANCE"}, token=BOT, base=base)
            slack_cli.call("auth.test", {}, token=BOT, base=base)

    def test_the_default_stand_in_lets_every_method_through_and_reset_empties_the_channels(self):
        with Served(slack_standin.make_app(0)) as s:
            base = s.base + "/api/"
            slack_cli.call("users.info", {"user": "U0MAYA"}, token=BOT, base=base)
            slack_cli.call("chat.postMessage", {"channel": "C0FINANCE", "text": "x"}, token=BOT, base=base)
            post_json(s.base + "/_test/reset", {})
            self.assertEqual(slack_cli.call("conversations.history", {"channel": "C0FINANCE"}, token=BOT, base=base)["messages"], [])


class SocketMode(unittest.TestCase):
    def test_a_person_message_arrives_as_an_envelope_and_the_ack_is_recorded(self):
        async def scenario(base: str, port: int) -> dict:
            async with aiohttp.ClientSession() as http:
                async with http.ws_connect(f"ws://127.0.0.1:{port}/link/") as ws:
                    hello = await ws.receive_json(timeout=5)
                    self.assertEqual(hello["type"], "hello")
                    sent = await asyncio.get_running_loop().run_in_executor(
                        None, post_json, base + "/_test/say", {"channel": "C0GENERAL", "user": "U0MAYA", "text": "hello bot"})
                    self.assertEqual(sent["delivered"], 1)
                    env = await ws.receive_json(timeout=5)
                    await ws.send_json({"envelope_id": env["envelope_id"]})
                    await asyncio.sleep(0.2)
                    return env

        with Served(slack_standin.make_app(0)) as s:
            env = asyncio.run(scenario(s.base, s.port))
            self.assertEqual(env["type"], "events_api")
            self.assertFalse(env["accepts_response_payload"])
            ev = env["payload"]["event"]
            self.assertEqual((ev["type"], ev["channel"], ev["user"], ev["text"]), ("message", "C0GENERAL", "U0MAYA", "hello bot"))
            with urllib.request.urlopen(s.base + "/_test/state") as r:
                self.assertEqual(json.loads(r.read().decode())["acks"], [env["envelope_id"]])

    def test_a_mention_also_sends_an_app_mention_event(self):
        async def scenario(base: str, port: int) -> list:
            async with aiohttp.ClientSession() as http:
                async with http.ws_connect(f"ws://127.0.0.1:{port}/link/") as ws:
                    await ws.receive_json(timeout=5)
                    await asyncio.get_running_loop().run_in_executor(
                        None, post_json, base + "/_test/say", {"channel": "C0GENERAL", "user": "U0MAYA", "text": f"<@{slack_standin.BOT_USER}> hi"})
                    return [(await ws.receive_json(timeout=5))["payload"]["event"]["type"] for _ in range(2)]

        with Served(slack_standin.make_app(0)) as s:
            self.assertEqual(asyncio.run(scenario(s.base, s.port)), ["message", "app_mention"])

    def test_say_with_no_connected_socket_reports_zero_delivered(self):
        with Served(slack_standin.make_app(0)) as s:
            self.assertEqual(post_json(s.base + "/_test/say", {"channel": "C0GENERAL", "user": "U0MAYA", "text": "x"})["delivered"], 0)


if __name__ == "__main__":
    os.environ.pop("SLACK_BOT_TOKEN", None)
    unittest.main()
