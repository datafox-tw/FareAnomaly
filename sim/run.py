"""一鍵跑完整條管線：模擬 → 異常偵測 → 用 ground truth 評估 → 畫圖 → 匯出給網站。

    python3 -m sim.run                      # 基準情境，會更新 data/sim/ 與 docs/simulation/
    python3 -m sim.run --scenario hard      # 困難情境（折扣較淺、雜訊較大），只輸出評估數字
    python3 -m sim.run --seed 7             # 換亂數種子看結果穩不穩
    python3 -m sim.run --as-of 2026-12-15   # 把「今天」設成指定日期重新產生（網站的最後更新日跟著變）
"""

from __future__ import annotations

import argparse
import json
import time
import warnings
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np

from . import config as C

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "sim"
DOCS = ROOT / "docs" / "simulation"


def apply_scenario(name: str):
    """敏感度分析：在不改程式的前提下，改變「異常有多明顯」。"""
    if name == "baseline":
        return
    if name == "hard":
        C.FLASH_SALE["price_mult"] = {"LCC": (0.70, 0.85), "FSC": (0.78, 0.88)}
        C.ERROR_FARE["price_mult"] = (0.55, 0.70)
        for k in C.NOISE:
            C.NOISE[k] = {kk: v * 1.5 for kk, v in C.NOISE[k].items()}
        return
    raise SystemExit(f"未知情境：{name}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scenario", default="baseline", choices=["baseline", "hard"])
    ap.add_argument("--seed", type=int, default=C.SEED)
    ap.add_argument("--no-export", action="store_true", help="不更新網站資料與圖")
    ap.add_argument("--as-of", type=date.fromisoformat, default=C.AS_OF,
                    help=f"模擬的「今天」（最後一個觀測日），預設 {C.AS_OF}")
    args = ap.parse_args()
    C.AS_OF = args.as_of
    warnings.simplefilter("ignore", RuntimeWarning)
    apply_scenario(args.scenario)
    export = args.scenario == "baseline" and args.seed == C.SEED and not args.no_export

    from .charts import lead_curve_chart, pr_chart, real_data_chart, season_chart, trajectory_chart
    from .detect import DETECTOR_LABELS, score_day
    from .evaluate import collect, evaluate
    from .export_deals import build_deals
    from .simulate import simulate, to_long

    t0 = time.time()
    sim = simulate(args.seed)
    n_obs = int(np.isfinite(sim.price).sum())
    print(f"[1/4] 模擬完成：{len(C.ROUTES)} 條航線、{len(sim.flights)} 個航班（含去回程）、"
          f"{n_obs:,} 筆報價、{len(sim.events)} 個異常事件（{time.time() - t0:.1f}s）")

    data = collect(sim)
    res = evaluate(sim, data)
    tbl = res["table"]
    print(f"[2/4] 評估完成：{res['n_obs']:,} 筆報價，正樣本 {res['n_pos']:,}（{res['pos_rate']:.1%}）")
    show = tbl[tbl["threshold"].isin([-1.5, -2.0])]
    for _, r in show.iterrows():
        print(f"      {DETECTOR_LABELS[r['detector']]:<16} {r['rule']:<20} "
              f"P={r['precision']:.2f} R={r['recall']:.2f} F1={r['f1']:.2f} 警報/天={r['alerts_per_day']:.0f}")
    for k, c in res["curves"].items():
        print(f"      AP {DETECTOR_LABELS[k]:<16} {c['ap']:.3f}")
    print(f"      事件層級（上線規則）：{res['events_prod']}")
    print(f"      事件層級（天真版 z≤-2）：{res['events_naive']}")

    DATA.mkdir(parents=True, exist_ok=True)
    prod = tbl[(tbl["detector"] == "hybrid") & (tbl["threshold"] == -2.0) & tbl["rule"].str.contains("且")].iloc[0]
    metrics = dict(
        scenario=args.scenario,
        seed=args.seed,
        n_obs=res["n_obs"],
        n_pos=res["n_pos"],
        pos_rate=round(res["pos_rate"], 4),
        eval_days=res["n_days"],
        average_precision={k: round(v["ap"], 3) for k, v in res["curves"].items()},
        table=[
            {**{k: r[k] for k in ("detector", "rule", "tp", "fp", "fn")},
             **{k: round(float(r[k]), 3) for k in ("precision", "recall", "f1", "alerts_per_day")}}
            for _, r in tbl.iterrows()
        ],
        events_prod=res["events_prod"],
        events_naive=res["events_naive"],
    )
    out_metrics = DATA / f"metrics-{args.scenario}{'' if args.seed == C.SEED else f'-seed{args.seed}'}.json"
    out_metrics.write_text(json.dumps(metrics, ensure_ascii=False, indent=2, default=float))
    print(f"      → {out_metrics.relative_to(ROOT)}")

    if not export:
        return

    DOCS.mkdir(parents=True, exist_ok=True)
    lead_curve_chart(sim, DOCS / "01-lead-curve.png")
    season_chart(sim, DOCS / "02-season-calendar.png")
    trajectory_chart(sim, data, DOCS / "03-ticket-trajectory.png")
    pr_chart(res, DOCS / "04-pr-curves.png")
    real_data_chart(ROOT / "data" / "snapshots", DOCS / "05-real-data-success.png")
    print(f"[3/4] 圖表 → {DOCS.relative_to(ROOT)}/")

    t = len(sim.obs_dates) - 1
    sc = score_day(sim, t)["hybrid"]
    deals = build_deals(sim, sc)
    meta = dict(
        dataMode="simulated",
        asOf=str(C.AS_OF),
        seed=args.seed,
        scenario=args.scenario,
        generatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        detector="hybrid",
        rule=f"混合版 z ≤ -2 且比基準便宜 ≥ {C.DETECT['min_drop']:.0%}",
        routes=len(C.ROUTES),
        flights=len(sim.flights),
        observations=n_obs,
        events=len(sim.events),
        eval=dict(
            precision=round(float(prod["precision"]), 3),
            recall=round(float(prod["recall"]), 3),
            ap=round(res["curves"]["hybrid"]["ap"], 3),
            eventRecall=round(res["events_prod"]["recall"], 3),
            evalEvents=res["events_prod"]["events"],
            evalDays=res["n_days"],
            naiveAp=round(res["curves"]["naive"]["ap"], 3),
        ),
    )
    (DATA / "deals.json").write_text(json.dumps(dict(meta=meta, deals=deals), ensure_ascii=False, indent=1))
    sim.events.drop(columns=["t_start", "t_end"]).to_csv(DATA / "events.csv", index=False)
    sample = to_long(sim, last_days=3)
    sample = sample[(sample["route"] == "TPE-NRT") & (sample["direction"] == "out")]
    sample.to_csv(DATA / "sample_observations.csv", index=False)
    n_anom = sum(d["truth"]["anomalous"] for d in deals)
    print(f"[4/4] 匯出 {len(deals)} 張來回票（其中 {n_anom} 張真的含促銷/錯誤票價）→ data/sim/deals.json")
    print(f"完成（{time.time() - t0:.1f}s）")


if __name__ == "__main__":
    main()
