from sqlalchemy import Column, Integer, String, ForeignKey
from database import Base

class Industry(Base):
    __tablename__ = "industries"
    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    industry_code = Column(String, unique=True, nullable=False)

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    email = Column(String, unique=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    industry_id = Column(Integer, ForeignKey("industries.id"))
    role = Column(String, default="member")

class LoginSession(Base):
    __tablename__ = "login_sessions"
    id = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    expires = Column(Integer, nullable=False, index=True)


class PasswordReset(Base):
    __tablename__ = "password_resets"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    digest = Column(String(64), nullable=False, unique=True)
    expires = Column(Integer, nullable=False)


class Invitation(Base):
    __tablename__ = "workspace_invitations"
    industry_id = Column(Integer, ForeignKey("industries.id"), primary_key=True)
    email = Column(String, primary_key=True)
    digest = Column(String(64), unique=True, nullable=False)
    expires = Column(Integer, nullable=False)
    invited_by = Column(Integer, ForeignKey("users.id"), nullable=False)
