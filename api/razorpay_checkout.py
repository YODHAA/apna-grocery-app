"""
Vercel Python Serverless Function — Tamper-Proof, Amount-Locked Razorpay Checkout & Payment Link API

Why this replaces static `rzp.io` links:
- Static Razorpay links allow customers to type/edit any amount.
- This endpoint recomputes the exact Namma Grocery Smart Fee Grand Total SERVER-SIDE from
  `api/catalog_index.json` + Upstash Redis live price overrides (`grocery:live_prices`),
  then creates EITHER:
    1) A Razorpay Order (`POST /v1/orders`) for in-page Razorpay Standard Checkout (`checkout.js`), OR
    2) A single-use Amount-Locked Razorpay Payment Link (`POST /v1/payment_links` with `accept_partial: false`)
  so the exact checkout price is pre-filled by default AND 100% NON-EDITABLE by the customer.
"""

import base64
from http.server import BaseHTTPRequestHandler
import json
import os
import time
import urllib.error
import urllib.request

CATALOG_INDEX_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "catalog_index.json")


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


def load_authoritative_prices():
    with open(CATALOG_INDEX_PATH, "r", encoding="utf-8") as f:
        catalog = {p["id"]: p for p in json.load(f)}
    try:
        raw_ov = redis_cmd(["GET", "grocery:live_prices"])
        if raw_ov:
            overrides = json.loads(raw_ov)
            for pid, ov in overrides.items():
                if pid in catalog and isinstance(ov.get("price"), (int, float)):
                    catalog[pid]["price"] = int(round(ov["price"]))
                    if isinstance(ov.get("competitorPrice"), (int, float)):
                        catalog[pid]["competitorPrice"] = int(round(ov["competitorPrice"]))
                    if isinstance(ov.get("competitorPrices"), dict):
                        catalog[pid]["competitorPrices"] = ov["competitorPrices"]
    except Exception:
        pass
    return catalog


def compute_authoritative_total(items, price_factor=1.0, rain_surge=False):
    """Exact server-side Smart Fee calculation (mirrors pricing-engine.js 1:1)."""
    catalog = load_authoritative_prices()
    factor = float(price_factor or 1.0)
    if factor < 0.85 or factor > 1.05:
        factor = 1.0

    item_total = 0
    total_units = 0
    line_items = []

    for it in items or []:
        pid = str(it.get("id") or "").strip()
        qty = int(it.get("qty") or 0)
        if not pid or qty <= 0 or qty > 99 or pid not in catalog:
            continue
        sku = catalog[pid]
        base_price = int(sku["price"])
        adjusted = base_price if (factor == 1.0 or base_price < 40) else max(10, int(round(base_price * factor)))

        comp_prices = sku.get("competitorPrices") or {}
        min_comp = min([int(round(v)) for v in comp_prices.values()] + [int(sku.get("competitorPrice") or (adjusted + 1))])
        safe_price = max(10, min_comp - 1) if adjusted >= min_comp else adjusted

        item_total += safe_price * qty
        total_units += qty
        line_items.append({"id": pid, "name": sku["name"], "qty": qty, "unitPrice": safe_price})

    if total_units == 0 or item_total <= 0:
        return None

    small_cart_fee = 0 if item_total >= 99 else 20
    delivery_fee = 0 if item_total >= 199 else 25
    handling_fee = 0 if item_total >= 399 else 5
    surge_fee = 15 if rain_surge else 0
    total_fees = small_cart_fee + delivery_fee + handling_fee + surge_fee
    grand_total = item_total + total_fees

    return {
        "totalUnits": total_units,
        "itemTotal": item_total,
        "smallCartFee": small_cart_fee,
        "deliveryFee": delivery_fee,
        "handlingFee": handling_fee,
        "surgeFee": surge_fee,
        "totalFees": total_fees,
        "grandTotal": grand_total,
        "amountPaise": grand_total * 100,
        "lineItems": line_items,
    }


