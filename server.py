#!/usr/bin/env python3
"""
Platform-Agnostic HTTP Server for Namma Grocery (APNA ENTERPRISES)
Zero third-party dependencies — pure Python 3.9+ standard library.

Runs identically on:
  - Docker / Kubernetes / Google Cloud Run / AWS App Runner / Azure Container Apps
  - Render / Railway / Fly.io / DigitalOcean App Platform / Heroku (via Procfile)
  - Self-hosted Linux/macOS VPS or local development (`python3 server.py`)

Features:
  - Serves all static assets + clean URLs (/, /admin, /rider, /inventory)
  - Routes all /api/* endpoints directly to the existing api/*.py handlers
    (including /api/rider & /api/inventory -> api/portal.py)
  - Built-in /healthz readiness endpoint
  - Optional background 6-hour price_sync scheduler (ENABLE_INTERNAL_SCHEDULER=true)
  - Auto-loads .env.local or .env in local development if present
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import mimetypes
import os
import signal
import sys
import threading
import time
import urllib.parse

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.join(ROOT_DIR, "api")

# Map URL routes -> Python module filenames inside api/
API_ROUTES = {
    "/api/analytics_feed": ("analytics_feed.py", None),
    "/api/auth": ("auth.py", None),
    "/api/oauth_callback": ("oauth_callback.py", None),
    "/api/oauth_start": ("oauth_start.py", None),
    "/api/orders": ("orders.py", None),
    "/api/portal": ("portal.py", None),
    "/api/rider": ("portal.py", "module=rider"),
    "/api/inventory": ("portal.py", "module=inventory"),
    "/api/price_sync": ("price_sync.py", None),
    "/api/prices": ("prices.py", None),
    "/api/ratings": ("ratings.py", None),
    "/api/razorpay_checkout": ("razorpay_checkout.py", None),
    "/api/razorpay_verify": ("razorpay_verify.py", None),
    "/api/user_activity": ("user_activity.py", None),
}

CLEAN_HTML_ROUTES = {
    "/": "index.html",
    "/admin": "admin.html",
    "/rider": "rider.html",
    "/inventory": "inventory.html",
}

NO_CACHE_FILES = {"sw.js", "manifest.json", "index.html", "admin.html", "rider.html", "inventory.html"}

_HANDLER_CACHE = {}
_CACHE_LOCK = threading.Lock()


def load_dotenv_file(path):
    if not os.path.isfile(path):
        return
    try:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
    except Exception:
        pass


def get_api_handler_class(filename):
    with _CACHE_LOCK:
        if filename in _HANDLER_CACHE:
            return _HANDLER_CACHE[filename]
        full_path = os.path.join(API_DIR, filename)
        mod_name = f"namma_api_{os.path.splitext(filename)[0]}"
        spec = importlib.util.spec_from_file_location(mod_name, full_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        cls = getattr(mod, "handler")
        _HANDLER_CACHE[filename] = cls
        return cls


class GenericAppHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stdout.write(f"[namma-grocery] {self.address_string()} - {fmt % args}\n")
        sys.stdout.flush()

    def _dispatch_api(self, method):
        parsed = urllib.parse.urlparse(self.path)
        route_path = parsed.path.rstrip("/") or "/"
        entry = API_ROUTES.get(route_path)
        if not entry:
            body = json.dumps({"ok": False, "error": f"Unknown API endpoint: {route_path}"}).encode("utf-8")
            self.send_response(404)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        filename, extra_qs = entry
        if extra_qs:
            sep = "&" if parsed.query else ""
            new_query = f"{parsed.query}{sep}{extra_qs}"
            self.path = urllib.parse.urlunparse(parsed._replace(query=new_query))

        handler_cls = get_api_handler_class(filename)
        fn = getattr(handler_cls, f"do_{method}", None)
        if not fn:
            self.send_response(405)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        # Rebind this request instance to the target API handler class cleanly
        orig_cls = self.__class__
        try:
            self.__class__ = handler_cls
            fn(self)
        finally:
            self.__class__ = orig_cls

    def _serve_static(self, head_only=False):
        parsed = urllib.parse.urlparse(self.path)
        req_path = urllib.parse.unquote(parsed.path)

        if req_path == "/healthz":
            payload = json.dumps({"ok": True, "service": "namma-grocery", "runtime": "generic-python"}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if not head_only:
                self.wfile.write(payload)
            return

        rel = CLEAN_HTML_ROUTES.get(req_path.rstrip("/") or "/")
        if rel is None:
            rel = req_path.lstrip("/")
            if not rel:
                rel = "index.html"

        # Prevent directory traversal & block sensitive dotfiles/server files
        norm = os.path.normpath(os.path.join(ROOT_DIR, rel))
        if not norm.startswith(ROOT_DIR + os.sep) and norm != ROOT_DIR:
            self.send_error(403, "Forbidden")
            return

        base_name = os.path.basename(norm)
        first_seg = rel.split("/", 1)[0]
        if base_name.startswith(".") or first_seg in ("api", "scripts", "data-set", ".git", ".vercel") or base_name in ("server.py", "Dockerfile", "Procfile"):
            self.send_error(404, "Not Found")
            return

        if os.path.isdir(norm):
            norm = os.path.join(norm, "index.html")
        elif not os.path.isfile(norm) and os.path.isfile(norm + ".html"):
            norm = norm + ".html"

        if not os.path.isfile(norm):
            self.send_error(404, "Not Found")
            return

        ctype, _ = mimetypes.guess_type(norm)
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype = f"{ctype}; charset=utf-8"

        try:
            with open(norm, "rb") as f:
                data = f.read()
        except Exception:
            self.send_error(500, "Internal Server Error")
            return

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        if base_name in NO_CACHE_FILES or base_name.endswith(".js") or base_name.endswith(".css"):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        else:
            self.send_header("Cache-Control", "public, max-age=86400")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/api/"):
            self._dispatch_api("GET")
        else:
            self._serve_static(head_only=False)

    def do_HEAD(self):
        if self.path.startswith("/api/"):
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self._serve_static(head_only=True)

    def do_POST(self):
        if self.path.startswith("/api/"):
            self._dispatch_api("POST")
        else:
            self.send_error(405, "Method Not Allowed")

    def do_OPTIONS(self):
        if self.path.startswith("/api/"):
            self._dispatch_api("OPTIONS")
        else:
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()


def start_optional_price_sync_scheduler(port):
    """For non-Vercel platforms: triggers /api/price_sync every 6 hours if ENABLE_INTERNAL_SCHEDULER=true."""
    if os.environ.get("ENABLE_INTERNAL_SCHEDULER", "false").strip().lower() not in ("1", "true", "yes"):
        return

    def _loop():
        import urllib.request
        interval_sec = int(os.environ.get("PRICE_SYNC_INTERVAL_SECONDS", str(6 * 3600)))
        cron_secret = os.environ.get("CRON_SECRET", "").strip()
        time.sleep(30)
        while True:
            try:
                headers = {"Content-Type": "application/json"}
                if cron_secret:
                    headers["Authorization"] = f"Bearer {cron_secret}"
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/price_sync",
                    data=b"{}",
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=30) as resp:
                    sys.stdout.write(f"[namma-grocery] Scheduled 6h price_sync -> HTTP {resp.status}\n")
                    sys.stdout.flush()
            except Exception as exc:
                sys.stdout.write(f"[namma-grocery] Scheduled price_sync warning: {exc}\n")
                sys.stdout.flush()
            time.sleep(max(300, interval_sec))

    t = threading.Thread(target=_loop, daemon=True)
    t.start()


def main():
    load_dotenv_file(os.path.join(ROOT_DIR, ".env.local"))
    load_dotenv_file(os.path.join(ROOT_DIR, ".env"))

    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer((host, port), GenericAppHandler)

    def _shutdown(signum, frame):
        sys.stdout.write("\n[namma-grocery] Shutting down gracefully...\n")
        sys.stdout.flush()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    start_optional_price_sync_scheduler(port)
    sys.stdout.write(f"[namma-grocery] Platform-agnostic server listening on http://{host}:{port} (health: /healthz)\n")
    sys.stdout.flush()
    server.serve_forever()


if __name__ == "__main__":
    main()
