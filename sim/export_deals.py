"""把「今天」的偵測結果組成來回票 Deal，輸出給 Next.js（lib/deals.ts）讀。

來回票 = 去程某班 + 回程某班（可跨航空公司，等同買兩張單程）。
兩段的基準與波動都來自混合版偵測器：
    來回基準 M = M去 + M回
    來回波動 S = sqrt(S去² + S回²)        （兩段獨立 → 變異數相加）
    來回 z   = (P去 + P回 − M) / S
Deal Score、標籤、狐狸銳評仍由 lib/scoring.ts 計算 — 產品的「大腦」只有一份。
"""

from __future__ import annotations

from datetime import datetime, timezone

import numpy as np

from . import config as C
from .detect import Scored
from .simulate import SimResult

REMOTE_AIRPORTS = {"DMK"}
HISTORY_DAYS = 30


def _event_info(sim: SimResult, eid: int) -> dict | None:
    if eid < 0:
        return None
    e = sim.events.iloc[eid]
    return dict(
        kind=e["kind"],
        discount=round(1 - float(e["price_mult"]), 3),
        saleFrom=e["obs_start"],
        saleTo=e["obs_end"],
    )


def build_deals(sim: SimResult, sc: Scored, per_route: int = 3) -> list[dict]:
    T = len(sim.obs_dates)
    t = T - 1
    fl = sim.flights
    price = sim.price[:, :, t]
    base = sc.base
    sd = sc.base * sc.sigma  # NT$ 標準差
    d_idx = np.arange(t + 3, t + C.DEAL_HORIZON + 1)  # 3~120 天後出發
    nd = len(d_idx)
    checked_at = datetime.combine(C.AS_OF, datetime.min.time()).replace(hour=1, tzinfo=timezone.utc)
    deals = []

    for r in C.ROUTES:
        key = f"{r.origin}-{r.dest}"
        fo = fl.index[(fl["route"] == key) & (fl["direction"] == "out")].to_numpy()
        fi = fl.index[(fl["route"] == key) & (fl["direction"] == "in")].to_numpy()
        cands = []
        for n in r.trips:
            ri = d_idx + n
            P = price[fo][:, d_idx][:, None, :] + price[fi][:, ri][None, :, :]
            M = base[fo][:, d_idx][:, None, :] + base[fi][:, ri][None, :, :]
            S = np.sqrt(sd[fo][:, d_idx][:, None, :] ** 2 + sd[fi][:, ri][None, :, :] ** 2)
            Z = ((P - M) / S).reshape(-1, nd)
            Zf = np.where(np.isfinite(Z), Z, np.inf)
            best = Zf.argmin(axis=0)
            for j in range(nd):
                k = best[j]
                if not np.isfinite(Zf[k, j]):
                    continue
                a, b = divmod(int(k), len(fi))
                cands.append(
                    dict(z=float(Zf[k, j]), n=n, d=int(d_idx[j]), fo=int(fo[a]), fi=int(fi[b]),
                         P=float(P.reshape(-1, nd)[k, j]), M=float(M.reshape(-1, nd)[k, j]),
                         S=float(S.reshape(-1, nd)[k, j]))
                )
        cands.sort(key=lambda c: c["z"])
        picked: list[dict] = []
        for c in cands:
            if len(picked) >= per_route:
                break
            if picked and c["z"] > -1.5:
                break  # 每條航線一定列最好的一張；第 2、3 張只收「很便宜」以上
                # （從上千種日期×航班組合挑最小 z，本來就會挑到 z≈-1 的正常波動 → 多重比較）
            if any(abs(c["d"] - p["d"]) < 7 for p in picked):
                continue  # 同一波促銷不要洗版：出發日至少差 7 天
            picked.append(c)

        ap = sim.airports[r.dest]
        for c in picked:
            o, i = fl.loc[c["fo"]], fl.loc[c["fi"]]
            dep = str(sim.dep_dates[c["d"]])
            ret = str(sim.dep_dates[c["d"] + c["n"]])
            same = o["airline"] == i["airline"]
            hist_t = range(T - HISTORY_DAYS, T)
            history = []
            for tt in hist_t:
                v = sim.price[c["fo"], c["d"], tt] + sim.price[c["fi"], c["d"] + c["n"], tt]
                history.append(dict(date=str(sim.obs_dates[tt]), price=None if np.isnan(v) else int(v)))
            hist_vals = [h["price"] for h in history[:-1] if h["price"] is not None]
            ev_o = _event_info(sim, int(sim.event_id[c["fo"], c["d"], t]))
            ev_i = _event_info(sim, int(sim.event_id[c["fi"], c["d"] + c["n"], t]))
            expected = float(sim.expected[c["fo"], c["d"], t] + sim.expected[c["fi"], c["d"] + c["n"], t])
            deals.append(
                dict(
                    id=f"{r.origin}-{r.dest}-{dep}-{c['n']}",
                    origin=r.origin,
                    destination=r.dest,
                    destCity=ap["city"],
                    region=ap["region"],
                    departureDate=dep,
                    returnDate=ret,
                    tripLength=c["n"],
                    price=round(c["P"]),
                    historicalMedian=round(c["M"]),
                    historicalMean=round(float(np.mean(hist_vals))) if hist_vals else round(c["M"]),
                    historicalStd=round(c["S"]),
                    sampleSize=int(sc.n[c["fo"], c["d"]] + sc.n[c["fi"], c["d"] + c["n"]]),
                    z=round(c["z"], 2),
                    stops=int(max(o["stops"], i["stops"])),
                    durationMinutes=int(o["duration"]),
                    airline=o["airline"] if same else f"{o['airline']} / {i['airline']}",
                    outbound=dict(flightNo=o["flight_no"], airline=o["airline"], kind=o["kind"],
                                  departTime=o["dep_time"], redEye=bool(o["red_eye"]),
                                  price=int(price[c["fo"], c["d"]])),
                    inbound=dict(flightNo=i["flight_no"], airline=i["airline"], kind=i["kind"],
                                 departTime=i["dep_time"], redEye=bool(i["red_eye"]),
                                 price=int(price[c["fi"], c["d"] + c["n"]])),
                    redEye=bool(o["red_eye"] or i["red_eye"]),
                    lccNoBaggage=bool(o["kind"] == "LCC" or i["kind"] == "LCC"),
                    remoteAirport=r.dest in REMOTE_AIRPORTS,
                    checkedAt=checked_at.isoformat().replace("+00:00", "Z"),
                    priceHistory=history,
                    truth=dict(
                        anomalous=bool(ev_o or ev_i),
                        expectedPrice=round(expected),
                        outbound=ev_o,
                        inbound=ev_i,
                    ),
                )
            )
    return deals
