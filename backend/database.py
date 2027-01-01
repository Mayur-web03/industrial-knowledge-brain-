import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker, declarative_base

load_dotenv()


def build_engine(value):
    if value is None:
        return create_engine("sqlite:///./industrial_nexus.db",
                             connect_args={"check_same_thread": False})
    url = make_url(value.strip())
    if url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"} or not url.host:
        raise ValueError("DATABASE_URL must be a PostgreSQL connection string with a host")
    url = url.set(drivername="postgresql+psycopg")
    if url.host.lower() not in {"localhost", "127.0.0.1", "::1"}:
        if url.query.get("sslmode", "require") not in ("require", "verify-ca", "verify-full"):
            raise ValueError("Remote PostgreSQL requires TLS")
        if "sslmode" not in url.query:
            url = url.update_query_dict({"sslmode": "require"})
    return create_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=2,
                         connect_args={"connect_timeout": 10, "prepare_threshold": None})


engine = build_engine(os.getenv("DATABASE_URL"))
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()
