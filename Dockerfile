# Platform-Agnostic Production Container for Namma Grocery (APNA ENTERPRISES)
# Works identically on: Google Cloud Run, Render, Railway, Fly.io, AWS App Runner,
# Azure Container Apps, DigitalOcean App Platform, Kubernetes, or any Docker host.

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    HOST=0.0.0.0

WORKDIR /app

# Create non-root user for secure container execution
RUN useradd --create-home --shell /usr/sbin/nologin appuser

COPY --chown=appuser:appuser . /app

USER appuser

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python3 -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8080\")}/healthz', timeout=3)"

CMD ["python3", "server.py"]
