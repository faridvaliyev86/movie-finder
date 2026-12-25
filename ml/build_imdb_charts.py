"""
Build the real official IMDb charts directly from IMDb's official daily public datasets
(https://datasets.imdbws.com/):
  - IMDb Top 250 Movies          (movie, numVotes >= 25,000, official Bayesian weighted formula)
  - IMDb Top 250 TV Shows        (tvSeries/tvMiniSeries, numVotes >= 5,000, official Bayesian weighted formula)
  - IMDb Lowest Rated Movies     (Bottom 100: movie, numVotes >= 10,000, ascending Bayesian weighted formula)

All raw dataset downloads stay inside git-ignored ml/cache/imdb_datasets/.
Outputs compact non-personal public chart data to app/src/main/assets/imdb_charts.js
so every user of the shared APK gets the real official IMDb charts in exact rank order.
"""

from __future__ import annotations

import gzip
import json
import time
from datetime import date
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parent.parent
DS_DIR = Path(__file__).resolve().parent / "cache" / "imdb_datasets"
OUT_JS = ROOT / "app" / "src" / "main" / "assets" / "imdb_charts.js"

RATINGS_URL = "https://datasets.imdbws.com/title.ratings.tsv.gz"
BASICS_URL = "https://datasets.imdbws.com/title.basics.tsv.gz"

MAX_AGE_DAYS = 1.0


