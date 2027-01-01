"""
Vercel Python Serverless Function — Optional Customer Ratings & Reviews API
Backed by Upstash Redis REST API (KV_REST_API_URL + KV_REST_API_TOKEN).
- GET /api/ratings  -> fetches live customer ratings & aggregate score
- POST /api/ratings -> stores an optional rating (1-5 stars, optional comment/tags, optional productId/orderId)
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
    with urllib.request.urlopen(req, timeout=5) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


def compute_summary(reviews):
    if not reviews:
        return {
            "totalRatings": 0,
            "averageRating": None,
            "recentReviews": [],
        }
    stars = [int(r.get("stars", 0)) for r in reviews if 1 <= int(r.get("stars", 0)) <= 5]
    avg = round(sum(stars) / len(stars), 1) if stars else None
    return {
        "totalRatings": len(stars),
        "averageRating": avg,
        "recentReviews": reviews[:100],
    }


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
            self._send(200, {"storage": "local-fallback", **compute_summary([])})
            return

        try:
            raw_list = redis_cmd(["LRANGE", "grocery:ratings", 0, 99]) or []
            reviews = []
            for entry in raw_list:
                try:
                    reviews.append(json.loads(entry))
                except Exception:
                    continue
            self._send(200, {"storage": "upstash-redis", **compute_summary(reviews)})
        except Exception as exc:
            self._send(200, {"storage": "local-fallback", **compute_summary([]), "warning": str(exc)})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            payload = json.loads(raw)
        except Exception:
            self._send(400, {"error": "Invalid JSON body"})
            return

        stars = int(payload.get("stars", 0))
        if stars < 1 or stars > 5:
            self._send(400, {"ok": False, "error": "Rating must be between 1 and 5 stars"})
            return

        email = str(payload.get("customerEmail") or "").strip().lower()[:100]
        if not email or "@" not in email:
            self._send(401, {
                "ok": False,
                "code": "AUTH_REQUIRED",
                "error": "Sign in required! Please sign in with your registered Namma Grocery account to give feedback or rating.",
            })
            return

        url, token = get_redis_config()
        verified_name = str(payload.get("customerName") or "").strip()[:40]
        if url and token:
            try:
                raw_user = redis_cmd(["HGET", "grocery:users", email])
                if not raw_user:
                    self._send(401, {
                        "ok": False,
                        "code": "NOT_REGISTERED",
                        "error": "Only signed-in registered Namma Grocery users can submit feedback or ratings. Please sign up / sign in first.",
                    })
                    return
                user_data = json.loads(raw_user)
                if user_data.get("name"):
                    verified_name = str(user_data["name"])[:40]
            except Exception as exc:
                self._send(503, {"ok": False, "error": f"Unable to verify user session: {str(exc)[:100]}"})
                return

        raw_gender = str(payload.get("gender") or "").strip().lower()
        gender = raw_gender if raw_gender in ("female", "male") else ""

        record = {
            "stars": stars,
            "customerName": verified_name or "Bengaluru Shopper",
            "gender": gender,
            "orderId": str(payload.get("orderId") or "")[:24],
            "tag": str(payload.get("tag") or "")[:40],
            "comment": str(payload.get("comment") or "")[:240],
            "createdAt": str(payload.get("createdAt") or ""),
        }

        if not url or not token:
            self._send(201, {"ok": True, "storage": "local-fallback", "rating": record})
            return

        try:
            redis_cmd(["LPUSH", "grocery:ratings", json.dumps(record)])
            redis_cmd(["LTRIM", "grocery:ratings", 0, 199])
            self._send(201, {"ok": True, "storage": "upstash-redis", "rating": record})
        except Exception as exc:
            self._send(201, {"ok": True, "storage": "local-fallback", "rating": record, "warning": str(exc)})
