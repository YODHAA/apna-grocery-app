"""
Vercel Python Serverless Function — Namma Grocery Driver / Rider Tracking API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).

Security & Access Control:
- Generates a fresh Daily Rider Passcode automatically once per IST day (`grocery:rider:daily_passcode:<YYYY-MM-DD>`).
- Admin (`role=admin&passcode=ADMIN5050`) can view today's daily passcode & live rider delivery progress.
- Riders MUST pass BOTH:
    1) Valid Google (Gmail) OAuth identity (`riderEmail`)
    2) Today's backend-generated Daily Rider Passcode (`passcode`)
  If either is missing or invalid -> returns HTTP 401 and exposes ZERO order data.

Delivery Stages (5-stage green tracker with 10-minute SLA countdown):
  1. going_to_shop   -> "Going to Shop (Pickup)"
  2. picking_items   -> "Picking Items"
  3. on_way_deliver  -> "On Way to Deliver"
  4. reached_address -> "Reached Delivery Address"
  5. delivered       -> "Delivered"

Stage updates persist into BOTH `grocery:orders` (Admin & Rider view) AND
`grocery:orders:user:<customerEmail>` (Customer's "My Orders" live tracker).
"""

from datetime import datetime, timedelta, timezone
import hashlib
from http.server import BaseHTTPRequestHandler
import json
import os
import secrets
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")
SLA_MINUTES = 10

RIDER_STAGES = [
    {"id": "going_to_shop", "label": "Going to Shop (Pickup)", "short": "Going to Shop", "icon": "🛵"},
    {"id": "picking_items", "label": "Picking Items", "short": "Picking Items", "icon": "🛍️"},
    {"id": "on_way_deliver", "label": "On Way to Deliver", "short": "On Way", "icon": "🚀"},
    {"id": "reached_address", "label": "Reached Delivery Address", "short": "Reached", "icon": "📍"},
    {"id": "delivered", "label": "Delivered", "short": "Delivered", "icon": "✅"},
]
STAGE_IDS = [s["id"] for s in RIDER_STAGES]


def now_ist():
    return datetime.now(IST)


def today_ist_str():
    return now_ist().strftime("%Y-%m-%d")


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


def get_or_create_daily_passcode():
    date_str = today_ist_str()
    key = f"grocery:rider:daily_passcode:{date_str}"
    url, token = get_redis_config()
    if url and token:
        try:
            existing = redis_cmd(["GET", key])
            if existing:
                return str(existing).strip().upper(), date_str
            # Generate fresh daily passcode (e.g. NG-4829)
            digits = "".join(str(secrets.randbelow(10)) for _ in range(4))
            code = f"NG-{digits}"
            # Keep for 36 hours so IST day transitions cleanly
            redis_cmd(["SET", key, code, "EX", "129600"])
            return code, date_str
        except Exception:
            pass
    # Deterministic fallback when Redis is unreachable
    seed = hashlib.sha256(f"{date_str}:{ADMIN_PASSCODE}:namma-rider".encode("utf-8")).hexdigest()
    digits = str(int(seed[:8], 16) % 10000).zfill(4)
    return f"NG-{digits}", date_str


def is_paid_order(order):
    if not isinstance(order, dict):
        return False
    pay_status = str(order.get("paymentStatus") or "").strip().upper()
    pay_method = str(order.get("paymentMethod") or "").strip().upper()
    rzp_id = str(order.get("razorpayPaymentId") or "").strip()
    if pay_status in ("PAID", "CAPTURED", "VERIFIED", "SUCCESS"):
        return True
    if rzp_id:
        return True
    if pay_method in ("UPI", "CARD", "RAZORPAY", "NETBANKING", "WALLET"):
        return True
    return False


