"""Workspace owners can invite new accounts by email."""
import os
import re
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.exc import IntegrityError

from auth.auth_utils import get_current_user, hash_password
from auth.limits import limit
from auth.models import Invitation, User
from auth.recovery import digest, send_email
from database import SessionLocal

router = APIRouter(prefix="/invitations")


class Recipient(BaseModel):
    email: EmailStr


class Acceptance(Recipient):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    password: str = Field(min_length=12, max_length=72)


def owner(user=Depends(get_current_user)):
    if user["role"] != "owner":
        raise HTTPException(403, "Only workspace owners can manage invitations.")
    return user


def sandbox():
    return os.getenv("RECOVERY_FROM", "").lower().endswith("@resend.dev")


@router.get("")
def pending(user=Depends(owner)):
    with SessionLocal() as db:
        rows = db.query(Invitation).filter_by(industry_id=user["industry_id"]).filter(
            Invitation.expires > int(time.time())).order_by(Invitation.email)
        return {"sandbox": sandbox(), "pending": [
            {"email": row.email, "expires": row.expires} for row in rows]}


@router.post("")
def invite(req: Recipient, request: Request, user=Depends(owner)):
    limit("invite-ip", request.client.host if request.client else "unknown", 10)
    limit("invite-owner", user["user_id"], 5)
    limit("invite-address", req.email, 2)
    origin = os.getenv("RECOVERY_ORIGIN", "").rstrip("/")
    if (not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", origin)
            or not os.getenv("RESEND_API_KEY") or not os.getenv("RECOVERY_FROM")):
        raise HTTPException(503, "Invitation email is not configured.")
    token = secrets.token_urlsafe(32)
    with SessionLocal() as db:
        if db.query(User.id).filter_by(email=req.email).first():
            raise HTTPException(409, "An existing account cannot join another workspace.")
        db.merge(Invitation(industry_id=user["industry_id"], email=req.email,
                            digest=digest(token), expires=int(time.time()) + 86400,
                            invited_by=user["user_id"]))
        try:
            db.flush()
            body = (f"You are invited to join Industrial Nexus workspace {user['industry_code']} "
                    f"as a member. Use this link within 24 hours:\n{origin}/auth#invite={token}\n\n"
                    "Do not forward this link. Ignore it if you do not recognize the workspace.")
            if not send_email(req.email, "Industrial Nexus workspace invitation", body):
                raise HTTPException(502, "Email could not be sent. Check sender and recipient settings.")
            db.commit()
        except IntegrityError:
            raise HTTPException(409, "Invitation changed. Refresh and retry.")
    return {"message": "Invitation submitted for delivery."}


@router.post("/revoke")
def revoke(req: Recipient, user=Depends(owner)):
    with SessionLocal() as db:
        db.query(Invitation).filter_by(industry_id=user["industry_id"], email=req.email).delete()
        db.commit()
    return {"message": "Invitation revoked."}


@router.post("/accept")
def accept(req: Acceptance, request: Request):
    limit("accept-ip", request.client.host if request.client else "unknown", 15)
    if len(req.password.encode()) > 72 or "\x00" in req.password:
        raise HTTPException(422, "Use a valid password within 72 UTF-8 bytes.")
    invalid = HTTPException(400, "Check the invited email or request a fresh invitation.")
    with SessionLocal() as db:
        match = db.query(Invitation).filter_by(email=req.email, digest=digest(req.token))
        row = match.first()
        if not row or row.expires <= time.time():
            raise invalid
        hashed = hash_password(req.password)
        if match.filter(Invitation.expires > int(time.time())).delete(synchronize_session=False) != 1:
            raise invalid
        db.add(User(email=row.email, industry_id=row.industry_id, role="member",
                    hashed_password=hashed))
        try:
            db.commit()
        except IntegrityError:
            raise HTTPException(409, "Account already registered. Sign in instead.")
    return {"message": "Workspace joined. Sign in with your new password."}
