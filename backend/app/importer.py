"""Olist CSV import: validation, cleaning, relationship checks, history.

Design rules
------------
* Every uploaded file is preserved verbatim under ``DATA_DIR/uploads/<import_id>/``.
* Nothing is executed; files are only parsed as CSV.
* Upload bytes are streamed to disk in bounded chunks (see ``uploads.py``).
* Raw rows land in a staging DuckDB table, then cleaned tables are copied into
  the persistent database tagged with ``import_id`` in one transaction.
* Payments are stored separately and are never joined into item revenue.
* Every exclusion is counted and stored as a quality issue.
* Supplementary Olist files (reviews, sellers, geolocation, ...) are ignored
  with an explicit warning instead of failing the import.
"""

from __future__ import annotations

import codecs
import hashlib
import logging
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO, Iterable

import duckdb
import pandas as pd

from . import uploads as _uploads
from .config import (
    MAX_UPLOAD_BYTES,
    MAX_UPLOAD_FILES,
    MAX_UPLOAD_TOTAL_BYTES,
    UPLOAD_DIR,
)
from .db import connect, lock

# Re-exported so existing imports (``from .importer import ImportValidationError``)
# and callers that patch importer limits keep working.
ImportValidationError = _uploads.ImportValidationError
remove_import_uploads = _uploads.remove_import_uploads
remove_tree = _uploads.remove_tree
safe_filename = _uploads.safe_filename

log = logging.getLogger(__name__)

ORDER_REQUIRED = {"order_id", "customer_id", "order_status", "order_purchase_timestamp"}
ITEM_REQUIRED = {"order_id", "order_item_id", "product_id", "price", "freight_value"}
PAY_REQUIRED = {"order_id", "payment_sequential", "payment_type", "payment_value"}
CUST_REQUIRED = {"customer_id", "customer_state"}
PROD_REQUIRED = {"product_id", "product_category_name"}
TRANS_REQUIRED = {"product_category_name", "product_category_name_english"}

SPECS = {
    "orders": (ORDER_REQUIRED, True),
    "items": (ITEM_REQUIRED, True),
    "payments": (PAY_REQUIRED, False),
    "customers": (CUST_REQUIRED, False),
    "products": (PROD_REQUIRED, False),
    "translation": (TRANS_REQUIRED, False),
}

KIND_LABELS = {
    "orders": "olist_orders_dataset.csv",
    "items": "olist_order_items_dataset.csv",
    "payments": "olist_order_payments_dataset.csv",
    "customers": "olist_customers_dataset.csv",
    "products": "olist_products_dataset.csv",
    "translation": "product_category_name_translation.csv",
}

# Accepted but unused columns (kept in the preserved raw file, not stored).
OPTIONAL = {
    "orders": {
        "order_approved_at", "order_delivered_carrier_date",
        "order_delivered_customer_date", "order_estimated_delivery_date",
    },
    "items": {"seller_id", "shipping_limit_date"},
    "payments": set(),
    "customers": {
        "customer_unique_id", "customer_zip_code_prefix", "customer_city",
    },
    "products": {
        "product_name_lenght", "product_description_lenght", "product_photos_qty",
        "product_weight_g", "product_length_cm", "product_height_cm",
        "product_width_cm",
    },
    "translation": set(),
}

# Canonical Olist files outside the six revenue inputs: recognised and ignored
# explicitly instead of failing the whole upload.
SUPPLEMENTARY_FILES = {
    "olist_order_reviews_dataset.csv": "order reviews",
    "olist_sellers_dataset.csv": "sellers",
    "olist_geolocation_dataset.csv": "geolocation",
    "olist_closed_deals_dataset.csv": "closed deals",
    "olist_marketing_qualified_leads_dataset.csv": "marketing qualified leads",
    "olist_mql_dataset.csv": "marketing qualified leads",
}
CANONICAL_NAMES = set(KIND_LABELS.values())
MAX_TMP_CSV = "rdi-utf8-"


class _TmpFile:
    """Context manager deleting a temporary transcoded CSV in the OS temp dir."""

    def __init__(self, path: Path):
        self.path = path

    def __enter__(self) -> Path:
        return self.path

    def __exit__(self, *_exc) -> None:
        try:
            self.path.unlink()
        except OSError:
            pass


def _headers(path: Path) -> list[str]:
    tmp: Path | None = None
    try:
        target = path
        if not _is_utf8(path):
            tmp = _transcode_latin1(path)
            target = tmp
        con = duckdb.connect()
        try:
            row = con.execute(
                "SELECT * FROM read_csv(?, header=true, all_varchar=true, "
                "normalize_names=true, sample_size=20) LIMIT 0",
                [str(target)],
            ).description
            return [(c[0] or "").strip().lower() for c in row]
        finally:
            con.close()
    except Exception:
        return []
    finally:
        if tmp is not None:
            try:
                tmp.unlink()
            except OSError:
                pass


