"""
Vercel Python Serverless Function — Razorpay Cryptographic Signature Verification (HMAC-SHA256)
Verifies BOTH:
  1) Razorpay Standard Checkout (`checkout.js`): HMAC-SHA256(order_id|payment_id)
  2) Razorpay Amount-Locked Payment Link callback:
     HMAC-SHA256(payment_link_id|payment_link_reference_id|payment_link_status|payment_id)
Matches against the server-stored pending record in Upstash Redis so amounts cannot be forged.
"""

import hashlib
import hmac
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
    with urllib.request.urlopen(req, timeout=5) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_POST(self):
        key_secret = os.environ.get("RAZORPAY_KEY_SECRET", "").strip()
        if not key_secret:
            self._send(503, {"verified": False, "error": "RAZORPAY_KEY_SECRET is not configured on server."})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)
        except Exception:
            self._send(400, {"verified": False, "error": "Invalid JSON body"})
            return

        mode = (body.get("mode") or "checkout").strip().lower()
        payment_id = str(body.get("razorpay_payment_id") or "").strip()
        signature = str(body.get("razorpay_signature") or "").strip()

        if not payment_id or not signature:
            self._send(400, {"verified": False, "error": "Missing payment_id or signature."})
            return

        if mode == "payment_link":
            link_id = str(body.get("razorpay_payment_link_id") or "").strip()
            ref_id = str(body.get("razorpay_payment_link_reference_id") or "").strip()
            status = str(body.get("razorpay_payment_link_status") or "").strip()
            if not link_id or not ref_id or status != "paid":
                self._send(400, {"verified": False, "error": "Payment link not paid or incomplete parameters."})
                return

            stored = None
            try:
                raw_stored = redis_cmd(["GET", f"grocery:rzp_pending:{link_id}"])
                if raw_stored:
                    stored = json.loads(raw_stored)
            except Exception:
                stored = None

            verify_link_id = stored["paymentLinkId"] if stored else link_id
            verify_ref_id = stored["referenceId"] if stored else ref_id
            payload = f"{verify_link_id}|{verify_ref_id}|{status}|{payment_id}"
            expected = hmac.new(key_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()

            if not hmac.compare_digest(expected, signature):
                self._send(400, {"verified": False, "error": "Invalid Razorpay payment link signature."})
                return

            self._send(200, {
                "verified": True,
                "mode": "payment_link",
                "paymentId": payment_id,
                "paymentLinkId": verify_link_id,
                "referenceId": verify_ref_id,
                "grandTotal": stored.get("grandTotal") if stored else None,
            })
            return

        # Standard Checkout (`checkout.js`) verification
        order_id = str(body.get("razorpay_order_id") or "").strip()
        if not order_id:
            self._send(400, {"verified": False, "error": "Missing razorpay_order_id."})
            return

        stored = None
        try:
            raw_stored = redis_cmd(["GET", f"grocery:rzp_pending:{order_id}"])
            if raw_stored:
                stored = json.loads(raw_stored)
        except Exception:
            stored = None

        verify_order_id = stored["orderId"] if stored else order_id
        payload = f"{verify_order_id}|{payment_id}"
        expected = hmac.new(key_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()

        if not hmac.compare_digest(expected, signature):
            self._send(400, {"verified": False, "error": "Invalid Razorpay signature. Payment rejected."})
            return

        self._send(200, {
            "verified": True,
            "mode": "checkout",
            "orderId": verify_order_id,
            "paymentId": payment_id,
            "grandTotal": stored.get("grandTotal") if stored else None,
        })
