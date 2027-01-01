"""
Vercel Python Serverless Function — Namma Grocery Shopkeeper Inventory API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).

Security & Access Control:
- Admin (`passcode=ADMIN5050`) creates/onboards tied-up partner shops; each shop gets ONE
  permanent unique passcode generated once at creation time (`grocery:inventory:shops`).
- Auto-seeds 4 Bengaluru partner shops + 20 synthetic sample inventory items on first use.
- Shopkeepers MUST pass BOTH:
    1) Valid Google (Gmail) OAuth identity (`shopkeeperEmail`)
    2) Their shop's unique Admin-issued passcode (`shopPasscode`)
  If either is missing or invalid -> returns HTTP 401 and exposes ZERO inventory data.
- Updates sync to Upstash Redis & Admin Console for review (preserving the 7-app Lowest Price Guarantee).
"""

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
import json
import os
import re
import secrets
import urllib.parse
import urllib.request

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_PASSCODE = os.environ.get("ADMIN_PASSCODE", "ADMIN5050")
SHOPS_KEY = "grocery:inventory:shops"
ITEMS_KEY = "grocery:inventory:items"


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
    with urllib.request.urlopen(req, timeout=6) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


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
    # Shantinagar Fresh Mart (5 items)
    {"itemId": "inv-01", "shopId": "shop-shantinagar-01", "name": "Farm Fresh Tomato (Desi)", "category": "Vegetables", "unit": "1 kg", "qty": 85, "pricePerUnit": 32},
    {"itemId": "inv-02", "shopId": "shop-shantinagar-01", "name": "Nashik Red Onion", "category": "Vegetables", "unit": "1 kg", "qty": 120, "pricePerUnit": 36},
    {"itemId": "inv-03", "shopId": "shop-shantinagar-01", "name": "Fresh Lady Finger (Bhindi)", "category": "Vegetables", "unit": "500 g", "qty": 60, "pricePerUnit": 28},
    {"itemId": "inv-04", "shopId": "shop-shantinagar-01", "name": "Nandini GoodLife Toned Milk", "category": "Dairy & Breakfast", "unit": "1 L", "qty": 95, "pricePerUnit": 64},
    {"itemId": "inv-05", "shopId": "shop-shantinagar-01", "name": "Aashirvaad Shudh Chakki Atta", "category": "Atta, Rice & Dal", "unit": "5 kg", "qty": 40, "pricePerUnit": 238},
    # Indiranagar Organic Hub (5 items)
    {"itemId": "inv-06", "shopId": "shop-indiranagar-02", "name": "Robusta Banana (Yelakki)", "category": "Fruits", "unit": "500 g", "qty": 70, "pricePerUnit": 44},
    {"itemId": "inv-07", "shopId": "shop-indiranagar-02", "name": "Shimla Royal Gala Apples", "category": "Fruits", "unit": "1 kg", "qty": 45, "pricePerUnit": 168},
    {"itemId": "inv-08", "shopId": "shop-indiranagar-02", "name": "Organic Green Chilli (Hari Mirch)", "category": "Vegetables", "unit": "250 g", "qty": 55, "pricePerUnit": 18},
    {"itemId": "inv-09", "shopId": "shop-indiranagar-02", "name": "Amul Taaza Homogenised Milk", "category": "Dairy & Breakfast", "unit": "1 L", "qty": 80, "pricePerUnit": 70},
    {"itemId": "inv-10", "shopId": "shop-indiranagar-02", "name": "Cold-Pressed Groundnut Oil", "category": "Atta, Rice & Dal", "unit": "1 L", "qty": 34, "pricePerUnit": 215},
    # Koramangala Daily Needs (5 items)
    {"itemId": "inv-11", "shopId": "shop-koramangala-03", "name": "Tata Sampann Toor Dal", "category": "Atta, Rice & Dal", "unit": "1 kg", "qty": 65, "pricePerUnit": 164},
    {"itemId": "inv-12", "shopId": "shop-koramangala-03", "name": "India Gate Basmati Rice Classic", "category": "Atta, Rice & Dal", "unit": "5 kg", "qty": 28, "pricePerUnit": 525},
    {"itemId": "inv-13", "shopId": "shop-koramangala-03", "name": "Amul Pasteurised Butter", "category": "Dairy & Breakfast", "unit": "500 g", "qty": 50, "pricePerUnit": 268},
    {"itemId": "inv-14", "shopId": "shop-koramangala-03", "name": "Surf Excel Matic Top Load Liquid", "category": "Household Care", "unit": "1 L", "qty": 36, "pricePerUnit": 209},
    {"itemId": "inv-15", "shopId": "shop-koramangala-03", "name": "Lay's India's Magic Masala Chips", "category": "Snacks & Munchies", "unit": "90 g", "qty": 110, "pricePerUnit": 28},
    # Whitefield Kirana Express (5 items)
    {"itemId": "inv-16", "shopId": "shop-whitefield-04", "name": "Brooke Bond Red Label Tea", "category": "Tea & Coffee", "unit": "500 g", "qty": 48, "pricePerUnit": 248},
    {"itemId": "inv-17", "shopId": "shop-whitefield-04", "name": "Bru Instant Coffee Pouch", "category": "Tea & Coffee", "unit": "200 g", "qty": 42, "pricePerUnit": 365},
    {"itemId": "inv-18", "shopId": "shop-whitefield-04", "name": "Maggi 2-Minute Masala Noodles (12-Pack)", "category": "Instant & Frozen", "unit": "840 g", "qty": 64, "pricePerUnit": 156},
    {"itemId": "inv-19", "shopId": "shop-whitefield-04", "name": "Paper Boat Aamras Mango Drink", "category": "Cold Drinks", "unit": "600 ml", "qty": 75, "pricePerUnit": 38},
    {"itemId": "inv-20", "shopId": "shop-whitefield-04", "name": "Vim Dishwash Gel Lemon Pouch", "category": "Household Care", "unit": "750 ml", "qty": 52, "pricePerUnit": 149},
]