def classify(path: Path) -> tuple[str | None, list[str]]:
    """Return (kind, missing_required_columns) for one CSV."""
    cols = set(_headers(path))
    if not cols:
        return None, []
    best: tuple[str, list[str], float] | None = None
    for kind, (required, _required_file) in SPECS.items():
        have = len(required & cols)
        if have == 0:
            continue
        score = have / len(required)
        missing = sorted(required - cols)
        if best is None or score > best[2]:
            best = (kind, missing, score)
    if best is None or best[2] < 0.5:
        return None, []
    return best[0], best[1]


def detect(path: Path) -> str | None:
    """Kind when the required schema is complete, else None."""
    kind, missing = classify(path)
    return kind if kind and not missing else None


def _supplementary_kind(name: str, path: Path) -> str | None:
    """Describe a known supplementary Olist file, or None for an unknown file."""
    base = (name or path.name).replace("\\", "/").rsplit("/", 1)[-1].lower()
    if base in SUPPLEMENTARY_FILES:
        return SUPPLEMENTARY_FILES[base]
    cols = set(_headers(path))
    if {"review_id", "review_score"} <= cols or {"review_id", "order_id"} <= cols:
        return "order reviews"
    if "seller_id" in cols:
        return "sellers"
    if "geolocation_zip_code_prefix" in cols or {"geolocation_lat", "geolocation_lng"} <= cols:
        return "geolocation"
    if base.startswith("olist_") and base.endswith(".csv") and base not in CANONICAL_NAMES:
        return "supplementary Olist"
    return None


def _is_utf8(path: Path) -> bool:
    decoder = codecs.getincrementaldecoder("utf-8")("strict")
    try:
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                decoder.decode(chunk)
            decoder.decode(b"", final=True)
        return True
    except UnicodeDecodeError:
        return False


def _transcode_latin1(path: Path) -> Path:
    handle = tempfile.NamedTemporaryFile(prefix="rdi-utf8-", suffix=".csv", delete=False)
    handle.close()
    target = Path(handle.name)
    decoder = codecs.getincrementaldecoder("latin-1")("strict")
    with path.open("rb") as src, target.open("w", encoding="utf-8", newline="") as dst:
        for chunk in iter(lambda: src.read(1024 * 1024), b""):
            dst.write(decoder.decode(chunk))
        dst.write(decoder.decode(b"", final=True))
    return target


def _read_raw(con: duckdb.DuckDBPyConnection, path: Path, name: str) -> int:
    """Parse one CSV into a staging table. Never loads the whole file in memory."""
    candidates: list[Path] = []
    tmp: Path | None = None
    if not _is_utf8(path):
        tmp = _transcode_latin1(path)
        candidates.append(tmp)
    candidates.append(path)
    last: Exception | None = None
    try:
        for candidate in candidates:
            try:
                con.execute(
                    f"""
                    CREATE OR REPLACE TABLE {name} AS
                    SELECT * FROM read_csv(?, header=true, all_varchar=true,
                                           normalize_names=true, sample_size=-1)
                    """,
                    [str(candidate)],
                )
                return int(con.execute(f"SELECT count(*) FROM {name}").fetchone()[0])
            except Exception as exc:
                last = exc
        log.debug("CSV parse failed for %s: %s", path.name, last)
        raise ImportValidationError(
            f"Could not parse {path.name} as CSV. Check that the file uses a header row and comma separators."
        )
    finally:
        if tmp is not None and tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _dedupe(con: duckdb.DuckDBPyConnection, table: str, partition: str, order: str = "_row") -> int:
    """Keep one row per partition key (first by ``order``); return rows removed."""
    before = int(con.execute(f"SELECT count(*) FROM {table}").fetchone()[0])
    con.execute(
        f"""
        CREATE OR REPLACE TABLE {table}__dedup AS
        SELECT * FROM {table}
        QUALIFY row_number() OVER (PARTITION BY {partition} ORDER BY {order}) = 1
        """
    )
    con.execute(f"DROP TABLE {table}")
    con.execute(f"ALTER TABLE {table}__dedup RENAME TO {table}")
    after = int(con.execute(f"SELECT count(*) FROM {table}").fetchone()[0])
    return before - after


def _copy_table(
    con: duckdb.DuckDBPyConnection,
    staging: duckdb.DuckDBPyConnection,
    table: str,
    dest: str,
    cols: list[str],
    import_id: str,
) -> int:
    """Bulk copy one staging table into the persistent table inside the caller's tx."""
    joined = ", ".join(cols)
    frame = staging.execute(f"SELECT {joined} FROM {table}").df()
    if frame.empty:
        return 0
    frame = frame[cols]
    con.register("_rdi_batch", frame)
    try:
        con.execute(
            f"INSERT INTO {dest} (import_id, {joined}) "
            f"SELECT ? AS import_id, {joined} FROM _rdi_batch",
            [import_id],
        )
    finally:
        con.unregister("_rdi_batch")
    return int(len(frame))


def _issue(issues: list, code: str, severity: str, count, detail: str) -> None:
    n = int(count or 0)
    if n > 0:
        issues.append((code, severity, n, detail))


