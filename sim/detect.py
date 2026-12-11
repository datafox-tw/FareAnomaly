"""異常偵測器：z-score 的核心問題是「今天的價格要跟誰比」。這裡做四種答案。

    naive       天真版：整條航線（同方向）過去 60 天所有票價的平均/標準差。
                → 紅眼、廉航、淡季、早鳥天生就便宜，會被誤判成「異常」。
    peer        同類版：同一個航班、同一個提前天數區間，過去 60 天的中位數/MAD。
                → 修掉航空公司/時段/提前天數，但修不掉季節（春節 vs 一月淡季）。
    trajectory  軌跡版：同一張票（同航班、同出發日）自己過去 28 天的中位數/MAD。
                → 季節自動對齊；但 σ 只反映日常小波動，很小的變動 z 就很大，
                  而且越接近出發越貴的趨勢會讓基準偏低。
    hybrid      混合版：先用同類版估出「這個航班的提前天數曲線」把趨勢扣掉，
                再拿同一張票自己的歷史當基準（季節對齊）；σ 用這個航班
                去趨勢後的整體波動（同類票平常會差多少）。歷史不足 8 筆時退回同類版。

全部用 log 價格 + 穩健統計（中位數、MAD），避免促銷期間的低價把基準拖下去。
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass

import numpy as np

from . import config as C
from .simulate import SimResult

DETECTORS = ("naive", "peer", "trajectory", "hybrid")
DETECTOR_LABELS = {
    "naive": "天真版（整條航線）",
    "peer": "同類版（同航班×提前天數）",
    "trajectory": "軌跡版（同一張票的歷史）",
    "hybrid": "混合版（去趨勢＋自身軌跡）",
}

P = C.DETECT
BUCKETS = P["lead_buckets"]
EDGES = np.array([hi for _, hi in BUCKETS])
CENTERS = np.array([(lo + hi) / 2 for lo, hi in BUCKETS])
MAD_K = 1.4826  # MAD → 常態分布 σ


@dataclass
class Scored:
    z: np.ndarray  # [F, D] 今天的 z；NaN = 今天沒報價或基準不足
    base: np.ndarray  # [F, D] 基準價（NT$，「平常約」）
    sigma: np.ndarray  # [F, D] 基準的 log 標準差（≈ 相對波動）
    n: np.ndarray  # [F, D] 基準樣本數

    def drop(self, price_today: np.ndarray) -> np.ndarray:
        """比基準便宜幾 %（正值 = 便宜）。"""
        return 1 - price_today / self.base


def bucket_of(lead: np.ndarray) -> np.ndarray:
    return np.searchsorted(EDGES, lead, side="left").clip(0, len(EDGES) - 1)


def _robust(x: np.ndarray, axis: int):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        med = np.nanmedian(x, axis=axis)
        mad = np.nanmedian(np.abs(x - np.expand_dims(med, axis)), axis=axis) * MAD_K
    n = np.isfinite(x).sum(axis=axis)
    return med, mad, n


def _interp_weights() -> np.ndarray:
    """[HORIZON+1, n_bucket]：把每個區間的中位數線性內插成平滑的提前天數曲線。"""
    L = np.arange(C.HORIZON + 1, dtype=float)
    eye = np.eye(len(CENTERS))
    return np.stack([np.interp(L, CENTERS, eye[b]) for b in range(len(CENTERS))], axis=1)


_W = _interp_weights()


def _fill_buckets(m: np.ndarray) -> np.ndarray:
    """某些提前天數區間沒資料 → 用最近的區間補（先往後再往前）。"""
    m = m.copy()
    for b in range(1, m.shape[1]):
        m[:, b] = np.where(np.isnan(m[:, b]), m[:, b - 1], m[:, b])
    for b in range(m.shape[1] - 2, -1, -1):
        m[:, b] = np.where(np.isnan(m[:, b]), m[:, b + 1], m[:, b])
    return m


def score_day(sim: SimResult, t: int, logp: np.ndarray | None = None) -> dict[str, Scored]:
    """用「第 t 天以前」的資料替第 t 天的每個報價打分數（不偷看未來）。"""
    if logp is None:
        logp = sim.logp
    F, D, _ = logp.shape
    floor = P["sigma_floor"]
    today = logp[:, :, t]
    lead_t = sim.lead[:, t]
    b_t = bucket_of(lead_t)  # [D]
    out: dict[str, Scored] = {}

    # ---------- naive ----------
    pw = P["peer_window"]
    t_lo = max(0, t - pw)
    win_p = sim.price[:, :, t_lo:t]
    g = sim.flights["group"].to_numpy()
    mean = np.full(F, np.nan)
    std = np.full(F, np.nan)
    cnt = np.zeros(F)
    for grp in np.unique(g):
        idx = np.nonzero(g == grp)[0]
        vals = win_p[idx]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            mean[idx], std[idx] = np.nanmean(vals), np.nanstd(vals)
        cnt[idx] = np.isfinite(vals).sum()
    base = np.broadcast_to(mean[:, None], (F, D))
    out["naive"] = Scored(
        z=(np.exp(today) - mean[:, None]) / std[:, None],
        base=base,
        sigma=np.broadcast_to((std / mean)[:, None], (F, D)),
        n=np.broadcast_to(cnt[:, None], (F, D)),
    )

    # ---------- peer ----------
    win = logp[:, :, t_lo:t]  # [F, D, w]
    B = bucket_of(sim.lead[:, t_lo:t])  # [D, w]
    nb = len(BUCKETS)
    pm = np.full((F, nb), np.nan)
    psd = np.full((F, nb), np.nan)
    pn = np.zeros((F, nb))
    for b in range(nb):
        vals = np.where(B[None] == b, win, np.nan).reshape(F, -1)
        pm[:, b], psd[:, b], pn[:, b] = _robust(vals, axis=1)
    peer_sig = np.maximum(psd[:, b_t], floor)
    out["peer"] = Scored(
        z=(today - pm[:, b_t]) / peer_sig,
        base=np.exp(pm[:, b_t]),
        sigma=peer_sig,
        n=pn[:, b_t],
    )

    # ---------- trajectory ----------
    tw = P["traj_window"]
    hist = logp[:, :, max(0, t - tw) : t]
    tm, tsd, tn = _robust(hist, axis=2)
    ok = tn >= P["traj_min_obs"]
    tsig = np.maximum(tsd, floor)
    out["trajectory"] = Scored(
        z=np.where(ok, (today - tm) / tsig, np.nan),
        base=np.exp(tm),
        sigma=tsig,
        n=tn,
    )

    # ---------- hybrid ----------
    curve = _fill_buckets(pm) @ _W.T  # [F, HORIZON+1]：這個航班的提前天數曲線
    lead_win = np.clip(sim.lead[:, t_lo:t], 0, C.HORIZON)
    resid_win = win - curve[:, lead_win]  # 去趨勢後的殘差（含季節）
    _, rsd, _ = _robust(resid_win.reshape(F, -1), axis=1)  # 同類票去趨勢後平常會差多少
    hsig_f = np.maximum(rsd, floor)
    hist_lead = np.clip(sim.lead[:, max(0, t - tw) : t], 0, C.HORIZON)
    r_hist = hist - curve[:, hist_lead]
    r_today = today - curve[:, np.clip(lead_t, 0, C.HORIZON)]
    rm, _, rn = _robust(r_hist, axis=2)
    ok = rn >= P["traj_min_obs"]
    base_log = np.where(ok, curve[:, np.clip(lead_t, 0, C.HORIZON)] + rm, pm[:, b_t])
    sig = np.where(ok, hsig_f[:, None], peer_sig)
    z = np.where(ok, (r_today - rm) / hsig_f[:, None], out["peer"].z)
    out["hybrid"] = Scored(z=z, base=np.exp(base_log), sigma=sig, n=np.where(ok, rn, pn[:, b_t]))
    return out
