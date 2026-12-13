"""Local, delegated Outlook access. Only selected summaries leave this module."""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import stat
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0"
REDIRECT_URI = "http://127.0.0.1:4173/api/mail/callback"
SCOPE = "https://graph.microsoft.com/Mail.Read offline_access"
INBOX = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?" + urlencode({
    "$top": 100, "$orderby": "receivedDateTime desc",
    "$select": "subject,from,bodyPreview,receivedDateTime,importance,flag,webLink,isRead",
})
OUTLOOK_HOSTS = {"outlook.office.com", "outlook.office365.com", "outlook.live.com", "outlook.cloud.microsoft"}
LIMIT = 12

OTP = re.compile(r"验证码|动态密码|一次性密码|登录码|驗證碼|\b(?:otp|passcode|one[- ]time (?:code|password)|"
                 r"(?:verification|security|authentication|login|sign[- ]in|access) code|your code is|"
                 r"code[: ]+\d{4,8}|(?:magic|secure|sign[- ]in|login|password reset) link)\b|"
                 r"登录链接|登入連結|重置密码链接", re.I)
ACCOUNT_NOTICE = re.compile(
    r"异常登录|异地登录|新设备登录|授权成功|安全提醒|"
    r"\b(?:new (?:device )?(?:login|sign[- ](?:in|on))|unusual (?:activity|sign[- ]in)|security alert|"
    r"third[- ]party OAuth application|authori[sz]ation successful)\b", re.I)
PAYMENT = re.compile(r"付款回执|支付成功|付款确认|\b(?:receipt for your payment|payment (?:receipt|confirmation))\b", re.I)
PROMOTION = re.compile(r"促销|优惠券|限时优惠|折扣|\b(?:shop now|buy now|flash sale|promo code|"
                       r"special offer|exclusive deal)\b|% off", re.I)
MAILING_LIST = re.compile(r"退订|取消订阅|\b(?:unsubscribe|newsletter)\b", re.I)
DEADLINE = re.compile(r"截止|截至|到期|最后期限|逾期|\b(?:deadline|overdue|due (?:on|by|in|date|today|tomorrow|"
                      r"\d{1,2}|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|"
                      r"submit by|expires? (?:on|in|today|tomorrow)|no later than)\b", re.I)
REQUEST = re.compile(r"请.{0,8}(?:回复|答复|确认|提交|填写|审核|签署)|待处理|"
                     r"\b(?:action (?:required|needed)|please (?:reply|respond|confirm|review|complete|submit|sign)|"
                     r"(?:can|could|would) you|(?:reply|respond|rsvp) by|response requested)\b", re.I)


class MailError(Exception):
    """Only these codes, never the provider's response, should reach a client."""

    def __init__(self, code, status=400):
        super().__init__(code)
        self.code = code
        self.status = status


def _client_id(value):
    try:
        parsed = uuid.UUID(value.strip())
        if parsed.int:
            return str(parsed)
    except (ValueError, AttributeError):
        pass
    raise MailError("invalid_client_id")


def _time(value=None):
    if value is None:
        dt = datetime.now(timezone.utc)
    else:
        if not isinstance(value, str):
            raise MailError("invalid_snapshot")
        try:
            # Graph can emit seven fractional digits. Python 3.9 accepts three
            # or six, and we display whole seconds only.
            value = re.sub(r"(?<=\d)\.\d+(?=Z$|[+-]\d\d:\d\d$)", "", value)
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                raise ValueError
            dt = dt.astimezone(timezone.utc)
        except (ValueError, OverflowError):
            raise MailError("invalid_snapshot") from None
    return dt.isoformat(timespec="seconds").replace("+00:00", "Z")


def _text(value, limit):
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit].strip()


def _web_link(value):
    if not isinstance(value, str) or len(value) > 8192 or re.search(r"[\s\x00-\x1f\\]", value):
        return ""
    try:
        url = urlsplit(value)
        if url.scheme == "https" and url.netloc.lower() in OUTLOOK_HOSTS:
            return value
    except ValueError:
        pass
    return ""


def _item(row):
    if not isinstance(row, dict) or not _text(row.get("subject"), 200):
        raise MailError("invalid_snapshot")
    return {
        "subject": _text(row["subject"], 200),
        "sender": _text(row.get("sender"), 120),
        "summary": _text(row.get("summary"), 240),
        "receivedDateTime": _time(row["receivedDateTime"]) if row.get("receivedDateTime") else "",
        "webLink": _web_link(row.get("webLink")),
        "reason": _text(row.get("reason"), 80),
        "isRead": row.get("isRead") is True,
    }


