"""
Vercel Python Serverless Function — Real OAuth 2.0 Redirect Starter (Google / Microsoft / Yahoo)
Redirects the user directly to Google, Microsoft, or Yahoo's official OAuth 2.0 login page
with CSRF `state` persisted in Upstash Redis (10-minute TTL).
No manual email/name popup needed once provider Client ID & Secret are set in Vercel Env Vars.
"""

from http.server import BaseHTTPRequestHandler
import json
import os
import secrets
import urllib.parse
import urllib.request

SITE_URL = "https://apna-grocery-app.vercel.app"

PROVIDERS = {
    "google": {
        "auth_url": "https://accounts.google.com/o/oauth2/v2/auth",
        "client_id_env": "GOOGLE_CLIENT_ID",
        "client_secret_env": "GOOGLE_CLIENT_SECRET",
        "scope": "openid email profile",
        "extra": {"prompt": "select_account"},
    },
    "microsoft": {
        "auth_url": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        "client_id_env": "MICROSOFT_CLIENT_ID",
        "client_secret_env": "MICROSOFT_CLIENT_SECRET",
        "scope": "openid email profile User.Read",
        "extra": {"prompt": "select_account"},
    },
    "yahoo": {
        "auth_url": "https://api.login.yahoo.com/oauth2/request_auth",
        "client_id_env": "YAHOO_CLIENT_ID",
        "client_secret_env": "YAHOO_CLIENT_SECRET",
        "scope": "openid email profile",
        "extra": {},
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
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8")).get("result")


class handler(BaseHTTPRequestHandler):
    def _redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        provider = (qs.get("provider") or ["google"])[0].strip().lower()
        portal = (qs.get("portal") or ["store"])[0].strip().lower()
        if portal not in ("store", "rider", "inventory"):
            portal = "store"
        fail_base = f"{SITE_URL}/{portal}" if portal in ("rider", "inventory") else f"{SITE_URL}/"

        if provider not in PROVIDERS:
            self._redirect(f"{fail_base}?auth_error=UNSUPPORTED_PROVIDER")
            return

        cfg = PROVIDERS[provider]
        client_id = os.environ.get(cfg["client_id_env"], "").strip()
        client_secret = os.environ.get(cfg["client_secret_env"], "").strip()

        if not client_id or not client_secret:
            self._redirect(f"{fail_base}?oauth_setup={urllib.parse.quote(provider)}")
            return

        state_token = f"{portal}__{secrets.token_urlsafe(24)}"
        state_payload = json.dumps({"provider": provider, "portal": portal})
        try:
            redis_cmd(["SET", f"grocery:oauth_state:{state_token}", state_payload, "EX", "600"])
        except Exception:
            pass

        redirect_uri = f"{SITE_URL}/api/oauth_callback?provider={provider}"
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": cfg["scope"],
            "state": state_token,
        }
        params.update(cfg["extra"])

        auth_redirect = f"{cfg['auth_url']}?{urllib.parse.urlencode(params)}"
        self._redirect(auth_redirect)
