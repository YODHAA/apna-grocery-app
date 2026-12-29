"""
Vercel Python Serverless Function — Admin Per-User Telemetry, Pending/Done Txns & Business Stats API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).

- POST /api/user_activity
    Records live per-unique-user cart value (pending vs checkout vs completed), units,
    and IST timestamps in `grocery:user_carts`.
- GET /api/user_activity?passcode=ADMIN5050
    Returns joined per-unique-user ledger (login timestamps, login count, pending cart value,
    completed txns count & value, lifetime value) + full multi-parameter stats metrics
    + recent login audit log for the Admin Console.
"""

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
import json
import os
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")


def now_ist():
    return datetime.now(IST)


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


def parse_iso_safe(ts):
    if not ts:
        return None
    try:
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except Exception:
        return None


def build_admin_telemetry():
    url, token = get_redis_config()
    storage = "upstash-redis" if (url and token) else "local-fallback"

    users_raw = []
    carts_raw = []
    orders_raw = []
    ratings_raw = []
    logins_raw = []

    if url and token:
        try:
            users_raw = redis_cmd(["HVALS", "grocery:users"]) or []
            carts_raw = redis_cmd(["HVALS", "grocery:user_carts"]) or []
            orders_raw = redis_cmd(["LRANGE", "grocery:orders", 0, 199]) or []
            ratings_raw = redis_cmd(["LRANGE", "grocery:ratings", 0, 199]) or []
            logins_raw = redis_cmd(["LRANGE", "grocery:login_events", 0, 49]) or []
        except Exception:
            storage = "local-fallback"

    ledger = {}

    def ensure_entry(key, defaults=None):
        k = str(key or "").strip().lower()
        if not k:
            return None
        if k not in ledger:
            d = defaults or {}
            ledger[k] = {
                "userKey": k,
                "name": d.get("name") or "Guest Shopper",
                "email": d.get("email") or (k if "@" in k else ""),
                "mobile": d.get("mobile") or "",
                "provider": d.get("provider") or ("email" if "@" in k else "guest"),
                "registered": bool(d.get("registered", False)),
                "loginCount": int(d.get("loginCount") or 0),
                "firstEntryAt": d.get("firstEntryAt") or d.get("createdAt") or "",
                "lastLoginAt": d.get("lastLoginAt") or "",
                "lastActiveAt": d.get("lastActiveAt") or d.get("lastLoginAt") or d.get("createdAt") or "",
                "cartStatus": "idle",
                "pendingCartUnits": 0,
                "pendingCartValue": 0,
                "pendingItemTotal": 0,
                "completedTxnsCount": 0,
                "completedTxnsValue": 0,
                "totalSavingsDelivered": 0,
                "totalTimeSpentSec": 0,
                "lastSessionSec": 0,
                "city": d.get("city") or "Bengaluru",
            }
        return ledger[k]

    # 1. Registered Users
    for raw in users_raw:
        try:
            u = json.loads(raw)
        except Exception:
            continue
        email = (u.get("email") or "").strip().lower()
        if not email:
            continue
        row = ensure_entry(email, {
            "name": u.get("name") or email.split("@")[0],
            "email": email,
            "mobile": u.get("mobile") or "",
            "provider": u.get("provider") or "email",
            "registered": True,
            "loginCount": int(u.get("loginCount") or 1),
            "firstEntryAt": u.get("firstEntryAt") or u.get("createdAt") or "",
            "lastLoginAt": u.get("lastLoginAt") or u.get("createdAt") or "",
            "lastActiveAt": u.get("lastLoginAt") or u.get("createdAt") or "",
        })
        row["registered"] = True

    # 2. Live Pending Cart Snapshots
    for raw in carts_raw:
        try:
            c = json.loads(raw)
        except Exception:
            continue
        key = (c.get("email") or c.get("userKey") or "").strip().lower()
        if not key:
            continue
        row = ensure_entry(key, {
            "name": c.get("name") or "Guest Shopper",
            "email": (c.get("email") or "").strip().lower(),
            "mobile": c.get("mobile") or "",
            "provider": c.get("provider") or ("email" if "@" in key else "guest"),
            "firstEntryAt": c.get("firstEntryAt") or c.get("lastActiveAt") or "",
            "lastActiveAt": c.get("lastActiveAt") or "",
            "city": c.get("city") or "Bengaluru",
        })
        if c.get("name") and row["name"] == "Guest Shopper":
            row["name"] = c["name"]
        if c.get("firstEntryAt") and (not row["firstEntryAt"] or c["firstEntryAt"] < row["firstEntryAt"]):
            row["firstEntryAt"] = c["firstEntryAt"]
        if c.get("lastActiveAt") and c["lastActiveAt"] > (row["lastActiveAt"] or ""):
            row["lastActiveAt"] = c["lastActiveAt"]
        row["pendingCartUnits"] = int(c.get("pendingCartUnits") or 0)
        row["pendingCartValue"] = int(round(float(c.get("pendingCartValue") or 0)))
        row["pendingItemTotal"] = int(round(float(c.get("pendingItemTotal") or 0)))
        row["totalTimeSpentSec"] = max(row["totalTimeSpentSec"], int(c.get("totalTimeSpentSec") or 0))
        row["lastSessionSec"] = int(c.get("lastSessionSec") or 0)
        row["cartStatus"] = str(c.get("status") or ("pending_cart" if row["pendingCartValue"] > 0 else "idle"))
        if c.get("city"):
            row["city"] = c["city"]

    # 3. Completed Orders
    payment_mix = {}
    tier_mix = {"Under ₹99": 0, "₹99–₹198": 0, "₹199–₹398": 0, "₹399+": 0}
    total_completed_gmv = 0
    total_savings = 0
    completed_txns_total = 0

    for raw in orders_raw:
        try:
            o = json.loads(raw)
        except Exception:
            continue
        completed_txns_total += 1
        bd = o.get("breakdown") or {}
        gt = int(round(float(bd.get("grandTotal") or 0)))
        it = int(round(float(bd.get("itemTotal") or 0)))
        sv = int(round(float(bd.get("totalSavings") or 0)))
        total_completed_gmv += gt
        total_savings += sv

        pm = str(o.get("paymentMethod") or "UPI")
        pm_bucket = "UPI (Razorpay)" if "UPI" in pm else ("RuPay / Card" if "Card" in pm or "RuPay" in pm else "Cash on Delivery")
        payment_mix[pm_bucket] = payment_mix.get(pm_bucket, 0) + 1

        if it < 99:
            tier_mix["Under ₹99"] += 1
        elif it < 199:
            tier_mix["₹99–₹198"] += 1
        elif it < 399:
            tier_mix["₹199–₹398"] += 1
        else:
            tier_mix["₹399+"] += 1

        email = (o.get("customerEmail") or "").strip().lower()
        key = email or f"guest_order_{o.get('orderId', completed_txns_total)}"
        row = ensure_entry(key, {
            "name": o.get("customerName") or "Guest Shopper",
            "email": email,
            "provider": "email" if email else "guest",
            "firstEntryAt": o.get("placedAt") or "",
            "lastActiveAt": o.get("placedAt") or "",
            "city": o.get("city") or "Bengaluru",
        })
        row["completedTxnsCount"] += 1
        row["completedTxnsValue"] += gt
        row["totalSavingsDelivered"] += sv
        if row["pendingCartValue"] == 0:
            row["cartStatus"] = "completed"

    # 4. Ratings Summary
    stars_list = []
    for raw in ratings_raw:
        try:
            r = json.loads(raw)
            s = int(r.get("stars") or 0)
            if 1 <= s <= 5:
                stars_list.append(s)
        except Exception:
            continue
    avg_rating = round(sum(stars_list) / len(stars_list), 2) if stars_list else None
    positive_rating_pct = round(sum(1 for s in stars_list if s >= 4) / len(stars_list) * 100, 1) if stars_list else 100.0

    # 5. Deduplicated Per-Unique-User Login Trails (1 row per unique user: login count + latest login + time spent!)
    login_trails_map = {}
    for raw in logins_raw:
        try:
            ev = json.loads(raw)
        except Exception:
            continue
        em = (ev.get("email") or "").strip().lower()
        if not em:
            continue
        ts_ev = ev.get("timestamp") or ""
        if em not in login_trails_map:
            login_trails_map[em] = {
                "email": em,
                "name": ev.get("name") or em.split("@")[0],
                "provider": ev.get("provider") or "email",
                "eventCount": 1,
                "latestLoginAt": ts_ev,
                "firstLoginAt": ts_ev,
            }
        else:
            t = login_trails_map[em]
            t["eventCount"] += 1
            if ts_ev and ts_ev > (t["latestLoginAt"] or ""):
                t["latestLoginAt"] = ts_ev
                if ev.get("provider"):
                    t["provider"] = ev["provider"]
            if ts_ev and (not t["firstLoginAt"] or ts_ev < t["firstLoginAt"]):
                t["firstLoginAt"] = ts_ev

    # 6. Compute Executive Multi-Parameter Stats + Unique Login Trails
    user_list = list(ledger.values())
    for u in user_list:
        u["totalCombinedValue"] = u["completedTxnsValue"] + u["pendingCartValue"]
        lt = login_trails_map.get(u.get("email") or "")
        if lt:
            u["loginCount"] = max(int(u.get("loginCount") or 0), lt["eventCount"])
            if lt["latestLoginAt"] and lt["latestLoginAt"] > (u.get("lastLoginAt") or ""):
                u["lastLoginAt"] = lt["latestLoginAt"]
            if lt["firstLoginAt"] and (not u.get("firstEntryAt") or lt["firstLoginAt"] < u["firstEntryAt"]):
                u["firstEntryAt"] = lt["firstLoginAt"]
    user_list.sort(key=lambda x: (x.get("lastActiveAt") or "", x.get("totalCombinedValue") or 0), reverse=True)

    unique_login_trails = []
    total_time_all_sec = 0
    for u in user_list:
        if not u["registered"] and (u.get("loginCount") or 0) == 0:
            continue
        l_cnt = max(1, int(u.get("loginCount") or 1))
        t_sec = int(u.get("totalTimeSpentSec") or 0)
        total_time_all_sec += t_sec
        unique_login_trails.append({
            "name": u["name"],
            "email": u["email"] or u["userKey"],
            "provider": u["provider"],
            "loginCount": l_cnt,
            "firstLoginAt": u.get("firstEntryAt") or "",
            "latestLoginAt": u.get("lastLoginAt") or u.get("lastActiveAt") or "",
            "totalTimeSpentSec": t_sec,
            "lastSessionSec": int(u.get("lastSessionSec") or 0),
            "avgTimePerLoginSec": int(round(t_sec / l_cnt)),
        })
    unique_login_trails.sort(key=lambda x: (x.get("latestLoginAt") or "", x.get("loginCount") or 0), reverse=True)

    cutoff_24h = now_ist() - timedelta(hours=24)
    new_users_24h = 0
    provider_mix = {}
    pending_carts_count = 0
    total_pending_value = 0
    registered_count = 0
    total_logins = 0

    for u in user_list:
        if u["registered"]:
            registered_count += 1
        total_logins += int(u.get("loginCount") or 0)
        prov = str(u.get("provider") or "guest").title()
        provider_mix[prov] = provider_mix.get(prov, 0) + 1
        if u["pendingCartValue"] > 0:
            pending_carts_count += 1
            total_pending_value += u["pendingCartValue"]
        dt = parse_iso_safe(u.get("firstEntryAt"))
        if dt and dt >= cutoff_24h:
            new_users_24h += 1

    funnel_denom = completed_txns_total + pending_carts_count
    conv_pct = round((completed_txns_total / funnel_denom) * 100, 1) if funnel_denom > 0 else 0.0
    aov = round(total_completed_gmv / completed_txns_total) if completed_txns_total > 0 else 0
    avg_time_per_user = int(round(total_time_all_sec / len(unique_login_trails))) if unique_login_trails else 0
    avg_time_per_login = int(round(total_time_all_sec / max(1, total_logins))) if total_logins else 0

    return {
        "ok": True,
        "storage": storage,
        "generatedAt": now_ist().isoformat(),
        "metrics": {
            "uniqueUsersTotal": len(user_list),
            "registeredUsersCount": registered_count,
            "guestSessionsCount": len(user_list) - registered_count,
            "newUsersLast24h": new_users_24h,
            "totalLogins": total_logins,
            "totalTimeSpentSecAllUsers": total_time_all_sec,
            "avgTimeSpentPerUserSec": avg_time_per_user,
            "avgTimePerLoginSec": avg_time_per_login,
            "pendingCartsCount": pending_carts_count,
            "totalPendingCartValueINR": total_pending_value,
            "completedTxnsCount": completed_txns_total,
            "totalCompletedGmvINR": total_completed_gmv,
            "avgOrderValueINR": aov,
            "cartToOrderConversionPct": conv_pct,
            "totalCustomerSavingsINR": total_savings,
            "totalRatings": len(stars_list),
            "avgRating": avg_rating,
            "positiveRatingPct": positive_rating_pct,
        },
        "breakdowns": {
            "providerMix": provider_mix,
            "paymentMix": payment_mix,
            "smartFeeTierMix": tier_mix,
        },
        "userLedger": user_list[:150],
        "uniqueLoginTrails": unique_login_trails[:150],
    }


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
        passcode = (qs.get("passcode") or [""])[0].strip()
        email = (qs.get("email") or [""])[0].strip().lower()

        # 1. User-isolated private cart/state restore (returns ONLY that user's own saved state)
        if email and "@" in email and not passcode:
            url, token = get_redis_config()
            if not url or not token:
                self._send(200, {"ok": True, "isolated": True, "cart": {}, "savedAddress": None, "paymentMethod": "UPI"})
                return
            try:
                raw_u = redis_cmd(["HGET", "grocery:user_carts", email])
                if raw_u:
                    rec = json.loads(raw_u)
                    self._send(200, {
                        "ok": True,
                        "isolated": True,
                        "storage": "upstash-redis",
                        "cart": rec.get("cart") if isinstance(rec.get("cart"), dict) else {},
                        "savedAddress": rec.get("savedAddress") or None,
                        "paymentMethod": rec.get("paymentMethod") or "UPI",
                    })
                    return
            except Exception:
                pass
            self._send(200, {"ok": True, "isolated": True, "storage": "upstash-redis", "cart": {}, "savedAddress": None, "paymentMethod": "UPI"})
            return

        # 2. Admin-only global telemetry & multi-parameter stats
        if passcode != ADMIN_PASSCODE:
            self._send(401, {"ok": False, "error": "Unauthorized admin telemetry request"})
            return
        self._send(200, build_admin_telemetry())

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        email = str(body.get("email") or "").strip().lower()[:100]
        session_id = str(body.get("sessionId") or "").strip()[:48]
        user_key = email if (email and "@" in email) else (f"guest_{session_id}" if session_id else "")
        if not user_key:
            self._send(400, {"ok": False, "error": "Missing email or sessionId"})
            return

        ts = now_ist().isoformat()
        url, token = get_redis_config()
        first_entry = ts
        prev_total_sec = 0
        prev_last_session_sec = 0
        prev_cart = {}
        prev_addr = None
        prev_pm = "UPI"
        if url and token:
            try:
                existing_raw = redis_cmd(["HGET", "grocery:user_carts", user_key])
                if existing_raw:
                    existing = json.loads(existing_raw)
                    if existing.get("firstEntryAt"):
                        first_entry = existing["firstEntryAt"]
                    prev_total_sec = int(existing.get("totalTimeSpentSec") or 0)
                    prev_last_session_sec = int(existing.get("lastSessionSec") or 0)
                    if isinstance(existing.get("cart"), dict):
                        prev_cart = existing["cart"]
                    prev_addr = existing.get("savedAddress")
                    prev_pm = existing.get("paymentMethod") or "UPI"
            except Exception:
                pass

        delta_sec = max(0, min(3600, int(body.get("sessionDeltaSec") or 0)))
        cur_session_sec = max(0, min(86400, int(body.get("currentSessionSec") or 0)))
        new_total_sec = prev_total_sec + delta_sec
        new_last_session_sec = cur_session_sec if cur_session_sec > 0 else prev_last_session_sec

        raw_cart = body.get("cart")
        clean_cart = prev_cart
        if isinstance(raw_cart, dict):
            clean_cart = {}
            for k, v in list(raw_cart.items())[:100]:
                try:
                    q = int(v)
                    if q > 0:
                        clean_cart[str(k)[:40]] = min(99, q)
                except Exception:
                    continue

        record = {
            "userKey": user_key,
            "email": email,
            "name": str(body.get("name") or ("Guest Shopper" if not email else email.split("@")[0]))[:60],
            "mobile": str(body.get("mobile") or "")[:18],
            "provider": str(body.get("provider") or ("email" if email else "guest"))[:20],
            "city": str(body.get("city") or "Bengaluru")[:40],
            "status": str(body.get("status") or "pending_cart")[:24],
            "pendingCartUnits": int(body.get("pendingCartUnits") or 0),
            "pendingItemTotal": int(round(float(body.get("pendingItemTotal") or 0))),
            "pendingCartValue": int(round(float(body.get("pendingCartValue") or 0))),
            "totalTimeSpentSec": new_total_sec,
            "lastSessionSec": new_last_session_sec,
            "cart": clean_cart,
            "savedAddress": body.get("savedAddress") if isinstance(body.get("savedAddress"), dict) else prev_addr,
            "paymentMethod": str(body.get("paymentMethod") or prev_pm)[:16],
            "firstEntryAt": first_entry,
            "lastActiveAt": ts,
        }

        storage = "local-fallback"
        if url and token:
            try:
                redis_cmd(["HSET", "grocery:user_carts", user_key, json.dumps(record, ensure_ascii=False)])
                storage = "upstash-redis"
            except Exception:
                pass

        self._send(200, {"ok": True, "storage": storage, "userKey": user_key, "lastActiveAt": ts})
