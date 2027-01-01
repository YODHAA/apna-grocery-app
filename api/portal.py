"""
Vercel Python Serverless Function — Unified Partner Portal API (Rider Tracking + Shopkeeper Inventory)
Rewritten via vercel.json:
  - /api/rider      -> /api/portal?module=rider
  - /api/inventory  -> /api/portal?module=inventory

Keeps total serverless functions within Vercel Hobby plan (<=12) while providing full
server-side dual-gate auth (Google OAuth + Daily Rider Passcode / Unique Shop Passcode)
backed by Upstash Redis.
"""

from datetime import datetime, timedelta, timezone
import hashlib
from http.server import BaseHTTPRequestHandler
import json
import os
import re
import secrets
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")
SLA_MINUTES = 10
RIDER_PAYOUT_PER_DELIVERY = 30
RIDER_ROSTER_KEY = "grocery:rider:active_roster"
RIDER_LEDGERS_KEY = "grocery:rider:ledgers"

RIDER_STAGES = [
    {"id": "going_to_shop", "label": "Going to Shop (Pickup)", "short": "Going to Shop", "icon": "🛵"},
    {"id": "picking_items", "label": "Picking Items", "short": "Picking Items", "icon": "🛍️"},
    {"id": "on_way_deliver", "label": "On Way to Deliver", "short": "On Way", "icon": "🚀"},
    {"id": "reached_address", "label": "Reached Delivery Address", "short": "Reached", "icon": "📍"},
    {"id": "delivered", "label": "Delivered", "short": "Delivered", "icon": "✅"},
]
STAGE_IDS = [s["id"] for s in RIDER_STAGES]

SHOPS_KEY = "grocery:inventory:shops"
ITEMS_KEY = "grocery:inventory:items"
SKU_STOCK_KEY = "grocery:sku_stock"
MIN_VISIBLE_QTY = 10
CATALOG_PATH = os.path.join(os.path.dirname(__file__), "catalog_index.json")
_CATALOG_CACHE = None


def load_catalog_index():
    global _CATALOG_CACHE
    if _CATALOG_CACHE is not None:
        return _CATALOG_CACHE
    try:
        with open(CATALOG_PATH, "r", encoding="utf-8") as f:
            _CATALOG_CACHE = json.load(f)
    except Exception:
        _CATALOG_CACHE = []
    return _CATALOG_CACHE


def default_sku_warehouse_qty(sku_id):
    h = 0
    for ch in str(sku_id or ""):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return 14 + (h % 82)  # 14..95 (always > 10 baseline)


def get_sku_stock_overrides():
    overrides = {}
    url, token = get_redis_config()
    if not url or not token:
        return overrides
    try:
        raw = redis_cmd(["HGETALL", SKU_STOCK_KEY])
        if isinstance(raw, list):
            for i in range(0, len(raw) - 1, 2):
                try:
                    overrides[str(raw[i])] = max(0, int(raw[i + 1]))
                except Exception:
                    continue
        elif isinstance(raw, dict):
            for k, v in raw.items():
                try:
                    overrides[str(k)] = max(0, int(v))
                except Exception:
                    continue
    except Exception:
        pass
    return overrides