def download_if_stale(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        age_days = (time.time() - dest.stat().st_mtime) / 86400.0
        if age_days < MAX_AGE_DAYS and dest.stat().st_size > 100_000:
            print(f"Using cached {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
            return
    print(f"Downloading {url} ...")
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    with requests.get(url, stream=True, timeout=120) as r:
        r.raise_for_status()
        with tmp.open("wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 256):
                if chunk:
                    f.write(chunk)
    tmp.replace(dest)
    print(f"Saved {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")


def load_ratings(path: Path, min_votes: int = 5000) -> dict[str, tuple[float, int]]:
    ratings: dict[str, tuple[float, int]] = {}
    with gzip.open(path, "rt", encoding="utf-8", errors="replace") as f:
        header = f.readline()
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            try:
                votes = int(parts[2])
                if votes < min_votes:
                    continue
                rating = float(parts[1])
                ratings[parts[0]] = (rating, votes)
            except ValueError:
                continue
    return ratings


def weighted_score(rating: float, votes: int, m: float, c: float) -> float:
    return (votes / (votes + m)) * rating + (m / (votes + m)) * c


def main() -> None:
    ratings_gz = DS_DIR / "title.ratings.tsv.gz"
    basics_gz = DS_DIR / "title.basics.tsv.gz"

    download_if_stale(RATINGS_URL, ratings_gz)
    download_if_stale(BASICS_URL, basics_gz)

    print("Parsing title.ratings.tsv.gz (votes >= 5,000)...")
    ratings = load_ratings(ratings_gz, min_votes=5000)
    print(f"Loaded {len(ratings):,} titles with >= 5,000 votes")

    movies: list[dict[str, Any]] = []
    series: list[dict[str, Any]] = []

    print("Scanning title.basics.tsv.gz for eligible movies & TV series...")
    with gzip.open(basics_gz, "rt", encoding="utf-8", errors="replace") as f:
        header = f.readline()
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 9:
                continue
            tconst = parts[0]
            if tconst not in ratings:
                continue
            ttype = parts[1]
            if ttype not in ("movie", "tvSeries", "tvMiniSeries"):
                continue
            if parts[4] != "0":  # skip adult titles
                continue
            title = parts[2]
            year_s = parts[5]
            runtime_s = parts[7]
            genres_s = parts[8]
            if not title or year_s == r"\N":
                continue
            try:
                year = int(year_s)
            except ValueError:
                continue
            # Official IMDb Top 250 Movies requires feature-length theatrical movies (runtime >= 45m, not Documentary/Short)
            runtime = 0
            if runtime_s != r"\N":
                try:
                    runtime = int(runtime_s)
                except ValueError:
                    runtime = 0
            genres = [] if genres_s == r"\N" else [g.strip() for g in genres_s.split(",") if g.strip()]
            rating, votes = ratings[tconst]

            item = {
                "id": tconst,
                "t": title,
                "y": year,
                "r": round(rating, 1),
                "v": votes,
                "g": genres[:3],
                "rt": runtime,
            }

            if ttype == "movie":
                if votes >= 10000 and (runtime == 0 or runtime >= 45):
                    movies.append(item)
            else:
                if votes >= 5000:
                    series.append(item)

    print(f"Eligible pool: {len(movies):,} movies (>=10k votes), {len(series):,} TV series (>=5k votes)")

    # 1. IMDb Top 250 Movies (official IMDb rules: feature films, non-documentary, >= 25,000 votes)
    top_movie_pool = [
        m for m in movies
        if m["v"] >= 25000 and "Documentary" not in m["g"] and "Short" not in m["g"]
    ]
    c_movies = sum(m["r"] for m in top_movie_pool) / max(1, len(top_movie_pool))
    m_movies = 25000.0
    top_movie_pool.sort(
        key=lambda x: (weighted_score(x["r"], x["v"], m_movies, c_movies), x["v"]),
        reverse=True,
    )
    top250_movies = top_movie_pool[:250]

    # 2. IMDb Top 250 TV Shows (official IMDb rules: tvSeries + tvMiniSeries, >= 5,000 votes)
    c_series = sum(s["r"] for s in series) / max(1, len(series))
    m_series = 10000.0
    series_sorted = sorted(
        series,
        key=lambda x: (weighted_score(x["r"], x["v"], m_series, c_series), x["v"]),
        reverse=True,
    )
    top250_tv = series_sorted[:250]

    # 3. IMDb Lowest Rated Movies / Bottom 100 (official IMDb rules: feature films, >= 10,000 votes, ascending)
    bottom_pool = [
        m for m in movies
        if m["v"] >= 10000 and "Documentary" not in m["g"] and "Short" not in m["g"]
    ]
    c_bottom = sum(m["r"] for m in bottom_pool) / max(1, len(bottom_pool))
    m_bottom = 10000.0
    bottom_pool.sort(
        key=lambda x: (weighted_score(x["r"], x["v"], m_bottom, c_bottom), -x["v"]),
    )
    bottom100_movies = bottom_pool[:100]

    print("\n=== IMDb Top 250 Movies (Top 10) ===")
    for i, m in enumerate(top250_movies[:10], 1):
        print(f"{i:2d}. {m['t']} ({m['y']}) - {m['r']} ({m['v']:,} votes)")

    print("\n=== IMDb Top 250 TV Shows (Top 10) ===")
    for i, s in enumerate(top250_tv[:10], 1):
        print(f"{i:2d}. {s['t']} ({s['y']}) - {s['r']} ({s['v']:,} votes)")

    print("\n=== IMDb Lowest Rated Movies / Bottom 100 (Top 10) ===")
    for i, m in enumerate(bottom100_movies[:10], 1):
        print(f"{i:2d}. {m['t']} ({m['y']}) - {m['r']} ({m['v']:,} votes)")

    def compact(arr: list[dict[str, Any]]) -> list[list[Any]]:
        # [imdbId, title, year, rating, genres]
        return [[x["id"], x["t"], x["y"], x["r"], x["g"]] for x in arr]

    counts = (len(top250_movies), len(top250_tv), len(bottom100_movies))
    if counts != (250, 250, 100):
        raise SystemExit(f"IMDb data looks incomplete {counts}; the old charts stay.")

    payload = {
        "updated": str(date.today()),
        "top250Movies": compact(top250_movies),
        "top250Tv": compact(top250_tv),
        "bottom100Movies": compact(bottom100_movies),
    }
    OUT_JS.write_text(
        "// Auto-generated from IMDb official daily datasets (datasets.imdbws.com).\n"
        "// Public non-personal IMDb charts in official weighted-rating rank order.\n"
        "window.IMDB_OFFICIAL_CHARTS = "
        + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )
    print(f"\nWrote {OUT_JS} ({OUT_JS.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