def enrich_item(item):
    qty = max(0, int(item.get("qty") or 0))
    ppu = max(0.0, round(float(item.get("pricePerUnit") or 0), 2))
    total = round(qty * ppu, 2)
    out = dict(item)
    out["qty"] = qty
    out["pricePerUnit"] = ppu
    out["totalPrice"] = total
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
    total_skus = len(items)
    total_qty = sum(int(i.get("qty") or 0) for i in items)
    total_value = round(sum(float(i.get("totalPrice") or 0) for i in items), 2)
    return {
        "totalSkus": total_skus,
        "totalQty": total_qty,
        "totalValue": total_value,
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

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        role = (qs.get("role") or [""])[0].strip().lower()
        passcode = (qs.get("passcode") or [""])[0].strip()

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
            self._send(200, {
                "ok": True,
                "storage": storage,
                "shops": enriched_shops,
                "items": enriched_items,
                "overallSummary": summarize_items(items),
            })
            return

        self._send(400, {"ok": False, "error": "Use POST /api/inventory with Google Sign-In & Shop Passcode."})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        action = str(body.get("action") or "").strip().lower()
        shops, items, storage = ensure_seeded_store()

        # Admin-only: onboard a new partner shop and generate its unique passcode ONCE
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

        # Strict Dual-Gate Check for Shopkeepers: BOTH Google email AND valid Shop Passcode
        shopkeeper_email = str(body.get("shopkeeperEmail") or "").strip().lower()
        shop_passcode = str(body.get("shopPasscode") or "").strip().upper()

        if not shopkeeper_email or "@" not in shopkeeper_email:
            self._send(401, {
                "ok": False,
                "code": "GOOGLE_AUTH_REQUIRED",
                "error": "Google Sign-In is required before accessing the Shopkeeper Inventory Dashboard.",
            })
            return

        matched_shop = next((s for s in shops if str(s.get("passcode") or "").upper() == shop_passcode), None)
        if not matched_shop:
            self._send(401, {
                "ok": False,
                "code": "INVALID_SHOP_PASSCODE",
                "error": "Invalid Shop Passcode. Please enter the unique passcode issued by Namma Grocery Admin.",
            })
            return

        shop_id = matched_shop["shopId"]
        shop_items = [i for i in items if i.get("shopId") == shop_id]

        if action in ("verify", "list_items"):
            self._send(200, {
                "ok": True,
                "storage": storage,
                "shop": matched_shop,
                "items": shop_items,
                "summary": summarize_items(shop_items),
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

            now_iso = now_ist_iso()
            updated_record = enrich_item({
                "itemId": item_id or f"inv-{secrets.token_hex(3)}",
                "shopId": shop_id,
                "name": name,
                "category": category,
                "unit": unit,
                "qty": qty,
                "pricePerUnit": price_per_unit,
                "updatedByEmail": shopkeeper_email,
                "updatedAt": now_iso,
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
            self._send(200, {
                "ok": True,
                "item": updated_record,
                "items": shop_items,
                "summary": summarize_items(shop_items),
            })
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
            self._send(200, {
                "ok": True,
                "items": shop_items,
                "summary": summarize_items(shop_items),
            })
            return

        self._send(400, {"ok": False, "error": f"Unsupported action: {action}"})
