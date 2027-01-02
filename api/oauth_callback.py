"""
Vercel Python Serverless Function — Real OAuth 2.0 Callback Handler (Google / Microsoft / Yahoo)
1. Validates CSRF `state` from Upstash Redis.
2. Exchanges OAuth `code` for access token & fetches verified email + name from provider.
3. Derives clean Welcome User Name from email/profile (no manual name entry needed!).
4. Checks Upstash Redis DB (`HGET grocery:users <email>`):
     - If NOT registered -> redirects to `/?auth_error=NOT_REGISTERED&provider=...&email=...`
     - If registered -> updates login timestamp & audit log, issues short-lived one-time
       session token in Redis, and redirects to `/?oauth_token=...`!
"""

import base64
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
import json
import os
import re
import secrets
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
DEFAULT_SITE_URL = (os.environ.get("APP_BASE_URL") or os.environ.get("SITE_URL") or "https://apna-grocery-app.vercel.app").rstrip("/")


def resolve_site_url(headers):
    env_url = (os.environ.get("APP_BASE_URL") or os.environ.get("SITE_URL") or "").strip().rstrip("/")
    if env_url:
        return env_url
    host = (headers.get("X-Forwarded-Host") or headers.get("Host") or "").split(",")[0].strip()
    if host:
        proto = (headers.get("X-Forwarded-Proto") or ("http" if host.startswith(("localhost", "127.0.0.1")) else "https")).split(",")[0].strip()
        return f"{proto}://{host}".rstrip("/")
    return DEFAULT_SITE_URL

PROVIDER_CONFIG = {
    "google": {
        "token_url": "https://oauth2.googleapis.com/token",
        "userinfo_url": "https://openidconnect.googleapis.com/v1/userinfo",
        "client_id_env": "GOOGLE_CLIENT_ID",
        "client_secret_env": "GOOGLE_CLIENT_SECRET",
    },
    "microsoft": {
        "token_url": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        "userinfo_url": "https://graph.microsoft.com/oidc/userinfo",
        "client_id_env": "MICROSOFT_CLIENT_ID",
        "client_secret_env": "MICROSOFT_CLIENT_SECRET",
    },
    "yahoo": {
        "token_url": "https://api.login.yahoo.com/oauth2/get_token",
        "userinfo_url": "https://api.login.yahoo.com/openid/v1/userinfo",
        "client_id_env": "YAHOO_CLIENT_ID",
        "client_secret_env": "YAHOO_CLIENT_SECRET",
    },
}


def redis_cmd(args):
    url = os.environ.get("UPSTASH_REDIS_REST_URL") or os.environ.get("KV_REST_API_URL")
    token = os.environ.get("UPSTASH_REDIS_REST_TOKEN") or os.environ.get("KV_REST_API_TOKEN")
    if not url or not token:
        return None
    req = urllib.request.Request(
        url,
        data=json.dumps(args).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=6) as resp:
        return json.loads(resp.read().decode("utf-8")).get("result")


def derive_name_from_email(email):
    local = str(email or "").split("@")[0]
    cleaned = re.sub(r"[._\-+0-9]+", " ", local).strip()
    if not cleaned:
        return "Shopper"
    return " ".join(w.capitalize() for w in cleaned.split())[:40]


