"""
Vercel Python Serverless Function — Strictly User-Isolated Orders & Payments API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).

Strict Privacy & Isolation Rules:
- GET /api/orders?role=admin&passcode=ADMIN5050  -> Admin-only global orders list (`grocery:orders`)
- GET /api/orders?email=<user_email>             -> Returns ONLY that specific user's private orders (`grocery:orders:user:<email>`)
- GET /api/orders (no email, not admin)          -> Returns [] (NEVER exposes another user's orders or payments)
- POST /api/orders                               -> Saves to user's isolated list + Admin ledger
"""

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
import json
import os
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")
SKU_STOCK_KEY = "grocery:sku_stock"


def default_sku_warehouse_qty(sku_id):
    h = 0
    for ch in str(sku_id or ""):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return 14 + (h % 82)


def decrement_ordered_sku_stock(items):
    """Auto-decrement available warehouse qty in Upstash Redis when a customer places an order."""
    if not isinstance(items, list):
        return
    for it in items:
        if not isinstance(it, dict):
            continue
        sku_id = str(it.get("id") or it.get("skuId") or "").strip()
        try:
            ordered_qty = max(0, int(it.get("qty") or 0))
        except Exception:
            ordered_qty = 0
        if not sku_id or ordered_qty <= 0:
            continue
        try:
            raw_cur = redis_cmd(["HGET", SKU_STOCK_KEY, sku_id])
            cur_qty = int(raw_cur) if raw_cur is not None else default_sku_warehouse_qty(sku_id)
            next_qty = max(0, cur_qty - ordered_qty)
            redis_cmd(["HSET", SKU_STOCK_KEY, sku_id, str(next_qty)])
        except Exception:
            continue


def pick_active_rider():
    """Auto-assign least-busy active rider logged into /rider today (IST)."""
    try:
        raw_roster = redis_cmd(["HVALS", "grocery:rider:active_roster"]) or []
        today_str = datetime.now(IST).strftime("%Y-%m-%d")
        candidates = []
        for entry in raw_roster:
            try:
                r = json.loads(entry)
                if r.get("email") and r.get("dateIst") == today_str:
                    candidates.append(r)
            except Exception:
                continue
        if not candidates:
            return None
        # Count active (undelivered) orders per rider to balance load
        active_counts = {c["email"].lower(): 0 for c in candidates}
        raw_orders = redis_cmd(["LRANGE", "grocery:orders", 0, 99]) or []
        for o_raw in raw_orders:
            try:
                o = json.loads(o_raw)
                trk = o.get("deliveryTracking") or {}
                if not trk.get("isDelivered"):
                    em = str(trk.get("claimedByEmail") or "").strip().lower()
                    if em in active_counts:
                        active_counts[em] += 1
            except Exception:
                continue
        candidates.sort(key=lambda c: (active_counts.get(c["email"].lower(), 0), c.get("lastActiveAt") or ""))
        return candidates[0]
    except Exception:
        return None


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
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        role = (qs.get("role") or [""])[0].strip().lower()
        passcode = (qs.get("passcode") or [""])[0].strip()
        email = (qs.get("email") or [""])[0].strip().lower()

        url, token = get_redis_config()
        if not url or not token:
            self._send(200, {"storage": "local-fallback", "orders": []})
            return

        # 1. Admin global view (requires valid ADMIN5050 passcode)
        if role == "admin":
            if passcode != ADMIN_PASSCODE:
                self._send(401, {"error": "Unauthorized admin orders request", "orders": []})
                return
            redis_key = "grocery:orders"
        # 2. User-isolated private view (ONLY that email's orders)
        elif email and "@" in email:
            redis_key = f"grocery:orders:user:{email}"
        # 3. Unauthenticated / no email -> NEVER return other users' orders
        else:
            self._send(200, {"storage": "upstash-redis", "isolated": True, "orders": []})
            return

        try:
            raw_list = redis_cmd(["LRANGE", redis_key, 0, 49]) or []
            orders = []
            for entry in raw_list:
                try:
                    orders.append(json.loads(entry))
                except Exception:
                    continue
            self._send(200, {"storage": "upstash-redis", "isolated": True, "orders": orders})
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

        email = str(order.get("customerEmail") or "").strip().lower()
        if not email or "@" not in email:
            self._send(401, {"ok": False, "code": "AUTH_REQUIRED", "error": "Login required to place an order."})
            return

        url, token = get_redis_config()
        if not url or not token:
            self._send(201, {"ok": True, "storage": "local-fallback", "orderId": order.get("orderId")})
            return

        try:
            if not redis_cmd(["HEXISTS", "grocery:users", email]):
                self._send(401, {"ok": False, "code": "NOT_REGISTERED", "error": "Only registered signed-in users can place orders."})
                return

            # Auto-assign an active logged-in rider if available so customer sees their real name immediately
            assigned_rider = pick_active_rider()
            if assigned_rider:
                now_iso = datetime.now(IST).isoformat()
                trk = order.get("deliveryTracking") if isinstance(order.get("deliveryTracking"), dict) else {}
                if not trk.get("claimedByEmail"):
                    trk["claimedByEmail"] = assigned_rider["email"]
                    trk["claimedByName"] = assigned_rider.get("name") or assigned_rider["email"].split("@")[0].title()
                    trk["claimedAt"] = now_iso
                    trk["autoAssigned"] = True
                    order["deliveryTracking"] = trk
                    order["assignedRiderName"] = trk["claimedByName"]
                    order["assignedRiderEmail"] = trk["claimedByEmail"]

            order_json = json.dumps(order, ensure_ascii=False)
            # 1. Save to Admin global ledger
            redis_cmd(["LPUSH", "grocery:orders", order_json])
            redis_cmd(["LTRIM", "grocery:orders", 0, 199])

            # 2. Save to this specific user's private isolated Redis list
            user_key = f"grocery:orders:user:{email}"
            redis_cmd(["LPUSH", user_key, order_json])
            redis_cmd(["LTRIM", user_key, 0, 49])

            # 3. Auto-decrement SKU warehouse inventory in Redis (hides SKU from UI if total qty < 10)
            decrement_ordered_sku_stock(order.get("items") or [])

            self._send(201, {
                "ok": True,
                "storage": "upstash-redis",
                "isolated": True,
                "orderId": order.get("orderId"),
                "assignedRider": {
                    "name": order.get("assignedRiderName") or "",
                    "email": order.get("assignedRiderEmail") or "",
                } if order.get("assignedRiderName") else None,
            })
        except Exception as exc:
            self._send(201, {"ok": True, "storage": "local-fallback", "orderId": order.get("orderId"), "warning": str(exc)})