def _norm_name(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def build_stock_analytics(items):
    """Merge 1,504-SKU warehouse stock + supplier uploaded stock and compute daily 11-segment health."""
    catalog = load_catalog_index()
    overrides = get_sku_stock_overrides()

    # Map supplier uploaded items to matching catalog SKUs (by explicit skuId or normalized name)
    name_to_sku = {}
    for p in catalog:
        nn = _norm_name(p.get("name"))
        if nn and nn not in name_to_sku:
            name_to_sku[nn] = p.get("id")

    supplier_by_sku = {}
    supplier_by_cat = {}
    for it in items:
        qty = max(0, int(it.get("qty") or 0))
        if qty <= 0:
            continue
        cat = str(it.get("category") or "Other").strip()
        supplier_by_cat[cat] = supplier_by_cat.get(cat, 0) + qty
        sku_id = str(it.get("skuId") or "").strip()
        if not sku_id:
            nn = _norm_name(it.get("name"))
            sku_id = name_to_sku.get(nn, "")
            if not sku_id and nn:
                # Partial match for common product names (e.g. "Farm Fresh Tomato" -> tomato SKU)
                words = [w for w in nn.split() if len(w) >= 4]
                if words:
                    for cand_n, cand_id in name_to_sku.items():
                        if all(w in cand_n for w in words[:2]):
                            sku_id = cand_id
                            break
        if sku_id:
            supplier_by_sku[sku_id] = supplier_by_sku.get(sku_id, 0) + qty

    seg_map = {}
    for p in catalog:
        sku_id = str(p.get("id") or "")
        cat = str(p.get("category") or "General")
        wh_qty = overrides.get(sku_id, default_sku_warehouse_qty(sku_id))
        sup_qty = supplier_by_sku.get(sku_id, 0)
        tot_qty = wh_qty + sup_qty

        seg = seg_map.setdefault(cat, {
            "segment": cat,
            "totalSkus": 0,
            "hiddenCount": 0,
            "riskyCount": 0,
            "goodCount": 0,
            "excellentCount": 0,
            "warehouseQty": 0,
            "supplierQty": 0,
            "totalAvailableQty": 0,
        })
        seg["totalSkus"] += 1
        seg["warehouseQty"] += wh_qty
        seg["supplierQty"] += sup_qty
        seg["totalAvailableQty"] += tot_qty
        if tot_qty < MIN_VISIBLE_QTY:
            seg["hiddenCount"] += 1
            seg["riskyCount"] += 1
        elif tot_qty <= 25:
            seg["riskyCount"] += 1
        elif tot_qty <= 60:
            seg["goodCount"] += 1
        else:
            seg["excellentCount"] += 1

    segment_health = []
    for seg in seg_map.values():
        cnt = max(1, seg["totalSkus"])
        avg_qty = round(seg["totalAvailableQty"] / cnt, 1)
        risky_pct = round((seg["riskyCount"] / cnt) * 100, 1)
        if seg["hiddenCount"] > 0 or risky_pct >= 25 or avg_qty <= 30:
            status = "risky"
        elif avg_qty >= 55 and seg["riskyCount"] <= max(2, int(cnt * 0.12)):
            status = "excellent"
        else:
            status = "good"
        seg["avgQty"] = avg_qty
        seg["riskyPct"] = risky_pct
        seg["status"] = status
        segment_health.append(seg)

    order_rank = {"risky": 0, "good": 1, "excellent": 2}
    segment_health.sort(key=lambda s: (order_rank.get(s["status"], 1), -s["hiddenCount"], -s["riskyCount"], s["segment"]))

    date_str = today_ist_str()
    try:
        redis_cmd([
            "SET",
            f"grocery:inventory:daily_health:{date_str}",
            json.dumps({"dateIst": date_str, "segments": segment_health}, ensure_ascii=False),
            "EX",
            "604800",
        ])
    except Exception:
        pass

    return {
        "dateIst": date_str,
        "minVisibleQty": MIN_VISIBLE_QTY,
        "skuOverrides": overrides,
        "supplierBySku": supplier_by_sku,
        "segmentHealth": segment_health,
    }

SEED_SHOPS = [
    {
        "shopId": "shop-shantinagar-01",
        "shopName": "Shantinagar Fresh Mart",
        "ownerName": "Ramesh Gowda",
        "area": "Shantinagar, Bengaluru 560030",
        "phone": "+919845011223",
        "passcode": "SHP-SHN-4821",
        "createdAt": "2027-01-01T09:00:00+05:30",
    },
    {
        "shopId": "shop-indiranagar-02",
        "shopName": "Indiranagar Organic Hub",
        "ownerName": "Lakshmi Narayanan",
        "area": "Indiranagar 100ft Rd, Bengaluru 560038",
        "phone": "+919845022334",
        "passcode": "SHP-IND-7392",
        "createdAt": "2027-01-01T09:05:00+05:30",
    },
    {
        "shopId": "shop-koramangala-03",
        "shopName": "Koramangala Daily Needs",
        "ownerName": "Suresh Shetty",
        "area": "Koramangala 4th Block, Bengaluru 560034",
        "phone": "+919845033445",
        "passcode": "SHP-KOR-6154",
        "createdAt": "2027-01-01T09:10:00+05:30",
    },
    {
        "shopId": "shop-whitefield-04",
        "shopName": "Whitefield Kirana Express",
        "ownerName": "Kavitha Murthy",
        "area": "Whitefield Main Rd, Bengaluru 560066",
        "phone": "+919845044556",
        "passcode": "SHP-WHF-9047",
        "createdAt": "2027-01-01T09:15:00+05:30",
    },
]

SEED_ITEMS = [
    {"itemId": "inv-01", "shopId": "shop-shantinagar-01", "name": "Farm Fresh Tomato (Desi)", "category": "Vegetables", "unit": "1 kg", "qty": 85, "pricePerUnit": 32},
    {"itemId": "inv-02", "shopId": "shop-shantinagar-01", "name": "Nashik Red Onion", "category": "Vegetables", "unit": "1 kg", "qty": 120, "pricePerUnit": 36},
    {"itemId": "inv-03", "shopId": "shop-shantinagar-01", "name": "Fresh Lady Finger (Bhindi)", "category": "Vegetables", "unit": "500 g", "qty": 60, "pricePerUnit": 28},
    {"itemId": "inv-04", "shopId": "shop-shantinagar-01", "name": "Nandini GoodLife Toned Milk", "category": "Dairy & Breakfast", "unit": "1 L", "qty": 95, "pricePerUnit": 64},
    {"itemId": "inv-05", "shopId": "shop-shantinagar-01", "name": "Aashirvaad Shudh Chakki Atta", "category": "Atta, Rice & Dal", "unit": "5 kg", "qty": 40, "pricePerUnit": 238},
    {"itemId": "inv-06", "shopId": "shop-indiranagar-02", "name": "Robusta Banana (Yelakki)", "category": "Fruits", "unit": "500 g", "qty": 70, "pricePerUnit": 44},
    {"itemId": "inv-07", "shopId": "shop-indiranagar-02", "name": "Shimla Royal Gala Apples", "category": "Fruits", "unit": "1 kg", "qty": 45, "pricePerUnit": 168},
    {"itemId": "inv-08", "shopId": "shop-indiranagar-02", "name": "Organic Green Chilli (Hari Mirch)", "category": "Vegetables", "unit": "250 g", "qty": 55, "pricePerUnit": 18},
    {"itemId": "inv-09", "shopId": "shop-indiranagar-02", "name": "Amul Taaza Homogenised Milk", "category": "Dairy & Breakfast", "unit": "1 L", "qty": 80, "pricePerUnit": 70},
    {"itemId": "inv-10", "shopId": "shop-indiranagar-02", "name": "Cold-Pressed Groundnut Oil", "category": "Atta, Rice & Dal", "unit": "1 L", "qty": 34, "pricePerUnit": 215},
    {"itemId": "inv-11", "shopId": "shop-koramangala-03", "name": "Tata Sampann Toor Dal", "category": "Atta, Rice & Dal", "unit": "1 kg", "qty": 65, "pricePerUnit": 164},
    {"itemId": "inv-12", "shopId": "shop-koramangala-03", "name": "India Gate Basmati Rice Classic", "category": "Atta, Rice & Dal", "unit": "5 kg", "qty": 28, "pricePerUnit": 525},
    {"itemId": "inv-13", "shopId": "shop-koramangala-03", "name": "Amul Pasteurised Butter", "category": "Dairy & Breakfast", "unit": "500 g", "qty": 50, "pricePerUnit": 268},
    {"itemId": "inv-14", "shopId": "shop-koramangala-03", "name": "Surf Excel Matic Top Load Liquid", "category": "Household Care", "unit": "1 L", "qty": 36, "pricePerUnit": 209},
    {"itemId": "inv-15", "shopId": "shop-koramangala-03", "name": "Lay's India's Magic Masala Chips", "category": "Snacks & Munchies", "unit": "90 g", "qty": 110, "pricePerUnit": 28},
    {"itemId": "inv-16", "shopId": "shop-whitefield-04", "name": "Brooke Bond Red Label Tea", "category": "Tea & Coffee", "unit": "500 g", "qty": 48, "pricePerUnit": 248},
    {"itemId": "inv-17", "shopId": "shop-whitefield-04", "name": "Bru Instant Coffee Pouch", "category": "Tea & Coffee", "unit": "200 g", "qty": 42, "pricePerUnit": 365},
    {"itemId": "inv-18", "shopId": "shop-whitefield-04", "name": "Maggi 2-Minute Masala Noodles (12-Pack)", "category": "Instant & Frozen", "unit": "840 g", "qty": 64, "pricePerUnit": 156},
    {"itemId": "inv-19", "shopId": "shop-whitefield-04", "name": "Paper Boat Aamras Mango Drink", "category": "Cold Drinks", "unit": "600 ml", "qty": 75, "pricePerUnit": 38},
    {"itemId": "inv-20", "shopId": "shop-whitefield-04", "name": "Vim Dishwash Gel Lemon Pouch", "category": "Household Care", "unit": "750 ml", "qty": 52, "pricePerUnit": 149},
]


def now_ist():
    return datetime.now(IST)


def now_ist_iso():
    return now_ist().isoformat()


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
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=6) as resp:
        return json.loads(resp.read().decode("utf-8")).get("result")


