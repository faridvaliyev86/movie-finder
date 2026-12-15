"""
Movie Finder ML Auto-Watcher & LAN Recommendation Server.

Stays 100% inside d:\\Repos\\Personal\\movie-finder\\ml\\:
  1. Watches D:\\Google Drive\\Life OS\\Library\\Movies\\MOVIES.md (read-only).
  2. Whenever MOVIES.md changes (or candidate pool is > 7 days old), automatically runs
     enrich.py (--incremental) + train_and_rank.py to retrain the full ensemble.
  3. Serves ml/cache/ml_recs.json over your home Wi-Fi LAN (TCP 48293, private IPs only)
     with UDP auto-discovery (UDP 48294) so Phone & TV pull fresh picks automatically.
"""

from __future__ import annotations

import gzip
import hashlib
import ipaddress
import json
import logging
import os
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
REPO_DIR = ML_DIR.parent
CACHE_DIR = ML_DIR / "cache"
MODELS_DIR = ML_DIR / "models"
HF_CACHE_DIR = MODELS_DIR / "hf"
MOVIES_MD_PATH = Path(r"D:\Google Drive\Life OS\Library\Movies\MOVIES.md")
RECS_PATH = CACHE_DIR / "ml_recs.json"
HASH_STATE_PATH = CACHE_DIR / "last_trained_hash.txt"
CANDIDATES_PATH = CACHE_DIR / "candidates_enriched.json"
CANDIDATES_REFRESHED_PATH = CACHE_DIR / "candidates_refreshed_at.txt"
LOG_PATH = CACHE_DIR / "watcher.log"

HTTP_PORT = 48293
UDP_PORT = 48294
DISCOVER_REQ = b"MF_ML_DISCOVER"
POLL_INTERVAL_SEC = 15
CANDIDATE_REFRESH_DAYS = 7.0

CACHE_DIR.mkdir(parents=True, exist_ok=True)
if LOG_PATH.exists() and LOG_PATH.stat().st_size > 2 * 1024 * 1024:
    try:
        LOG_PATH.write_text("", encoding="utf-8")
    except Exception:
        pass

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[
        logging.FileHandler(LOG_PATH, encoding="utf-8"),
        logging.StreamHandler(sys.stdout),
    ],
)
log = logging.getLogger("ml-watcher")


class RecsStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.raw_bytes: bytes = b"{}"
        self.gz_bytes: bytes = b""
        self.etag: str = ""
        self.meta: dict = {"trainedOnCount": 0, "version": 0, "generatedOn": ""}
        self.retraining: bool = False
        self.reload()

    def reload(self) -> None:
        if not RECS_PATH.exists():
            return
        try:
            raw = RECS_PATH.read_bytes()
            parsed = json.loads(raw.decode("utf-8"))
            etag = '"' + hashlib.sha1(raw).hexdigest()[:16] + '"'
            gz = gzip.compress(raw, compresslevel=6)
            with self._lock:
                self.raw_bytes = raw
                self.gz_bytes = gz
                self.etag = etag
                self.meta = {
                    "trainedOnCount": parsed.get("trainedOnCount", 0),
                    "version": parsed.get("version", 0),
                    "generatedOn": parsed.get("generatedOn", ""),
                    "moviesCount": len(parsed.get("movies") or []),
                    "seriesCount": len(parsed.get("series") or []),
                }
            log.info(
                "Loaded ml_recs.json: %d movies, %d series (trained on %d ratings, etag=%s)",
                self.meta["moviesCount"],
                self.meta["seriesCount"],
                self.meta["trainedOnCount"],
                etag,
            )
        except Exception as e:
            log.warning("Failed to reload ml_recs.json: %s", e)

    def snapshot(self) -> tuple[bytes, bytes, str, dict, bool]:
        with self._lock:
            return self.raw_bytes, self.gz_bytes, self.etag, dict(self.meta), self.retraining


STORE = RecsStore()
TRAIN_LOCK = threading.Lock()


