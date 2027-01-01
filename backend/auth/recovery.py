"""Email ownership verification for password recovery."""
import hashlib
import logging
import os
import re
import secrets
import time

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field

from auth.auth_utils import hash_password
from auth.limits import limit
from auth.models import LoginSession, PasswordReset, User
from database import SessionLocal

router = APIRouter()
log = logging.getLogger(__name__)


class RecoveryRequest(BaseModel):
    email: EmailStr


class ResetRequest(BaseModel):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    password: str = Field(min_length=12, max_length=72)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def send_email(email, subject, body):
    try:
        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": "Bearer " + os.environ["RESEND_API_KEY"]},
            json={"from": os.environ["RECOVERY_FROM"], "to": [email],
                  "subject": subject, "text": body}, timeout=10,
        )
        response.raise_for_status()
        return True
    except (httpx.HTTPError, KeyError, ValueError):
        log.error("Transactional email delivery failed. Check provider status and configuration.")
        return False


def issue_link(email, origin):
    token = secrets.token_urlsafe(32)
    with SessionLocal() as db:
        user = db.query(User).filter_by(email=email).with_for_update().first()
        if not user:
            return
        recipient = user.email
        db.merge(PasswordReset(user_id=user.id, digest=digest(token),
                               expires=int(time.time()) + 900))
        db.commit()
    send_email(recipient, "Reset your Industrial Nexus password",
               f"Choose a new password within 15 minutes:\n{origin}/auth#reset={token}\n\n"
               "Only the latest link works. If you did not request this, ignore this email.")


@router.post("/forgot-password", status_code=202)
def forgot(req: RecoveryRequest, request: Request, tasks: BackgroundTasks):
    limit("recovery-ip", request.client.host if request.client else "unknown", 10)
    limit("recovery-account", req.email, 2)
    origin = os.getenv("RECOVERY_ORIGIN", "").rstrip("/")
    if (not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", origin)
            or not os.getenv("RESEND_API_KEY") or not os.getenv("RECOVERY_FROM")):
        raise HTTPException(503, "Password recovery is currently unavailable.")
    tasks.add_task(issue_link, req.email, origin)
    return {"message": "If the email is registered, check your inbox for a 15-minute reset link."}


@router.post("/reset-password")
def reset(req: ResetRequest, request: Request, tasks: BackgroundTasks):
    limit("reset-ip", request.client.host if request.client else "unknown", 15)
    if len(req.password.encode()) > 72 or "\x00" in req.password:
        raise HTTPException(422, "Use a valid password within 72 UTF-8 bytes.")
    invalid = HTTPException(400, "Invalid or expired link. Request a new one.")
    with SessionLocal() as db:
        match = db.query(PasswordReset).filter_by(digest=digest(req.token))
        row = match.first()
        if not row or row.expires <= time.time():
            raise invalid
        user = db.query(User).filter_by(id=row.user_id).with_for_update().one()
        hashed = hash_password(req.password)
        # Check again after locking. Only one concurrent submission can consume the link.
        if match.filter(PasswordReset.expires > int(time.time())).delete(synchronize_session=False) != 1:
            raise invalid
        user.hashed_password = hashed
        email = user.email
        db.query(LoginSession).filter_by(user_id=user.id).delete()
        db.commit()
    tasks.add_task(send_email, email, "Industrial Nexus password changed",
                   "Your password changed and all sessions ended. If this was not you, "
                   "contact your workspace administrator immediately.")
    return {"message": "Password changed. Sign in with your new password."}