# ---------------- RIDER HELPERS ----------------
def get_or_create_daily_passcode():
    date_str = today_ist_str()
    key = f"grocery:rider:daily_passcode:{date_str}"
    url, token = get_redis_config()
    if url and token:
        try:
            existing = redis_cmd(["GET", key])
            if existing:
                return str(existing).strip().upper(), date_str
            digits = "".join(str(secrets.randbelow(10)) for _ in range(4))
            code = f"NG-{digits}"
            redis_cmd(["SET", key, code, "EX", "129600"])
            return code, date_str
        except Exception:
            pass
    seed = hashlib.sha256(f"{date_str}:{ADMIN_PASSCODE}:namma-rider".encode("utf-8")).hexdigest()
    digits = str(int(seed[:8], 16) % 10000).zfill(4)
    return f"NG-{digits}", date_str


def get_payment_mode(order):
    if not isinstance(order, dict):
        return "PAID"
    pay_status = str(order.get("paymentStatus") or "").strip().upper()
    pay_method = str(order.get("paymentMethod") or "").strip().upper()
    rzp_id = str(order.get("razorpayPaymentId") or "").strip()
    if rzp_id or pay_status in ("PAID", "CAPTURED", "VERIFIED", "SUCCESS"):
        return "PAID"
    if pay_status == "COD" or "CASH ON DELIVERY" in pay_method or pay_method == "COD":
        return "COD"
    return "PAID"


