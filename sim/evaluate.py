"""用 ground truth 評估偵測器：模擬器知道哪些報價是真的促銷/錯誤票價。

評估期間 = 最後 30 個觀測日（前 60 天只用來累積歷史）。每天、每個有報價的
(航班, 出發日) 都是一筆樣本；被注入異常事件的就是正樣本。

兩個層次：
  報價層級  precision / recall / F1、每天會發出幾則警報
  事件層級  「這次促銷有沒有被抓到」、從開賣到第一次抓到隔了幾天
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import config as C
from .detect import DETECTORS, score_day
from .simulate import SimResult

THRESHOLDS = (-1.0, -1.5, -2.0, -3.0)


def collect(sim: SimResult) -> dict:
    """跑完評估期每一天，收集每筆報價在每個偵測器下的 z 與降幅。"""
    logp = sim.logp
    T = len(sim.obs_dates)
    rows = {k: [] for k in ("t", "f", "d", "truth", "event", "kind")}
    zs = {k: [] for k in DETECTORS}
    drops = {k: [] for k in DETECTORS}
    for t in range(C.WARMUP_DAYS, T):
        obs = np.isfinite(logp[:, :, t])
        f, d = np.nonzero(obs)
        sc = score_day(sim, t, logp)
        ev = sim.event_id[f, d, t]
        rows["t"].append(np.full(len(f), t))
        rows["f"].append(f)
        rows["d"].append(d)
        rows["event"].append(ev)
        rows["truth"].append(ev >= 0)
        price = sim.price[f, d, t]
        for k, s in sc.items():
            zs[k].append(s.z[f, d])
            drops[k].append(1 - price / s.base[f, d])
    out = {k: np.concatenate(v) for k, v in rows.items() if v and k != "kind"}
    out["z"] = {k: np.concatenate(v) for k, v in zs.items()}
    out["drop"] = {k: np.concatenate(v) for k, v in drops.items()}
    return out


def _prf(flag: np.ndarray, truth: np.ndarray, n_days: int) -> dict:
    tp = int((flag & truth).sum())
    fp = int((flag & ~truth).sum())
    fn = int((~flag & truth).sum())
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return dict(tp=tp, fp=fp, fn=fn, precision=prec, recall=rec, f1=f1, alerts_per_day=(tp + fp) / n_days)


def pr_curve(z: np.ndarray, truth: np.ndarray) -> tuple[np.ndarray, np.ndarray, float]:
    """z 越小越異常。回傳 (recall, precision, average precision)。NaN = 永遠不報。"""
    s = np.where(np.isfinite(z), z, np.inf)
    order = np.argsort(s, kind="stable")
    s, y = s[order], truth[order]
    finite = np.isfinite(s)
    tp = np.cumsum(y & finite)
    k = np.arange(1, len(y) + 1)
    prec = tp / k
    rec = tp / max(1, truth.sum())
    # 只在 z 值改變處取點（同分數同進退）
    last = np.r_[np.diff(s) != 0, True] & finite
    rec, prec = rec[last], prec[last]
    ap = float(np.sum(np.diff(np.r_[0.0, rec]) * prec))
    return rec, prec, ap


def event_level(data: dict, sim: SimResult, flag: np.ndarray) -> dict:
    ev = sim.events
    in_eval = ev[(ev["t_start"] >= C.WARMUP_DAYS)]
    first = (
        pd.DataFrame({"event": data["event"][flag], "t": data["t"][flag]})
        .query("event >= 0")
        .groupby("event")["t"]
        .min()
    )
    seen = set(data["event"][data["event"] >= 0])  # 評估期內至少有一筆觀測到的事件
    res = []
    for _, e in in_eval.iterrows():
        if e["event_id"] not in seen:
            continue
        hit = e["event_id"] in first.index
        res.append(
            dict(kind=e["kind"], detected=hit, latency=(first[e["event_id"]] - e["t_start"]) if hit else np.nan)
        )
    df = pd.DataFrame(res)
    if df.empty:
        return dict(events=0, detected=0, recall=0.0, median_latency_days=np.nan, by_kind={})
    by_kind = df.groupby("kind")["detected"].agg(["sum", "count"]).to_dict("index")
    return dict(
        events=int(len(df)),
        detected=int(df["detected"].sum()),
        recall=float(df["detected"].mean()),
        median_latency_days=float(df["latency"].median()),
        by_kind={k: f"{int(v['sum'])}/{int(v['count'])}" for k, v in by_kind.items()},
    )


def evaluate(sim: SimResult, data: dict | None = None) -> dict:
    if data is None:
        data = collect(sim)
    truth = data["truth"]
    n_days = len(sim.obs_dates) - C.WARMUP_DAYS
    min_drop = C.DETECT["min_drop"]
    table = []
    curves = {}
    for k in DETECTORS:
        z = data["z"][k]
        rec, prec, ap = pr_curve(z, truth)
        curves[k] = dict(recall=rec, precision=prec, ap=ap)
        for thr in THRESHOLDS:
            flag = np.nan_to_num(z, nan=np.inf) <= thr
            table.append(dict(detector=k, rule=f"z ≤ {thr}", threshold=thr, **_prf(flag, truth, n_days)))
            flag2 = flag & (data["drop"][k] >= min_drop)
            table.append(
                dict(detector=k, rule=f"z ≤ {thr} 且便宜 ≥ {min_drop:.0%}", threshold=thr,
                     **_prf(flag2, truth, n_days))
            )
    # 預設上線規則：混合版、z ≤ -2（神票門檻）且便宜 ≥ 15%
    z = data["z"]["hybrid"]
    prod_flag = (np.nan_to_num(z, nan=np.inf) <= -2.0) & (data["drop"]["hybrid"] >= min_drop)
    naive_flag = np.nan_to_num(data["z"]["naive"], nan=np.inf) <= -2.0
    return dict(
        n_obs=int(len(truth)),
        n_pos=int(truth.sum()),
        pos_rate=float(truth.mean()),
        n_days=n_days,
        table=pd.DataFrame(table),
        curves=curves,
        events_prod=event_level(data, sim, prod_flag),
        events_naive=event_level(data, sim, naive_flag),
    )