def is_private_client(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
        return ip.is_private or ip.is_loopback
    except ValueError:
        return False


def file_sha256(path: Path) -> str:
    if not path.exists():
        return ""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def candidates_last_refresh_ts() -> float:
    if CANDIDATES_REFRESHED_PATH.exists():
        try:
            return float(CANDIDATES_REFRESHED_PATH.read_text(encoding="utf-8").strip())
        except Exception:
            pass
    if CANDIDATES_PATH.exists():
        try:
            return CANDIDATES_PATH.stat().st_mtime
        except Exception:
            pass
    return 0.0


def run_retrain(full_refresh: bool = False) -> bool:
    if not TRAIN_LOCK.acquire(blocking=False):
        log.info("Retrain already in progress; skipping duplicate trigger.")
        return False
    STORE.retraining = True
    t0 = time.time()
    start_hash = file_sha256(MOVIES_MD_PATH)
    try:
        env = os.environ.copy()
        env["HF_HOME"] = str(HF_CACHE_DIR)
        env["PYTHONIOENCODING"] = "utf-8"

        venv_py = ML_DIR / ".venv" / "Scripts" / "python.exe"
        py_exec = str(venv_py) if venv_py.exists() else sys.executable

        no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        enrich_cmd = [py_exec, "-u", str(ML_DIR / "enrich.py")]
        if not full_refresh:
            enrich_cmd.append("--incremental")
        log.info("Running enrich.py (full_refresh=%s)...", full_refresh)
        r1 = subprocess.run(
            enrich_cmd, cwd=str(REPO_DIR), env=env, capture_output=True, text=True, timeout=600,
            creationflags=no_window,
        )
        if r1.returncode != 0:
            log.error("enrich.py failed (rc=%d): %s", r1.returncode, (r1.stderr or r1.stdout)[-600:])
            return False

        train_cmd = [py_exec, "-u", str(ML_DIR / "train_and_rank.py")]
        log.info("Running train_and_rank.py...")
        r2 = subprocess.run(
            train_cmd, cwd=str(REPO_DIR), env=env, capture_output=True, text=True, timeout=600,
            creationflags=no_window,
        )
        if r2.returncode != 0:
            log.error("train_and_rank.py failed (rc=%d): %s", r2.returncode, (r2.stderr or r2.stdout)[-600:])
            return False

        STORE.reload()
        if start_hash:
            HASH_STATE_PATH.write_text(start_hash, encoding="utf-8")
        log.info("Retrain complete in %.1fs.", time.time() - t0)
        return True
    except Exception as e:
        log.exception("Retrain error: %s", e)
        return False
    finally:
        STORE.retraining = False
        TRAIN_LOCK.release()


def watch_loop() -> None:
    consecutive_failures = 0
    next_retry_at = 0.0
    while True:
        try:
            now = time.time()
            last_hash = HASH_STATE_PATH.read_text(encoding="utf-8").strip() if HASH_STATE_PATH.exists() else ""
            cur_hash = file_sha256(MOVIES_MD_PATH)
            needs_initial = not RECS_PATH.exists()
            last_ref = candidates_last_refresh_ts()
            cand_stale = (
                CANDIDATES_PATH.exists()
                and last_ref > 0
                and ((now - last_ref) / 86400.0) >= CANDIDATE_REFRESH_DAYS
            )
            if cur_hash and now >= next_retry_at and (needs_initial or cur_hash != last_hash or cand_stale):
                reason = "initial" if needs_initial else ("weekly-refresh" if cand_stale else "MOVIES.md-changed")
                log.info("Triggering retrain (%s)...", reason)
                if run_retrain(full_refresh=cand_stale):
                    consecutive_failures = 0
                    next_retry_at = 0.0
                else:
                    consecutive_failures += 1
                    backoff_sec = min(600, 60 * (2 ** (consecutive_failures - 1)))
                    next_retry_at = time.time() + backoff_sec
                    log.warning("Retrain failed (attempt %d); retrying in %ds.", consecutive_failures, backoff_sec)
        except Exception as e:
            log.warning("Watcher tick error: %s", e)
        time.sleep(POLL_INTERVAL_SEC)


def udp_discovery_loop() -> None:
    hostname = socket.gethostname()
    reply = f"MF_ML_HERE|{HTTP_PORT}|{hostname}".encode("utf-8")
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind(("0.0.0.0", UDP_PORT))
        log.info("UDP discovery listening on 0.0.0.0:%d (host=%s)", UDP_PORT, hostname)
    except Exception as e:
        log.error("Failed to bind UDP %d: %s", UDP_PORT, e)
        return

    while True:
        try:
            data, addr = sock.recvfrom(256)
            if not is_private_client(addr[0]):
                continue
            if data.strip() == DISCOVER_REQ:
                sock.sendto(reply, addr)
                log.info("Replied to ML UDP discovery from %s:%d", addr[0], addr[1])
        except Exception as e:
            log.warning("UDP discovery error: %s", e)
            time.sleep(1.0)


class MlRequestHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        log.info("HTTP %s - " + fmt, self.client_address[0], *args)

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if not is_private_client(self.client_address[0]):
            self.send_error(403, "LAN only")
            return

        path = self.path.split("?", 1)[0]
        raw, gz, etag, meta, retraining = STORE.snapshot()

        if path == "/ping":
            self._send_json(
                200,
                {
                    "ok": True,
                    "host": socket.gethostname(),
                    "port": HTTP_PORT,
                    "retraining": retraining,
                    "etag": etag,
                    **meta,
                },
            )
            return

        if path == "/ml_recs.json":
            if not etag:
                self._send_json(503, {"ok": False, "error": "Model not trained yet"})
                return
            inm = (self.headers.get("If-None-Match") or "").strip()
            if inm and inm == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                return

            accept_enc = (self.headers.get("Accept-Encoding") or "").lower()
            use_gz = "gzip" in accept_enc and len(gz) > 0
            body = gz if use_gz else raw

            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            if use_gz:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_error(404, "Not found")

    def do_POST(self) -> None:
        if not is_private_client(self.client_address[0]):
            self.send_error(403, "LAN only")
            return
        path = self.path.split("?", 1)[0]
        if path == "/retrain":
            threading.Thread(target=run_retrain, kwargs={"full_refresh": False}, daemon=True).start()
            self._send_json(202, {"ok": True, "status": "retrain_started"})
            return
        self.send_error(404, "Not found")


def main() -> None:
    log.info("Starting Movie Finder ML Watcher & LAN Server (HTTP %d, UDP %d)", HTTP_PORT, UDP_PORT)
    threading.Thread(target=watch_loop, name="md-watcher", daemon=True).start()
    threading.Thread(target=udp_discovery_loop, name="udp-discover", daemon=True).start()

    server = ThreadingHTTPServer(("0.0.0.0", HTTP_PORT), MlRequestHandler)
    server.daemon_threads = True
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log.info("Shutting down ML server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