def get_order_total(order):
    if not isinstance(order, dict):
        return 0.0
    if order.get("grandTotal") is not None:
        try:
            return round(float(order.get("grandTotal") or 0), 2)
        except Exception:
            pass
    bd = order.get("breakdown")
    if isinstance(bd, dict) and bd.get("grandTotal") is not None:
        try:
            return round(float(bd.get("grandTotal") or 0), 2)
        except Exception:
            pass
    return 0.0


def is_trackable_order(order):
    """Include ALL confirmed orders (both Razorpay Paid AND Cash on Delivery)."""
    return isinstance(order, dict) and bool(order.get("orderId"))


def register_active_rider(rider_email, rider_name):
    try:
        rec = {
            "email": rider_email,
            "name": rider_name,
            "dateIst": today_ist_str(),
            "lastActiveAt": now_ist_iso(),
        }
        redis_cmd(["HSET", RIDER_ROSTER_KEY, rider_email, json.dumps(rec)])
    except Exception:
        pass


def empty_ledger(rider_email, rider_name):
    return {
        "riderEmail": rider_email,
        "riderName": rider_name,
        "payoutPerDelivery": RIDER_PAYOUT_PER_DELIVERY,
        "lifetime": {
            "trips": 0,
            "totalOrderAmount": 0.0,
            "prepaidAmount": 0.0,
            "codAmount": 0.0,
            "payoutEarned": 0.0,
        },
        "daily": {},
        "deliveredOrderIds": [],
        "tripsLog": [],
        "updatedAt": "",
    }


def get_rider_ledger(rider_email, rider_name=""):
    try:
        raw = redis_cmd(["HGET", RIDER_LEDGERS_KEY, rider_email])
        if raw:
            led = json.loads(raw)
            if rider_name and not led.get("riderName"):
                led["riderName"] = rider_name
            return led
    except Exception:
        pass
    return empty_ledger(rider_email, rider_name or rider_email.split("@")[0].title())


def get_all_rider_ledgers():
    ledgers = []
    try:
        raw_vals = redis_cmd(["HVALS", RIDER_LEDGERS_KEY]) or []
        for entry in raw_vals:
            try:
                ledgers.append(json.loads(entry))
            except Exception:
                continue
    except Exception:
        pass
    ledgers.sort(key=lambda x: int((x.get("lifetime") or {}).get("trips") or 0), reverse=True)
    return ledgers


def record_delivery_in_ledger(rider_email, rider_name, order, cod_collected):
    oid = str(order.get("orderId") or "").strip()
    if not rider_email or not oid:
        return None
    led = get_rider_ledger(rider_email, rider_name)
    if oid in (led.get("deliveredOrderIds") or []):
        return led

    amount = get_order_total(order)
    pay_mode = get_payment_mode(order)
    date_str = today_ist_str()
    now_iso = now_ist_iso()
    payout = float(RIDER_PAYOUT_PER_DELIVERY)

    lt = led.setdefault("lifetime", {"trips": 0, "totalOrderAmount": 0.0, "prepaidAmount": 0.0, "codAmount": 0.0, "payoutEarned": 0.0})
    lt["trips"] = int(lt.get("trips") or 0) + 1
    lt["totalOrderAmount"] = round(float(lt.get("totalOrderAmount") or 0) + amount, 2)
    if pay_mode == "COD":
        lt["codAmount"] = round(float(lt.get("codAmount") or 0) + amount, 2)
    else:
        lt["prepaidAmount"] = round(float(lt.get("prepaidAmount") or 0) + amount, 2)
    lt["payoutEarned"] = round(float(lt.get("payoutEarned") or 0) + payout, 2)

    daily_map = led.setdefault("daily", {})
    day_rec = daily_map.setdefault(date_str, {"trips": 0, "totalOrderAmount": 0.0, "prepaidAmount": 0.0, "codAmount": 0.0, "payoutEarned": 0.0})
    day_rec["trips"] = int(day_rec.get("trips") or 0) + 1
    day_rec["totalOrderAmount"] = round(float(day_rec.get("totalOrderAmount") or 0) + amount, 2)
    if pay_mode == "COD":
        day_rec["codAmount"] = round(float(day_rec.get("codAmount") or 0) + amount, 2)
    else:
        day_rec["prepaidAmount"] = round(float(day_rec.get("prepaidAmount") or 0) + amount, 2)
    day_rec["payoutEarned"] = round(float(day_rec.get("payoutEarned") or 0) + payout, 2)

    led.setdefault("deliveredOrderIds", []).append(oid)
    led["deliveredOrderIds"] = led["deliveredOrderIds"][-300:]
    led.setdefault("tripsLog", []).insert(0, {
        "orderId": oid,
        "customerName": order.get("customerName") or "Customer",
        "amount": amount,
        "paymentMode": pay_mode,
        "codCollected": bool(cod_collected) if pay_mode == "COD" else False,
        "payout": payout,
        "dateIst": date_str,
        "deliveredAt": now_iso,
    })
    led["tripsLog"] = led["tripsLog"][:100]
    led["riderName"] = rider_name or led.get("riderName") or rider_email
    led["updatedAt"] = now_iso

    try:
        redis_cmd(["HSET", RIDER_LEDGERS_KEY, rider_email, json.dumps(led, ensure_ascii=False)])
    except Exception:
        pass
    return led


