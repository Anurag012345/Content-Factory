"""Agency API keys. Only a SHA-256 hash is stored; the key is shown once.

    python -m api.keys "Demo Agency"     # create the agency if needed, issue a new key (the old one stops working)
"""
import hashlib
import secrets
import sys

from sqlalchemy import select

from .db import Agency, Session, init_db


def digest(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def issue(name: str) -> tuple[str, str]:
    """Returns (agency_id, key)."""
    key = "cf_" + secrets.token_urlsafe(32)
    with Session() as s:
        agency = s.scalar(select(Agency).where(Agency.name == name)) or Agency(name=name)
        agency.api_key_hash = digest(key)
        s.add(agency)
        s.commit()
        return agency.id, key


def tenant_for(key: str) -> str | None:
    if not key:
        return None
    with Session() as s:
        return s.scalar(select(Agency.id).where(Agency.api_key_hash == digest(key)))


if __name__ == "__main__":
    init_db()
    agency_id, key = issue(" ".join(sys.argv[1:]) or "Demo Agency")
    print(f"agency {agency_id}\nAPI key (shown once; put it in web/.env.local as CF_API_KEY={key}):\n{key}")
