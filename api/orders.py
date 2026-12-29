"""
Vercel Python Serverless Function — Grocery Orders & Lifetime Savings API
Backed by Upstash Redis REST API (auto-configured via Vercel Marketplace env vars:
UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or KV_REST_API_URL + KV_REST_API_TOKEN).
Falls back cleanly with `{ persisted: "client" }` when running locally without Redis credentials.
"""

from http.server import BaseHTTPRequestHandler
import json
import os
import urllib.request
import urllib.error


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
        url, token = get_redis_config()
        if not url or not token:
            self._send(200, {"storage": "local-fallback", "orders": []})
            return

        try:
            raw_list = redis_cmd(["LRANGE", "grocery:orders", 0, 29]) or []
            orders = []
            for entry in raw_list:
                try:
                    orders.append(json.loads(entry))
                except Exception:
                    continue
            self._send(200, {"storage": "upstash-redis", "orders": orders})
        except Exception as exc:
            self._send(200, {"storage": "local-fallback", "orders": [], "warning": str(exc)})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            order = json.loads(raw)
        except Exception:
            self._send(400, {"error": "Invalid JSON body"})
            return

        url, token = get_redis_config()
        if not url or not token:
            self._send(201, {"ok": True, "storage": "local-fallback", "orderId": order.get("orderId")})
            return

        try:
            redis_cmd(["LPUSH", "grocery:orders", json.dumps(order)])
            redis_cmd(["LTRIM", "grocery:orders", 0, 49])
            self._send(201, {"ok": True, "storage": "upstash-redis", "orderId": order.get("orderId")})
        except Exception as exc:
            self._send(201, {"ok": True, "storage": "local-fallback", "orderId": order.get("orderId"), "warning": str(exc)})
