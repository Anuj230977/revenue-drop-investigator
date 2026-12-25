"""DuckDB connection handling.

One connection per thread: FastAPI serves sync endpoints from a thread pool,
and DuckDB connections must not be shared between threads. A process-wide
re-entrant lock serialises writes (imports) and multi-step analytical reads so
two requests cannot interleave a transaction on the same database file.
"""

from __future__ import annotations

import threading

import duckdb

from .config import DATA_DIR, DB_PATH, UPLOAD_DIR

_local = threading.local()
lock = threading.RLock()

DDL = """
CREATE TABLE IF NOT EXISTS imports (
  import_id VARCHAR PRIMARY KEY,
  created_at TIMESTAMP,
  label VARCHAR,
  active BOOLEAN,
  file_count INTEGER
);
CREATE TABLE IF NOT EXISTS import_files (
  import_id VARCHAR,
  name VARCHAR,
  kind VARCHAR,
  rows INTEGER,
  sha256 VARCHAR
);
CREATE TABLE IF NOT EXISTS quality_issues (
  import_id VARCHAR,
  code VARCHAR,
  severity VARCHAR,
  count INTEGER,
  detail VARCHAR
);
CREATE TABLE IF NOT EXISTS orders (
  import_id VARCHAR,
  order_id VARCHAR,
  customer_id VARCHAR,
  status VARCHAR,
  purchase_ts TIMESTAMP
);
CREATE TABLE IF NOT EXISTS items (
  import_id VARCHAR,
  order_id VARCHAR,
  order_item_id VARCHAR,
  product_id VARCHAR,
  price DOUBLE,
  freight DOUBLE
);
CREATE TABLE IF NOT EXISTS payments (
  import_id VARCHAR,
  order_id VARCHAR,
  payment_sequential VARCHAR,
  payment_type VARCHAR,
  payment_value DOUBLE
);
CREATE TABLE IF NOT EXISTS customers (
  import_id VARCHAR,
  customer_id VARCHAR,
  state VARCHAR
);
CREATE TABLE IF NOT EXISTS products (
  import_id VARCHAR,
  product_id VARCHAR,
  category VARCHAR,
  category_en VARCHAR
);
"""


def connect() -> duckdb.DuckDBPyConnection:
    con = getattr(_local, "con", None)
    if con is None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        con = duckdb.connect(str(DB_PATH))
        con.execute(DDL)
        _local.con = con
    return con


def reset_connection() -> None:
    con = getattr(_local, "con", None)
    if con is not None:
        con.close()
        _local.con = None
