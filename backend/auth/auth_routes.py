from fastapi import APIRouter, Response, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from database import SessionLocal
from auth.models import User, Industry, LoginSession
from auth.limits import limit_auth
from auth import recovery, invitations
from auth.auth_utils import hash_password, verify_password, create_token, get_current_user
from pydantic import BaseModel, EmailStr, Field
from auth.auth_utils import CODE_PATTERN, SESSION_COOKIE, SESSION_SECONDS
from sqlalchemy.exc import IntegrityError
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"

router = APIRouter(prefix="/auth", tags=["auth"])
router.include_router(recovery.router)
router.include_router(invitations.router)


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
def signup(req: SignupRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    limit_auth(request, req.email, signup=True)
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
        user = User(email=req.email, hashed_password=hashed, industry_id=industry.id, role="owner")
        db.add(user)
        db.flush()
        profile = session_response(response, db, user, industry)
        db.commit()
        return profile
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email or workspace already registered")


def session_response(response, db, user, industry):
    token = create_token(db, user.id)
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_SECONDS, path="/",
                        secure=True, httponly=True, samesite="strict")
    return {
        "industry_code": industry.industry_code,
        "industry_name": industry.name,
        "email": user.email,
        "user_id": user.id,
    }


@router.post("/login")
def login(req: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    limit_auth(request, req.email)
    row = db.query(User, Industry).join(Industry, User.industry_id == Industry.id).filter(
        User.email == req.email
    ).with_for_update(of=User).first()
    if not row:
        hash_password("missing account")
    if not row or len(req.password.encode()) > 72 or not verify_password(req.password, row[0].hashed_password):
        raise HTTPException(401, "Invalid email or password")
    profile = session_response(response, db, *row)
    db.commit()
    return profile


@router.post("/logout", status_code=204)
def logout(response: Response, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    db.query(LoginSession).filter_by(id=user["session_id"]).delete()
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="strict")


@router.get("/me")
def me(user: dict = Depends(get_current_user)):
    return {key: value for key, value in user.items() if key != "session_id"}