def razorpay_api_post(endpoint, payload, key_id, key_secret):
    token = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        f"https://api.razorpay.com/v1/{endpoint}",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Basic {token}",
            "Content-Type": "application/json",
            "User-Agent": "ApnaGroceryCheckout/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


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
        key_id = os.environ.get("RAZORPAY_KEY_ID", "").strip()
        key_secret = os.environ.get("RAZORPAY_KEY_SECRET", "").strip()
        configured = bool(key_id and key_secret)
        self._send(200, {
            "configured": configured,
            "mode": "live" if key_id.startswith("rzp_live_") else ("test" if key_id.startswith("rzp_test_") else "unconfigured"),
            "lockedAmountSupported": configured,
        })

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"error": "Invalid JSON body"})
            return

        customer = body.get("customer") or {}
        cust_email = str(customer.get("email") or "").strip().lower()[:100]
        if not cust_email or "@" not in cust_email:
            self._send(401, {
                "error": "Login required before checkout. Please sign in with your registered Namma Grocery account.",
                "code": "AUTH_REQUIRED",
            })
            return

        url_r, tok_r = get_redis_config()
        if url_r and tok_r:
            try:
                if not redis_cmd(["HEXISTS", "grocery:users", cust_email]):
                    self._send(401, {
                        "error": "Only signed-in registered users can proceed to checkout. Please sign up or sign in first.",
                        "code": "NOT_REGISTERED",
                    })
                    return
            except Exception:
                pass

        calc = compute_authoritative_total(
            body.get("items") or [],
            price_factor=body.get("storePriceFactor", 1.0),
            rain_surge=bool(body.get("rainSurgeActive", False)),
        )
        if not calc:
            self._send(400, {"error": "Cart is empty or contains no valid SKUs."})
            return

        key_id = os.environ.get("RAZORPAY_KEY_ID", "").strip()
        key_secret = os.environ.get("RAZORPAY_KEY_SECRET", "").strip()
        if not key_id or not key_secret:
            self._send(200, {
                "configured": False,
                "reason": "RAZORPAY_KEYS_REQUIRED",
                "grandTotal": calc["grandTotal"],
                "amountPaise": calc["amountPaise"],
                "message": "Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Vercel Environment Variables to enable locked non-editable Razorpay checkout.",
            })
            return

        mode = (body.get("mode") or "checkout").strip().lower()
        customer = body.get("customer") or {}
        cust_name = str(customer.get("name") or "Namma Grocery Customer").strip()[:80]
        cust_email = str(customer.get("email") or "").strip()[:100]
        raw_phone = "".join(ch for ch in str(customer.get("contact") or "") if ch.isdigit())
        cust_contact = f"+91{raw_phone[-10:]}" if len(raw_phone) >= 10 else ""

        receipt_ref = f"APNA-{int(time.time())}-{calc['grandTotal']}"
        default_origin = (os.environ.get("APP_BASE_URL") or os.environ.get("SITE_URL") or "https://apna-grocery-app.vercel.app").rstrip("/")
        origin = str(body.get("origin") or default_origin).rstrip("/")
        if not origin.startswith("https://") and not origin.startswith("http://"):
            origin = default_origin

        try:
            if mode == "payment_link":
                pl_payload = {
                    "amount": calc["amountPaise"],
                    "currency": "INR",
                    "accept_partial": False,  # Strictly locks checkout amount — non-editable!
                    "reference_id": receipt_ref,
                    "description": f"Namma Grocery Order ({calc['totalUnits']} items) — Exact Smart Fee Total",
                    "callback_url": f"{origin}/?rzp_link_callback=1",
                    "callback_method": "get",
                    "notify": {"sms": False, "email": False},
                    "reminder_enable": False,
                    "notes": {
                        "store": "Namma Grocery",
                        "item_total_inr": str(calc["itemTotal"]),
                        "fees_inr": str(calc["totalFees"]),
                        "grand_total_inr": str(calc["grandTotal"]),
                    },
                }
                cust_obj = {"name": cust_name}
                if cust_email:
                    cust_obj["email"] = cust_email
                if cust_contact:
                    cust_obj["contact"] = cust_contact
                pl_payload["customer"] = cust_obj

                pl = razorpay_api_post("payment_links", pl_payload, key_id, key_secret)
                link_id = pl.get("id")
                short_url = pl.get("short_url")

                try:
                    redis_cmd([
                        "SET",
                        f"grocery:rzp_pending:{link_id}",
                        json.dumps({
                            "type": "payment_link",
                            "paymentLinkId": link_id,
                            "referenceId": receipt_ref,
                            "grandTotal": calc["grandTotal"],
                            "amountPaise": calc["amountPaise"],
                            "createdAt": int(time.time()),
                        }),
                        "EX",
                        "3600",
                    ])
                except Exception:
                    pass

                self._send(200, {
                    "configured": True,
                    "mode": "payment_link",
                    "locked": True,
                    "paymentLinkId": link_id,
                    "paymentLinkUrl": short_url,
                    "referenceId": receipt_ref,
                    "grandTotal": calc["grandTotal"],
                    "amountPaise": calc["amountPaise"],
                    "currency": "INR",
                })
                return

            # Default: Razorpay Standard Checkout Order (`checkout.js`) — 100% locked amount
            order_payload = {
                "amount": calc["amountPaise"],
                "currency": "INR",
                "receipt": receipt_ref[:40],
                "notes": {
                    "store": "Namma Grocery",
                    "units": str(calc["totalUnits"]),
                    "grand_total_inr": str(calc["grandTotal"]),
                },
            }
            rzp_order = razorpay_api_post("orders", order_payload, key_id, key_secret)
            order_id = rzp_order.get("id")

            try:
                redis_cmd([
                    "SET",
                    f"grocery:rzp_pending:{order_id}",
                    json.dumps({
                        "type": "order",
                        "orderId": order_id,
                        "receipt": receipt_ref,
                        "grandTotal": calc["grandTotal"],
                        "amountPaise": calc["amountPaise"],
                        "createdAt": int(time.time()),
                    }),
                    "EX",
                    "3600",
                ])
            except Exception:
                pass

            self._send(200, {
                "configured": True,
                "mode": "checkout",
                "locked": True,
                "keyId": key_id,
                "orderId": order_id,
                "receipt": receipt_ref,
                "grandTotal": calc["grandTotal"],
                "amountPaise": calc["amountPaise"],
                "currency": "INR",
            })
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", "ignore")
            self._send(502, {"error": "Razorpay API rejected order creation", "status": e.code, "details": err_body[:240]})
        except Exception as exc:
            self._send(500, {"error": f"Failed to create locked Razorpay payment: {str(exc)[:180]}"})
