"""Origin and request checks for browser sessions, including anonymous sign-in."""
import os
import re

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse

LOCAL = "http://localhost:5173"
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN") or os.getenv("RECOVERY_ORIGIN") or (
    "https://industrial-knowledge-brain.vercel.app" if os.getenv("RENDER") else LOCAL
)
FRONTEND_ORIGIN = FRONTEND_ORIGIN.rstrip("/")
if FRONTEND_ORIGIN != LOCAL and not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", FRONTEND_ORIGIN):
    raise RuntimeError("Set FRONTEND_ORIGIN to the exact HTTPS frontend origin")
if os.getenv("RENDER") and FRONTEND_ORIGIN == LOCAL:
    raise RuntimeError("Render requires an HTTPS frontend origin")


class BrowserSecurity:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        if scope["method"] not in {"GET", "HEAD", "OPTIONS"} and (
            headers.getlist("origin") != [FRONTEND_ORIGIN]
            or headers.getlist("x-nexus-request") != ["1"]
        ):
            return await JSONResponse({"detail": "Untrusted request"}, status_code=403)(
                scope, receive, send
            )

        async def protected_send(message):
            if message["type"] == "http.response.start":
                output = MutableHeaders(scope=message)
                output["Cache-Control"] = "no-store"
                output["X-Content-Type-Options"] = "nosniff"
                output["Referrer-Policy"] = "no-referrer"
                if scope["path"] not in {"/docs", "/redoc", "/docs/oauth2-redirect"}:
                    output["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; sandbox"
            await send(message)

        await self.app(scope, receive, protected_send)