def ingest_files(
    saved: list[tuple[str, Path]], label: str, import_id: str | None = None
) -> dict:
    """Ingest a set of Olist CSV paths into the persistent DuckDB store."""
    con = connect()
    import_id = import_id or uuid.uuid4().hex[:12]
    staging = duckdb.connect()
    issues: list[tuple[str, str, int, str]] = []
    files_meta: list[dict] = []
    file_details: list[dict] = []
    unknown_files: list[str] = []
    lock.acquire()
    try:
        kinds: dict[str, Path] = {}
        problems: list[str] = []
        for original, path in saved:
            name = Path(original).name
            kind, missing = classify(path)
            if kind is None:
                supp = _supplementary_kind(name, path)
                if supp is not None:
                    unknown_files.append(name)
                    _issue(
                        issues, "unsupported_file", "warning", 1,
                        f"{name}: {supp} file is not used for revenue metrics and was ignored. "
                        "The original upload is preserved.",
                    )
                    continue
                problems.append(
                    f"{name}: not a recognised Olist file. Expected one of: "
                    + ", ".join(KIND_LABELS.values())
                )
                continue
            if missing:
                problems.append(
                    f"{name}: looks like {KIND_LABELS[kind]} but is missing column(s): "
                    + ", ".join(missing)
                )
                continue
            if kind in kinds:
                _issue(
                    issues, "duplicate_file", "warning", 1,
                    f"Extra file for {kind} ignored: {name}",
                )
                continue
            kinds[kind] = path
        if problems:
            raise ImportValidationError(" | ".join(problems))
        if "orders" not in kinds or "items" not in kinds:
            raise ImportValidationError(
                "Need at least olist_orders_dataset.csv and olist_order_items_dataset.csv. "
                "Received: " + (", ".join(sorted(kinds)) or "nothing recognisable")
            )

        raw_counts: dict[str, int] = {}
        for kind, path in kinds.items():
            raw_counts[kind] = _read_raw(staging, path, f"raw_{kind}")
            if raw_counts[kind] == 0:
                _issue(
                    issues, "empty_file", "warning", 1,
                    f"{KIND_LABELS[kind]} has a header but no data rows.",
                )

        # ---------------- orders ----------------
        staging.execute(
            """
            CREATE TABLE parsed_orders AS
            SELECT row_number() OVER () AS _row,
                   trim(coalesce(order_id, '')) AS order_id,
                   trim(coalesce(customer_id, '')) AS customer_id,
                   lower(trim(coalesce(order_status, ''))) AS status,
                   try_cast(order_purchase_timestamp AS TIMESTAMP) AS purchase_ts
            FROM raw_orders
            """
        )
        invalid_orders = staging.execute(
            "SELECT count(*) FROM parsed_orders WHERE order_id = '' OR purchase_ts IS NULL"
        ).fetchone()[0]
        _issue(
            issues, "invalid_order", "excluded", invalid_orders,
            "Orders with a missing id or an unparseable purchase timestamp are excluded from revenue.",
        )
        valid_orders = (
            "SELECT * FROM parsed_orders WHERE order_id <> '' AND purchase_ts IS NOT NULL"
        )
        dup_orders = staging.execute(
            f"SELECT count(*) FROM (SELECT order_id FROM ({valid_orders}) vo "
            "GROUP BY order_id HAVING count(*) > 1)"
        ).fetchone()[0]
        _issue(
            issues, "duplicate_order", "excluded", dup_orders,
            "Duplicate order ids. The row with the earliest valid purchase timestamp "
            "(then file order) is kept, including its own customer and status.",
        )
        conflict_orders = staging.execute(
            f"""
            SELECT count(*) FROM (
              SELECT order_id FROM ({valid_orders}) vo
              GROUP BY order_id
              HAVING count(*) > 1
                 AND (count(DISTINCT customer_id) > 1 OR count(DISTINCT status) > 1)
            ) c
            """
        ).fetchone()[0]
        _issue(
            issues, "conflicting_order", "warning", conflict_orders,
            "Duplicate order rows disagree on customer or status. "
            "One coherent row (earliest valid timestamp) is kept.",
        )
        staging.execute(
            f"""
            CREATE TABLE orders_dedup AS
            SELECT * FROM ({valid_orders}) vo
            QUALIFY row_number() OVER (
              PARTITION BY order_id ORDER BY purchase_ts ASC, _row ASC
            ) = 1
            """
        )
        staging.execute(
            "CREATE TABLE orders_final AS "
            "SELECT order_id, customer_id, status, purchase_ts FROM orders_dedup"
        )

        # ---------------- items ----------------
        staging.execute(
            """
            CREATE TABLE parsed_items AS
            SELECT row_number() OVER () AS _row,
                   trim(coalesce(order_id, '')) AS order_id,
                   trim(coalesce(order_item_id, '')) AS order_item_id,
                   trim(coalesce(product_id, '')) AS product_id,
                   try_cast(price AS DOUBLE) AS price,
                   try_cast(freight_value AS DOUBLE) AS freight
            FROM raw_items
            """
        )
        invalid_item_pred = (
            "order_id = '' OR price IS NULL OR isnan(price) OR isinf(price) OR price <= 0 "
            "OR (freight IS NOT NULL AND (isnan(freight) OR isinf(freight) OR freight < 0))"
        )
        staging.execute(
            f"CREATE TABLE valid_items AS SELECT * FROM parsed_items WHERE NOT ({invalid_item_pred})"
        )
        bad_items = staging.execute(
            f"SELECT count(*) FROM parsed_items WHERE {invalid_item_pred}"
        ).fetchone()[0]
        _issue(
            issues, "invalid_item", "excluded", bad_items,
            "Items with a missing order id, non-positive/non-numeric price or "
            "negative/non-numeric freight are excluded.",
        )
        missing_freight = staging.execute(
            "SELECT count(*) FROM valid_items WHERE freight IS NULL"
        ).fetchone()[0]
        _issue(
            issues, "missing_freight", "warning", missing_freight,
            "Items without a freight value keep their price and count as zero shipping.",
        )
        # Dedupe only valid rows, so an invalid duplicate never shadows a valid one.
        staging.execute(
            """
            CREATE TABLE items_ranked AS
            SELECT *,
              CASE WHEN order_item_id = ''
                   THEN row_number() OVER (
                     PARTITION BY order_id, product_id, price, coalesce(freight, -1)
                     ORDER BY _row)
                   ELSE row_number() OVER (
                     PARTITION BY order_id, order_item_id ORDER BY _row)
              END AS _rn
            FROM valid_items
            """
        )
        staging.execute("CREATE TABLE items_dedup AS SELECT * FROM items_ranked WHERE _rn = 1")
        removed_items = int(
            staging.execute("SELECT count(*) FROM valid_items").fetchone()[0]
        ) - int(staging.execute("SELECT count(*) FROM items_dedup").fetchone()[0])
        _issue(
            issues, "duplicate_item", "excluded", removed_items,
            "Duplicate item rows (same order id and item id). The first valid row is kept; "
            "an invalid duplicate never hides a valid row.",
        )
        conflict_items = staging.execute(
            """
            SELECT count(*) FROM (
              SELECT order_id, order_item_id FROM valid_items
              WHERE order_item_id <> ''
              GROUP BY order_id, order_item_id
              HAVING count(*) > 1 AND (
                count(DISTINCT coalesce(product_id, '')) > 1 OR
                count(DISTINCT coalesce(price, 0)) > 1 OR
                count(DISTINCT coalesce(freight, -1)) > 1
              )
            ) ci
            """
        ).fetchone()[0]
        _issue(
            issues, "conflicting_item", "warning", conflict_items,
            "Duplicate item rows disagree on product, price or freight. "
            "The first valid row is kept.",
        )
        orphan_items = staging.execute(
            """
            SELECT count(*) FROM items_dedup i
            WHERE NOT EXISTS (SELECT 1 FROM orders_final o WHERE o.order_id = i.order_id)
            """
        ).fetchone()[0]
        _issue(
            issues, "unmatched_item", "excluded", orphan_items,
            "Item rows whose order id is not in the valid order set are excluded from revenue.",
        )
        staging.execute(
            """
            CREATE TABLE items_final AS
            SELECT i.order_id, i.order_item_id, i.product_id, i.price,
                   coalesce(i.freight, 0.0) AS freight
            FROM items_dedup i
            WHERE EXISTS (SELECT 1 FROM orders_final o WHERE o.order_id = i.order_id)
            """
        )

        # ---------------- payments (kept separate from revenue) ----------------
        if "payments" in kinds:
            staging.execute(
                """
                CREATE TABLE parsed_payments AS
                SELECT row_number() OVER () AS _row,
                       trim(coalesce(order_id, '')) AS order_id,
                       trim(coalesce(payment_sequential, '')) AS payment_sequential,
                       lower(trim(coalesce(payment_type, ''))) AS payment_type,
                       try_cast(payment_value AS DOUBLE) AS payment_value
                FROM raw_payments
                """
            )
            bad_pay_pred = (
                "order_id = '' OR payment_value IS NULL OR isnan(payment_value) "
                "OR isinf(payment_value) OR payment_value < 0"
            )
            bad_pay = staging.execute(
                f"SELECT count(*) FROM parsed_payments WHERE {bad_pay_pred}"
            ).fetchone()[0]
            _issue(
                issues, "invalid_payment", "warning", bad_pay,
                "Payments with a missing order id or a non-numeric/negative value are ignored.",
            )
            staging.execute(
                f"CREATE TABLE valid_payments AS SELECT * FROM parsed_payments WHERE NOT ({bad_pay_pred})"
            )
            staging.execute(
                """
                CREATE TABLE payments_ranked AS
                SELECT *,
                  CASE WHEN payment_sequential = ''
                       THEN row_number() OVER (
                         PARTITION BY order_id, payment_type, payment_value ORDER BY _row)
                       ELSE row_number() OVER (
                         PARTITION BY order_id, payment_sequential ORDER BY _row)
                  END AS _rn
                FROM valid_payments
                """
            )
            staging.execute(
                "CREATE TABLE payments_dedup AS SELECT * FROM payments_ranked WHERE _rn = 1"
            )
            removed_pay = int(
                staging.execute("SELECT count(*) FROM valid_payments").fetchone()[0]
            ) - int(staging.execute("SELECT count(*) FROM payments_dedup").fetchone()[0])
            _issue(
                issues, "duplicate_payment", "excluded", removed_pay,
                "Duplicate payment rows (same order and payment sequence). One copy is kept "
                "so the reconciliation total is not inflated.",
            )
            conflict_pay = staging.execute(
                """
                SELECT count(*) FROM (
                  SELECT order_id, payment_sequential FROM valid_payments
                  WHERE payment_sequential <> ''
                  GROUP BY order_id, payment_sequential
                  HAVING count(*) > 1 AND (
                    count(DISTINCT coalesce(payment_type, '')) > 1 OR
                    count(DISTINCT coalesce(payment_value, 0)) > 1
                  )
                ) cp
                """
            ).fetchone()[0]
            _issue(
                issues, "conflicting_payment", "warning", conflict_pay,
                "Duplicate payment rows disagree on type or value. The first row is kept.",
            )
            orphan_pay = staging.execute(
                """
                SELECT count(*) FROM payments_dedup p
                WHERE NOT EXISTS (SELECT 1 FROM orders_final o WHERE o.order_id = p.order_id)
                """
            ).fetchone()[0]
            _issue(
                issues, "unmatched_payment", "warning", orphan_pay,
                "Payments whose order is not in the valid order set are ignored for "
                "reconciliation. The raw file is preserved.",
            )
            staging.execute(
                """
                CREATE TABLE payments_final AS
                SELECT p.order_id, p.payment_sequential, p.payment_type, p.payment_value
                FROM payments_dedup p
                WHERE EXISTS (SELECT 1 FROM orders_final o WHERE o.order_id = p.order_id)
                """
            )
        else:
            staging.execute(
                "CREATE TABLE payments_final AS SELECT '' AS order_id, '' AS payment_sequential, "
                "'' AS payment_type, 0.0 AS payment_value WHERE false"
            )
            _issue(
                issues, "missing_payments", "warning", 1,
                "No payments file. Payment reconciliation is unavailable. GMV is unaffected.",
            )

        # ---------------- customers ----------------
        if "customers" in kinds:
            staging.execute(
                """
                CREATE TABLE parsed_customers AS
                SELECT row_number() OVER () AS _row,
                       trim(coalesce(customer_id, '')) AS customer_id,
                       upper(trim(coalesce(customer_state, ''))) AS state
                FROM raw_customers
                """
            )
            invalid_cust = staging.execute(
                "SELECT count(*) FROM parsed_customers WHERE customer_id = ''"
            ).fetchone()[0]
            _issue(
                issues, "invalid_customer", "excluded", invalid_cust,
                "Customer rows without a customer id are excluded.",
            )
            staging.execute(
                "CREATE TABLE valid_customers AS SELECT * FROM parsed_customers WHERE customer_id <> ''"
            )
            staging.execute(
                """
                CREATE TABLE customers_dedup AS
                SELECT * FROM valid_customers
                QUALIFY row_number() OVER (PARTITION BY customer_id ORDER BY _row) = 1
                """
            )
            removed_cust = int(
                staging.execute("SELECT count(*) FROM valid_customers").fetchone()[0]
            ) - int(staging.execute("SELECT count(*) FROM customers_dedup").fetchone()[0])
            _issue(
                issues, "duplicate_customer", "warning", removed_cust,
                "Duplicate customer rows. One copy is kept.",
            )
            conflict_cust = staging.execute(
                """
                SELECT count(*) FROM (
                  SELECT customer_id FROM valid_customers
                  GROUP BY customer_id
                  HAVING count(*) > 1 AND count(DISTINCT state) > 1
                ) cc
                """
            ).fetchone()[0]
            _issue(
                issues, "conflicting_customer", "warning", conflict_cust,
                "Duplicate customer rows disagree on state. The first row is kept.",
            )
            missing_state = staging.execute(
                "SELECT count(*) FROM customers_dedup WHERE state = ''"
            ).fetchone()[0]
            _issue(
                issues, "missing_state", "warning", missing_state,
                "Customers with no state are kept and reported as UNASSIGNED so totals still reconcile.",
            )
            staging.execute(
                "CREATE TABLE customers_final AS SELECT customer_id, state FROM customers_dedup"
            )
            orphan_orders = staging.execute(
                """
                SELECT count(*) FROM orders_final o
                LEFT JOIN customers_final c USING (customer_id)
                WHERE c.customer_id IS NULL
                """
            ).fetchone()[0]
            _issue(
                issues, "unmatched_customer", "warning", orphan_orders,
                "Orders whose customer is not in the customers file roll up as UNASSIGNED.",
            )
        else:
            staging.execute(
                "CREATE TABLE customers_final AS SELECT '' AS customer_id, '' AS state WHERE false"
            )
            _issue(
                issues, "missing_customers", "warning", 1,
                "No customers file. Every order is unassigned by state.",
            )

        # ---------------- products + translation ----------------
        translations_ready = False
        if "translation" in kinds:
            staging.execute(
                """
                CREATE TABLE parsed_translation AS
                SELECT row_number() OVER () AS _row,
                       trim(coalesce(product_category_name, '')) AS category,
                       trim(coalesce(product_category_name_english, '')) AS category_en
                FROM raw_translation
                """
            )
            staging.execute(
                """
                CREATE TABLE valid_translation AS
                SELECT * FROM parsed_translation WHERE category <> '' AND category_en <> ''
                """
            )
            staging.execute(
                """
                CREATE TABLE translation_dedup AS
                SELECT * FROM valid_translation
                QUALIFY row_number() OVER (PARTITION BY category ORDER BY _row) = 1
                """
            )
            removed_trans = int(
                staging.execute("SELECT count(*) FROM valid_translation").fetchone()[0]
            ) - int(staging.execute("SELECT count(*) FROM translation_dedup").fetchone()[0])
            _issue(
                issues, "duplicate_translation", "warning", removed_trans,
                "Duplicate category translation rows. One copy is kept so a product is never duplicated.",
            )
            conflict_trans = staging.execute(
                """
                SELECT count(*) FROM (
                  SELECT category FROM valid_translation
                  GROUP BY category
                  HAVING count(*) > 1 AND count(DISTINCT category_en) > 1
                ) ct
                """
            ).fetchone()[0]
            _issue(
                issues, "conflicting_translation", "warning", conflict_trans,
                "Duplicate translation rows disagree on the English name. The first row is kept.",
            )
            translations_ready = True

        if "products" in kinds:
            staging.execute(
                """
                CREATE TABLE parsed_products AS
                SELECT row_number() OVER () AS _row,
                       trim(coalesce(product_id, '')) AS product_id,
                       nullif(trim(coalesce(product_category_name, '')), '') AS category
                FROM raw_products
                """
            )
            invalid_prod = staging.execute(
                "SELECT count(*) FROM parsed_products WHERE product_id = ''"
            ).fetchone()[0]
            _issue(
                issues, "invalid_product", "excluded", invalid_prod,
                "Product rows without a product id are excluded.",
            )
            staging.execute(
                "CREATE TABLE valid_products AS SELECT * FROM parsed_products WHERE product_id <> ''"
            )
            staging.execute(
                """
                CREATE TABLE products_dedup AS
                SELECT * FROM valid_products
                QUALIFY row_number() OVER (PARTITION BY product_id ORDER BY _row) = 1
                """
            )
            removed_prod = int(
                staging.execute("SELECT count(*) FROM valid_products").fetchone()[0]
            ) - int(staging.execute("SELECT count(*) FROM products_dedup").fetchone()[0])
            _issue(
                issues, "duplicate_product", "warning", removed_prod,
                "Duplicate product rows. One copy is kept.",
            )
            conflict_prod = staging.execute(
                """
                SELECT count(*) FROM (
                  SELECT product_id FROM valid_products
                  GROUP BY product_id
                  HAVING count(*) > 1 AND count(DISTINCT coalesce(category, '')) > 1
                ) cp
                """
            ).fetchone()[0]
            _issue(
                issues, "conflicting_product", "warning", conflict_prod,
                "Duplicate product rows disagree on category. The first row is kept.",
            )
            if translations_ready:
                staging.execute(
                    """
                    CREATE TABLE products_final AS
                    SELECT p.product_id AS product_id,
                           p.category AS category,
                           nullif(t.category_en, '') AS category_en
                    FROM products_dedup p
                    LEFT JOIN translation_dedup t ON p.category = t.category
                    """
                )
                untranslated = staging.execute(
                    """
                    SELECT count(*) FROM products_final
                    WHERE category IS NOT NULL AND category_en IS NULL
                    """
                ).fetchone()[0]
                _issue(
                    issues, "missing_translation", "warning", untranslated,
                    "Products whose category is not in the translation file keep the original category name.",
                )
            else:
                staging.execute(
                    """
                    CREATE TABLE products_final AS
                    SELECT product_id, category, CAST(NULL AS VARCHAR) AS category_en
                    FROM products_dedup
                    """
                )
            missing_cat = staging.execute(
                "SELECT count(*) FROM products_final WHERE category IS NULL"
            ).fetchone()[0]
            _issue(
                issues, "missing_category", "warning", missing_cat,
                "Products with no category are kept and reported as unassigned.",
            )
            orphan_products = staging.execute(
                """
                SELECT count(DISTINCT i.product_id) FROM items_final i
                LEFT JOIN products_final p USING (product_id)
                WHERE p.product_id IS NULL
                """
            ).fetchone()[0]
            _issue(
                issues, "unmatched_product", "warning", orphan_products,
                "Item products missing from the products file roll up as unassigned.",
            )
        else:
            staging.execute(
                "CREATE TABLE products_final AS "
                "SELECT '' AS product_id, NULL AS category, NULL AS category_en WHERE false"
            )
            _issue(
                issues, "missing_products", "warning", 1,
                "No products file. Every item is unassigned by category.",
            )

        # ---------------- file metadata + checksums ----------------
        file_rows: list[tuple] = []
        for kind in sorted(kinds):
            path = kinds[kind]
            digest = hashlib.sha256()
            with path.open("rb") as fh:
                for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                    digest.update(chunk)
            meta = {
                "name": KIND_LABELS[kind] if path.name.lower() != KIND_LABELS[kind] else path.name,
                "original_name": path.name,
                "kind": kind,
                "rows": int(raw_counts[kind]),
                "sha256": digest.hexdigest(),
            }
            file_details.append(meta)
            file_rows.append(
                (import_id, meta["original_name"], kind, meta["rows"], meta["sha256"])
            )

        # ---------------- persist in one transaction ----------------
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        dests = [
            ("orders", "orders_final",
             ["order_id", "customer_id", "status", "purchase_ts"]),
            ("items", "items_final",
             ["order_id", "order_item_id", "product_id", "price", "freight"]),
            ("payments", "payments_final",
             ["order_id", "payment_sequential", "payment_type", "payment_value"]),
            ("customers", "customers_final", ["customer_id", "state"]),
            ("products", "products_final", ["product_id", "category", "category_en"]),
        ]
        con.execute("BEGIN TRANSACTION")
        try:
            con.execute(
                "INSERT INTO imports (import_id, created_at, label, active, file_count) "
                "VALUES (?, ?, ?, FALSE, ?)",
                [import_id, now, label, len(kinds)],
            )
            for dest, source, cols in dests:
                _copy_table(con, staging, source, dest, cols, import_id)
            for f_import_id, name, kind, rows, sha in file_rows:
                con.execute(
                    "INSERT INTO import_files (import_id, name, kind, rows, sha256) "
                    "VALUES (?, ?, ?, ?, ?)",
                    [f_import_id, name, kind, rows, sha],
                )
            for code, severity, count, detail in issues:
                con.execute(
                    "INSERT INTO quality_issues (import_id, code, severity, count, detail) "
                    "VALUES (?, ?, ?, ?, ?)",
                    [import_id, code, severity, count, detail],
                )
            con.execute("UPDATE imports SET active = FALSE WHERE active = TRUE")
            con.execute("UPDATE imports SET active = TRUE WHERE import_id = ?", [import_id])
            con.execute("COMMIT")
        except Exception:
            try:
                con.execute("ROLLBACK")
            except Exception:
                pass
            remove_import_uploads(import_id)
            raise

        counts = {
            dest: int(con.execute(
                f"SELECT count(*) FROM {dest} WHERE import_id = ?", [import_id]
            ).fetchone()[0])
            for dest, _source, _cols in dests
        }
        return {
            "import_id": import_id,
            "label": label,
            "files": sorted(kinds),
            "unknown_files": unknown_files,
            "counts": counts,
            "file_details": [
                {
                    "name": item["name"],
                    "kind": item["kind"],
                    "rows": item["rows"],
                    "sha256": item["sha256"],
                }
                for item in file_details
            ],
            "issues": [
                {"code": code, "severity": severity, "count": int(count), "detail": detail}
                for code, severity, count, detail in issues
            ],
            "active": True,
        }
    finally:
        staging.close()
        lock.release()