def _select(messages):
    """Rank explicit importance and actionable text from message previews."""
    ranked = []
    for message in messages:
        subject = _text(message.get("subject"), 200) or "（无主题）"
        preview = _text(message.get("bodyPreview"), 255)
        text = subject + " " + preview
        if OTP.search(text) or PROMOTION.search(text):
            continue
        flagged = (message.get("flag") or {}).get("flagStatus") == "flagged"
        important = message.get("importance") == "high"
        due = bool(DEADLINE.search(text))
        request = bool(REQUEST.search(text))
        account_notice = bool(ACCOUNT_NOTICE.search(subject))
        payment = bool(PAYMENT.search(subject))
        if MAILING_LIST.search(text) and not (flagged or account_notice or payment or DEADLINE.search(subject) or REQUEST.search(subject)):
            continue
        if not (flagged or important or due or request or account_notice or payment):
            continue
        sender = ((message.get("from") or {}).get("emailAddress") or {})
        reasons = [name for condition, name in ((flagged, "已标记"), (important, "重要"),
                                               (account_notice, "账户提醒"), (payment, "付款回执"),
                                               (due, "含截止信息"), (request, "可能需要回复或处理")) if condition]
        plain = re.sub(r"https?://\S+", "", preview, flags=re.I)
        sentences = re.split(r"(?<=[。！？!?])|(?<=\.)\s+", plain)
        fallback = next((s for s in sentences if len(s.strip()) >= 12), plain)
        summary = next((s for s in sentences if DEADLINE.search(s) or REQUEST.search(s)), fallback)
        row = _item({
            "subject": subject, "sender": sender.get("name") or sender.get("address"),
            "summary": summary, "receivedDateTime": message.get("receivedDateTime"),
            "webLink": message.get("webLink"), "reason": " · ".join(reasons), "isRead": message.get("isRead"),
        })
        rank = (9 * flagged + 6 * important + 4 * due + 3 * request
                + 4 * account_notice + 2 * payment + int(not row["isRead"]))
        ranked.append((rank, row))
    ranked.sort(key=lambda pair: (pair[0], pair[1]["receivedDateTime"]), reverse=True)
    return [row for _, row in ranked[:LIMIT]]


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _request(request):
    # Neither bearer headers nor form bodies may follow redirects.
    try:
        with build_opener(_NoRedirect()).open(request, timeout=8) as response:
            data = json.loads(response.read(2 * 1024 * 1024))
        if isinstance(data, dict):
            return data
    except HTTPError as exc:
        with exc:
            if exc.code == 401:
                raise MailError("reauthorize", 401) from None
            if exc.code == 403:
                raise MailError("access_denied", 403) from None
            if exc.code == 400 and request.data is not None:
                raise MailError("reauthorize", 401) from None
    except (OSError, HTTPException, ValueError, RecursionError):
        pass
    raise MailError("outlook_unavailable", 502)


