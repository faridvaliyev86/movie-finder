"""
Train, benchmark (5-fold Stratified CV), interpret, and rank unwatched Movies & TV Shows
for Farid using his enriched ratings from MOVIES.md (read-only).

Models compared on identical out-of-fold splits (strictly zero leakage):
  1. Mean Baseline
  2. IMDb Rating Linear Baseline
  3. Structured + Genre Pairs + Countries + OOF Delta Person TE (RidgeCV on taste delta)
  4. TF-IDF + Structured (RidgeCV on taste delta)
  5. LightGBM (regularized for ~650 samples, trained on taste delta)
  6. Pretrained Sentence-Transformer Embeddings (all-MiniLM-L6-v2) + Structured (RidgeCV on taste delta)
  7. Embedding kNN Taste-Delta (cosine^2 top-15 semantic neighbor delta)
  8. Blended Ensemble (Embeddings+Ridge + TF-IDF+Ridge + LightGBM + Embedding kNN)

Exports compact ranked recommendations to ml/cache/ml_recs.json.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import os
import re
import time
import warnings
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from scipy.stats import spearmanr
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge, RidgeCV
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import MultiLabelBinarizer, StandardScaler

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(__file__).resolve().parent / "cache"
MODELS_DIR = Path(__file__).resolve().parent / "models"
HF_CACHE_DIR = MODELS_DIR / "hf"
RATED_PATH = CACHE_DIR / "rated_enriched.json"
CANDIDATES_PATH = CACHE_DIR / "candidates_enriched.json"
EVAL_REPORT_PATH = CACHE_DIR / "eval_report.json"
EMB_CACHE_PATH = CACHE_DIR / "embeddings_cache.npz"
ML_RECS_OUT_PATH = CACHE_DIR / "ml_recs.json"

os.environ.setdefault("HF_HOME", str(HF_CACHE_DIR))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def parse_awards(text: str) -> tuple[int, int, int]:
    s = (text or "").lower()
    wins = sum(int(m) for m in re.findall(r"(\d+)\s+win", s))
    noms = sum(int(m) for m in re.findall(r"(\d+)\s+nomination", s))
    has_oscar = 1 if ("oscar" in s or "academy award" in s) else 0
    return wins, noms, has_oscar


def split_countries(text: str) -> list[str]:
    if not text:
        return []
    out = []
    for part in str(text).split(","):
        c = part.strip()
        if c:
            out.append(c)
    return out


def extract_genre_pairs(item: dict[str, Any]) -> list[str]:
    gs = sorted({str(g).strip() for g in (item.get("genres") or []) if str(g).strip()})
    return [f"{a}__{b}" for a, b in itertools.combinations(gs, 2)]


def knn_delta_predict(
    train_emb: np.ndarray,
    train_delta: np.ndarray,
    eval_emb: np.ndarray,
    k: int = 15,
    power: float = 2.0,
    prior: float = 0.5,
) -> np.ndarray:
    """Predict taste delta (user_rating - imdb_baseline) from top-k cosine neighbors."""
    k_eff = min(k, len(train_emb))
    sims = eval_emb @ train_emb.T
    out = np.zeros(len(eval_emb), dtype=np.float32)
    for i in range(len(eval_emb)):
        s = sims[i]
        idx = np.argpartition(-s, k_eff - 1)[:k_eff]
        top_s = np.maximum(0.0, s[idx])
        w = top_s ** power
        denom = float(np.sum(w)) + prior
        out[i] = float(np.sum(w * train_delta[idx])) / denom
    return out


def build_rich_text(item: dict[str, Any]) -> str:
    genres = ", ".join(item.get("genres") or [])
    director = ", ".join(item.get("director") or [])
    writer = ", ".join(item.get("writer") or [])
    cast = ", ".join((item.get("cast") or [])[:6])
    country = item.get("country") or ""
    awards = item.get("awards") or ""
    desc = item.get("description") or ""
    typ = "TV Series" if item.get("type") == "series" else "Movie"
    yr = item.get("year") or ""
    return (
        f"{item.get('name', '')} ({yr}). {typ}. "
        f"Genres: {genres}. Director: {director}. Writer: {writer}. "
        f"Cast: {cast}. Country: {country}. Awards: {awards}. "
        f"Synopsis: {desc}"
    )


def extract_numeric_df(items: list[dict[str, Any]]) -> pd.DataFrame:
    rows = []
    for it in items:
        wins, noms, has_oscar = parse_awards(it.get("awards") or "")
        yr = it.get("year")
        rows.append({
            "imdb_rating": it.get("imdb_rating"),
            "year": yr,
            "runtime_min": it.get("runtime_min"),
            "log_popularity": np.log1p(max(0.0, float(it.get("popularity") or 0.0))),
            "is_series": 1.0 if it.get("type") == "series" else 0.0,
            "awards_wins": np.log1p(wins),
            "awards_noms": np.log1p(noms),
            "has_oscar": float(has_oscar),
            "num_genres": float(len(it.get("genres") or [])),
            "desc_len": np.log1p(len(it.get("description") or "")),
            "num_countries": float(len(split_countries(it.get("country") or ""))),
        })
    return pd.DataFrame(rows)


def compute_person_te_features(
    train_items: list[dict[str, Any]],
    train_y: np.ndarray,
    train_delta: np.ndarray,
    eval_items: list[dict[str, Any]],
    prior_weight: float = 5.0,
) -> np.ndarray:
    """Smoothed taste-delta TE + high(>=8)/low(<=5) counts for directors, writers, cast (train only)."""
    global_mean = float(np.mean(train_delta))

    def build_stats(field: str) -> dict[str, tuple[float, int, int, int]]:
        sums: dict[str, float] = defaultdict(float)
        cnts: dict[str, int] = defaultdict(int)
        highs: dict[str, int] = defaultdict(int)
        lows: dict[str, int] = defaultdict(int)
        for it, y, d in zip(train_items, train_y, train_delta):
            for p in it.get(field) or []:
                p = str(p).strip().lower()
                if not p:
                    continue
                sums[p] += float(d)
                cnts[p] += 1
                if y >= 8.0:
                    highs[p] += 1
                elif y <= 5.0:
                    lows[p] += 1
        return {k: (sums[k], cnts[k], highs[k], lows[k]) for k in cnts}

    dir_stats = build_stats("director")
    wri_stats = build_stats("writer")
    cast_stats = build_stats("cast")

    feats = []
    for it in eval_items:
        row_feats = []
        for field, stats in (("director", dir_stats), ("writer", wri_stats), ("cast", cast_stats)):
            vals = []
            high_cnt = 0
            low_cnt = 0
            for p in it.get(field) or []:
                p = str(p).strip().lower()
                if p in stats:
                    s, c, h, l = stats[p]
                    smoothed = (s + prior_weight * global_mean) / (c + prior_weight)
                    vals.append(smoothed)
                    high_cnt += h
                    low_cnt += l
            row_feats.append(float(np.mean(vals)) if vals else global_mean)
            row_feats.append(float(high_cnt))
            row_feats.append(float(low_cnt))
        feats.append(row_feats)
    return np.asarray(feats, dtype=np.float32)


def ndcg_at_k(y_true: np.ndarray, y_pred: np.ndarray, k: int = 25) -> float:
    order = np.argsort(-y_pred)[:k]
    gains = np.maximum(0.0, y_true[order] - 5.0)
    discounts = 1.0 / np.log2(np.arange(2, len(gains) + 2))
    dcg = float(np.sum(gains * discounts))

    ideal_order = np.argsort(-y_true)[:k]
    ideal_gains = np.maximum(0.0, y_true[ideal_order] - 5.0)
    idcg = float(np.sum(ideal_gains * discounts))
    return dcg / idcg if idcg > 0 else 0.0


def evaluate_predictions(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    rmse = float(root_mean_squared_error(y_true, y_pred))
    mae = float(mean_absolute_error(y_true, y_pred))
    sp = float(spearmanr(y_true, y_pred).statistic)
    if np.isnan(sp):
        sp = 0.0
    top25 = np.argsort(-y_pred)[:25]
    p25_8plus = float(np.mean(y_true[top25] >= 8.0))
    top25_mean = float(np.mean(y_true[top25]))
    ndcg25 = ndcg_at_k(y_true, y_pred, k=25)
    return {
        "rmse": round(rmse, 4),
        "mae": round(mae, 4),
        "spearman": round(sp, 4),
        "precision_at_25_8plus": round(p25_8plus, 4),
        "top25_actual_mean": round(top25_mean, 3),
        "ndcg_at_25": round(ndcg25, 4),
    }


def compute_embeddings(texts: list[str]) -> np.ndarray:
    keys = [hashlib.sha1(t.encode("utf-8")).hexdigest()[:16] for t in texts]
    cache: dict[str, np.ndarray] = {}
    if EMB_CACHE_PATH.exists():
        try:
            with np.load(EMB_CACHE_PATH, allow_pickle=False) as z:
                c_keys = z["keys"].tolist()
                c_vecs = z["vecs"]
                for k, v in zip(c_keys, c_vecs):
                    cache[str(k)] = v
        except Exception:
            cache = {}

    missing_idx = [i for i, k in enumerate(keys) if k not in cache]
    if missing_idx:
        from sentence_transformers import SentenceTransformer

        HF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        model_name = "sentence-transformers/all-MiniLM-L6-v2"
        print(
            f"Encoding {len(missing_idx)} new texts with {model_name} "
            f"(cached: {len(texts) - len(missing_idx)})..."
        )
        model = SentenceTransformer(model_name, cache_folder=str(HF_CACHE_DIR))
        new_vecs = model.encode(
            [texts[i] for i in missing_idx],
            batch_size=64,
            show_progress_bar=False,
            normalize_embeddings=True,
            convert_to_numpy=True,
        ).astype(np.float32)
        for idx, vec in zip(missing_idx, new_vecs):
            cache[keys[idx]] = vec
        # Save updated cache atomically
        all_k = np.array(list(cache.keys()), dtype="<U16")
        all_v = np.stack([cache[k] for k in all_k]).astype(np.float32)
        tmp_path = EMB_CACHE_PATH.with_name("embeddings_cache.tmp.npz")
        np.savez(tmp_path, keys=all_k, vecs=all_v)
        tmp_path.replace(EMB_CACHE_PATH)
    else:
        print(f"Loaded all {len(texts)} embeddings from cache ({EMB_CACHE_PATH.name}).")

    return np.stack([cache[k] for k in keys]).astype(np.float32)


def analyze_taste(rated: list[dict[str, Any]]) -> dict[str, Any]:
    ratings = np.array([r["user_rating"] for r in rated], dtype=float)
    imdb = np.array([r["imdb_rating"] for r in rated if r.get("imdb_rating")], dtype=float)
    diffs = [r["user_rating"] - r["imdb_rating"] for r in rated if r.get("imdb_rating")]

    # Genre breakdown (min 8 films)
    g_map: dict[str, list[float]] = defaultdict(list)
    g_diff: dict[str, list[float]] = defaultdict(list)
    for r in rated:
        for g in r.get("genres") or []:
            g_map[g].append(r["user_rating"])
            if r.get("imdb_rating"):
                g_diff[g].append(r["user_rating"] - r["imdb_rating"])
    genre_stats = [
        {
            "genre": g,
            "count": len(vals),
            "avg_rating": round(float(np.mean(vals)), 2),
            "vs_imdb": round(float(np.mean(g_diff[g])), 2) if g_diff[g] else 0.0,
        }
        for g, vals in g_map.items()
        if len(vals) >= 8
    ]
    genre_stats.sort(key=lambda x: x["avg_rating"], reverse=True)

    # Country breakdown (min 6 films)
    c_map: dict[str, list[float]] = defaultdict(list)
    for r in rated:
        for c in split_countries(r.get("country") or ""):
            c_map[c].append(r["user_rating"])
    country_stats = [
        {"country": c, "count": len(vals), "avg_rating": round(float(np.mean(vals)), 2)}
        for c, vals in c_map.items()
        if len(vals) >= 6
    ]
    country_stats.sort(key=lambda x: x["avg_rating"], reverse=True)

    # Director breakdown (min 3 films)
    d_map: dict[str, list[float]] = defaultdict(list)
    for r in rated:
        for d in r.get("director") or []:
            d_map[d].append(r["user_rating"])
    director_stats = [
        {"director": d, "count": len(vals), "avg_rating": round(float(np.mean(vals)), 2)}
        for d, vals in d_map.items()
        if len(vals) >= 3
    ]
    director_stats.sort(key=lambda x: (x["avg_rating"], x["count"]), reverse=True)

    # Decade breakdown
    dec_map: dict[str, list[float]] = defaultdict(list)
    for r in rated:
        yr = r.get("year")
        if not yr:
            continue
        label = "<1980" if yr < 1980 else f"{(yr // 10) * 10}s"
        dec_map[label].append(r["user_rating"])
    decade_order = ["<1980", "1980s", "1990s", "2000s", "2010s", "2020s"]
    decade_stats = [
        {"decade": d, "count": len(dec_map[d]), "avg_rating": round(float(np.mean(dec_map[d])), 2)}
        for d in decade_order
        if dec_map[d]
    ]

    return {
        "total_rated": len(rated),
        "movies_count": sum(1 for r in rated if r.get("type") != "series"),
        "series_count": sum(1 for r in rated if r.get("type") == "series"),
        "mean_rating": round(float(np.mean(ratings)), 2),
        "std_rating": round(float(np.std(ratings)), 2),
        "pct_8_plus": round(float(np.mean(ratings >= 8.0) * 100), 1),
        "mean_imdb": round(float(np.mean(imdb)), 2) if len(imdb) else None,
        "mean_diff_vs_imdb": round(float(np.mean(diffs)), 2) if diffs else None,
        "top_genres": genre_stats[:7],
        "bottom_genres": genre_stats[-5:],
        "top_countries": country_stats[:6],
        "bottom_countries": country_stats[-4:],
        "top_directors": director_stats[:8],
        "decades": decade_stats,
    }


def main() -> None:
    rated: list[dict[str, Any]] = json.loads(RATED_PATH.read_text(encoding="utf-8"))
    candidates: list[dict[str, Any]] = json.loads(CANDIDATES_PATH.read_text(encoding="utf-8"))
    print(f"Loaded {len(rated)} enriched rated items and {len(candidates)} unwatched candidates.")

    y = np.array([float(r["user_rating"]) for r in rated], dtype=np.float32)
    # Stratified bins: <=5, 6, 7, 8, >=9
    y_bins = np.clip(np.round(y).astype(int), 5, 9)

    rated_num_df = extract_numeric_df(rated)
    cand_num_df = extract_numeric_df(candidates)

    rated_texts = [build_rich_text(r) for r in rated]
    cand_texts = [build_rich_text(c) for c in candidates]

    # Pretrained embeddings are fixed (zero label leakage — pretrained on external corpus)
    all_emb = compute_embeddings(rated_texts + cand_texts)
    X_emb_rated = all_emb[: len(rated)]
    X_emb_cand = all_emb[len(rated) :]
    print(f"Computed embeddings: rated={X_emb_rated.shape}, candidates={X_emb_cand.shape}")

    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)

    oof = {
        "mean_baseline": np.zeros(len(rated), dtype=np.float32),
        "imdb_linear": np.zeros(len(rated), dtype=np.float32),
        "structured_ridge": np.zeros(len(rated), dtype=np.float32),
        "tfidf_structured_ridge": np.zeros(len(rated), dtype=np.float32),
        "lightgbm": np.zeros(len(rated), dtype=np.float32),
        "embeddings_structured_ridge": np.zeros(len(rated), dtype=np.float32),
        "knn_delta": np.zeros(len(rated), dtype=np.float32),
    }

    alphas = np.logspace(-1, 4, 30)

    for fold, (tr_idx, va_idx) in enumerate(skf.split(rated, y_bins), start=1):
        tr_items = [rated[i] for i in tr_idx]
        va_items = [rated[i] for i in va_idx]
        y_tr, y_va = y[tr_idx], y[va_idx]

        # 1. Mean baseline
        oof["mean_baseline"][va_idx] = float(np.mean(y_tr))

        # 2. IMDb rating linear baseline (also serves as taste-delta anchor for models 3-7)
        imp_imdb = SimpleImputer(strategy="median")
        imdb_tr = imp_imdb.fit_transform(rated_num_df.iloc[tr_idx][["imdb_rating"]])
        imdb_va = imp_imdb.transform(rated_num_df.iloc[va_idx][["imdb_rating"]])
        m_imdb = Ridge(alpha=1.0).fit(imdb_tr, y_tr)
        base_tr = m_imdb.predict(imdb_tr).astype(np.float32)
        base_va = m_imdb.predict(imdb_va).astype(np.float32)
        oof["imdb_linear"][va_idx] = base_va
        d_tr = y_tr - base_tr

        # Structured features (fit strictly inside fold)
        imp = SimpleImputer(strategy="median")
        scaler = StandardScaler()
        num_tr = scaler.fit_transform(imp.fit_transform(rated_num_df.iloc[tr_idx]))
        num_va = scaler.transform(imp.transform(rated_num_df.iloc[va_idx]))

        # Multi-hot genres (>=3), genre pairs (>=5), & countries (>=3)
        g_counts: dict[str, int] = defaultdict(int)
        c_counts: dict[str, int] = defaultdict(int)
        p_counts: dict[str, int] = defaultdict(int)
        for it in tr_items:
            for g in it.get("genres") or []:
                g_counts[g] += 1
            for c in split_countries(it.get("country") or ""):
                c_counts[c] += 1
            for gp in extract_genre_pairs(it):
                p_counts[gp] += 1
        keep_g = sorted(g for g, cnt in g_counts.items() if cnt >= 3)
        keep_c = sorted(c for c, cnt in c_counts.items() if cnt >= 3)
        keep_p = sorted(gp for gp, cnt in p_counts.items() if cnt >= 5)

        mlb_g = MultiLabelBinarizer(classes=keep_g)
        mlb_c = MultiLabelBinarizer(classes=keep_c)
        mlb_p = MultiLabelBinarizer(classes=keep_p)
        g_tr = mlb_g.fit_transform([[g for g in (it.get("genres") or []) if g_counts[g] >= 3] for it in tr_items])
        g_va = mlb_g.transform([[g for g in (it.get("genres") or []) if g_counts[g] >= 3] for it in va_items])
        c_tr = mlb_c.fit_transform([[c for c in split_countries(it.get("country") or "") if c_counts[c] >= 3] for it in tr_items])
        c_va = mlb_c.transform([[c for c in split_countries(it.get("country") or "") if c_counts[c] >= 3] for it in va_items])
        p_tr = mlb_p.fit_transform([[gp for gp in extract_genre_pairs(it) if p_counts[gp] >= 5] for it in tr_items]) * 0.7
        p_va = mlb_p.transform([[gp for gp in extract_genre_pairs(it) if p_counts[gp] >= 5] for it in va_items]) * 0.7

        # Nested OOF person taste-delta TE (director/writer/cast delta + >=8 and <=5 counts)
        inner_skf = StratifiedKFold(n_splits=4, shuffle=True, random_state=fold)
        tr_bins = y_bins[tr_idx]
        te_tr = np.zeros((len(tr_items), 9), dtype=np.float32)
        for itr, iva in inner_skf.split(tr_items, tr_bins):
            te_tr[iva] = compute_person_te_features(
                [tr_items[i] for i in itr], y_tr[itr], d_tr[itr], [tr_items[i] for i in iva]
            )
        te_va = compute_person_te_features(tr_items, y_tr, d_tr, va_items)
        te_scaler = StandardScaler()
        te_tr_s = te_scaler.fit_transform(te_tr)
        te_va_s = te_scaler.transform(te_va)

        X_struct_tr = np.hstack([num_tr, g_tr, p_tr, c_tr, te_tr_s])
        X_struct_va = np.hstack([num_va, g_va, p_va, c_va, te_va_s])

        # 3. Structured + Genre Pairs + RidgeCV (taste-delta target)
        m_struct = RidgeCV(alphas=alphas).fit(X_struct_tr, d_tr)
        oof["structured_ridge"][va_idx] = base_va + m_struct.predict(X_struct_va)

        # 4. TF-IDF + Structured + RidgeCV (taste-delta target)
        tfidf = TfidfVectorizer(
            max_features=3000, ngram_range=(1, 2), min_df=2, stop_words="english", sublinear_tf=True
        )
        t_tr = tfidf.fit_transform([rated_texts[i] for i in tr_idx])
        t_va = tfidf.transform([rated_texts[i] for i in va_idx])
        X_tf_tr = hstack([csr_matrix(X_struct_tr * 0.5), t_tr * 1.5])
        X_tf_va = hstack([csr_matrix(X_struct_va * 0.5), t_va * 1.5])
        m_tf = RidgeCV(alphas=alphas).fit(X_tf_tr, d_tr)
        oof["tfidf_structured_ridge"][va_idx] = base_va + m_tf.predict(X_tf_va)

        # 5. LightGBM (structured + genre pairs + 16-dim SVD of embeddings, taste-delta target)
        svd = TruncatedSVD(n_components=16, random_state=42)
        emb_svd_tr = svd.fit_transform(X_emb_rated[tr_idx])
        emb_svd_va = svd.transform(X_emb_rated[va_idx])
        X_lgb_tr = np.hstack([X_struct_tr, emb_svd_tr])
        X_lgb_va = np.hstack([X_struct_va, emb_svd_va])
        m_lgb = lgb.LGBMRegressor(
            n_estimators=180,
            learning_rate=0.03,
            num_leaves=7,
            max_depth=3,
            min_child_samples=15,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.7,
            reg_alpha=1.0,
            reg_lambda=5.0,
            random_state=42 + fold,
            verbose=-1,
        )
        m_lgb.fit(X_lgb_tr, d_tr)
        oof["lightgbm"][va_idx] = base_va + m_lgb.predict(X_lgb_va)

        # 6. Pretrained Embeddings + Structured + RidgeCV (taste-delta target)
        X_er_tr = np.hstack([X_struct_tr * 0.35, X_emb_rated[tr_idx] * 2.0])
        X_er_va = np.hstack([X_struct_va * 0.35, X_emb_rated[va_idx] * 2.0])
        m_er = RidgeCV(alphas=alphas).fit(X_er_tr, d_tr)
        oof["embeddings_structured_ridge"][va_idx] = base_va + m_er.predict(X_er_va)

        # 7. Embedding cosine^2 top-15 neighbor taste-delta predictor
        oof["knn_delta"][va_idx] = base_va + knn_delta_predict(
            X_emb_rated[tr_idx], d_tr, X_emb_rated[va_idx], k=15, power=2.0, prior=0.5
        )

    # 8. Out-of-fold nested Ensemble of 4 diverse families (simplex grid minimizing RMSE - 0.30 * NDCG@25)
    ens_keys = ["embeddings_structured_ridge", "tfidf_structured_ridge", "lightgbm", "knn_delta"]
    grid = [
        (a / 20.0, b / 20.0, c / 20.0, (20 - a - b - c) / 20.0)
        for a in range(21)
        for b in range(21 - a)
        for c in range(21 - a - b)
    ]
    G = np.array(grid, dtype=np.float32)
    oof_ens = np.zeros(len(rated), dtype=np.float32)
    learned_weights = []
    for _, (tr_idx, va_idx) in enumerate(skf.split(rated, y_bins)):
        P_tr = np.column_stack([oof[k][tr_idx] for k in ens_keys])
        P_va = np.column_stack([oof[k][va_idx] for k in ens_keys])
        y_fold = y[tr_idx]
        preds_all = P_tr @ G.T
        rmses = np.sqrt(np.mean((preds_all - y_fold[:, None]) ** 2, axis=0))
        # Restrict NDCG selection to the 150 lowest-RMSE weight vectors to prevent overfitting
        cand_idx = np.argsort(rmses)[:150]
        best_i = int(cand_idx[0])
        best_obj = 1e9
        for gi in cand_idx:
            obj = float(rmses[gi]) - 0.30 * ndcg_at_k(y_fold, preds_all[:, gi], k=25)
            if obj < best_obj:
                best_obj = obj
                best_i = int(gi)
        w = G[best_i]
        learned_weights.append(w)
        oof_ens[va_idx] = P_va @ w

    mean_w = np.mean(learned_weights, axis=0)
    mean_w = mean_w / np.sum(mean_w)
    oof["blended_ensemble"] = oof_ens

    # Print CV benchmark table
    results: dict[str, dict[str, float]] = {}
    print("\n=== 5-Fold Stratified Cross-Validation Benchmark (N =", len(rated), ") ===")
    print(f"{'Model':32s} | {'RMSE':>6s} | {'MAE':>6s} | {'Spearman':>8s} | {'P@25(8+)':>8s} | {'Mean@25':>7s} | {'NDCG@25':>7s}")
    print("-" * 92)
    for name, preds in oof.items():
        m = evaluate_predictions(y, preds)
        results[name] = m
        print(
            f"{name:32s} | {m['rmse']:6.4f} | {m['mae']:6.4f} | "
            f"{m['spearman']:8.4f} | {m['precision_at_25_8plus']*100:7.1f}% | "
            f"{m['top25_actual_mean']:7.2f} | {m['ndcg_at_25']:7.4f}"
        )
    print(
        f"Ensemble weights: Embeddings+Ridge={mean_w[0]:.2f}, "
        f"TF-IDF+Ridge={mean_w[1]:.2f}, LightGBM={mean_w[2]:.2f}, kNN-Delta={mean_w[3]:.2f}"
    )

    # Pick winner balancing top-K ranking quality (NDCG@25), global rank (Spearman), and calibration (-RMSE)
    selectable_models = [k for k in results.keys() if k != "mean_baseline"]
    best_model_name = max(
        selectable_models,
        key=lambda k: results[k]["ndcg_at_25"] + results[k]["spearman"] - 0.5 * results[k]["rmse"],
    )
    bm = results[best_model_name]
    print(
        f"\nWinning model: {best_model_name} "
        f"(NDCG@25={bm['ndcg_at_25']:.4f}, P@25={bm['precision_at_25_8plus']*100:.1f}%, "
        f"Mean@25={bm['top25_actual_mean']:.2f}, Spearman={bm['spearman']:.4f}, RMSE={bm['rmse']:.4f})"
    )

    # Fit full models on 100% of rated data and score all candidates (taste-delta target)
    imp_imdb_all = SimpleImputer(strategy="median")
    imdb_all = imp_imdb_all.fit_transform(rated_num_df[["imdb_rating"]])
    imdb_cand = imp_imdb_all.transform(cand_num_df[["imdb_rating"]])
    m_imdb_full = Ridge(alpha=1.0).fit(imdb_all, y)
    base_all = m_imdb_full.predict(imdb_all).astype(np.float32)
    base_cand = m_imdb_full.predict(imdb_cand).astype(np.float32)
    d_all = y - base_all

    imp = SimpleImputer(strategy="median")
    scaler = StandardScaler()
    num_all = scaler.fit_transform(imp.fit_transform(rated_num_df))
    num_cand = scaler.transform(imp.transform(cand_num_df))

    g_counts = defaultdict(int)
    c_counts = defaultdict(int)
    p_counts = defaultdict(int)
    for it in rated:
        for g in it.get("genres") or []:
            g_counts[g] += 1
        for c in split_countries(it.get("country") or ""):
            c_counts[c] += 1
        for gp in extract_genre_pairs(it):
            p_counts[gp] += 1
    keep_g = sorted(g for g, cnt in g_counts.items() if cnt >= 3)
    keep_c = sorted(c for c, cnt in c_counts.items() if cnt >= 3)
    keep_p = sorted(gp for gp, cnt in p_counts.items() if cnt >= 5)

    mlb_g = MultiLabelBinarizer(classes=keep_g)
    mlb_c = MultiLabelBinarizer(classes=keep_c)
    mlb_p = MultiLabelBinarizer(classes=keep_p)
    g_all = mlb_g.fit_transform([[g for g in (it.get("genres") or []) if g_counts[g] >= 3] for it in rated])
    g_cand = mlb_g.transform([[g for g in (it.get("genres") or []) if g_counts[g] >= 3] for it in candidates])
    c_all = mlb_c.fit_transform([[c for c in split_countries(it.get("country") or "") if c_counts[c] >= 3] for it in rated])
    c_cand = mlb_c.transform([[c for c in split_countries(it.get("country") or "") if c_counts[c] >= 3] for it in candidates])
    p_all = mlb_p.fit_transform([[gp for gp in extract_genre_pairs(it) if p_counts[gp] >= 5] for it in rated]) * 0.7
    p_cand = mlb_p.transform([[gp for gp in extract_genre_pairs(it) if p_counts[gp] >= 5] for it in candidates]) * 0.7

    # Out-of-fold taste-delta TE on full rated set, full-train TE on candidates
    te_all = np.zeros((len(rated), 9), dtype=np.float32)
    for tr_i, va_i in skf.split(rated, y_bins):
        te_all[va_i] = compute_person_te_features(
            [rated[i] for i in tr_i], y[tr_i], d_all[tr_i], [rated[i] for i in va_i]
        )
    te_cand = compute_person_te_features(rated, y, d_all, candidates)
    te_scaler = StandardScaler()
    te_all_s = te_scaler.fit_transform(te_all)
    te_cand_s = te_scaler.transform(te_cand)

    X_struct_all = np.hstack([num_all, g_all, p_all, c_all, te_all_s])
    X_struct_cand = np.hstack([num_cand, g_cand, p_cand, c_cand, te_cand_s])

    # Full Embeddings+Ridge (taste-delta)
    m_er_full = RidgeCV(alphas=alphas).fit(
        np.hstack([X_struct_all * 0.35, X_emb_rated * 2.0]), d_all
    )
    pred_er = base_cand + m_er_full.predict(np.hstack([X_struct_cand * 0.35, X_emb_cand * 2.0]))

    # Full TF-IDF+Ridge (taste-delta)
    tfidf_full = TfidfVectorizer(
        max_features=3000, ngram_range=(1, 2), min_df=2, stop_words="english", sublinear_tf=True
    )
    t_all = tfidf_full.fit_transform(rated_texts)
    t_cand = tfidf_full.transform(cand_texts)
    m_tf_full = RidgeCV(alphas=alphas).fit(
        hstack([csr_matrix(X_struct_all * 0.5), t_all * 1.5]), d_all
    )
    pred_tf = base_cand + m_tf_full.predict(hstack([csr_matrix(X_struct_cand * 0.5), t_cand * 1.5]))

    # Full LightGBM (taste-delta)
    svd_full = TruncatedSVD(n_components=16, random_state=42)
    emb_svd_all = svd_full.fit_transform(X_emb_rated)
    emb_svd_cand = svd_full.transform(X_emb_cand)
    m_lgb_full = lgb.LGBMRegressor(
        n_estimators=180,
        learning_rate=0.03,
        num_leaves=7,
        max_depth=3,
        min_child_samples=15,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.7,
        reg_alpha=1.0,
        reg_lambda=5.0,
        random_state=42,
        verbose=-1,
    ).fit(np.hstack([X_struct_all, emb_svd_all]), d_all)
    pred_lgb = base_cand + m_lgb_full.predict(np.hstack([X_struct_cand, emb_svd_cand]))

    # Full Structured Ridge (taste-delta)
    m_struct_full = RidgeCV(alphas=alphas).fit(X_struct_all, d_all)
    pred_struct = base_cand + m_struct_full.predict(X_struct_cand)

    # Full Embedding kNN-Delta
    pred_knn = base_cand + knn_delta_predict(
        X_emb_rated, d_all, X_emb_cand, k=15, power=2.0, prior=0.5
    )

    pred_ens = (
        mean_w[0] * pred_er
        + mean_w[1] * pred_tf
        + mean_w[2] * pred_lgb
        + mean_w[3] * pred_knn
    )

    cand_preds_map = {
        "imdb_linear": base_cand,
        "embeddings_structured_ridge": pred_er,
        "tfidf_structured_ridge": pred_tf,
        "lightgbm": pred_lgb,
        "structured_ridge": pred_struct,
        "knn_delta": pred_knn,
        "blended_ensemble": pred_ens,
    }
    final_scores = np.clip(cand_preds_map.get(best_model_name, pred_ens), 1.0, 10.0)

    # Nearest-neighbor explanation against Farid's 9-10★ favorites in embedding space
    fav_indices = [i for i, r in enumerate(rated) if r["user_rating"] >= 9.0]
    fav_emb = X_emb_rated[fav_indices]
    fav_names = [rated[i]["name"] for i in fav_indices]
    fav_types = [rated[i].get("type", "movie") for i in fav_indices]

    # Precompute cosine similarity (embeddings are L2-normalized)
    sim_matrix = X_emb_cand @ fav_emb.T

    scored_movies = []
    scored_series = []
    today = date.today()
    today_iso = today.isoformat()
    for idx, (cand, score) in enumerate(zip(candidates, final_scores)):
        yr = cand.get("year")
        if yr is not None and int(yr) > today.year:
            continue
        rel = str(cand.get("released") or "")[:10]
        if len(rel) == 10 and rel[4] == "-" and rel[7] == "-" and rel > today_iso:
            continue
        if not cand.get("imdb_rating") or not (cand.get("genres") or []):
            continue
        # Prefer same media type for nearest-neighbor explanation if similarity is close
        sims = sim_matrix[idx].copy()
        ctype = cand.get("type", "movie")
        for j, ft in enumerate(fav_types):
            if ft == ctype:
                sims[j] += 0.04
        top_nn = np.argsort(-sims)[:2]
        similar_to = [fav_names[j] for j in top_nn if sims[j] > 0.25]
        reason = f"Similar to {', '.join(similar_to)}" if similar_to else "Matches your taste profile"

        rec = {
            "id": cand["imdb_id"],
            "title": cand["name"],
            "year": cand.get("year"),
            "type": ctype,
            "imdbRating": round(float(cand["imdb_rating"]), 1) if cand.get("imdb_rating") else None,
            "mlScore": round(float(score), 2),
            "genres": (cand.get("genres") or [])[:4],
            "poster": cand.get("poster") or "",
            "background": cand.get("background") or "",
            "reason": reason,
        }
        if ctype == "series":
            scored_series.append(rec)
        else:
            scored_movies.append(rec)

    scored_movies.sort(key=lambda x: x["mlScore"], reverse=True)
    scored_series.sort(key=lambda x: x["mlScore"], reverse=True)

    def diversify_ranking(items: list[dict[str, Any]], media_type: str) -> list[dict[str, Any]]:
        """
        Keep true mlScore untouched, but prevent selection-biased niche genres
        (Animation, Documentary, Music/Musical) from dominating the top slots of
        Picked for You far above Farid's actual watch share (~9% Animation).
        """
        pool = list(items)
        ordered: list[dict[str, Any]] = []
        anim_gap = 9 if media_type == "movie" else 10
        doc_gap = 12 if media_type == "movie" else 6
        last_anim_pos = -999
        last_doc_pos = -999
        while pool:
            pos = len(ordered)
            picked_idx = None
            for i, it in enumerate(pool):
                gs = set(it.get("genres") or [])
                is_anim = "Animation" in gs
                is_doc = bool(gs & {"Documentary", "Music", "Musical"})
                if is_anim:
                    # Never put Animation at #1 hero slot; keep spacing ~1 per 9-10 slots (~10% share)
                    if pos < 2 or (pos - last_anim_pos) < anim_gap:
                        continue
                if is_doc:
                    if pos < 4 or (pos - last_doc_pos) < doc_gap:
                        continue
                picked_idx = i
                break
            if picked_idx is None:
                picked_idx = 0
            chosen = pool.pop(picked_idx)
            gs = set(chosen.get("genres") or [])
            if "Animation" in gs:
                last_anim_pos = pos
            if gs & {"Documentary", "Music", "Musical"}:
                last_doc_pos = pos
            ordered.append(chosen)
        return ordered

    scored_movies = diversify_ranking(scored_movies, "movie")
    scored_series = diversify_ranking(scored_series, "series")

    print("\n=== Top 15 Unwatched Movie Predictions ===")
    for i, m in enumerate(scored_movies[:15], 1):
        print(
            f"{i:2d}. {m['title']} ({m['year']}) | Pred: {m['mlScore']:.2f} | "
            f"IMDb: {m['imdbRating']} | {', '.join(m['genres'][:2])} | {m['reason']}"
        )

    print("\n=== Top 15 Unwatched TV Show Predictions ===")
    for i, s in enumerate(scored_series[:15], 1):
        print(
            f"{i:2d}. {s['title']} ({s['year']}) | Pred: {s['mlScore']:.2f} | "
            f"IMDb: {s['imdbRating']} | {', '.join(s['genres'][:2])} | {s['reason']}"
        )

    taste = analyze_taste(rated)

    # Export full scored recommendations + watched IMDb IDs to ml/cache/ml_recs.json (served over LAN; never baked into APK)
    watched_ids = sorted({str(r["imdb_id"]).lower() for r in rated if r.get("imdb_id")})
    app_payload = {
        "version": int(time.time()),
        "generatedOn": str(date.today()),
        "trainedOnCount": len(rated),
        "model": best_model_name,
        "cvMetrics": results[best_model_name],
        "watchedIds": watched_ids,
        "movies": [
            {k: m[k] for k in ("id", "title", "year", "type", "imdbRating", "mlScore", "genres", "poster", "background")}
            for m in scored_movies[:600]
        ],
        "series": [
            {k: s[k] for k in ("id", "title", "year", "type", "imdbRating", "mlScore", "genres", "poster", "background")}
            for s in scored_series[:500]
        ],
    }
    tmp_recs = ML_RECS_OUT_PATH.with_suffix(".json.tmp")
    tmp_recs.write_text(
        json.dumps(app_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    tmp_recs.replace(ML_RECS_OUT_PATH)
    print(f"\nExported {len(app_payload['movies'])} movies & {len(app_payload['series'])} series to {ML_RECS_OUT_PATH}")

    # Save detailed evaluation report for inspection
    report = {
        "generatedOn": str(date.today()),
        "benchmark": results,
        "winningModel": best_model_name,
        "ensembleWeights": {
            "embeddings_structured_ridge": round(float(mean_w[0]), 3),
            "tfidf_structured_ridge": round(float(mean_w[1]), 3),
            "lightgbm": round(float(mean_w[2]), 3),
            "knn_delta": round(float(mean_w[3]), 3),
        },
        "tasteProfile": taste,
        "top20Movies": scored_movies[:20],
        "top15Series": scored_series[:15],
    }
    EVAL_REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved detailed eval report to {EVAL_REPORT_PATH}")


if __name__ == "__main__":
    main()