def active_import_id() -> str | None:
    row = connect().execute(
        "SELECT import_id FROM imports WHERE active = TRUE "
        "ORDER BY created_at DESC, import_id DESC LIMIT 1"
    ).fetchone()
    return str(row[0]) if row else None


def _resolve_import(import_id: str | None) -> str | None:
    if import_id is None:
        return active_import_id()
    return import_id


def _require_import_row(import_id: str) -> tuple:
    row = connect().execute(
        "SELECT import_id, label, created_at FROM imports WHERE import_id = ?",
        [import_id],
    ).fetchone()
    if row is None:
        raise ImportValidationError(f"Import not found: {import_id}")
    return row


def list_imports() -> list[dict]:
    rows = connect().execute(
        """
        SELECT i.import_id, i.created_at, i.label, i.active, i.file_count,
               (SELECT count(*) FROM orders o WHERE o.import_id = i.import_id) AS orders,
               (SELECT count(*) FROM items it WHERE it.import_id = i.import_id) AS items,
               (SELECT coalesce(sum(q.count), 0) FROM quality_issues q
                 WHERE q.import_id = i.import_id) AS issue_count
        FROM imports i
        ORDER BY i.created_at DESC, i.import_id DESC
        """
    ).fetchall()
    out: list[dict] = []
    for import_id, created_at, label, active, file_count, orders, items, issue_count in rows:
        out.append(
            {
                "import_id": str(import_id),
                "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at),
                "label": label,
                "active": bool(active),
                "file_count": int(file_count or 0),
                "orders": int(orders or 0),
                "items": int(items or 0),
                "issue_count": int(issue_count or 0),
            }
        )
    return out


