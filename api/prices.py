"""
Vercel Python Serverless Function — Live Synced Prices & 6-Hour Auto-Check Status API
Reads the latest automated 6-hour live internet price check overrides & audit history
from Upstash Redis (`grocery:live_prices`, `grocery:price_sync_meta`, `grocery:price_sync_log`).
"""

from http.server import BaseHTTPRequestHandler
import json
import os
import urllib.request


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
    with urllib.request.urlopen(req, timeout=6) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        url, token = get_redis_config()
        default_payload = {
            "storage": "local-fallback",
            "cadenceHours": 6,
            "scheduleCron": "0 */6 * * *",
            "timezone": "Asia/Kolkata",
            "lastSyncedAt": None,
            "nextSyncAt": None,
            "skusAudited": 1504,
            "violationsFound": 0,
            "autoAdjustedCount": 0,
            "liveInternetMatches": 0,
            "dropsCount": 0,
            "increasesCount": 0,
            "priceAlerts": [],
            "sources": [],
            "overrides": {},
            "history": [],
        }

        if not url or not token:
            self._send(200, default_payload)
            return

        try:
            raw_meta = redis_cmd(["GET", "grocery:price_sync_meta"])
            raw_overrides = redis_cmd(["GET", "grocery:live_prices"])
            raw_history = redis_cmd(["LRANGE", "grocery:price_sync_log", 0, 14]) or []

            meta = json.loads(raw_meta) if raw_meta else {}
            overrides = json.loads(raw_overrides) if raw_overrides else {}
            history = []
            for entry in raw_history:
                try:
                    history.append(json.loads(entry))
                except Exception:
                    continue

            resp = {
                "storage": "upstash-redis",
                "cadenceHours": 6,
                "scheduleCron": "0 */6 * * *",
                "timezone": "Asia/Kolkata",
                "lastSyncedAt": meta.get("lastSyncedAt"),
                "nextSyncAt": meta.get("nextSyncAt"),
                "skusAudited": meta.get("skusAudited", 1504),
                "violationsFound": meta.get("violationsFound", 0),
                "autoAdjustedCount": meta.get("autoAdjustedCount", 0),
                "liveInternetMatches": meta.get("liveInternetMatches", 0),
                "dropsCount": meta.get("dropsCount", 0),
                "increasesCount": meta.get("increasesCount", 0),
                "priceAlerts": (meta.get("priceAlerts") or [])[:100],
                "sources": meta.get("sources", []),
                "overrides": overrides,
                "history": history,
            }
            self._send(200, resp)
        except Exception as exc:
            default_payload["warning"] = str(exc)
            self._send(200, default_payload)
