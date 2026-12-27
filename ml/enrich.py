"""
Enrich Farid's 641 rated titles from MOVIES.md (read-only) and build an unwatched
candidate pool using IMDb Instant Suggest + Cinemeta metadata APIs.

All caches stay inside ml/cache/ (git-ignored). MOVIES.md is NEVER modified.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import threading
import time
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import requests

MOVIES_MD_PATH = Path(r"D:\Google Drive\Life OS\Library\Movies\MOVIES.md")
CACHE_DIR = Path(__file__).resolve().parent / "cache"
RESOLVE_CACHE_PATH = CACHE_DIR / "imdb_resolve_cache.json"
META_CACHE_PATH = CACHE_DIR / "cinemeta_meta_cache.json"
RATED_OUT_PATH = CACHE_DIR / "rated_enriched.json"
CANDIDATES_OUT_PATH = CACHE_DIR / "candidates_enriched.json"
CANDIDATES_REFRESHED_PATH = CACHE_DIR / "candidates_refreshed_at.txt"

_THREAD_LOCAL = threading.local()


def get_thread_session() -> requests.Session:
    sess = getattr(_THREAD_LOCAL, "session", None)
    if sess is None:
        sess = requests.Session()
        _THREAD_LOCAL.session = sess
    return sess

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json",
}

GENRES = [
    "Action", "Adventure", "Animation", "Biography", "Comedy", "Crime",
    "Documentary", "Drama", "Family", "Fantasy", "History", "Horror",
    "Mystery", "Romance", "Sci-Fi", "Thriller", "War", "Western",
]

RUSSIAN_COUNTRY_RE = re.compile(
    r"\b(russia|russian federation|soviet union|ussr)\b", re.IGNORECASE
)
CYRILLIC_RE = re.compile(r"[\u0400-\u04FF]")


def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.lower().strip()
    s = re.sub(r"['’`]", "", s)
    s = re.sub(r"[^a-z0-9\u0400-\u04ff]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse_year(val: Any) -> int | None:
    if val is None:
        return None
    m = re.search(r"\b(19\d{2}|20\d{2})\b", str(val))
    return int(m.group(1)) if m else None


def parse_runtime_min(val: Any) -> int | None:
    if val is None:
        return None
    s = str(val).lower().strip()
    total = 0
    mh = re.search(r"(\d+)\s*h", s)
    mm = re.search(r"(\d+)\s*m", s)
    if mh:
        total += int(mh.group(1)) * 60
    if mm:
        total += int(mm.group(1))
    if total > 0:
        return total
    m_plain = re.search(r"(\d+)", s)
    return int(m_plain.group(1)) if m_plain else None


def parse_float(val: Any) -> float | None:
    if val is None:
        return None
    try:
        f = float(str(val).strip())
        return f if f > 0 else None
    except (ValueError, TypeError):
        return None


def parse_movies_md(path: Path) -> list[dict[str, Any]]:
    text = path.read_text(encoding="utf-8")
    rows: list[dict[str, Any]] = []
    in_table = False
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("| Title |"):
            in_table = True
            continue
        if in_table:
            if line.startswith("|---"):
                continue
            if not line.startswith("|"):
                if rows:
                    break
                continue
            parts = [p.strip() for p in line.strip("|").split("|")]
            if len(parts) < 6:
                continue
            title, ru_title, year_s, typ, genre, rating_s = parts[:6]
            rated_on = parts[6] if len(parts) > 6 else ""
            kp_id = parts[7] if len(parts) > 7 else ""
            rating = parse_float(rating_s)
            if rating is None or rating < 1.0 or rating > 10.0:
                continue
            media_type = "series" if typ.lower() == "series" else "movie"
            rows.append({
                "title": title,
                "ru_title": ru_title,
                "year": parse_year(year_s),
                "type": media_type,
                "kp_genre": genre.lower().strip(),
                "rating": rating,
                "rated_on": rated_on,
                "kp_id": kp_id,
            })
    return rows


def load_json(path: Path, default: Any) -> Any:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return default
    return default


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def fetch_json(session: requests.Session, url: str, timeout: float = 12.0) -> dict | None:
    for attempt in range(3):
        try:
            r = session.get(url, headers=HEADERS, timeout=timeout)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (429, 500, 502, 503, 504):
                time.sleep(0.5 * (attempt + 1))
                continue
            return None
        except Exception:
            time.sleep(0.3 * (attempt + 1))
    return None


def resolve_imdb_id(session: requests.Session, row: dict[str, Any]) -> dict[str, Any] | None:
    title = row["title"]
    ru_title = row.get("ru_title", "")
    year = row.get("year")
    want_series = row["type"] == "series"

    queries = []
    if title:
        if year:
            queries.append(f"{title} {year}")
        queries.append(title)
    if ru_title and ru_title != title:
        if year:
            queries.append(f"{ru_title} {year}")
        queries.append(ru_title)

    want_nt = norm_title(title)
    want_ru = norm_title(ru_title)

    best: tuple[float, dict[str, Any]] | None = None

    for q in queries:
        encoded = urllib.parse.quote(q)
        url = f"https://v3.sg.media-imdb.com/suggestion/x/{encoded}.json"
        data = fetch_json(session, url, timeout=10.0)
        if not data or not isinstance(data.get("d"), list):
            continue
        for item in data["d"]:
            iid = str(item.get("id", ""))
            if not iid.startswith("tt"):
                continue
            qid = str(item.get("qid", "")).lower()
            is_series = qid in ("tvseries", "tvminiseries")
            is_movie = qid in ("movie", "tvmovie", "video", "short", "tvspecial")
            if not (is_series or is_movie):
                continue

            cand_title = str(item.get("l", ""))
            cand_nt = norm_title(cand_title)
            cand_year = parse_year(item.get("y"))

            score = 0.0
            if cand_nt == want_nt or (want_ru and cand_nt == want_ru):
                score += 10.0
            elif want_nt and (want_nt in cand_nt or cand_nt in want_nt):
                score += 6.0
            else:
                want_words = set(want_nt.split())
                cand_words = set(cand_nt.split())
                if want_words and cand_words:
                    overlap = len(want_words & cand_words) / max(len(want_words), len(cand_words))
                    score += overlap * 5.0

            if year and cand_year:
                diff = abs(year - cand_year)
                if diff == 0:
                    score += 8.0
                elif diff == 1:
                    score += 6.0
                elif diff == 2:
                    score += 3.0
                else:
                    score -= min(10.0, diff * 1.5)

            if want_series and is_series:
                score += 4.0
            elif (not want_series) and is_movie:
                score += 4.0
            else:
                score -= 3.0

            if best is None or score > best[0]:
                best = (score, {
                    "imdb_id": iid,
                    "imdb_title": cand_title,
                    "imdb_year": cand_year,
                    "imdb_qid": qid,
                    "imdb_type": "series" if is_series else "movie",
                    "score": round(score, 2),
                })

        if best and best[0] >= 18.0:
            break

    if best and best[0] >= 7.0:
        return best[1]
    return None


def fetch_cinemeta_meta(
    session: requests.Session, media_type: str, imdb_id: str
) -> dict[str, Any] | None:
    alt_type = "movie" if media_type == "series" else "series"
    for t in (media_type, alt_type):
        url = f"https://v3-cinemeta.strem.io/meta/{t}/{imdb_id}.json"
        data = fetch_json(session, url, timeout=12.0)
        meta = data.get("meta") if isinstance(data, dict) else None
        if isinstance(meta, dict) and meta.get("name"):
            genres = meta.get("genres") or meta.get("genre") or []
            if isinstance(genres, str):
                genres = [g.strip() for g in genres.split(",") if g.strip()]
            director = meta.get("director") or []
            if isinstance(director, str):
                director = [d.strip() for d in director.split(",") if d.strip()]
            writer = meta.get("writer") or []
            if isinstance(writer, str):
                writer = [w.strip() for w in writer.split(",") if w.strip()]
            cast = meta.get("cast") or []
            if isinstance(cast, str):
                cast = [c.strip() for c in cast.split(",") if c.strip()]

            pop = meta.get("popularities") or {}
            pop_score = 0.0
            if isinstance(pop, dict):
                for k in ("moviedb", "stremio", "trakt"):
                    if pop.get(k):
                        try:
                            pop_score = max(pop_score, float(pop[k]))
                        except Exception:
                            pass

            return {
                "imdb_id": imdb_id,
                "type": meta.get("type") or t,
                "name": meta.get("name", ""),
                "year": parse_year(meta.get("year") or meta.get("releaseInfo")),
                "released": str(meta.get("released") or "")[:10],
                "imdb_rating": parse_float(meta.get("imdbRating")),
                "runtime_min": parse_runtime_min(meta.get("runtime")),
                "genres": [str(g).strip() for g in genres if g],
                "director": [str(d).strip() for d in director if d][:5],
                "writer": [str(w).strip() for w in writer if w][:5],
                "cast": [str(c).strip() for c in cast if c][:8],
                "country": str(meta.get("country") or "").strip(),
                "awards": str(meta.get("awards") or "").strip(),
                "description": str(meta.get("description") or "").strip(),
                "poster": str(meta.get("poster") or "").strip(),
                "background": str(meta.get("background") or "").strip(),
                "popularity": round(pop_score, 3),
                "videos_count": len(meta.get("videos") or []),
            }
    return None


def is_russian_film(meta: dict[str, Any]) -> bool:
    country = str(meta.get("country") or "")
    name = str(meta.get("name") or "")
    if RUSSIAN_COUNTRY_RE.search(country):
        return True
    if CYRILLIC_RE.search(name):
        return True
    return False


def is_unreleased_title(meta: dict[str, Any]) -> bool:
    from datetime import date
    today = date.today()
    yr = parse_year(meta.get("year"))
    if yr is not None and yr > today.year:
        return True
    rel = str(meta.get("released") or "")[:10]
    if len(rel) == 10 and rel[4] == "-" and rel[7] == "-" and rel > today.isoformat():
        return True
    if parse_float(meta.get("imdb_rating")) is None:
        return True
    return False


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--incremental",
        action="store_true",
        help="Reuse cached candidate pool if < 7 days old and only filter newly watched titles.",
    )
    args = parser.parse_args()

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    rated_rows = parse_movies_md(MOVIES_MD_PATH)
    print(f"Parsed {len(rated_rows)} rated entries from MOVIES.md")

    resolve_cache: dict[str, Any] = load_json(RESOLVE_CACHE_PATH, {})
    meta_cache: dict[str, Any] = load_json(META_CACHE_PATH, {})

    # 1. Resolve IMDb IDs for all rated rows (skip permanently caching transient None failures)
    to_resolve = []
    for r in rated_rows:
        key = f"{r['type']}|{r['title']}|{r['year']}"
        if not resolve_cache.get(key):
            to_resolve.append((key, r))

    if to_resolve:
        print(f"Resolving IMDb IDs for {len(to_resolve)} rated titles...")
        with ThreadPoolExecutor(max_workers=12) as ex:
            futs = {ex.submit(lambda row: resolve_imdb_id(get_thread_session(), row), r): key for key, r in to_resolve}
            done = 0
            for fut in as_completed(futs):
                key = futs[fut]
                res_val = fut.result()
                if res_val is not None:
                    resolve_cache[key] = res_val
                done += 1
                if done % 100 == 0 or done == len(to_resolve):
                    print(f"  resolved {done}/{len(to_resolve)}")
                    save_json(RESOLVE_CACHE_PATH, resolve_cache)
    else:
        print("All rated IMDb IDs loaded from cache.")

    # 2. Fetch Cinemeta metadata for resolved rated titles
    rated_meta_jobs = []
    for r in rated_rows:
        key = f"{r['type']}|{r['title']}|{r['year']}"
        res = resolve_cache.get(key)
        if res and res.get("imdb_id"):
            mkey = f"{res['imdb_type']}:{res['imdb_id']}"
            if not meta_cache.get(mkey):
                rated_meta_jobs.append((mkey, res["imdb_type"], res["imdb_id"]))

    if rated_meta_jobs:
        print(f"Fetching Cinemeta metadata for {len(rated_meta_jobs)} rated titles...")
        with ThreadPoolExecutor(max_workers=16) as ex:
            futs = {
                ex.submit(lambda t, iid: fetch_cinemeta_meta(get_thread_session(), t, iid), t, iid): mkey
                for mkey, t, iid in rated_meta_jobs
            }
            done = 0
            for fut in as_completed(futs):
                mkey = futs[fut]
                meta_val = fut.result()
                if meta_val is not None:
                    meta_val["_cached_at"] = time.time()
                    meta_cache[mkey] = meta_val
                done += 1
                if done % 100 == 0 or done == len(rated_meta_jobs):
                    print(f"  fetched {done}/{len(rated_meta_jobs)}")
                    save_json(META_CACHE_PATH, meta_cache)

    rated_enriched: list[dict[str, Any]] = []
    watched_ids: set[str] = set()
    watched_title_years: set[tuple[str, str, int | None]] = set()

    for r in rated_rows:
        mtype = r["type"]
        watched_title_years.add((mtype, norm_title(r["title"]), r["year"]))
        if r.get("ru_title"):
            watched_title_years.add((mtype, norm_title(r["ru_title"]), r["year"]))

        key = f"{r['type']}|{r['title']}|{r['year']}"
        res = resolve_cache.get(key)
        meta = None
        if res and res.get("imdb_id"):
            watched_ids.add(res["imdb_id"])
            mkey = f"{res['imdb_type']}:{res['imdb_id']}"
            meta = meta_cache.get(mkey)
            if meta and meta.get("name"):
                watched_title_years.add((res["imdb_type"], norm_title(meta["name"]), meta.get("year")))

        if meta:
            entry = {**meta}
            entry["user_rating"] = r["rating"]
            entry["rated_on"] = r["rated_on"]
            entry["kp_genre"] = r["kp_genre"]
            entry["source_title"] = r["title"]
            entry["source_year"] = r["year"]
            entry["source_type"] = r["type"]
            rated_enriched.append(entry)

    save_json(RATED_OUT_PATH, rated_enriched)
    print(
        f"Enriched {len(rated_enriched)}/{len(rated_rows)} rated titles "
        f"({len(rated_enriched)/max(1, len(rated_rows))*100:.1f}%)"
    )

    # 3. Build or reuse unwatched candidate pool from Cinemeta catalogs
    # Track full-refresh timestamp separately so incremental re-filtering never resets the 7-day refresh clock
    reuse_candidates = False
    if args.incremental and CANDIDATES_OUT_PATH.exists():
        ref_ts = 0.0
        if CANDIDATES_REFRESHED_PATH.exists():
            try:
                ref_ts = float(CANDIDATES_REFRESHED_PATH.read_text(encoding="utf-8").strip())
            except Exception:
                ref_ts = 0.0
        if ref_ts <= 0.0:
            ref_ts = CANDIDATES_OUT_PATH.stat().st_mtime
        age_days = (time.time() - ref_ts) / 86400.0
        if age_days < 7.0:
            reuse_candidates = True

    def is_watched_title_year(mtype: str, title: str, yr: int | None) -> bool:
        nt = norm_title(title)
        if not nt:
            return False
        years = (yr, (yr - 1) if yr else None, (yr + 1) if yr else None)
        return any((mtype, nt, y) in watched_title_years for y in years)

    if reuse_candidates:
        prev_cands = load_json(CANDIDATES_OUT_PATH, [])
        candidates_enriched = []
        for meta in prev_cands:
            iid = str(meta.get("imdb_id") or "")
            if not iid or iid in watched_ids or is_russian_film(meta) or is_unreleased_title(meta):
                continue
            mtype = str(meta.get("type") or "movie")
            if is_watched_title_year(mtype, meta.get("name", ""), meta.get("year")):
                continue
            candidates_enriched.append(meta)
        if len(candidates_enriched) < 50:
            print(
                f"ERROR: Only {len(candidates_enriched)} enriched candidates built (minimum 50 required). "
                "Refusing to overwrite candidates_enriched.json or candidates_refreshed_at.txt.",
                file=sys.stderr,
            )
            sys.exit(1)
        save_json(CANDIDATES_OUT_PATH, candidates_enriched)
        movies_cnt = sum(1 for x in candidates_enriched if x["type"] == "movie")
        series_cnt = sum(1 for x in candidates_enriched if x["type"] == "series")
        print(
            f"Reused cached candidate pool ({movies_cnt} movies, {series_cnt} series; "
            f"filtered against latest MOVIES.md)."
        )
        return

    catalog_urls: list[tuple[str, str]] = []
    for mtype in ("movie", "series"):
        for cat in ("top", "imdbRating"):
            catalog_urls.append((mtype, f"https://v3-cinemeta.strem.io/catalog/{mtype}/{cat}.json"))
            for skip in (100, 200, 300):
                catalog_urls.append(
                    (mtype, f"https://v3-cinemeta.strem.io/catalog/{mtype}/{cat}/skip={skip}.json")
                )
            for g in GENRES:
                catalog_urls.append(
                    (mtype, f"https://v3-cinemeta.strem.io/catalog/{mtype}/{cat}/genre={urllib.parse.quote(g)}.json")
                )

    print(f"Fetching {len(catalog_urls)} Cinemeta catalog feeds for candidate pool...")
    raw_candidates: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=16) as ex:
        futs = {ex.submit(lambda u: fetch_json(get_thread_session(), u, 12.0), url): (mtype, url) for mtype, url in catalog_urls}
        for fut in as_completed(futs):
            mtype, _ = futs[fut]
            data = fut.result()
            if not isinstance(data, dict):
                continue
            for item in data.get("metas") or []:
                iid = str(item.get("imdb_id") or item.get("id") or "")
                if not iid.startswith("tt"):
                    continue
                if iid in watched_ids:
                    continue
                name = str(item.get("name") or "").strip()
                yr = parse_year(item.get("year") or item.get("releaseInfo"))
                cand_type = str(item.get("type") or mtype)
                if not name or CYRILLIC_RE.search(name):
                    continue
                # Skip if already watched by typed title+year (±1)
                if is_watched_title_year(cand_type, name, yr):
                    continue
                rating = parse_float(item.get("imdbRating"))
                if rating is None or rating < 6.5:
                    continue
                if iid not in raw_candidates:
                    raw_candidates[iid] = {
                        "imdb_id": iid,
                        "type": cand_type,
                        "name": name,
                        "year": yr,
                        "imdb_rating": rating,
                    }

    print(f"Collected {len(raw_candidates)} unique unwatched candidates (IMDb >= 6.5)")

    # 4. Fetch full Cinemeta /meta/ for candidates (to get directors, writers, cast, country, awards, plot)
    now_ts = time.time()
    cur_year = time.gmtime(now_ts).tm_year
    cand_jobs = []
    for iid, c in raw_candidates.items():
        mkey = f"{c['type']}:{iid}"
        cached = meta_cache.get(mkey)
        if not cached:
            cand_jobs.append((mkey, c["type"], iid))
            continue
        cached_at = float(cached.get("_cached_at") or 0)
        cand_yr = int(c.get("year") or cached.get("year") or 0)
        max_age = 7 * 86400 if cand_yr >= cur_year - 1 else 30 * 86400
        if now_ts - cached_at > max_age:
            cand_jobs.append((mkey, c["type"], iid))

    if cand_jobs:
        print(f"Fetching full Cinemeta metadata for {len(cand_jobs)} candidates...")
        with ThreadPoolExecutor(max_workers=20) as ex:
            futs = {
                ex.submit(lambda t, iid: fetch_cinemeta_meta(get_thread_session(), t, iid), t, iid): mkey
                for mkey, t, iid in cand_jobs
            }
            done = 0
            for fut in as_completed(futs):
                mkey = futs[fut]
                meta_val = fut.result()
                if meta_val is not None:
                    meta_val["_cached_at"] = time.time()
                    meta_cache[mkey] = meta_val
                done += 1
                if done % 250 == 0 or done == len(cand_jobs):
                    print(f"  fetched {done}/{len(cand_jobs)}")
                    save_json(META_CACHE_PATH, meta_cache)

    candidates_enriched: list[dict[str, Any]] = []
    skipped_russian = 0
    for iid, c in raw_candidates.items():
        mkey = f"{c['type']}:{iid}"
        meta = meta_cache.get(mkey)
        if not meta:
            continue
        if not meta.get("imdb_rating") or meta["imdb_rating"] < 6.5:
            continue
        if is_russian_film(meta):
            skipped_russian += 1
            continue
        if is_unreleased_title(meta):
            continue
        # Double-check against watched titles after full metadata name/year is loaded
        mtype = str(meta.get("type") or c["type"])
        if is_watched_title_year(mtype, meta.get("name", ""), meta.get("year")):
            continue
        candidates_enriched.append(meta)

    if len(candidates_enriched) < 50:
        print(
            f"ERROR: Only {len(candidates_enriched)} enriched candidates built (minimum 50 required). "
            "Refusing to overwrite candidates_enriched.json or candidates_refreshed_at.txt.",
            file=sys.stderr,
        )
        sys.exit(1)

    save_json(CANDIDATES_OUT_PATH, candidates_enriched)
    CANDIDATES_REFRESHED_PATH.write_text(str(time.time()), encoding="utf-8")
    movies_cnt = sum(1 for x in candidates_enriched if x["type"] == "movie")
    series_cnt = sum(1 for x in candidates_enriched if x["type"] == "series")
    print(
        f"Saved {len(candidates_enriched)} enriched candidates "
        f"({movies_cnt} movies, {series_cnt} series; excluded {skipped_russian} Russian/Soviet titles)."
    )


if __name__ == "__main__":
    main()
