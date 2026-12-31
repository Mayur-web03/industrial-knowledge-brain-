import os
import re
from dotenv import load_dotenv

load_dotenv()
from passlib.context import CryptContext
from jose import jwt, JWTError
from datetime import datetime, timedelta
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
SECRET_KEY = os.getenv("JWT_SECRET", "")
if len(SECRET_KEY.strip()) < 32:
    raise RuntimeError("Configure JWT_SECRET with at least 32 random characters")
CODE_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
ALGORITHM = "HS256"
security = HTTPBearer()


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_token(user_id: int, industry_id: int, industry_code: str, email: str) -> str:
    payload = {
        "sub": str(user_id),
        "industry_id": industry_id,
        "industry_code": industry_code,
        "email": email,
        "exp": datetime.utcnow() + timedelta(days=7),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)) -> dict:
    token = credentials.credentials
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM], options={"require_exp": True})
        if not re.fullmatch(CODE_PATTERN, payload["industry_code"]):
            raise ValueError("Invalid workspace")
        return {
            "user_id": int(payload["sub"]),
            "industry_id": payload["industry_id"],
            "industry_code": payload["industry_code"],
            "email": payload["email"],
        }
    except (JWTError, KeyError, ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")