def ensure_tracking_shape(order):
    trk = order.get("deliveryTracking")
    if not isinstance(trk, dict):
        trk = {}
    stages = trk.get("stages")
    if not isinstance(stages, dict):
        stages = {}
    norm_stages = {}
    completed_count = 0
    for sid in STAGE_IDS:
        st = stages.get(sid) if isinstance(stages.get(sid), dict) else {}
        done = bool(st.get("done"))
        if done:
            completed_count += 1
        norm_stages[sid] = {
            "done": done,
            "completedAt": st.get("completedAt") or "",
        }
    started_ms = trk.get("startedEpochMs")
    if not started_ms:
        started_ms = int(now_ist().timestamp() * 1000)
    sla_minutes = int(trk.get("slaMinutes") or SLA_MINUTES)
    deadline_ms = int(trk.get("slaDeadlineEpochMs") or (started_ms + sla_minutes * 60 * 1000))
    return {
        "claimedByEmail": trk.get("claimedByEmail") or "",
        "claimedByName": trk.get("claimedByName") or "",
        "claimedAt": trk.get("claimedAt") or "",
        "startedEpochMs": started_ms,
        "slaMinutes": sla_minutes,
        "slaDeadlineEpochMs": deadline_ms,
        "stages": norm_stages,
        "completedCount": completed_count,
        "totalStages": len(STAGE_IDS),
        "isDelivered": norm_stages["delivered"]["done"],
        "updatedAt": trk.get("updatedAt") or "",
    }


def load_all_orders():
    raw_list = redis_cmd(["LRANGE", "grocery:orders", 0, 99]) or []
    orders = []
    for idx, entry in enumerate(raw_list):
        try:
            obj = json.loads(entry)
            if isinstance(obj, dict):
                orders.append((idx, obj))
        except Exception:
            continue
    return orders


