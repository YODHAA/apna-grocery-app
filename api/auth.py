"""
Vercel Python Serverless Function — User & Admin Authentication API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).
- Normal User Signup: name, email, mobile (+91); passcode = user's email ID
- Normal User Login: email + passcode (matches email ID) or mobile + email passcode
- Admin Login: passcode = ADMIN5050 (configurable via ADMIN_PASSCODE env var, default ADMIN5050)
- GET /api/auth?role=admin&passcode=ADMIN5050 -> returns registered users list for Admin Dashboard
"""

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
import json
import os
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")


def now_ist_iso():
    return datetime.now(IST).isoformat()


def get_redis_config():
    url = os.environ.get("UPSTASH_REDIS_REST_URL") or os.environ.get("KV_REST_API_URL")
    token = os.environ.get("UPSTASH_REDIS_REST_TOKEN") or os.environ.get("KV_REST_API_TOKEN")
    return url, token


def redis_cmd(args):
    url, token = get_redis_config()
    if not url or not token:
        return None
    req = urllib.request.Request(
        url,
        data=json.dumps(args).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        role = (qs.get("role") or [""])[0]
        passcode = (qs.get("passcode") or [""])[0]

        if role != "admin" or passcode != ADMIN_PASSCODE:
            self._send(401, {"ok": False, "error": "Unauthorized admin request"})
            return

        url, token = get_redis_config()
        if not url or not token:
            self._send(200, {"ok": True, "storage": "local-fallback", "users": []})
            return

        try:
            raw_map = redis_cmd(["HVALS", "grocery:users"]) or []
            users = []
            for entry in raw_map:
                try:
                    users.append(json.loads(entry))
                except Exception:
                    continue
            self._send(200, {"ok": True, "storage": "upstash-redis", "users": users})
        except Exception as exc:
            self._send(200, {"ok": True, "storage": "local-fallback", "users": [], "warning": str(exc)})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        action = (body.get("action") or "").strip().lower()

        # 1. Admin Login (Passcode: ADMIN5050)
        if action == "admin_login":
            passcode = str(body.get("passcode") or "").strip()
            if passcode == ADMIN_PASSCODE:
                self._send(200, {"ok": True, "role": "admin", "message": "Admin authenticated"})
            else:
                self._send(401, {"ok": False, "error": "Invalid Admin Passcode"})
            return

        # 2. Normal User Signup (Name + Email ID + Mobile; Passcode = Email ID)
        if action == "signup":
            name = str(body.get("name") or "").strip()[:60]
            email = str(body.get("email") or "").strip().lower()[:100]
            mobile = str(body.get("mobile") or "").strip()[:15]
            if not name or "@" not in email or len(mobile) < 10:
                self._send(400, {"ok": False, "error": "Please enter valid Name, Email ID, and 10-digit Indian Mobile Number."})
                return

            now_ts = now_ist_iso()
            user_obj = {
                "name": name,
                "email": email,
                "mobile": mobile,
                "passcodeHint": email,
                "provider": str(body.get("provider") or "email").strip().lower(),
                "registered": True,
                "role": "user",
                "address": body.get("address") or None,
                "createdAt": now_ts,
                "firstEntryAt": now_ts,
                "lastLoginAt": now_ts,
                "loginCount": 1,
            }
            url, token = get_redis_config()
            storage = "local-fallback"
            if url and token:
                try:
                    redis_cmd(["HSET", "grocery:users", email, json.dumps(user_obj)])
                    redis_cmd(["LPUSH", "grocery:login_events", json.dumps({
                        "event": "signup",
                        "email": email,
                        "name": name,
                        "provider": user_obj["provider"],
                        "timestamp": now_ts,
                    })])
                    redis_cmd(["LTRIM", "grocery:login_events", 0, 199])
                    storage = "upstash-redis"
                except Exception:
                    pass
            self._send(201, {"ok": True, "registered": True, "storage": storage, "user": user_obj})
            return

        # 3. Normal User Login (Single-field Email ID Passcode — strictly checks DB registration)
        if action == "login":
            email = str(body.get("email") or "").strip().lower()
            passcode = str(body.get("passcode") or email).strip().lower()
            if not email or "@" not in email:
                self._send(400, {"ok": False, "error": "Enter your registered Email ID."})
                return
            if passcode != email:
                self._send(401, {"ok": False, "error": "Invalid passcode. For users, your passcode is your registered Email ID."})
                return

            url, token = get_redis_config()
            user_obj = None
            storage = "local-fallback"
            if url and token:
                try:
                    raw_u = redis_cmd(["HGET", "grocery:users", email])
                    if raw_u:
                        user_obj = json.loads(raw_u)
                        storage = "upstash-redis"
                except Exception as exc:
                    self._send(503, {"ok": False, "error": f"Database check unavailable: {str(exc)[:100]}"})
                    return

            if not user_obj:
                self._send(404, {
                    "ok": False,
                    "registered": False,
                    "code": "NOT_REGISTERED",
                    "email": email,
                    "error": f"Not yet registered! No account found for {email}. Please sign up with your Email ID first.",
                })
                return

            now_ts = now_ist_iso()
            user_obj["lastLoginAt"] = now_ts
            user_obj["loginCount"] = int(user_obj.get("loginCount") or 0) + 1
            if not user_obj.get("firstEntryAt"):
                user_obj["firstEntryAt"] = user_obj.get("createdAt") or now_ts
            if url and token:
                try:
                    redis_cmd(["HSET", "grocery:users", email, json.dumps(user_obj)])
                    redis_cmd(["LPUSH", "grocery:login_events", json.dumps({
                        "event": "login",
                        "email": email,
                        "name": user_obj.get("name") or email,
                        "provider": "email",
                        "timestamp": now_ts,
                    })])
                    redis_cmd(["LTRIM", "grocery:login_events", 0, 199])
                except Exception:
                    pass

            self._send(200, {"ok": True, "registered": True, "storage": storage, "user": user_obj})
            return

        # 4. Social Provider Login (Google / Microsoft / Yahoo — strictly checks DB signup by email!)
        if action == "social_login":
            provider = str(body.get("provider") or "").strip().lower()
            email = str(body.get("email") or "").strip().lower()[:100]
            name = str(body.get("name") or "").strip()[:60]
            if provider not in ("google", "microsoft", "yahoo"):
                self._send(400, {"ok": False, "error": "Unsupported provider. Use Google, Microsoft, or Yahoo."})
                return
            if not email or "@" not in email:
                self._send(400, {"ok": False, "error": f"Please enter a valid {provider.title()} email address."})
                return

            url, token = get_redis_config()
            existing = None
            storage = "local-fallback"
            if url and token:
                try:
                    existing_raw = redis_cmd(["HGET", "grocery:users", email])
                    if existing_raw:
                        existing = json.loads(existing_raw)
                        storage = "upstash-redis"
                except Exception as exc:
                    self._send(503, {"ok": False, "error": f"Database check unavailable: {str(exc)[:100]}"})
                    return

            # Strict DB Check: Is signup by this email done? If NOT -> flag NOT YET REGISTERED!
            if not existing:
                self._send(404, {
                    "ok": False,
                    "registered": False,
                    "code": "NOT_REGISTERED",
                    "provider": provider,
                    "email": email,
                    "error": f"Not yet registered! {email} has not signed up on Namma Grocery yet. Please complete Sign Up first.",
                })
                return

            now_ts = now_ist_iso()
            existing["provider"] = provider
            existing["registered"] = True
            existing["lastLoginAt"] = now_ts
            existing["loginCount"] = int(existing.get("loginCount") or 0) + 1
            if not existing.get("firstEntryAt"):
                existing["firstEntryAt"] = existing.get("createdAt") or now_ts
            if name and not existing.get("name"):
                existing["name"] = name
            if url and token:
                try:
                    redis_cmd(["HSET", "grocery:users", email, json.dumps(existing)])
                    redis_cmd(["LPUSH", "grocery:login_events", json.dumps({
                        "event": "social_login",
                        "email": email,
                        "name": existing.get("name") or email,
                        "provider": provider,
                        "timestamp": now_ts,
                    })])
                    redis_cmd(["LTRIM", "grocery:login_events", 0, 199])
                except Exception:
                    pass

            self._send(200, {"ok": True, "registered": True, "provider": provider, "storage": storage, "user": existing})
            return

        # 5. Check Email Registration Status in DB
        if action == "check_email":
            email = str(body.get("email") or "").strip().lower()[:100]
            if not email or "@" not in email:
                self._send(400, {"ok": False, "error": "Valid email required."})
                return
            url, token = get_redis_config()
            registered = False
            if url and token:
                try:
                    registered = bool(redis_cmd(["HEXISTS", "grocery:users", email]))
                except Exception:
                    registered = False
            self._send(200, {"ok": True, "email": email, "registered": registered})
            return

        # 6. Consume One-Time OAuth Session Token (after Google / Microsoft / Yahoo OAuth callback)
        if action in ("consume_oauth_token", "oauth_exchange"):
            tok = str(body.get("token") or "").strip()
            if not tok:
                self._send(400, {"ok": False, "error": "Missing OAuth token"})
                return
            url, token = get_redis_config()
            if not url or not token:
                self._send(503, {"ok": False, "error": "Session store unavailable"})
                return
            try:
                raw_u = redis_cmd(["GET", f"grocery:oauth_session:{tok}"])
                if not raw_u:
                    self._send(401, {"ok": False, "error": "OAuth session expired. Please sign in again."})
                    return
                redis_cmd(["DEL", f"grocery:oauth_session:{tok}"])
                user_obj = json.loads(raw_u)
                self._send(200, {"ok": True, "registered": True, "user": user_obj})
            except Exception as exc:
                self._send(500, {"ok": False, "error": str(exc)[:120]})
            return

        self._send(400, {"ok": False, "error": "Unsupported action"})
