"""Assign the first owner of an existing workspace from a trusted backend shell."""
import argparse

from database import SessionLocal
from auth.models import Industry, User


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace")
    parser.add_argument("email")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    with SessionLocal() as db:
        workspace = db.query(Industry).filter_by(industry_code=args.workspace).with_for_update().first()
        if not workspace:
            parser.error("Workspace not found")
        members = db.query(User).filter_by(industry_id=workspace.id)
        if members.filter_by(role="owner").first():
            parser.error("Workspace already has an owner")
        user = members.filter_by(email=args.email, role="member").first()
        if not user:
            parser.error("No matching member in this workspace")
        if not args.apply:
            print("Eligible member. Confirm identity and rerun with --apply to grant owner access.")
            return
        user.role = "owner"
        db.commit()
        print("Workspace owner assigned.")


if __name__ == "__main__":
    main()
