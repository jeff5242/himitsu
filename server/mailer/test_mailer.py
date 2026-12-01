"""mailer.py 測試：python3 -m unittest discover -s server/mailer"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import smtplib
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import mailer

SECRET = b"super-secret-key-for-tests-0123456789"
SECRET_ENV = "v1,whsec_" + base64.b64encode(SECRET).decode()
NOW = 1_800_000_000


def sign(body: bytes, ts: int = NOW, msg_id: str = "msg_1", secret: bytes = SECRET) -> dict:
    signed = f"{msg_id}.{ts}.".encode() + body
    sig = base64.b64encode(hmac.new(secret, signed, hashlib.sha256).digest()).decode()
    return {"webhook-id": msg_id, "webhook-timestamp": str(ts), "webhook-signature": f"v1,{sig}"}


def payload(action: str = "magiclink", email: str = "nita@example.com", token: str = "123456") -> bytes:
    return json.dumps({
        "user": {"id": "u1", "email": email},
        "email_data": {"token": token, "token_hash": "h", "redirect_to": "", "email_action_type": action,
                       "site_url": "", "token_new": "", "token_hash_new": ""},
    }).encode()


def config() -> mailer.Config:
    return mailer.Config.from_env({
        "SEND_EMAIL_HOOK_SECRET": SECRET_ENV,
        "MAIL_FROM": "himitsu-notice@milkidea.com",
        "SMTP_EHLO_NAME": "himitsu-mail.example",
    })


class ConfigTest(unittest.TestCase):
    def test_reads_supabase_secret_format_and_defaults(self):
        cfg = config()
        self.assertEqual(cfg.hook_secret, SECRET)
        self.assertEqual(cfg.smtp_host, "smtp-relay.gmail.com")
        self.assertEqual(cfg.smtp_port, 587)
        self.assertEqual(cfg.mail_from_name, "HiMitsu")

    def test_requires_secret_and_sender(self):
        with self.assertRaises(ValueError):
            mailer.Config.from_env({"MAIL_FROM": "a@b.c"})
        with self.assertRaises(ValueError):
            mailer.Config.from_env({"SEND_EMAIL_HOOK_SECRET": SECRET_ENV})

    def test_ehlo_defaults_to_sender_domain(self):
        cfg = mailer.Config.from_env({"SEND_EMAIL_HOOK_SECRET": SECRET_ENV, "MAIL_FROM": "x@milkidea.com"})
        self.assertEqual(cfg.ehlo_name, "milkidea.com")


class SignatureTest(unittest.TestCase):
    def test_accepts_valid_signature(self):
        body = payload()
        mailer.verify_signature(SECRET, sign(body), body, NOW + 10)

    def test_accepts_when_one_of_several_signatures_matches(self):
        body = payload()
        headers = sign(body)
        headers["webhook-signature"] = "v1,AAAA " + headers["webhook-signature"]
        mailer.verify_signature(SECRET, headers, body, NOW)

    def test_rejects_wrong_secret_tampered_body_old_timestamp_and_missing_headers(self):
        body = payload()
        cases = [
            (sign(body, secret=b"other"), body, NOW),
            (sign(body), payload(token="999999"), NOW),
            (sign(body), body, NOW + 301),
            ({}, body, NOW),
        ]
        for headers, sent_body, now in cases:
            with self.assertRaises(mailer.HookError) as ctx:
                mailer.verify_signature(SECRET, headers, sent_body, now)
            self.assertEqual(ctx.exception.status, 401)


class BuildEmailTest(unittest.TestCase):
    def test_login_code_email_contains_token(self):
        for action in ("signup", "magiclink", "email", "invite"):
            out = mailer.build_email(json.loads(payload(action=action)))
            self.assertEqual(out.to, "nita@example.com")
            self.assertIn("123456", out.text)
            self.assertIn("123456", out.html)

    def test_notifications_are_skipped(self):
        self.assertIsNone(mailer.build_email(json.loads(payload(action="password_changed_notification"))))

    def test_rejects_unsupported_action_and_bad_payload(self):
        for body in (payload(action="email_change"), payload(email="nope"), payload(token="")):
            with self.assertRaises(mailer.HookError) as ctx:
                mailer.build_email(json.loads(body))
            self.assertEqual(ctx.exception.status, 400)

    def test_message_headers_use_group_sender(self):
        msg = mailer.to_message(config(), mailer.build_email(json.loads(payload())))
        self.assertIn("himitsu-notice@milkidea.com", msg["From"])
        self.assertIn("HiMitsu", msg["From"])
        self.assertEqual(msg["To"], "nita@example.com")


class HandleHookTest(unittest.TestCase):
    def test_sends_once_after_valid_signature(self):
        sent = []
        body = payload()
        mailer.handle_hook(config(), sign(body), body, lambda c, m: sent.append(m), NOW)
        self.assertEqual(len(sent), 1)

    def test_smtp_failure_becomes_500(self):
        def boom(cfg, msg):
            raise smtplib.SMTPRecipientsRefused({})

        body = payload()
        with self.assertRaises(mailer.HookError) as ctx:
            mailer.handle_hook(config(), sign(body), body, boom, NOW)
        self.assertEqual(ctx.exception.status, 500)

    def test_bad_signature_never_sends(self):
        sent = []
        body = payload()
        with self.assertRaises(mailer.HookError):
            mailer.handle_hook(config(), sign(body, secret=b"x"), body, lambda c, m: sent.append(m), NOW)
        self.assertEqual(sent, [])


class HttpServerTest(unittest.TestCase):
    def setUp(self):
        self.sent = []
        handler = mailer.make_handler(config(), lambda c, m: self.sent.append(m))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def post(self, body: bytes, headers: dict):
        req = urllib.request.Request(self.base + mailer.HOOK_PATH, data=body, method="POST",
                                     headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, resp.headers["Content-Type"], json.loads(resp.read())
        except urllib.error.HTTPError as err:
            return err.code, err.headers["Content-Type"], json.loads(err.read())

    def test_health(self):
        with urllib.request.urlopen(self.base + mailer.HEALTH_PATH) as resp:
            self.assertEqual(resp.status, 200)

    def test_signed_request_returns_200_json_and_sends(self):
        body = payload()
        status, ctype, data = self.post(body, sign(body, ts=int(time.time())))
        self.assertEqual((status, ctype, data), (200, "application/json", {}))
        self.assertEqual(len(self.sent), 1)

    def test_unsigned_request_returns_error_json(self):
        status, ctype, data = self.post(payload(), {})
        self.assertEqual(status, 401)
        self.assertEqual(ctype, "application/json")
        self.assertEqual(data["error"]["http_code"], 401)
        self.assertEqual(self.sent, [])


try:  # smtpd 在 Python 3.12 移除；有的話就用真的 SMTP 對話驗證 smtp_send
    import asyncore
    import smtpd
except ImportError:  # pragma: no cover
    smtpd = None


@unittest.skipIf(smtpd is None, "smtpd 不存在（Python 3.12+）")
class RealSmtpTest(unittest.TestCase):
    def test_smtp_send_delivers_without_login(self):
        received = []

        class Sink(smtpd.SMTPServer):
            def process_message(self, peer, mailfrom, rcpttos, data, **kwargs):
                received.append((mailfrom, rcpttos, data))

        sink = Sink(("127.0.0.1", 0), None)
        port = sink.socket.getsockname()[1]
        loop = threading.Thread(target=asyncore.loop, kwargs={"timeout": 0.1, "count": 50}, daemon=True)
        loop.start()
        cfg = mailer.Config.from_env({
            "SEND_EMAIL_HOOK_SECRET": SECRET_ENV, "MAIL_FROM": "himitsu-notice@milkidea.com",
            "SMTP_HOST": "127.0.0.1", "SMTP_PORT": str(port),
        })
        mailer.smtp_send(cfg, mailer.to_message(cfg, mailer.build_email(json.loads(payload()))))
        loop.join(timeout=6)
        sink.close()
        self.assertEqual(len(received), 1)
        mailfrom, rcpttos, data = received[0]
        self.assertEqual(mailfrom, "himitsu-notice@milkidea.com")
        self.assertEqual(rcpttos, ["nita@example.com"])


if __name__ == "__main__":
    unittest.main()