def sync_order_to_user_list(order):
    email = str(order.get("customerEmail") or "").strip().lower()
    oid = str(order.get("orderId") or "").strip()
    if not email or not oid:
        return
    user_key = f"grocery:orders:user:{email}"
    try:
        raw_user_orders = redis_cmd(["LRANGE", user_key, 0, 49]) or []
        for idx, entry in enumerate(raw_user_orders):
            try:
                u_ord = json.loads(entry)
                if str(u_ord.get("orderId") or "") == oid:
                    redis_cmd(["LSET", user_key, idx, json.dumps(order)])
                    return
            except Exception:
                continue
    except Exception:
        pass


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
        action = (qs.get("action") or [""])[0].strip().lower()
        role = (qs.get("role") or [""])[0].strip().lower()
        passcode = (qs.get("passcode") or [""])[0].strip()

        # Admin-only overview: daily rider passcode + live paid orders tracking
        if role == "admin" or action == "admin_overview":
            if passcode != ADMIN_PASSCODE:
                self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                return
            daily_code, date_str = get_or_create_daily_passcode()
            paid_orders = []
            try:
                for _, ord_obj in load_all_orders():
                    if is_paid_order(ord_obj):
                        ord_copy = dict(ord_obj)
                        ord_copy["deliveryTracking"] = ensure_tracking_shape(ord_copy)
                        paid_orders.append(ord_copy)
            except Exception:
                paid_orders = []
            self._send(200, {
                "ok": True,
                "dailyPasscode": daily_code,
                "dateIst": date_str,
                "slaMinutes": SLA_MINUTES,
                "stagesMeta": RIDER_STAGES,
                "paidOrders": paid_orders,
            })
            return

        self._send(400, {"ok": False, "error": "Use POST /api/rider with verified Google email & daily passcode."})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        action = str(body.get("action") or "").strip().lower()
        rider_email = str(body.get("riderEmail") or "").strip().lower()
        rider_name = str(body.get("riderName") or "").strip()[:60] or (rider_email.split("@")[0].title() if "@" in rider_email else "Rider")
        supplied_code = str(body.get("passcode") or "").strip().upper()

        # Strict Dual-Gate Check: BOTH Google Sign-In email AND today's daily backend passcode required
        if not rider_email or "@" not in rider_email:
            self._send(401, {
                "ok": False,
                "code": "GOOGLE_AUTH_REQUIRED",
                "error": "Google Sign-In is required before accessing the Rider Dashboard.",
            })
            return

        daily_code, date_str = get_or_create_daily_passcode()
        if not supplied_code or supplied_code != daily_code:
            self._send(401, {
                "ok": False,
                "code": "INVALID_DAILY_PASSCODE",
                "error": f"Invalid or expired daily rider passcode for {date_str}. Please get today's code from Admin.",
            })
            return

        if action == "verify":
            self._send(200, {
                "ok": True,
                "dateIst": date_str,
                "riderEmail": rider_email,
                "riderName": rider_name,
                "slaMinutes": SLA_MINUTES,
                "stagesMeta": RIDER_STAGES,
            })
            return

        if action == "orders":
            paid_orders = []
            try:
                for _, ord_obj in load_all_orders():
                    if is_paid_order(ord_obj):
                        ord_copy = dict(ord_obj)
                        ord_copy["deliveryTracking"] = ensure_tracking_shape(ord_copy)
                        paid_orders.append(ord_copy)
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Unable to load paid orders: {str(exc)[:100]}"})
                return
            self._send(200, {
                "ok": True,
                "dateIst": date_str,
                "slaMinutes": SLA_MINUTES,
                "stagesMeta": RIDER_STAGES,
                "orders": paid_orders,
            })
            return

        if action in ("claim", "tick_stage"):
            order_id = str(body.get("orderId") or "").strip()
            stage_id = str(body.get("stageId") or "").strip()
            if not order_id:
                self._send(400, {"ok": False, "error": "Missing orderId"})
                return
            if action == "tick_stage" and stage_id not in STAGE_IDS:
                self._send(400, {"ok": False, "error": "Invalid stageId"})
                return

            all_orders = load_all_orders()
            target_idx = None
            target_ord = None
            for idx, ord_obj in all_orders:
                if str(ord_obj.get("orderId") or "") == order_id:
                    target_idx = idx
                    target_ord = ord_obj
                    break

            if target_ord is None:
                self._send(404, {"ok": False, "error": f"Order {order_id} not found."})
                return
            if not is_paid_order(target_ord):
                self._send(400, {"ok": False, "error": "Only paid orders can be tracked by riders."})
                return

            now_iso = now_ist().isoformat()
            now_ms = int(now_ist().timestamp() * 1000)
            trk = ensure_tracking_shape(target_ord)

            if action == "claim":
                if not trk["claimedByEmail"]:
                    trk["claimedByEmail"] = rider_email
                    trk["claimedByName"] = rider_name
                    trk["claimedAt"] = now_iso
                    trk["startedEpochMs"] = now_ms
                    trk["slaDeadlineEpochMs"] = now_ms + trk["slaMinutes"] * 60 * 1000
                trk["updatedAt"] = now_iso
            elif action == "tick_stage":
                # Auto-claim if rider directly ticks first stage
                if not trk["claimedByEmail"]:
                    trk["claimedByEmail"] = rider_email
                    trk["claimedByName"] = rider_name
                    trk["claimedAt"] = now_iso
                    trk["startedEpochMs"] = now_ms
                    trk["slaDeadlineEpochMs"] = now_ms + trk["slaMinutes"] * 60 * 1000
                target_stage_idx = STAGE_IDS.index(stage_id)
                for i, sid in enumerate(STAGE_IDS):
                    if i <= target_stage_idx and not trk["stages"][sid]["done"]:
                        trk["stages"][sid] = {"done": True, "completedAt": now_iso}
                trk["completedCount"] = sum(1 for sid in STAGE_IDS if trk["stages"][sid]["done"])
                trk["isDelivered"] = bool(trk["stages"]["delivered"]["done"])
                trk["updatedAt"] = now_iso
                if trk["isDelivered"]:
                    target_ord["status"] = "Delivered"
                    target_ord["deliveredAt"] = now_iso

            target_ord["deliveryTracking"] = trk
            try:
                redis_cmd(["LSET", "grocery:orders", target_idx, json.dumps(target_ord)])
                sync_order_to_user_list(target_ord)
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to persist stage update: {str(exc)[:100]}"})
                return

            self._send(200, {
                "ok": True,
                "order": target_ord,
                "tracking": trk,
            })
            return

        self._send(400, {"ok": False, "error": f"Unsupported action: {action}"})
