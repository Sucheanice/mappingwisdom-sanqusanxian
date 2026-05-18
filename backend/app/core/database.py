import sqlite3
import json
import os
from pathlib import Path
from typing import Optional
from datetime import datetime

DB_PATH = Path(os.getenv("ANALYSIS_DB_PATH", "data/analysis.db"))


def get_db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db():
    conn = get_db()
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS analysis_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            batch_id TEXT UNIQUE NOT NULL,
            run_type TEXT NOT NULL,
            categories_json TEXT,
            data_filenames_json TEXT,
            total_pairs INTEGER DEFAULT 0,
            conflicts_found INTEGER DEFAULT 0,
            total_area_ha REAL DEFAULT 0,
            total_area_mu REAL DEFAULT 0,
            status TEXT DEFAULT 'completed',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS analysis_pair_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
            source_category TEXT NOT NULL,
            target_category TEXT NOT NULL,
            output_filename TEXT,
            conflict_count INTEGER DEFAULT 0,
            area_ha REAL DEFAULT 0,
            area_mu REAL DEFAULT 0,
            max_feature_area_ha REAL DEFAULT 0,
            min_feature_area_ha REAL DEFAULT 0,
            polygon_count INTEGER DEFAULT 0,
            source_total_area_ha REAL DEFAULT 0,
            target_total_area_ha REAL DEFAULT 0,
            severity_json TEXT,
            status TEXT DEFAULT 'ok',
            error_message TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS export_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER,
            export_name TEXT NOT NULL,
            export_path TEXT NOT NULL,
            report_summary_json TEXT,
            created_at TEXT NOT NULL
        );
    """)
    conn.commit()
    conn.close()


def insert_analysis_run(
    batch_id: str,
    run_type: str,
    categories: list[str],
    data_filenames: list[str],
    total_pairs: int,
    conflicts_found: int,
    total_area_ha: float,
    total_area_mu: float,
    status: str = "completed",
) -> int:
    conn = get_db()
    now = datetime.now().isoformat()
    cur = conn.execute(
        """INSERT INTO analysis_runs
           (batch_id, run_type, categories_json, data_filenames_json,
            total_pairs, conflicts_found, total_area_ha, total_area_mu, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (batch_id, run_type, json.dumps(categories, ensure_ascii=False),
         json.dumps(data_filenames, ensure_ascii=False),
         total_pairs, conflicts_found, total_area_ha, total_area_mu, status, now),
    )
    conn.commit()
    run_id = cur.lastrowid
    conn.close()
    return run_id


def insert_pair_result(
    run_id: int,
    source_category: str,
    target_category: str,
    output_filename: str,
    conflict_count: int,
    area_ha: float,
    area_mu: float,
    max_feature_area_ha: float,
    min_feature_area_ha: float,
    polygon_count: int,
    source_total_area_ha: float,
    target_total_area_ha: float,
    severity_json: str,
    status: str = "ok",
    error_message: str = "",
):
    conn = get_db()
    now = datetime.now().isoformat()
    conn.execute(
        """INSERT INTO analysis_pair_results
           (run_id, source_category, target_category, output_filename,
            conflict_count, area_ha, area_mu, max_feature_area_ha, min_feature_area_ha,
            polygon_count, source_total_area_ha, target_total_area_ha, severity_json,
            status, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (run_id, source_category, target_category, output_filename,
         conflict_count, area_ha, area_mu, max_feature_area_ha, min_feature_area_ha,
         polygon_count, source_total_area_ha, target_total_area_ha, severity_json,
         status, error_message, now),
    )
    conn.commit()
    conn.close()


def insert_export_record(
    run_id: Optional[int],
    export_name: str,
    export_path: str,
    report_summary: dict,
):
    conn = get_db()
    now = datetime.now().isoformat()
    conn.execute(
        """INSERT INTO export_records
           (run_id, export_name, export_path, report_summary_json, created_at)
           VALUES (?, ?, ?, ?, ?)""",
        (run_id, export_name, export_path,
         json.dumps(report_summary, ensure_ascii=False), now),
    )
    conn.commit()
    conn.close()


def get_latest_run() -> Optional[dict]:
    conn = get_db()
    row = conn.execute("SELECT * FROM analysis_runs ORDER BY id DESC LIMIT 1").fetchone()
    conn.close()
    if row:
        d = dict(row)
        d["categories"] = json.loads(d.get("categories_json", "[]"))
        d["data_filenames"] = json.loads(d.get("data_filenames_json", "[]"))
        return d
    return None


def get_run_by_batch_id(batch_id: str) -> Optional[dict]:
    conn = get_db()
    row = conn.execute("SELECT * FROM analysis_runs WHERE batch_id = ?", (batch_id,)).fetchone()
    conn.close()
    if row:
        d = dict(row)
        d["categories"] = json.loads(d.get("categories_json", "[]"))
        d["data_filenames"] = json.loads(d.get("data_filenames_json", "[]"))
        return d
    return None


def get_export_history() -> list[dict]:
    conn = get_db()
    rows = conn.execute(
        "SELECT id, run_id, export_name, export_path, report_summary_json, created_at "
        "FROM export_records ORDER BY created_at DESC"
    ).fetchall()
    conn.close()
    return [
        {
            "id": r["id"],
            "run_id": r["run_id"],
            "export_name": r["export_name"],
            "export_path": r["export_path"],
            "report_summary": json.loads(r["report_summary_json"]) if r["report_summary_json"] else {},
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_runs_summary() -> list[dict]:
    conn = get_db()
    rows = conn.execute(
        "SELECT id, batch_id, run_type, total_pairs, conflicts_found, "
        "total_area_ha, total_area_mu, status, created_at "
        "FROM analysis_runs ORDER BY created_at DESC"
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
