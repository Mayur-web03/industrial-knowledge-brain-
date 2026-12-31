from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from database import SessionLocal
from auth.models import User, Industry
from auth.auth_utils import hash_password, verify_password, create_token, get_current_user
from pydantic import BaseModel, EmailStr, Field
from auth.auth_utils import CODE_PATTERN
from sqlalchemy.exc import IntegrityError
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"

router = APIRouter(prefix="/auth", tags=["auth"])


class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=12, max_length=72)
    industry_name: str = Field(min_length=1, max_length=120)
    industry_code: str = Field(pattern=CODE_PATTERN)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@router.post("/signup")
def signup(req: SignupRequest, db: Session = Depends(get_db)):
    if len(req.password.encode()) > 72:
        raise HTTPException(422, "Password exceeds 72 bytes")
    code = req.industry_code.upper()
    if any((DATA / folder / code).exists() for folder in ("raw_docs", "processed")):
        raise HTTPException(409, "Choose a new workspace code")
    from sqlalchemy import func
    if db.query(Industry.id).filter(func.upper(Industry.industry_code) == code).first():
        raise HTTPException(409, "Choose a new workspace code")
    industry = Industry(name=req.industry_name, industry_code=code)
    hashed = hash_password(req.password)
    try:
        db.add(industry)
        db.flush()
        user = User(email=req.email, hashed_password=hashed, industry_id=industry.id)
        db.add(user)
        db.flush()
        response = session_response(user, industry)
        db.commit()
        return response
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email or workspace already registered")


def session_response(user, industry):
    token = create_token(user.id, industry.id, industry.industry_code, user.email)
    return {
        "token": token,
        "industry_code": industry.industry_code,
        "industry_name": industry.name,
        "email": user.email,
        "user_id": user.id,
    }


@router.post("/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    row = db.query(User, Industry).join(Industry, User.industry_id == Industry.id).filter(
        User.email == req.email
    ).first()
    if not row or not verify_password(req.password, row[0].hashed_password):
        raise HTTPException(401, "Invalid email or password")
    return session_response(*row)


@router.get("/me")
def me(user: dict = Depends(get_current_user)):
    return user