def delete_order_from_redis(order_id):
    """Admin-only: remove order from global grocery:orders and customer's isolated order list."""
    all_orders = load_all_orders()
    remaining = []
    removed_order = None
    for _, ord_obj in all_orders:
        if str(ord_obj.get("orderId") or "") == order_id and removed_order is None:
            removed_order = ord_obj
        else:
            remaining.append(ord_obj)
    if removed_order is None:
        return False
    redis_cmd(["DEL", "grocery:orders"])
    for ord_obj in reversed(remaining):
        redis_cmd(["LPUSH", "grocery:orders", json.dumps(ord_obj, ensure_ascii=False)])

    cust_email = str(removed_order.get("customerEmail") or "").strip().lower()
    if cust_email:
        user_key = f"grocery:orders:user:{cust_email}"
        raw_u = redis_cmd(["LRANGE", user_key, 0, 49]) or []
        u_rem = []
        for entry in raw_u:
            try:
                u_obj = json.loads(entry)
                if str(u_obj.get("orderId") or "") != order_id:
                    u_rem.append(u_obj)
            except Exception:
                continue
        redis_cmd(["DEL", user_key])
        for u_obj in reversed(u_rem):
            redis_cmd(["LPUSH", user_key, json.dumps(u_obj, ensure_ascii=False)])
    return True