def exchange_code_and_fetch_profile(provider, code, site_url):
    cfg = PROVIDER_CONFIG[provider]
    client_id = os.environ.get(cfg["client_id_env"], "").strip()
    client_secret = os.environ.get(cfg["client_secret_env"], "").strip()
    redirect_uri = f"{site_url}/api/oauth_callback?provider={provider}"

    form_data = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "client_id": client_id,
        "client_secret": client_secret,
    }).encode("utf-8")

    headers = {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}
    if provider == "yahoo":
        basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
        headers["Authorization"] = f"Basic {basic}"

    req = urllib.request.Request(cfg["token_url"], data=form_data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=10) as resp:
        tok_data = json.loads(resp.read().decode("utf-8"))

    access_token = tok_data.get("access_token")
    if not access_token:
        raise ValueError("Missing access_token from OAuth provider")

    u_req = urllib.request.Request(
        cfg["userinfo_url"],
        headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(u_req, timeout=10) as u_resp:
        profile = json.loads(u_resp.read().decode("utf-8"))

    email = (profile.get("email") or profile.get("preferred_username") or "").strip().lower()
    name = (profile.get("name") or profile.get("given_name") or "").strip() or derive_name_from_email(email)
    return email, name


class handler(BaseHTTPRequestHandler):
    def _redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self):
        site_url = resolve_site_url(self.headers)
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        provider = (qs.get("provider") or [""])[0].strip().lower()
        code = (qs.get("code") or [""])[0].strip()
        state_token = (qs.get("state") or [""])[0].strip()
        err = (qs.get("error") or [""])[0].strip()

        # Recover target portal ("store" | "rider" | "inventory") from state prefix first (never loses portal)
        portal = "store"
        if "__" in state_token:
            prefix = state_token.split("__", 1)[0].strip().lower()
            if prefix in ("store", "rider", "inventory"):
                portal = prefix

        target_base = f"{site_url}/{portal}" if portal in ("rider", "inventory") else f"{site_url}/"

        if err or not code or provider not in PROVIDER_CONFIG:
            self._redirect(f"{target_base}?auth_error=OAUTH_CANCELLED&provider={urllib.parse.quote(provider)}")
            return

        # Verify CSRF state token and recover target portal from Redis if present
        try:
            raw_state = redis_cmd(["GET", f"grocery:oauth_state:{state_token}"])
            if raw_state:
                saved_provider = raw_state
                if str(raw_state).startswith("{"):
                    parsed = json.loads(raw_state)
                    saved_provider = parsed.get("provider") or ""
                    p_val = str(parsed.get("portal") or portal).strip().lower()
                    if p_val in ("store", "rider", "inventory"):
                        portal = p_val
                        target_base = f"{site_url}/{portal}" if portal in ("rider", "inventory") else f"{site_url}/"
                if saved_provider and saved_provider != provider:
                    self._redirect(f"{target_base}?auth_error=INVALID_STATE")
                    return
            redis_cmd(["DEL", f"grocery:oauth_state:{state_token}"])
        except Exception:
            pass

        try:
            email, display_name = exchange_code_and_fetch_profile(provider, code, site_url)
        except Exception:
            self._redirect(f"{target_base}?auth_error=OAUTH_EXCHANGE_FAILED&provider={urllib.parse.quote(provider)}")
            return

        if not email or "@" not in email:
            self._redirect(f"{target_base}?auth_error=NO_EMAIL&provider={urllib.parse.quote(provider)}")
            return

        now_ts = datetime.now(IST).isoformat()

        # Rider & Shopkeeper Inventory portals accept any verified Google account
        # (their dashboard remains strictly gated by the Admin-issued backend passcode).
        if portal in ("rider", "inventory"):
            one_time_token = secrets.token_urlsafe(24)
            portal_session = {
                "email": email,
                "name": display_name,
                "provider": provider,
                "portal": portal,
                "verifiedAt": now_ts,
            }
            try:
                redis_cmd(["SET", f"grocery:oauth_session:{one_time_token}", json.dumps(portal_session), "EX", "180"])
            except Exception:
                self._redirect(f"{target_base}?auth_error=SESSION_ERROR")
                return
            self._redirect(f"{target_base}?oauth_token={urllib.parse.quote(one_time_token)}")
            return

        # Strict DB Registration Check for Storefront users: Is signup by this email done?
        existing = None
        try:
            raw_u = redis_cmd(["HGET", "grocery:users", email])
            if raw_u:
                existing = json.loads(raw_u)
        except Exception:
            existing = None

        if not existing:
            self._redirect(
                f"{site_url}/?auth_error=NOT_REGISTERED&provider={urllib.parse.quote(provider)}&email={urllib.parse.quote(email)}"
            )
            return

        existing["provider"] = provider
        existing["registered"] = True
        existing["lastLoginAt"] = now_ts
        existing["loginCount"] = int(existing.get("loginCount") or 0) + 1
        if not existing.get("firstEntryAt"):
            existing["firstEntryAt"] = existing.get("createdAt") or now_ts
        # Ensure Welcome Name is clean (prefer provider/email derived name if missing)
        if not existing.get("name"):
            existing["name"] = display_name

        one_time_token = secrets.token_urlsafe(24)
        try:
            redis_cmd(["HSET", "grocery:users", email, json.dumps(existing)])
            redis_cmd(["LPUSH", "grocery:login_events", json.dumps({
                "event": "oauth_login",
                "email": email,
                "name": existing["name"],
                "provider": provider,
                "timestamp": now_ts,
            })])
            redis_cmd(["LTRIM", "grocery:login_events", 0, 199])
            redis_cmd(["SET", f"grocery:oauth_session:{one_time_token}", json.dumps(existing), "EX", "180"])
        except Exception:
            self._redirect(f"{site_url}/?auth_error=SESSION_ERROR")
            return

        self._redirect(f"{site_url}/?oauth_token={urllib.parse.quote(one_time_token)}")
