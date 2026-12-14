"""Demo / 文件用的靜態圖（PNG）。配色照 dataviz 參考色盤：類別色依固定順序取用，
文字一律用中性墨色，格線淡、軸線淡；每張圖的標題都標明「模擬資料」。"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

import matplotlib.dates as mdates  # noqa: E402

from . import config as C  # noqa: E402
from .detect import DETECTOR_LABELS, DETECTORS  # noqa: E402
from .simulate import SimResult, season_curve  # noqa: E402

SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600"]  # 類別色 slot 1-4（固定順序）
INK = "#191919"
INK2 = "#666666"
GRID = "#e7e7e7"
AXIS = "#c2c2c2"
BAND = "#efefef"

plt.rcParams.update(
    {
        "font.sans-serif": ["PingFang HK", "Heiti TC", "Noto Sans CJK TC", "Arial Unicode MS", "DejaVu Sans"],
        "font.family": "sans-serif",
        "axes.unicode_minus": False,
        "figure.dpi": 100,
        "savefig.dpi": 200,
        "axes.edgecolor": AXIS,
        "axes.labelcolor": INK2,
        "axes.titlecolor": INK,
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.grid": True,
        "grid.color": GRID,
        "grid.linewidth": 0.8,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "lines.linewidth": 2,
        "font.size": 11,
    }
)


def _title(ax, title: str, subtitle: str):
    ax.set_title(title, loc="left", fontsize=15, fontweight="bold", pad=26)
    ax.text(0, 1.02, subtitle, transform=ax.transAxes, fontsize=10.5, color=INK2, va="bottom")


def _ntd(ax):
    ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f"NT${v:,.0f}"))


def _md(ax):
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%-m/%-d"))


def _end_label(ax, x, y, text, color):
    ax.annotate(text, (x, y), xytext=(6, 0), textcoords="offset points", va="center", fontsize=10.5,
                color=INK, fontweight="bold")
    ax.plot([x], [y], "o", ms=6, color=color, mec="white", mew=1.5, zorder=5)


def lead_curve_chart(sim: SimResult, out: Path, route="TPE-NRT"):
    fl = sim.flights
    sel = fl[(fl["route"] == route) & (fl["direction"] == "out")]
    classes = {
        "全服務航空・白天": sel.index[(sel["kind"] == "FSC") & ~sel["red_eye"]],
        "廉航・白天": sel.index[(sel["kind"] == "LCC") & ~sel["red_eye"]],
        "廉航・紅眼": sel.index[(sel["kind"] == "LCC") & sel["red_eye"]],
    }
    normal = sim.event_id < 0
    fig, ax = plt.subplots(figsize=(10, 5.6))
    L = np.arange(1, C.HORIZON + 1)
    for (name, idx), color in zip(classes.items(), SERIES):
        # 扣掉季節與星期幾（換算成「離峰平日」等價），只留提前天數的效果；排除促銷
        s = np.stack([season_curve(sim.dep_dates, sim.flights.at[f, "region"], "out") for f in idx])
        p = np.where(normal[idx], sim.price[idx] * np.exp(-s)[:, :, None], np.nan)
        med = []
        for l in L:
            mask = sim.lead == l
            vals = p[:, mask]
            med.append(np.nanmedian(vals) if np.isfinite(vals).any() else np.nan)
        med = pd.Series(med, index=L).rolling(5, center=True, min_periods=1).median()
        ax.plot(L, med.values, color=color)
        _end_label(ax, L[0], med.values[0], name, color)
    ax.set_xlim(C.HORIZON, -18)
    ax.set_xlabel("距出發天數（越往右越接近起飛）")
    _ntd(ax)
    _title(ax, f"假設一：越接近出發越貴，廉航、紅眼本來就便宜 — {route.replace('-', '→')} 單程",
           "模擬資料 · 每條線 = 該類航班所有出發日的中位數，已扣除季節/星期幾並排除促銷（＝離峰平日等價）")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def season_chart(sim: SimResult, out: Path, route="TPE-NRT"):
    fl = sim.flights
    t = len(sim.obs_dates) - 1
    sel = fl[(fl["route"] == route) & (fl["direction"] == "out")]
    d0 = t + 1
    d = np.arange(d0, d0 + C.DEAL_HORIZON)
    dates = sim.dep_dates[d].astype("datetime64[D]").astype(object)
    any_min = np.nanmin(sim.price[sel.index][:, d, t], axis=0)
    fsc = sel.index[sel["kind"] == "FSC"]
    fsc_min = np.nanmin(sim.price[fsc][:, d, t], axis=0)
    fig, ax = plt.subplots(figsize=(10, 5.6))
    shown = {"聖誕跨年", "春節出國潮", "228 連假", "日本櫻花季", "清明兒童節"}
    ymax = np.nanmax(fsc_min) * 1.12
    for s in C.SEASONS:
        if s.label not in shown:
            continue
        ax.axvspan(s.start, s.end, color=BAND, zorder=0)
        ax.text(s.start, ymax, s.label, fontsize=9.5, color=INK2, va="top")
    ax.plot(dates, fsc_min, color=SERIES[0], lw=1.6)
    ax.plot(dates, any_min, color=SERIES[1], lw=1.6)
    _end_label(ax, dates[-1], fsc_min[-1], "最便宜的全服務航空", SERIES[0])
    _end_label(ax, dates[-1], any_min[-1], "最便宜（任一航班）", SERIES[1])
    ax.set_ylim(0, ymax * 1.03)
    ax.set_xlim(dates[0], dates[-1] + (dates[-1] - dates[0]) * 0.22)
    _ntd(ax)
    ax.set_xlabel("出發日")
    _md(ax)
    _title(ax, f"假設二：季節與星期幾 — {C.AS_OF:%Y/%m/%d} 這天看到的 {route.replace('-', '→')} 價格日曆",
           "模擬資料 · 鋸齒 = 週五出發貴、週二三便宜；最左邊偏貴 = 臨近出發")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def pick_example(sim: SimResult, data: dict) -> tuple[int, int, int] | None:
    """挑一張「評估期內被促銷打中、且促銷前後都有觀測」的廉航票當範例。"""
    ev = sim.events
    cand = ev[(ev["kind"] == "閃購促銷") & (ev["t_start"] >= C.WARMUP_DAYS + 8) & (ev["t_end"] <= len(sim.obs_dates) - 5)]
    cand = cand.sort_values("price_mult")
    for _, e in cand.iterrows():
        f_idx, d_idx = np.nonzero((sim.event_id == e["event_id"]).any(axis=2))
        for f, d in zip(f_idx, d_idx):
            if sim.flights.at[f, "kind"] != "LCC" or sim.flights.at[f, "direction"] != "out":
                continue
            if np.isfinite(sim.price[f, d, C.WARMUP_DAYS - 20 :]).sum() >= 45:
                return int(f), int(d), int(e["event_id"])
    return None


def trajectory_chart(sim: SimResult, data: dict, out: Path):
    ex = pick_example(sim, data)
    if ex is None:
        return
    f, d, eid = ex
    fl = sim.flights.loc[f]
    obs = sim.obs_dates.astype("datetime64[D]").astype(object)
    price = sim.price[f, d]
    mask = (data["f"] == f) & (data["d"] == d)
    tt = data["t"][mask]
    z = data["z"]["hybrid"][mask]
    drop = data["drop"]["hybrid"][mask]
    base = price[tt] / (1 - drop)
    flagged = (z <= -2.0) & (drop >= C.DETECT["min_drop"])
    lo, hi = np.nanmin(price), np.nanmax(price)

    fig, ax = plt.subplots(figsize=(10, 5.6))
    # 灰底：這張票被注入異常的每一段期間（模擬真值）
    ev = sim.event_id[f, d]
    for e_id in np.unique(ev[ev >= 0]):
        ts = np.nonzero(ev == e_id)[0]
        ax.axvspan(obs[ts[0]], obs[min(ts[-1] + 1, len(obs) - 1)], color=BAND, zorder=0)
    ax.text(obs[1], hi * 1.12, "灰底 = 真實促銷期間（模擬真值，偵測器看不到）", fontsize=9.5, color=INK2, va="top")
    ax.axvline(obs[C.WARMUP_DAYS], color=AXIS, lw=1, ls="--")
    ax.text(obs[C.WARMUP_DAYS], hi * 1.12, " ← 只累積歷史 ｜ 開始偵測 →", fontsize=9.5, color=INK2, va="top", ha="center",
            bbox=dict(fc="white", ec="none", pad=1))
    ax.step(obs, price, where="post", color=SERIES[0])
    ax.plot(obs[tt], base, color=SERIES[1], lw=2, ls=(0, (4, 2)))
    _end_label(ax, obs[-1], price[-1], "這張票的報價", SERIES[0])
    _end_label(ax, obs[tt][-1], base[-1], "偵測器的「平常價」基準", SERIES[1])
    ax.plot(obs[tt][flagged], price[tt][flagged], "o", ms=9, color=SERIES[2], mec="white", mew=1.8, zorder=6)
    if flagged.any():
        i = int(np.argmax(flagged))
        e = sim.events.iloc[int(ev[tt[i]])]
        ax.annotate(f"偵測到！z = {z[i]:.1f}，比平常便宜 {drop[i]:.0%}\n（真值：{e['kind']} {1 - e['price_mult']:.0%} off）",
                    (obs[tt][i], price[tt][i]), xytext=(-150, -6), textcoords="offset points", fontsize=10.5,
                    color=INK, fontweight="bold", va="center", ha="right",
                    arrowprops=dict(arrowstyle="-", color=AXIS))
    ax.set_xlim(obs[0], obs[-1] + (obs[-1] - obs[0]) * 0.28)
    ax.set_ylim(lo * 0.75, hi * 1.15)
    _ntd(ax)
    _md(ax)
    ax.set_xlabel("觀測日（每天抓一次快照）")
    dep = str(sim.dep_dates[d])
    _title(ax, f"一張票的一生：{fl['dep_from']}→{fl['dep_to']} {fl['airline']} {fl['flight_no']}，{dep} 出發",
           "模擬資料 · 價格隨出發日接近慢慢上漲；促銷那幾天被混合版偵測器標記（綠點）")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def pr_chart(result: dict, out: Path):
    fig, ax = plt.subplots(figsize=(10, 5.6))
    for k, color in zip(DETECTORS, SERIES):
        c = result["curves"][k]
        ax.plot(c["recall"], c["precision"], color=color, label=f"{DETECTOR_LABELS[k]}　AP {c['ap']:.2f}")
    # 圖例依 AP 由高到低排，放在左下空白處
    h, lab = ax.get_legend_handles_labels()
    order = sorted(range(len(DETECTORS)), key=lambda i: -result["curves"][DETECTORS[i]]["ap"])
    ax.legend([h[i] for i in order], [lab[i] for i in order], loc="lower left", frameon=False,
              bbox_to_anchor=(0.0, 0.08), fontsize=10.5, labelcolor=INK, handlelength=1.6)
    ax.axhline(result["pos_rate"], color=AXIS, lw=1, ls="--")
    ax.text(0.01, result["pos_rate"] + 0.015, f"亂猜的 precision（{result['pos_rate']:.1%}）", ha="left",
            fontsize=9.5, color=INK2)
    ax.set_xlim(0, 1.02)
    ax.set_ylim(0, 1.04)
    ax.set_xlabel("Recall：真的促銷/錯誤票價，抓到幾成")
    ax.set_ylabel("Precision：發出的警報，幾成是真的")
    _title(ax, "實驗結果：「跟誰比」決定一切 — 四種基準的 Precision-Recall",
           f"模擬資料 · 評估 {result['n_days']} 天、{result['n_obs']:,} 筆報價，其中 {result['n_pos']:,} 筆被注入異常（ground truth）")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def real_data_chart(snap_dir: Path, out: Path):
    rows = []
    for p in sorted(snap_dir.glob("*.json")):
        s = json.loads(p.read_text())
        ok = tot = 0
        expired = False
        for r in s.get("routes", []):
            for q in r.get("queries", []):
                tot += 1
                src = q.get("sources", {}).get("talordata") or {}
                ok += bool(src.get("ok") and src.get("offerCount", 0) > 0)
                expired |= "expired" in (src.get("error") or "")
        rows.append(dict(date=pd.Timestamp(s["captureDate"]), ok=ok, total=tot, expired=expired))
    df = pd.DataFrame(rows).set_index("date").asfreq("D")
    fig, ax = plt.subplots(figsize=(10, 5.6))
    rate = (df["ok"] / df["total"]).fillna(0)
    ax.bar(df.index, rate * 100, width=0.8, color=SERIES[0], zorder=3)
    missing = df["ok"].isna()
    for dt in df.index[missing]:
        ax.text(dt, 3, "無快照", rotation=90, ha="center", va="bottom", fontsize=9, color=INK2)
    exp = df.index[df["expired"].eq(True)]
    if len(exp):
        ax.axvspan(exp[0] - pd.Timedelta(hours=12), exp[-1] + pd.Timedelta(hours=12), color=BAND, zorder=0)
        ax.text(exp[-1] + pd.Timedelta(hours=12), 99, "方案過期\n（Package has expired）", fontsize=9.5,
                color=INK2, va="top", ha="right")
    ax.set_ylim(0, 105)
    ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f"{v:.0f}%"))
    ax.set_ylabel("當天成功抓到的查詢比例")
    first, last = df.index[0], df.index[-1]
    _title(ax, "真實資料的現況：TalorData 每日成功率一路下滑",
           f"真實快照 data/snapshots/ · {first:%m/%d}–{last:%m/%d} · 每天約 {int(df['total'].max())} 次查詢（航線 × 出發窗）")
    _md(ax)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return df
