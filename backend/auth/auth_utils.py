import os
import re
from dotenv import load_dotenv

load_dotenv()
from passlib.context import CryptContext
from jose import jwt, JWTError
import secrets
import time
from database import SessionLocal
from auth.models import LoginSession, User, Industry
from fastapi import Request, HTTPException, status


pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
SECRET_KEY = os.getenv("JWT_SECRET", "")
if len(SECRET_KEY.strip()) < 32:
    raise RuntimeError("Configure JWT_SECRET with at least 32 random characters")
CODE_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
ALGORITHM = "HS256"
SESSION_COOKIE = "__Host-nexus"
SESSION_SECONDS = 8 * 3600


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_token(db, user_id):
    now = int(time.time())
    expires = now + SESSION_SECONDS
    sid = secrets.token_hex(24)
    db.query(LoginSession).filter(LoginSession.expires <= now).delete(synchronize_session=False)
    db.add(LoginSession(id=sid, user_id=user_id, expires=expires))
    payload = {"sub": str(user_id), "jti": sid, "iat": now, "exp": expires,
               "iss": "industrial-nexus", "aud": "nexus-cookie-v1"}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def get_current_user(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(401, "Sign in required")
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM],
                             issuer="industrial-nexus", audience="nexus-cookie-v1",
                             options={"require_exp": True, "require_aud": True,
                                      "require_sub": True, "require_jti": True})
        with SessionLocal() as db:
            row = (db.query(User, Industry)
                   .join(Industry, User.industry_id == Industry.id)
                   .join(LoginSession, LoginSession.user_id == User.id)
                   .filter(LoginSession.id == payload["jti"], User.id == int(payload["sub"]),
                           LoginSession.expires > int(time.time())).first())
            if not row or not re.fullmatch(CODE_PATTERN, row[1].industry_code):
                raise ValueError("Invalid session")
            return {"user_id": row[0].id, "email": row[0].email,
                    "industry_name": row[1].name, "industry_id": row[1].id, "industry_code": row[1].industry_code,
                    "role": row[0].role, "session_id": payload["jti"]}
    except (JWTError, KeyError, ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
