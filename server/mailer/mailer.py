"""HiMitsu 登入驗證信寄送服務（Supabase Auth「Send Email Hook」的接收端）。

Supabase 產生驗證碼後不自己寄信，改 POST 到這裡；本服務在我們的 EC2 上
經 Google Workspace SMTP 轉發服務（smtp-relay.gmail.com）寄出：
  * 轉發規則只認 EC2 的 IP，所以不登入、伺服器上沒有任何 Google 密碼
    （和雙鴻訂餐的通知信同一條規則，見該 repo docs/寄信改走Workspace轉發_處理紀錄.md）。
  * 寄件人必須是 @milkidea.com 的地址（群組信箱即可）。
  * 請求用 Standard Webhooks 簽章驗證，秘密只放環境變數。

只用 Python 標準函式庫。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import smtplib
import ssl
import time
from dataclasses import dataclass
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable, Mapping, Optional

HOOK_PATH = "/hooks/send-email"
HEALTH_PATH = "/health"
MAX_BODY_BYTES = 20 * 1024          # Supabase 的 hook payload 上限 20KB
TIMESTAMP_TOLERANCE_SECONDS = 5 * 60
SMTP_TIMEOUT_SECONDS = 4            # Supabase 整個 hook 只等 5 秒
SECRET_PREFIX = "v1,whsec_"

# 這些類型的信內容都是「一組登入用的驗證碼」
CODE_ACTIONS = {"signup", "magiclink", "email", "invite", "recovery", "reauthentication"}

log = logging.getLogger("himitsu-mailer")


class HookError(Exception):
    """要回給 Supabase 的錯誤（Supabase 會把它當寄信失敗）。"""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass(frozen=True)
class Config:
    hook_secret: bytes
    mail_from: str
    mail_from_name: str
    smtp_host: str
    smtp_port: int
    ehlo_name: str

    @staticmethod
    def from_env(env: Mapping[str, str]) -> "Config":
        raw_secret = env.get("SEND_EMAIL_HOOK_SECRET", "").strip()
        if not raw_secret:
            raise ValueError("SEND_EMAIL_HOOK_SECRET 未設定")
        mail_from = env.get("MAIL_FROM", "").strip()
        if "@" not in mail_from:
            raise ValueError("MAIL_FROM 未設定或格式錯誤")
        ehlo = env.get("SMTP_EHLO_NAME", "").strip() or mail_from.split("@", 1)[1]
        return Config(
            hook_secret=decode_secret(raw_secret),
            mail_from=mail_from,
            mail_from_name=env.get("MAIL_FROM_NAME", "").strip() or "HiMitsu",
            smtp_host=env.get("SMTP_HOST", "").strip() or "smtp-relay.gmail.com",
            smtp_port=int(env.get("SMTP_PORT", "").strip() or "587"),
            ehlo_name=ehlo,
        )


def decode_secret(raw: str) -> bytes:
    """Supabase 給的秘密長得像 v1,whsec_<base64>；也接受只貼 base64 的部分。"""
    value = raw.strip()
    if value.startswith(SECRET_PREFIX):
        value = value[len(SECRET_PREFIX):]
    elif value.startswith("whsec_"):
        value = value[len("whsec_"):]
    try:
        return base64.b64decode(value, validate=True)
    except ValueError as exc:
        raise ValueError("SEND_EMAIL_HOOK_SECRET 不是合法的 base64") from exc


def verify_signature(secret: bytes, headers: Mapping[str, str], body: bytes, now: float) -> None:
    """Standard Webhooks：HMAC-SHA256(secret, "{id}.{timestamp}.{body}")，base64。"""
    msg_id = headers.get("webhook-id", "")
    timestamp = headers.get("webhook-timestamp", "")
    signatures = headers.get("webhook-signature", "")
    if not msg_id or not timestamp or not signatures:
        raise HookError(401, "missing webhook signature headers")
    try:
        sent_at = int(timestamp)
    except ValueError as exc:
        raise HookError(401, "bad webhook timestamp") from exc
    if abs(now - sent_at) > TIMESTAMP_TOLERANCE_SECONDS:
        raise HookError(401, "webhook timestamp out of range")

    signed = f"{msg_id}.{timestamp}.".encode() + body
    expected = base64.b64encode(hmac.new(secret, signed, hashlib.sha256).digest()).decode()
    for candidate in signatures.split():
        version, _, value = candidate.partition(",")
        if version == "v1" and hmac.compare_digest(value, expected):
            return
    raise HookError(401, "invalid webhook signature")


@dataclass(frozen=True)
class Outgoing:
    to: str
    subject: str
    text: str
    html: str


def build_email(payload: Mapping) -> Optional[Outgoing]:
    """依 payload 決定要寄什麼；不需要寄的通知類型回 None。"""
    user = payload.get("user") or {}
    data = payload.get("email_data") or {}
    action = data.get("email_action_type", "")
    if action.endswith("_notification"):
        return None
    if action not in CODE_ACTIONS:
        raise HookError(400, f"unsupported email_action_type: {action}")

    to = str(user.get("email", "")).strip()
    token = str(data.get("token", "")).strip()
    if "@" not in to or not token.isdigit():
        raise HookError(400, "payload missing email or token")

    subject = "HiMitsu 登入驗證碼"
    text = (
        f"你的 HiMitsu 登入驗證碼：{token}\n\n"
        "請回到登入畫面輸入這組數字，1 小時內有效。\n"
        "不是你本人要登入的話，請忽略這封信。\n"
    )
    html = (
        '<div style="font-family:sans-serif;line-height:1.6">'
        "<h2>HiMitsu 登入驗證碼</h2>"
        f'<p style="font-size:32px;font-weight:bold;letter-spacing:8px">{token}</p>'
        "<p>請回到登入畫面輸入這組數字，1 小時內有效。</p>"
        '<p style="color:#888">不是你本人要登入的話，請忽略這封信。</p>'
        "</div>"
    )
    return Outgoing(to=to, subject=subject, text=text, html=html)


def to_message(cfg: Config, out: Outgoing) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = Address(cfg.mail_from_name, addr_spec=cfg.mail_from)
    msg["To"] = out.to
    msg["Subject"] = out.subject
    msg["Date"] = formatdate(localtime=False)
    msg["Message-ID"] = make_msgid(domain=cfg.mail_from.split("@", 1)[1])
    msg.set_content(out.text)
    msg.add_alternative(out.html, subtype="html")
    return msg


def smtp_send(cfg: Config, msg: EmailMessage) -> None:
    """經 Workspace 轉發服務寄出：不登入（轉發規則會拒絕 AUTH），一定要 STARTTLS。"""
    with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, local_hostname=cfg.ehlo_name,
                      timeout=SMTP_TIMEOUT_SECONDS) as smtp:
        smtp.ehlo()
        if cfg.smtp_host not in ("localhost", "127.0.0.1"):
            smtp.starttls(context=ssl.create_default_context())
            smtp.ehlo()
        smtp.send_message(msg, from_addr=cfg.mail_from, to_addrs=[msg["To"]])


def mask_email(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:2]}***@{domain}"


def handle_hook(cfg: Config, headers: Mapping[str, str], body: bytes,
                send: Callable[[Config, EmailMessage], None], now: float) -> None:
    """驗簽 → 組信 → 寄出。失敗丟 HookError。"""
    verify_signature(cfg.hook_secret, headers, body, now)
    try:
        payload = json.loads(body)
    except ValueError as exc:
        raise HookError(400, "invalid json") from exc
    out = build_email(payload)
    action = (payload.get("email_data") or {}).get("email_action_type", "")
    if out is None:
        log.info("skip action=%s", action)
        return
    try:
        send(cfg, to_message(cfg, out))
    except (smtplib.SMTPException, OSError) as exc:
        log.error("send failed action=%s to=%s err=%s", action, mask_email(out.to), exc)
        raise HookError(500, "寄信失敗，請稍後再試") from exc
    log.info("sent action=%s to=%s", action, mask_email(out.to))


def make_handler(cfg: Config, send: Callable[[Config, EmailMessage], None] = smtp_send):
    class Handler(BaseHTTPRequestHandler):
        server_version = "himitsu-mailer"

        def _json(self, status: int, obj: dict) -> None:
            data = json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == HEALTH_PATH:
                self._json(200, {"ok": True})
            else:
                self._json(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != HOOK_PATH:
                self._json(404, {"error": "not found"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY_BYTES:
                self._json(413, {"error": {"http_code": 413, "message": "bad body size"}})
                return
            body = self.rfile.read(length)
            headers = {k.lower(): v for k, v in self.headers.items()}
            try:
                handle_hook(cfg, headers, body, send, time.time())
            except HookError as exc:
                self._json(exc.status, {"error": {"http_code": exc.status, "message": exc.message}})
                return
            self._json(200, {})

        def log_message(self, fmt: str, *args) -> None:  # 不印請求內容
            log.debug("%s %s", self.address_string(), fmt % args)

    return Handler


def load_env_file(path: str) -> dict:
    """讀 KEY=VALUE 檔（部署時放進映像檔；berth 沒有注入環境變數的功能）。"""
    values: dict = {}
    if not os.path.exists(path):
        return values
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    env = {**load_env_file(os.path.join(os.path.dirname(__file__), ".env")), **os.environ}
    cfg = Config.from_env(env)
    port = int(env.get("PORT", "8080"))
    log.info("listening on :%d, from=%s via %s:%d", port, cfg.mail_from, cfg.smtp_host, cfg.smtp_port)
    ThreadingHTTPServer(("0.0.0.0", port), make_handler(cfg)).serve_forever()


if __name__ == "__main__":
    main()