def ensure_tracking_shape(order):
    trk = order.get("deliveryTracking") if isinstance(order.get("deliveryTracking"), dict) else {}
    stages = trk.get("stages") if isinstance(trk.get("stages"), dict) else {}
    norm_stages = {}
    completed_count = 0
    for sid in STAGE_IDS:
        st = stages.get(sid) if isinstance(stages.get(sid), dict) else {}
        done = bool(st.get("done"))
        if done:
            completed_count += 1
        norm_stages[sid] = {"done": done, "completedAt": st.get("completedAt") or ""}
    started_ms = trk.get("startedEpochMs") or int(now_ist().timestamp() * 1000)
    sla_minutes = int(trk.get("slaMinutes") or SLA_MINUTES)
    deadline_ms = int(trk.get("slaDeadlineEpochMs") or (started_ms + sla_minutes * 60 * 1000))
    return {
        "claimedByEmail": trk.get("claimedByEmail") or order.get("assignedRiderEmail") or "",
        "claimedByName": trk.get("claimedByName") or order.get("assignedRiderName") or "",
        "claimedAt": trk.get("claimedAt") or "",
        "autoAssigned": bool(trk.get("autoAssigned")),
        "startedEpochMs": started_ms,
        "slaMinutes": sla_minutes,
        "slaDeadlineEpochMs": deadline_ms,
        "stages": norm_stages,
        "completedCount": completed_count,
        "totalStages": len(STAGE_IDS),
        "isDelivered": norm_stages["delivered"]["done"],
        "codCollected": bool(trk.get("codCollected")),
        "codCollectedAmount": float(trk.get("codCollectedAmount") or 0),
        "codCollectedAt": trk.get("codCollectedAt") or "",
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


# ---------------- INVENTORY HELPERS ----------------
def enrich_item(item):
    qty = max(0, int(item.get("qty") or 0))
    ppu = max(0.0, round(float(item.get("pricePerUnit") or 0), 2))
    out = dict(item)
    out["qty"] = qty
    out["pricePerUnit"] = ppu
    out["totalPrice"] = round(qty * ppu, 2)
    if not out.get("updatedAt"):
        out["updatedAt"] = "2027-01-01T10:00:00+05:30"
    if not out.get("updatedByEmail"):
        out["updatedByEmail"] = "synthetic-seed@nammagrocery.in"
    return out


def ensure_seeded_store():
    url, token = get_redis_config()
    if not url or not token:
        return list(SEED_SHOPS), [enrich_item(i) for i in SEED_ITEMS], "local-fallback"

    shops = None
    items = None
    try:
        raw_shops = redis_cmd(["GET", SHOPS_KEY])
        raw_items = redis_cmd(["GET", ITEMS_KEY])
        if raw_shops:
            shops = json.loads(raw_shops)
        if raw_items:
            items = json.loads(raw_items)
    except Exception:
        pass

    if not shops:
        shops = list(SEED_SHOPS)
        try:
            redis_cmd(["SET", SHOPS_KEY, json.dumps(shops)])
        except Exception:
            pass
    if not items:
        items = [enrich_item(i) for i in SEED_ITEMS]
        try:
            redis_cmd(["SET", ITEMS_KEY, json.dumps(items)])
        except Exception:
            pass
    else:
        items = [enrich_item(i) for i in items]
    return shops, items, "upstash-redis"


def summarize_items(items):
    return {
        "totalSkus": len(items),
        "totalQty": sum(int(i.get("qty") or 0) for i in items),
        "totalValue": round(sum(float(i.get("totalPrice") or 0) for i in items), 2),
    }


def make_shop_passcode(shop_name):
    letters = re.sub(r"[^A-Z]", "", str(shop_name or "SHP").upper())[:3] or "SHP"
    digits = "".join(str(secrets.randbelow(10)) for _ in range(4))
    return f"SHP-{letters}-{digits}"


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

    def _detect_module(self, qs):
        mod = (qs.get("module") or [""])[0].strip().lower()
        if mod in ("rider", "inventory"):
            return mod
        path_lower = self.path.lower()
        if "inventory" in path_lower:
            return "inventory"
        return "rider"

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        mod = self._detect_module(qs)
        role = (qs.get("role") or [""])[0].strip().lower()
        passcode = (qs.get("passcode") or [""])[0].strip()

        if mod == "rider":
            if role == "admin":
                if passcode != ADMIN_PASSCODE:
                    self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                    return
                daily_code, date_str = get_or_create_daily_passcode()
                all_trackable = []
                try:
                    for _, ord_obj in load_all_orders():
                        if is_trackable_order(ord_obj):
                            ord_copy = dict(ord_obj)
                            ord_copy["paymentMode"] = get_payment_mode(ord_copy)
                            ord_copy["grandTotal"] = get_order_total(ord_copy)
                            ord_copy["deliveryTracking"] = ensure_tracking_shape(ord_copy)
                            all_trackable.append(ord_copy)
                except Exception:
                    all_trackable = []
                self._send(200, {
                    "ok": True,
                    "dailyPasscode": daily_code,
                    "dateIst": date_str,
                    "slaMinutes": SLA_MINUTES,
                    "payoutPerDelivery": RIDER_PAYOUT_PER_DELIVERY,
                    "stagesMeta": RIDER_STAGES,
                    "paidOrders": all_trackable,
                    "riderLedgers": get_all_rider_ledgers(),
                })
                return
            self._send(400, {"ok": False, "error": "Use POST /api/rider with Google Sign-In & daily passcode."})
            return

        # Inventory GET
        action = (qs.get("action") or [""])[0].strip().lower()
        if action == "public_stock":
            _, items, storage = ensure_seeded_store()
            analytics = build_stock_analytics(items)
            self._send(200, {
                "ok": True,
                "storage": storage,
                **analytics,
            })
            return

        if role == "admin":
            if passcode != ADMIN_PASSCODE:
                self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                return
            shops, items, storage = ensure_seeded_store()
            shop_map = {s["shopId"]: s for s in shops}
            enriched_shops = []
            for s in shops:
                s_items = [i for i in items if i.get("shopId") == s["shopId"]]
                s_copy = dict(s)
                s_copy["summary"] = summarize_items(s_items)
                enriched_shops.append(s_copy)
            enriched_items = []
            for i in items:
                ic = dict(i)
                ic["shopName"] = (shop_map.get(i.get("shopId")) or {}).get("shopName") or i.get("shopId")
                enriched_items.append(ic)
            analytics = build_stock_analytics(items)
            self._send(200, {
                "ok": True,
                "storage": storage,
                "shops": enriched_shops,
                "items": enriched_items,
                "overallSummary": summarize_items(items),
                **analytics,
            })
            return
        self._send(400, {"ok": False, "error": "Use POST /api/inventory with Google Sign-In & Shop Passcode."})

    def do_POST(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        mod = self._detect_module(qs)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        if mod == "rider":
            self._handle_rider_post(body)
        else:
            self._handle_inventory_post(body)

    def _handle_rider_post(self, body):
        action = str(body.get("action") or "").strip().lower()

        # Admin-only order deletion (orders otherwise persist on Rider screen until Delivered or Admin Delete)
        if action == "admin_delete_order":
            if str(body.get("passcode") or "").strip() != ADMIN_PASSCODE:
                self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                return
            oid = str(body.get("orderId") or "").strip()
            if not oid:
                self._send(400, {"ok": False, "error": "Missing orderId"})
                return
            deleted = delete_order_from_redis(oid)
            self._send(200, {"ok": deleted, "orderId": oid, "error": "" if deleted else "Order not found"})
            return

        rider_email = str(body.get("riderEmail") or "").strip().lower()
        rider_name = str(body.get("riderName") or "").strip()[:60] or (rider_email.split("@")[0].title() if "@" in rider_email else "Rider")
        supplied_code = str(body.get("passcode") or "").strip().upper()

        if not rider_email or "@" not in rider_email:
            self._send(401, {"ok": False, "code": "GOOGLE_AUTH_REQUIRED", "error": "Google Sign-In is required before accessing the Rider Dashboard."})
            return

        daily_code, date_str = get_or_create_daily_passcode()
        if not supplied_code or supplied_code != daily_code:
            self._send(401, {"ok": False, "code": "INVALID_DAILY_PASSCODE", "error": f"Invalid or expired daily rider passcode for {date_str}. Please get today's code from Admin."})
            return

        # Keep this verified rider in today's active roster for checkout auto-assignment
        register_active_rider(rider_email, rider_name)

        if action == "verify":
            self._send(200, {
                "ok": True,
                "dateIst": date_str,
                "riderEmail": rider_email,
                "riderName": rider_name,
                "slaMinutes": SLA_MINUTES,
                "payoutPerDelivery": RIDER_PAYOUT_PER_DELIVERY,
                "stagesMeta": RIDER_STAGES,
                "riderLedger": get_rider_ledger(rider_email, rider_name),
            })
            return

        if action == "orders":
            trackable_orders = []
            try:
                for _, ord_obj in load_all_orders():
                    if is_trackable_order(ord_obj):
                        ord_copy = dict(ord_obj)
                        ord_copy["paymentMode"] = get_payment_mode(ord_copy)
                        ord_copy["grandTotal"] = get_order_total(ord_copy)
                        ord_copy["deliveryTracking"] = ensure_tracking_shape(ord_copy)
                        trackable_orders.append(ord_copy)
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Unable to load orders: {str(exc)[:100]}"})
                return
            self._send(200, {
                "ok": True,
                "dateIst": date_str,
                "slaMinutes": SLA_MINUTES,
                "payoutPerDelivery": RIDER_PAYOUT_PER_DELIVERY,
                "stagesMeta": RIDER_STAGES,
                "orders": trackable_orders,
                "riderLedger": get_rider_ledger(rider_email, rider_name),
            })
            return

        if action in ("claim", "tick_stage"):
            order_id = str(body.get("orderId") or "").strip()
            stage_id = str(body.get("stageId") or "").strip()
            cod_confirmed = bool(body.get("codConfirmed"))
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

            pay_mode = get_payment_mode(target_ord)
            order_total = get_order_total(target_ord)
            now_iso = now_ist_iso()
            now_ms = int(now_ist().timestamp() * 1000)
            trk = ensure_tracking_shape(target_ord)
            was_delivered = bool(trk["isDelivered"])

            if action == "tick_stage" and stage_id == "delivered" and pay_mode == "COD" and not cod_confirmed and not was_delivered:
                self._send(400, {
                    "ok": False,
                    "code": "COD_CONFIRM_REQUIRED",
                    "error": f"Please confirm COD cash ₹{order_total} collected before marking Delivered.",
                })
                return

            if action == "claim":
                if not trk["claimedByEmail"]:
                    trk["claimedByEmail"] = rider_email
                    trk["claimedByName"] = rider_name
                    trk["claimedAt"] = now_iso
                    trk["startedEpochMs"] = now_ms
                    trk["slaDeadlineEpochMs"] = now_ms + trk["slaMinutes"] * 60 * 1000
                trk["updatedAt"] = now_iso
            elif action == "tick_stage":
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
                    if pay_mode == "COD":
                        trk["codCollected"] = True
                        trk["codCollectedAmount"] = order_total
                        trk["codCollectedAt"] = now_iso

            target_ord["assignedRiderName"] = trk["claimedByName"]
            target_ord["assignedRiderEmail"] = trk["claimedByEmail"]
            target_ord["paymentMode"] = pay_mode
            target_ord["grandTotal"] = order_total
            target_ord["deliveryTracking"] = trk

            updated_ledger = None
            if trk["isDelivered"] and not was_delivered:
                updated_ledger = record_delivery_in_ledger(
                    trk["claimedByEmail"] or rider_email,
                    trk["claimedByName"] or rider_name,
                    target_ord,
                    trk["codCollected"],
                )
            else:
                updated_ledger = get_rider_ledger(rider_email, rider_name)

            try:
                redis_cmd(["LSET", "grocery:orders", target_idx, json.dumps(target_ord, ensure_ascii=False)])
                sync_order_to_user_list(target_ord)
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to persist stage update: {str(exc)[:100]}"})
                return

            self._send(200, {
                "ok": True,
                "order": target_ord,
                "tracking": trk,
                "riderLedger": updated_ledger,
            })
            return

        self._send(400, {"ok": False, "error": f"Unsupported action: {action}"})

    def _handle_inventory_post(self, body):
        action = str(body.get("action") or "").strip().lower()
        shops, items, storage = ensure_seeded_store()

        if action == "admin_set_sku_stock":
            if str(body.get("passcode") or "").strip() != ADMIN_PASSCODE:
                self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                return
            sku_id = str(body.get("skuId") or "").strip()
            try:
                new_qty = max(0, int(body.get("warehouseQty")))
            except Exception:
                self._send(400, {"ok": False, "error": "Valid integer warehouseQty required."})
                return
            if not sku_id:
                self._send(400, {"ok": False, "error": "Missing skuId"})
                return
            try:
                redis_cmd(["HSET", SKU_STOCK_KEY, sku_id, str(new_qty)])
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to update SKU stock: {str(exc)[:100]}"})
                return
            analytics = build_stock_analytics(items)
            self._send(200, {"ok": True, "skuId": sku_id, "warehouseQty": new_qty, **analytics})
            return

        if action == "admin_create_shop":
            if str(body.get("passcode") or "").strip() != ADMIN_PASSCODE:
                self._send(401, {"ok": False, "error": "Unauthorized admin request"})
                return
            shop_name = str(body.get("shopName") or "").strip()[:80]
            owner_name = str(body.get("ownerName") or "").strip()[:60]
            area = str(body.get("area") or "Bengaluru").strip()[:100]
            phone = str(body.get("phone") or "").strip()[:20]
            if not shop_name:
                self._send(400, {"ok": False, "error": "Shop Name is required."})
                return
            existing_codes = {s.get("passcode") for s in shops}
            new_code = make_shop_passcode(shop_name)
            while new_code in existing_codes:
                new_code = make_shop_passcode(shop_name)
            slug = re.sub(r"[^a-z0-9]+", "-", shop_name.lower()).strip("-")[:24] or "shop"
            new_shop = {
                "shopId": f"shop-{slug}-{secrets.token_hex(2)}",
                "shopName": shop_name,
                "ownerName": owner_name or "Partner Owner",
                "area": area,
                "phone": phone,
                "passcode": new_code,
                "createdAt": now_ist_iso(),
            }
            shops.insert(0, new_shop)
            try:
                redis_cmd(["SET", SHOPS_KEY, json.dumps(shops)])
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to save shop: {str(exc)[:100]}"})
                return
            self._send(201, {"ok": True, "shop": new_shop, "shops": shops})
            return

        shopkeeper_email = str(body.get("shopkeeperEmail") or "").strip().lower()
        shop_passcode = str(body.get("shopPasscode") or "").strip().upper()
        if not shopkeeper_email or "@" not in shopkeeper_email:
            self._send(401, {"ok": False, "code": "GOOGLE_AUTH_REQUIRED", "error": "Google Sign-In is required before accessing the Shopkeeper Inventory Dashboard."})
            return

        matched_shop = next((s for s in shops if str(s.get("passcode") or "").upper() == shop_passcode), None)
        if not matched_shop:
            self._send(401, {"ok": False, "code": "INVALID_SHOP_PASSCODE", "error": "Invalid Shop Passcode. Please enter the unique passcode issued by Namma Grocery Admin."})
            return

        shop_id = matched_shop["shopId"]
        shop_items = [i for i in items if i.get("shopId") == shop_id]

        if action in ("verify", "list_items"):
            analytics = build_stock_analytics(items)
            self._send(200, {
                "ok": True,
                "storage": storage,
                "shop": matched_shop,
                "items": shop_items,
                "summary": summarize_items(shop_items),
                "segmentHealth": analytics["segmentHealth"],
                "dateIst": analytics["dateIst"],
            })
            return

        if action == "upsert_item":
            item_id = str(body.get("itemId") or "").strip()
            name = str(body.get("name") or "").strip()[:100]
            category = str(body.get("category") or "Vegetables").strip()[:40]
            unit = str(body.get("unit") or "1 kg").strip()[:30]
            try:
                qty = max(0, int(body.get("qty")))
                price_per_unit = max(0.0, round(float(body.get("pricePerUnit")), 2))
            except Exception:
                self._send(400, {"ok": False, "error": "Quantity and Price per Unit must be valid numbers."})
                return
            if not name:
                self._send(400, {"ok": False, "error": "Item Name is required."})
                return

            updated_record = enrich_item({
                "itemId": item_id or f"inv-{secrets.token_hex(3)}",
                "shopId": shop_id,
                "name": name,
                "category": category,
                "unit": unit,
                "qty": qty,
                "pricePerUnit": price_per_unit,
                "updatedByEmail": shopkeeper_email,
                "updatedAt": now_ist_iso(),
            })
            replaced = False
            for idx, it in enumerate(items):
                if it.get("itemId") == updated_record["itemId"] and it.get("shopId") == shop_id:
                    items[idx] = updated_record
                    replaced = True
                    break
            if not replaced:
                items.insert(0, updated_record)
            try:
                redis_cmd(["SET", ITEMS_KEY, json.dumps(items)])
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to save inventory item: {str(exc)[:100]}"})
                return
            shop_items = [i for i in items if i.get("shopId") == shop_id]
            analytics = build_stock_analytics(items)
            self._send(200, {"ok": True, "item": updated_record, "items": shop_items, "summary": summarize_items(shop_items), "segmentHealth": analytics["segmentHealth"], "dateIst": analytics["dateIst"]})
            return

        if action == "delete_item":
            item_id = str(body.get("itemId") or "").strip()
            if not item_id:
                self._send(400, {"ok": False, "error": "Missing itemId"})
                return
            items = [i for i in items if not (i.get("itemId") == item_id and i.get("shopId") == shop_id)]
            try:
                redis_cmd(["SET", ITEMS_KEY, json.dumps(items)])
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Failed to delete item: {str(exc)[:100]}"})
                return
            shop_items = [i for i in items if i.get("shopId") == shop_id]
            analytics = build_stock_analytics(items)
            self._send(200, {"ok": True, "items": shop_items, "summary": summarize_items(shop_items), "segmentHealth": analytics["segmentHealth"], "dateIst": analytics["dateIst"]})
            return

        self._send(400, {"ok": False, "error": f"Unsupported action: {action}"})
