"""The WhatsApp Cloud (Graph API) stand-in and the signed webhook the round trip script builds."""
import json
import sys
import unittest
import urllib.error
import urllib.request

from helpers import HERE, Served  # first: it puts the standins and tools folders on the import path

import whatsapp_cloud_standin

sys.path.insert(0, str(HERE.parent / "live"))
import whatsapp_roundtrip  # noqa: E402

PHONE, TOKEN = "100000000000001", "EAAtest"


def graph_post(base: str, path: str, body: dict, token: str = TOKEN) -> tuple[int, dict]:
    req = urllib.request.Request(base + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


class Graph(unittest.TestCase):
    def test_a_text_message_gets_a_wamid_and_is_kept(self):
        with Served(whatsapp_cloud_standin.make_app(PHONE, TOKEN)) as s:
            status, body = graph_post(s.base, f"/v20.0/{PHONE}/messages",
                                      {"messaging_product": "whatsapp", "to": "15550001111", "type": "text", "text": {"body": "hello"}})
            self.assertEqual(status, 200)
            self.assertTrue(body["messages"][0]["id"].startswith("wamid."))
            self.assertEqual(body["contacts"][0]["wa_id"], "15550001111")
            with urllib.request.urlopen(s.base + "/_test/state") as r:
                self.assertEqual(json.loads(r.read().decode())["outbound"][0]["text"]["body"], "hello")

    def test_a_read_receipt_with_typing_indicator_returns_success_and_no_message(self):
        with Served(whatsapp_cloud_standin.make_app(PHONE, TOKEN)) as s:
            status, body = graph_post(s.base, f"/v20.0/{PHONE}/messages",
                                      {"messaging_product": "whatsapp", "status": "read", "message_id": "wamid.X", "typing_indicator": {"type": "text"}})
            self.assertEqual((status, body), (200, {"success": True}))

    def test_a_wrong_token_is_graph_error_190_and_a_wrong_phone_id_is_error_100(self):
        with Served(whatsapp_cloud_standin.make_app(PHONE, TOKEN)) as s:
            status, body = graph_post(s.base, f"/v20.0/{PHONE}/messages", {"messaging_product": "whatsapp"}, token="nope")
            self.assertEqual((status, body["error"]["code"]), (401, 190))
            status, body = graph_post(s.base, "/v20.0/15550001111/messages", {"messaging_product": "whatsapp"})
            self.assertEqual((status, body["error"]["code"]), (400, 100))
            status, body = graph_post(s.base, f"/v20.0/{PHONE}/messages", {"to": "1"})
            self.assertEqual((status, body["error"]["code"]), (400, 100))


class Webhook(unittest.TestCase):
    def test_the_inbound_body_follows_the_documented_shape(self):
        raw = whatsapp_roundtrip.webhook_body(PHONE, "15550001111", "hi there", "wamid.A")
        payload = json.loads(raw)
        change = payload["entry"][0]["changes"][0]
        self.assertEqual((payload["object"], change["field"]), ("whatsapp_business_account", "messages"))
        self.assertEqual(change["value"]["metadata"]["phone_number_id"], PHONE)
        msg = change["value"]["messages"][0]
        self.assertEqual((msg["from"], msg["type"], msg["text"]["body"], msg["id"]), ("15550001111", "text", "hi there", "wamid.A"))


if __name__ == "__main__":
    unittest.main()
