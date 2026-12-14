"""Offline tests. All OAuth, Graph and mail data are synthetic."""

import base64
import hashlib
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import omni_mail
from omni_mail import MailError, MailService


CLIENT = "7342ce41-35ae-4f47-bb2e-d9463620ad4d"
TOKEN = {"access_token": "test-access", "refresh_token": "test-refresh", "expires_in": 3600}
LINK = "https://outlook.office.com/mail/deeplink/read/abc"
STAMP = "2026-12-12T08:00:00Z"


def message(subject, **fields):
    return dict({"subject": subject, "webLink": LINK, "receivedDateTime": STAMP,
                 "from": {"emailAddress": {"name": "Example"}}}, **fields)


def params(url):
    return {name: values[0] for name, values in parse_qs(urlsplit(url).query).items()}


class MailTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.mail = MailService(self.root)
        env = patch.dict(os.environ, OMNI_OUTLOOK_CLIENT_ID="")
        env.start()
        self.addCleanup(env.stop)
        network = patch("omni_mail._request", return_value=TOKEN)
        self.request = network.start()
        self.addCleanup(network.stop)

    def connect(self):
        state = params(self.mail.start("alice", CLIENT))["state"]
        self.assertTrue(self.mail.callback("alice", state, "test-code"))

    def test_pkce_and_single_use(self):
        with self.assertRaisesRegex(MailError, "invalid_client_id"):
            self.mail.start("alice")
        with self.assertRaisesRegex(MailError, "invalid_client_id"):
            self.mail.start("alice", "https://invalid.example")
        os.environ["OMNI_OUTLOOK_CLIENT_ID"] = CLIENT
        url = self.mail.start("alice")
        self.assertTrue(url.startswith("https://login.microsoftonline.com/common/oauth2/v2.0/authorize?"))
        fields = params(url)
        self.assertEqual(fields["client_id"], CLIENT)
        self.assertEqual(fields["redirect_uri"], "http://127.0.0.1:4173/api/mail/callback")
        self.assertEqual(fields["scope"], "https://graph.microsoft.com/Mail.Read offline_access")
        self.assertEqual(fields["code_challenge_method"], "S256")
        self.assertNotIn("code_verifier", fields)
        for user, state in (("bob", fields["state"]), ("alice", "wrong"), ("alice", "中文")):
            with self.assertRaisesRegex(MailError, "invalid_state"):
                self.mail.callback(user, state, "test-code")
        self.request.assert_not_called()
        self.mail.callback("alice", fields["state"], "test-code")
        req = self.request.call_args.args[0]
        self.assertEqual(req.full_url, omni_mail.AUTHORITY + "/token")
        self.assertEqual(req.get_method(), "POST")
        body = parse_qs(req.data.decode())
        self.assertNotIn("client_secret", body)
        self.assertEqual(body["redirect_uri"], [fields["redirect_uri"]])
        self.assertEqual(body["grant_type"], ["authorization_code"])
        digest = hashlib.sha256(body["code_verifier"][0].encode()).digest()
        self.assertEqual(base64.urlsafe_b64encode(digest).decode().rstrip("="), fields["code_challenge"])
        with self.assertRaisesRegex(MailError, "invalid_state"):
            self.mail.callback("alice", fields["state"], "test-code")
        self.request.assert_called_once()

    def test_expiry_denial_replacement_and_disconnect(self):
        with patch("omni_mail.time.monotonic", return_value=10):
            state = params(self.mail.start("alice", CLIENT))["state"]
        with patch("omni_mail.time.monotonic", return_value=611):
            with self.assertRaisesRegex(MailError, "invalid_state"):
                self.mail.callback("alice", state, "test-code")
        first = params(self.mail.start("alice", CLIENT))["state"]
        second = params(self.mail.start("alice", CLIENT))["state"]
        with self.assertRaisesRegex(MailError, "invalid_state"):
            self.mail.callback("alice", first, "test-code")
        with self.assertRaisesRegex(MailError, "access_denied"):
            self.mail.callback("alice", second, error="provider-internal-details")
        with self.assertRaisesRegex(MailError, "invalid_state"):
            self.mail.callback("alice", second, "test-code")
        pending = params(self.mail.start("alice", CLIENT))["state"]
        self.mail.disconnect("alice")
        with self.assertRaisesRegex(MailError, "invalid_state"):
            self.mail.callback("alice", pending, "test-code")
        self.request.assert_not_called()

    def test_account_alerts_receipts_and_private_links(self):
        self.connect()
        self.request.return_value = {"value": [
            message("Your secure link is here", importance="high"),
            message("New sign-on notification", bodyPreview="An unrecognized browser signed in."),
            message("A third-party OAuth application has been added to your account"),
            message("New Device Login", bodyPreview="Your verification code is 666666"),
            message("Receipt for Your Payment to Example"),
            message("新设备登录", bodyPreview="一次性登录链接"),
            message("付款回执"),
        ]}
        result = self.mail.summary("alice")
        self.assertEqual([i["reason"] for i in result["items"]],
                         ["账户提醒", "账户提醒", "付款回执", "付款回执"])

    def test_inbox_filter_cache_and_secret_boundaries(self):
        self.connect()
        self.request.return_value = {"value": [
            message("Your verification code is 123456", importance="high"),
            message("验证码 777777", flag={"flagStatus": "flagged"}),
            message("Special offer ends tomorrow", importance="high"),
            message("Newsletter", bodyPreview="Unsubscribe here", importance="high"),
            message("FYI", isRead=False),
            message("Please confirm attendance", webLink="https://other.invalid/"),
            message("论文截止日期", bodyPreview="你好。请提交文稿。链接 https://example.invalid/"),
            message("Important", importance="high"),
            message("Review", flag={"flagStatus": "flagged"}, isRead=True),
        ]}
        result = self.mail.summary("alice")
        req = self.request.call_args.args[0]
        self.assertEqual(req.get_method(), "GET")
        self.assertEqual(req.get_header("Authorization"), "Bearer test-access")
        self.assertEqual(urlsplit(req.full_url).hostname, "graph.microsoft.com")
        self.assertNotIn("body", params(req.full_url)["$select"].split(","))
        self.assertEqual(result["source"], "outlook")
        self.assertTrue(result["connected"])
        self.assertEqual({i["subject"] for i in result["items"]},
                         {"Please confirm attendance", "论文截止日期", "Important", "Review"})
        self.assertEqual(result["items"][0]["subject"], "Review")
        self.assertEqual(result["items"][0]["sender"], "Example")
        self.assertEqual(result["items"][-1]["webLink"], "")
        self.assertIn("请提交文稿。", [i["summary"] for i in result["items"]])
        self.assertEqual(result, self.mail.summary("alice"))
        self.assertEqual(self.request.call_count, 2)
        self.assertNotIn("test-refresh", json.dumps(result))
        paths = list((self.root / "mail").iterdir())
        self.assertEqual(len(paths), 1)
        self.assertEqual(stat.S_IMODE(paths[0].parent.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(paths[0].stat().st_mode), 0o600)
        for excluded in ("test-access", "test-code", "123456", "777777", "bodyPreview", "example.invalid"):
            self.assertNotIn(excluded, paths[0].read_text())
        self.assertEqual(self.mail.summary("bob")["items"], [])
        with self.assertRaisesRegex(MailError, "invalid_snapshot"):
            self.mail.import_snapshot("alice", [])
        self.assertFalse(self.mail.disconnect("alice")["connected"])
        self.assertFalse(paths[0].exists())

    def test_restart_rotation_and_graph_retry(self):
        self.connect()
        self.request.side_effect = [
            {**TOKEN, "refresh_token": "rotated"}, MailError("reauthorize", 401),
            {"access_token": "new-access"}, {"value": []}
        ]
        result = MailService(self.root).summary("alice")
        self.assertTrue(result["connected"])
        self.assertIsNone(result["error"])
        refresh, _, retry, final = [call.args[0] for call in self.request.call_args_list[1:]]
        self.assertEqual(parse_qs(refresh.data.decode())["refresh_token"], ["test-refresh"])
        self.assertEqual(parse_qs(retry.data.decode())["refresh_token"], ["rotated"])
        self.assertEqual(final.get_header("Authorization"), "Bearer new-access")
        stored = next((self.root / "mail").iterdir()).read_text()
        self.assertNotIn("test-refresh", stored)
        self.assertIn("rotated", stored)

    def test_cache_expiry_and_access_token_refresh(self):
        # Keep the first read on the same clock as the token, independent of host uptime.
        with patch("omni_mail.time.monotonic", return_value=0), patch("omni_mail.time.time", return_value=1000):
            self.connect()
            self.request.return_value = {"value": []}
            self.mail.summary("alice")
            self.assertEqual(self.request.call_count, 2)
        timestamp = "2026-12-13T09:00:00.1234567+10:30"
        self.request.side_effect = [
            TOKEN, {"value": [message("Action required", receivedDateTime=timestamp)]}
        ]
        with patch("omni_mail.time.monotonic", return_value=3601), patch("omni_mail.time.time", return_value=4601):
            updated = self.mail.summary("alice")
        self.assertEqual(updated["items"][0]["receivedDateTime"], "2026-12-12T22:30:00Z")
        self.assertEqual(self.request.call_count, 4)

    def test_transient_failure_does_not_erase_last_summary(self):
        self.connect()
        self.request.return_value = {"value": [message("Reply by Friday")]}
        fresh = self.mail.summary("alice")
        self.request.side_effect = MailError("outlook_unavailable", 502)
        stale = self.mail.summary("alice", refresh=True)
        self.assertEqual(stale["items"], fresh["items"])
        self.assertTrue(stale["connected"])
        self.assertEqual(stale["error"], "outlook_unavailable")
        self.request.side_effect = MailError("access_denied", 403)
        denied = self.mail.summary("alice", refresh=True)
        self.assertFalse(denied["connected"])
        self.assertEqual(denied["error"], "access_denied")
        self.assertNotIn("test-refresh", next((self.root / "mail").iterdir()).read_text())

    def test_snapshot_and_trusted_urls(self):
        urls = [LINK, "https://outlook.live.com/mail/0/", "http://outlook.office.com/",
                "https://outlook.office.com.evil.invalid/", "https://evil.invalid@outlook.office.com/",
                "https://outlook.office.com:1234/", "javascript:alert(1)", "https://[", "//outlook.live.com/"]
        rows = [{"subject": "Talk", "webLink": url, "summary": "Read the slides"} for url in urls]
        rows.extend([{"subject": "验证码"}, {"subject": "Flash sale"}])
        view = self.mail.import_snapshot("../../other", rows, STAMP)
        self.assertEqual(view["source"], "snapshot")
        self.assertFalse(view["connected"])
        self.assertEqual(view["updatedAt"], STAMP)
        self.assertEqual([item["webLink"] for item in view["items"]], urls[:2] + [""] * 7)
        self.assertEqual(view, self.mail.summary("../../other", refresh=True))
        self.assertEqual(self.mail.summary("other")["source"], "none")
        self.assertEqual(self.mail.disconnect("../../other")["source"], "none")
        self.request.assert_not_called()

    def test_storage_errors_fail_closed(self):
        self.mail.import_snapshot("alice", [{"subject": "Test"}])
        file = next((self.root / "mail").iterdir())
        file.chmod(0o644)
        with self.assertRaisesRegex(MailError, "mail_storage"):
            self.mail.summary("alice")
        file.unlink()
        destination = self.root / "outside"
        destination.write_text("{}")
        file.symlink_to(destination)
        with self.assertRaisesRegex(MailError, "mail_storage"):
            self.mail.summary("alice")
        self.mail.disconnect("alice")
        self.assertEqual(destination.read_text(), "{}")
