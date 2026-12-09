"""Convert a trusted, offline Wrangler SQL export or SQLite snapshot to a private migration file."""
import argparse
import json
import os
from pathlib import Path
import sqlite3
import sys

USER_COLUMNS = "id,username,username_norm,password_hash,email,email_verified_at,created_at,updated_at,last_login_at"
DATA_COLUMNS = "user_id,data_json,schema_version,revision,updated_at"


def import_sql(connection, path):
    # Only rebuild ordinary tables/indexes inside this in-memory connection.
    allowed = {sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_INSERT,
               sqlite3.SQLITE_READ, sqlite3.SQLITE_SELECT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE,
               sqlite3.SQLITE_TRANSACTION, sqlite3.SQLITE_REINDEX, sqlite3.SQLITE_SAVEPOINT}

    def authorize(action, first, second, database, trigger):
        if database not in (None, "main") or trigger:
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_PRAGMA:
            return sqlite3.SQLITE_OK if first in ("defer_foreign_keys", "foreign_keys") else sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION:
            return sqlite3.SQLITE_OK if second in ("json_valid", "char", "replace", "unhex") else sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY

    connection.set_authorizer(authorize)
    connection.executescript(path.read_text(encoding="utf-8-sig"))
    connection.set_authorizer(None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    source = args.source.resolve(strict=True)
    if args.output and Path(__file__).resolve().parents[2] in args.output.resolve().parents:
        raise ValueError("Write private snapshots outside the source checkout")
    with source.open("rb") as probe:
        is_database = probe.read(16) == b"SQLite format 3\x00"
    db = sqlite3.connect(source.as_uri() + "?mode=ro" if is_database else ":memory:", uri=is_database)
    try:
        if not is_database:
            import_sql(db, source)
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        db.row_factory = sqlite3.Row
        for table in ("users", "user_data"):
            row = db.execute("SELECT type,sql FROM sqlite_master WHERE name=?", (table,)).fetchone()
            if not row or row["type"] != "table" or not row["sql"].upper().startswith("CREATE TABLE"):
                raise ValueError("Missing ordinary table: " + table)
        counts = {name: db.execute("SELECT count(*) FROM " + name).fetchone()[0] for name in ("users", "user_data")}
        if args.output:
            payload = {"format": "zhejiang-d1-v1",
                       "users": [dict(row) for row in db.execute("SELECT " + USER_COLUMNS + " FROM users ORDER BY id")],
                       "user_data": [dict(row) for row in db.execute("SELECT " + DATA_COLUMNS + " FROM user_data ORDER BY user_id")]}
            fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as out:
                    json.dump(payload, out, ensure_ascii=False, separators=(",", ":"))
            except BaseException:
                args.output.unlink(missing_ok=True)
                raise
        print(json.dumps(counts))
    finally:
        db.close()


if __name__ == "__main__":
    try:
        main()
    except (sqlite3.Error, OSError, ValueError) as error:
        sys.exit("Snapshot conversion failed (" + type(error).__name__ + "). Check source, schema and output path.")