class MailService:
    """One instance per Omni server. User IDs must come from its authenticated session."""

    def __init__(self, path):
        self.directory = Path(path) / "mail"
        self._locks = {}
        self._pending = {}
        self._access = {}

    def _key(self, user_id):
        if not isinstance(user_id, (str, int)) or not str(user_id).strip():
            raise MailError("access_denied", 403)
        key = hashlib.sha256(str(user_id).encode()).hexdigest()
        self._locks.setdefault(key, threading.Lock())
        return key

    def _path(self, key):
        try:
            self.directory.mkdir(parents=True, mode=0o700, exist_ok=True)
            info = self.directory.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise MailError("mail_storage", 500)
            return self.directory / (key + ".json")
        except OSError:
            raise MailError("mail_storage", 500) from None

    def _read(self, key):
        path = self._path(key)
        try:
            with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as handle:
                info = os.fstat(handle.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                    raise MailError("mail_storage", 500)
                data = json.load(handle)
                if not isinstance(data, dict):
                    raise MailError("mail_storage", 500)
                return data
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, RecursionError):
            raise MailError("mail_storage", 500) from None

    def _write(self, key, data):
        path = self._path(key)
        try:
            if data is None:
                path.unlink(missing_ok=True)
                return
            tmp = tempfile.NamedTemporaryFile(dir=self.directory, delete=False)
            try:
                with tmp:
                    tmp.write(json.dumps(data).encode())
                    tmp.flush()
                    os.fsync(tmp.fileno())
                os.replace(tmp.name, path)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
        except OSError:
            raise MailError("mail_storage", 500) from None

    def start(self, user_id, client_id=""):
        key = self._key(user_id)
        with self._locks[key]:
            client = _client_id(client_id or os.getenv("OMNI_OUTLOOK_CLIENT_ID") or self._read(key).get("client_id"))
            state = secrets.token_urlsafe(32)
            verifier = secrets.token_urlsafe(64)
            digest = hashlib.sha256(verifier.encode()).digest()
            self._pending[key] = (state, verifier, client, time.monotonic() + 600)
            return AUTHORITY + "/authorize?" + urlencode({
                "client_id": client, "response_type": "code", "response_mode": "query",
                "redirect_uri": REDIRECT_URI, "scope": SCOPE, "state": state, "prompt": "select_account",
                "code_challenge": base64.urlsafe_b64encode(digest).decode().rstrip("="),
                "code_challenge_method": "S256",
            })

    def callback(self, user_id, state, code="", error=""):
        key = self._key(user_id)
        with self._locks[key]:
            pending = self._pending.get(key)
            if (not pending or not isinstance(state, str) or not state.isascii()
                    or not hmac.compare_digest(state, pending[0])):
                raise MailError("invalid_state")
            _, verifier, client, expires = self._pending.pop(key)
            if time.monotonic() >= expires:
                raise MailError("invalid_state")
            if error or not code or not isinstance(code, str):
                raise MailError("access_denied", 403)
            self._token(key, {"client_id": client}, {
                "grant_type": "authorization_code", "code": code, "code_verifier": verifier,
                "redirect_uri": REDIRECT_URI,
            })
            return True

    def _token(self, key, data, grant):
        fields = {"client_id": data["client_id"], "scope": SCOPE, **grant}
        result = _request(Request(AUTHORITY + "/token", data=urlencode(fields).encode()))
        token = result.get("access_token")
        rotation = result.get("refresh_token") or data.get("refresh_token")
        ttl = result.get("expires_in", 3600)
        if not (isinstance(token, str) and re.fullmatch(r"[!-~]+", token)
                and isinstance(rotation, str) and rotation
                and isinstance(ttl, (int, float)) and ttl > 0):
            raise MailError("reauthorize", 401)
        data["refresh_token"] = rotation
        self._write(key, data)
        self._access[key] = (token, time.monotonic() + ttl - 60)
        return token

    def _messages(self, key, data):
        token, expires = self._access.get(key, (None, 0))
        for attempt in range(2):
            if attempt or not token or time.monotonic() >= expires:
                token = self._token(key, data, {
                    "grant_type": "refresh_token", "refresh_token": data["refresh_token"],
                })
            try:
                response = _request(Request(INBOX, headers={"Authorization": "Bearer " + token}))
                if not isinstance(response.get("value"), list):
                    raise MailError("outlook_unavailable", 502)
                try:
                    return _select(response["value"])
                except (AttributeError, TypeError, MailError):
                    raise MailError("outlook_unavailable", 502) from None
            except MailError as exc:
                if exc.code != "reauthorize" or attempt:
                    raise

    @staticmethod
    def _view(data, error=None):
        return {
            "connected": bool(data.get("refresh_token")),
            "configured": bool(data.get("client_id") or os.getenv("OMNI_OUTLOOK_CLIENT_ID")),
            "source": "outlook" if data.get("client_id") else "snapshot" if data else "none",
            "items": [_item(row) for row in data.get("items", [])], "updatedAt": data.get("updatedAt"),
            "error": error or data.get("error"),
        }

    def summary(self, user_id, refresh=False):
        key = self._key(user_id)
        with self._locks[key]:
            data = self._read(key)
            if not data.get("refresh_token") or (not refresh and time.time() < data.get("nextFetch", 0)):
                return self._view(data)
            try:
                items = self._messages(key, data)
            except MailError as exc:
                if exc.code == "mail_storage":
                    raise
                if exc.code in {"reauthorize", "access_denied"}:
                    self._access.pop(key, None)
                    data.pop("refresh_token", None)
                data.update(error=exc.code, nextFetch=time.time() + 60)
            else:
                data.update(items=items, updatedAt=_time(), nextFetch=time.time() + 900, error=None)
            self._write(key, data)
            return self._view(data)

    def import_snapshot(self, user_id, items, updated_at=None):
        key = self._key(user_id)
        if not isinstance(items, list):
            raise MailError("invalid_snapshot")
        cleaned = [_item(item) for item in items[:LIMIT]]
        selected = []
        for item in cleaned:
            text = item["subject"] + " " + item["summary"]
            if not (OTP.search(text) or PROMOTION.search(text)):
                selected.append(item)
        data = {"items": selected, "updatedAt": _time(updated_at)}
        with self._locks[key]:
            if self._read(key).get("client_id"):
                raise MailError("invalid_snapshot", 409)
            self._write(key, data)
            return self._view(data)

    def disconnect(self, user_id):
        key = self._key(user_id)
        with self._locks[key]:
            self._pending.pop(key, None)
            self._access.pop(key, None)
            self._write(key, None)
            return self._view({})