def activate_import(import_id: str) -> dict:
    """Make one stored import active. Raises ImportValidationError if missing."""
    import_id = (import_id or "").strip()
    with lock:
        con = connect()
        _require_import_row(import_id)
        con.execute("BEGIN TRANSACTION")
        try:
            con.execute("UPDATE imports SET active = FALSE WHERE active = TRUE")
            con.execute("UPDATE imports SET active = TRUE WHERE import_id = ?", [import_id])
            con.execute("COMMIT")
        except Exception:
            con.execute("ROLLBACK")
            raise
    return {"ok": True, "import_id": import_id, "active_import_id": import_id}


def quality(import_id: str | None = None) -> dict:
    """Quality report for an import (defaults to the active import)."""
    with lock:
        con = connect()
        resolved = _resolve_import(import_id)
        if resolved is None:
            return {
                "import_id": None,
                "label": None,
                "synthetic": False,
                "issues": [],
                "summary": None,
                "files": [],
            }
        row = _require_import_row(resolved)
        label = row[1]
        issue_rows = con.execute(
            "SELECT code, severity, count, detail FROM quality_issues "
            "WHERE import_id = ? ORDER BY code, count DESC",
            [resolved],
        ).fetchall()
        issues = [
            {"code": str(code), "severity": str(severity), "count": int(count or 0), "detail": str(detail)}
            for code, severity, count, detail in issue_rows
        ]
        file_rows = con.execute(
            "SELECT name, kind, rows, sha256 FROM import_files "
            "WHERE import_id = ? ORDER BY kind",
            [resolved],
        ).fetchall()
        files = [
            {"name": str(name), "kind": str(kind), "rows": int(rows or 0), "sha256": str(sha)}
            for name, kind, rows, sha in file_rows
        ]
        orders_n = int(con.execute(
            "SELECT count(*) FROM orders WHERE import_id = ?", [resolved]
        ).fetchone()[0])
        items_n = int(con.execute(
            "SELECT count(*) FROM items WHERE import_id = ?", [resolved]
        ).fetchone()[0])
        payments_n = int(con.execute(
            "SELECT count(*) FROM payments WHERE import_id = ?", [resolved]
        ).fetchone()[0])
        agg = con.execute(
            "SELECT coalesce(sum(price), 0), coalesce(sum(freight), 0) FROM items WHERE import_id = ?",
            [resolved],
        ).fetchone()
        gmv = round(float(agg[0] or 0), 2)
        shipping = round(float(agg[1] or 0), 2)
        payment_total = round(float(con.execute(
            "SELECT coalesce(sum(payment_value), 0) FROM payments WHERE import_id = ?",
            [resolved],
        ).fetchone()[0] or 0), 2)
        bounds = con.execute(
            "SELECT min(purchase_ts), max(purchase_ts) FROM orders WHERE import_id = ?",
            [resolved],
        ).fetchone()
        months_rows = con.execute(
            "SELECT strftime(purchase_ts, '%Y-%m') AS month, count(DISTINCT order_id) "
            "FROM orders WHERE import_id = ? GROUP BY 1 ORDER BY 1",
            [resolved],
        ).fetchall()
        unassigned_states = int(con.execute(
            """
            SELECT count(*) FROM orders o
            LEFT JOIN customers c ON c.import_id = o.import_id AND c.customer_id = o.customer_id
            WHERE o.import_id = ? AND (c.customer_id IS NULL OR coalesce(trim(c.state), '') = '')
            """,
            [resolved],
        ).fetchone()[0])
        unassigned_categories = int(con.execute(
            """
            SELECT count(*) FROM items i
            LEFT JOIN products p ON p.import_id = i.import_id AND p.product_id = i.product_id
            WHERE i.import_id = ? AND (p.product_id IS NULL OR coalesce(trim(p.category), '') = '')
            """,
            [resolved],
        ).fetchone()[0])
        payments_available = payments_n > 0
        summary = {
            "orders": orders_n,
            "items": items_n,
            "payments": payments_n,
            "payments_available": payments_available,
            "gmv": gmv,
            "shipping": shipping,
            "payment_total": payment_total,
            # Without a payments file a zero total is not a reconciliation, so
            # report the gap as unavailable rather than minus total GMV.
            "payment_gap": round(payment_total - gmv - shipping, 2) if payments_available else None,
            "first_order": bounds[0].isoformat(sep=" ") if bounds and bounds[0] is not None else None,
            "last_order": bounds[1].isoformat(sep=" ") if bounds and bounds[1] is not None else None,
            "months": [{"month": str(m), "orders": int(n)} for m, n in months_rows],
            "unassigned_states": unassigned_states,
            "unassigned_categories": unassigned_categories,
        }
        return {
            "import_id": resolved,
            "label": label,
            "synthetic": bool(label and "SYNTHETIC" in str(label).upper()),
            "issues": issues,
            "summary": summary,
            "files": files,
        }


def save_upload_streams(
    uploads: Iterable[tuple[str, BinaryIO]], import_id: str | None = None, **kwargs
):
    """Re-exported streaming upload helper so callers can import from importer."""
    return _uploads.save_upload_streams(uploads, import_id=import_id, **kwargs)


def save_upload_set(
    uploads: list[tuple[str, bytes]], import_id: str | None = None
):
    """Re-exported bytes upload helper (validates sizes before writing)."""
    return _uploads.save_upload_set(uploads, import_id=import_id)








