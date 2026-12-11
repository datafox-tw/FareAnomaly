"""票價模擬器：每條航線 × 每個航班 × 每個出發日，在每個觀測日看到的單程價格。

價格模型（log 空間，全部可加）：

    log 價格 = log 參考價(航線, 航空公司, 時段, 轉機)
             + 季節性(出發日, 區域, 方向) + 星期幾(出發日, 方向)
             + 提前天數曲線(L; FSC/LCC)
             + 固定雜訊(航班, 出發日) + AR(1) 日常波動(航班, 出發日, 觀測日)
             + 航線共同衝擊(航線方向, 觀測日)
             + 異常事件 log(折扣)            ← ground truth，只有模擬器知道
    再量化成 4% 一階的票價階梯，四捨五入到整數 NT$。

輸出是 [航班 F, 出發日 D, 觀測日 T] 的立方體，缺值（還沒開賣/已過期/抓失敗/賣完）為 NaN。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from . import config as C

ROOT = Path(__file__).resolve().parents[1]


def load_airports() -> dict[str, dict]:
    """從 lib/airports.ts 讀目的地基本資料（唯一真相來源）。"""
    src = (ROOT / "lib" / "airports.ts").read_text(encoding="utf-8")
    pat = re.compile(
        r'\{ code: "(\w+)", city: "([^"]+)", country: "([^"]+)", region: "([^"]+)", '
        r'tzOffset: (-?\d+),.*?weekendSuitable: (true|false),.*?baseFare: (\d+), baseDuration: (\d+) \}'
    )
    out = {}
    for m in pat.finditer(src):
        code, city, country, region, tz, wk, fare, dur = m.groups()
        out[code] = dict(
            code=code, city=city, country=country, region=region, tz=int(tz),
            weekend_suitable=wk == "true", base_fare=int(fare), base_duration=int(dur),
        )
    if len(out) < 25:
        raise RuntimeError(f"lib/airports.ts 解析只拿到 {len(out)} 筆，格式可能改了")
    return out


@dataclass
class SimResult:
    flights: pd.DataFrame  # 每列一個航班（含方向），index = 航班編號 f
    dep_dates: np.ndarray  # [D] datetime64[D]
    obs_dates: np.ndarray  # [T] datetime64[D]
    lead: np.ndarray  # [D, T] 距出發天數
    price: np.ndarray  # [F, D, T] float32，NT$，NaN = 沒觀測到
    expected: np.ndarray  # [F, D, T] float32，無雜訊、無事件的期望價（只拿來畫圖/除錯）
    event_id: np.ndarray  # [F, D, T] int32，-1 = 正常；否則對應 events 的列
    events: pd.DataFrame
    airports: dict[str, dict]
    seed: int

    @property
    def logp(self) -> np.ndarray:
        with np.errstate(invalid="ignore"):
            return np.log(self.price)


def _slot(hour: int) -> tuple[float, str]:
    for lo, hi, mult, label in C.SLOT_MULT:
        if lo <= hour < hi:
            return mult, label
    raise ValueError(hour)


def build_flights(airports: dict[str, dict]) -> pd.DataFrame:
    rows = []
    for ri, r in enumerate(C.ROUTES):
        ap = airports[r.dest]
        ow_ref = ap["base_fare"] * C.OW_SHARE * C.ORIGIN_MULT[r.origin]
        for i, (code, t_out, t_in, stops) in enumerate(r.flights):
            name, kind, brand = C.AIRLINES[code]
            for direction, t in (("out", t_out), ("in", t_in)):
                hour = int(t[:2])
                slot_mult, slot_label = _slot(hour)
                duration = (
                    ap["base_duration"]
                    if stops == 0
                    else round(ap["base_duration"] * C.STOP_DURATION_MULT + C.LAYOVER_MIN)
                )
                base = ow_ref * brand * slot_mult * (C.STOP_PRICE_MULT if stops else 1.0)
                num = 100 + (ri * 37 + i * 2) % 800 + (1 if direction == "in" else 0)
                rows.append(
                    dict(
                        route=f"{r.origin}-{r.dest}",
                        route_idx=ri,
                        origin=r.origin,
                        dest=r.dest,
                        direction=direction,
                        dep_from=r.origin if direction == "out" else r.dest,
                        dep_to=r.dest if direction == "out" else r.origin,
                        airline_code=code,
                        airline=name,
                        kind=kind,
                        flight_no=f"{code}{num}",
                        dep_time=t,
                        slot=slot_label,
                        red_eye=slot_label == "紅眼",
                        stops=stops,
                        duration=duration,
                        region=ap["region"],
                        base_price=base,
                    )
                )
    df = pd.DataFrame(rows)
    df["group"] = df["route"] + "|" + df["direction"]  # 航線方向（同一組共用市場衝擊）
    return df


def lead_curve(kind: str, L: np.ndarray) -> np.ndarray:
    p = C.LEAD_CURVE[kind]
    return p["linear"] * (1 - L / C.HORIZON) + p["late"] * np.exp(-L / p["tau"])


def season_curve(dep_dates: np.ndarray, region: str, direction: str) -> np.ndarray:
    s = np.zeros(len(dep_dates))
    for w in C.SEASONS:
        if w.regions and region not in w.regions:
            continue
        if w.direction and w.direction != direction:
            continue
        lo, hi = np.datetime64(w.start), np.datetime64(w.end)
        s += w.bump * ((dep_dates >= lo) & (dep_dates <= hi))
    # 邊緣平滑：假期前後幾天也會跟著漲（3 天斜坡）
    kernel = np.array([1, 2, 3, 2, 1], dtype=float)
    s = np.convolve(s, kernel / kernel.sum(), mode="same")
    wd = (dep_dates.astype("datetime64[D]").view("int64") - 4) % 7  # 1970-01-01 是週四 → Mon=0
    return s + np.asarray(C.DOW[direction])[wd]


def _ar1(rng, shape, sigma, rho, T) -> np.ndarray:
    """沿最後一軸（觀測日）產生平穩 AR(1)。sigma 可 broadcast 到 shape。"""
    out = np.empty(shape + (T,), dtype=np.float32)
    innov = np.sqrt(1 - rho**2)
    out[..., 0] = sigma * rng.standard_normal(shape)
    for t in range(1, T):
        out[..., t] = rho * out[..., t - 1] + sigma * innov * rng.standard_normal(shape)
    return out


def _inject_events(rng, flights, dep_dates, obs_dates, lead, valid) -> tuple[np.ndarray, np.ndarray, pd.DataFrame]:
    F, D, T = len(flights), len(dep_dates), len(obs_dates)
    ev_log = np.zeros((F, D, T), dtype=np.float32)
    ev_id = np.full((F, D, T), -1, dtype=np.int32)
    dep_wd = (dep_dates.view("int64") - 4) % 7
    rows = []

    def apply(fidx, t0, dur, d_lo, d_hi, mult, weekday_only, coverage, kind, route, airline, direction):
        eid = len(rows)
        dmask = np.zeros(D, dtype=bool)
        dmask[max(d_lo, 0) : min(d_hi, D)] = True
        if weekday_only:
            dmask &= dep_wd <= 3
        dmask &= rng.random(D) < coverage  # 不是每個日期都有放促銷艙
        t1 = min(t0 + dur, T)
        if not dmask.any() or t0 >= T:
            return
        lm = np.float32(np.log(mult))
        for f in fidx:
            block = ev_log[f][:, t0:t1]
            sel = dmask[:, None] & valid[:, t0:t1] & (lm < block)  # 多事件重疊時取最深的折扣
            block[sel] = lm
            ev_id[f][:, t0:t1][sel] = eid
        rows.append(
            dict(
                event_id=eid, kind=kind, route=route, airline=airline, direction=direction,
                obs_start=str(obs_dates[t0]), obs_end=str(obs_dates[t1 - 1]),
                travel_start=str(dep_dates[max(d_lo, 0)]), travel_end=str(dep_dates[min(d_hi, D) - 1]),
                price_mult=round(float(mult), 3), weekday_only=bool(weekday_only),
                t_start=t0, t_end=t1 - 1, n_flights=len(fidx),
            )
        )

    fs = C.FLASH_SALE
    # 促銷：以 (航線, 航空公司) 為單位，兩個方向一起打折
    for (route, code), grp in flights.groupby(["route", "airline_code"]):
        kind = grp["kind"].iloc[0]
        n = rng.poisson(T / fs["every_days"][kind])
        for _ in range(n):
            t0 = int(rng.integers(0, T))
            dur = int(rng.integers(fs["duration_days"][0], fs["duration_days"][1] + 1))
            # 出發日索引：觀測日 t0 對應的出發日 index = t0（dep_dates 從 obs_dates[0] 開始）
            start = t0 + int(rng.integers(*fs["travel_start_after"]))
            span = int(rng.integers(*fs["travel_window"]))
            lo, hi = fs["price_mult"][kind]
            apply(
                grp.index.to_numpy(), t0, dur, start, start + span, rng.uniform(lo, hi),
                rng.random() < fs["weekday_only_prob"], rng.uniform(*fs["date_coverage"]),
                "閃購促銷", route, grp["airline"].iloc[0], "both",
            )

    ef = C.ERROR_FARE
    # 錯誤票價：以航線方向為單位，只打中單一航班，很快被修正
    for gname, grp in flights.groupby("group"):
        n = rng.poisson(T / ef["every_days"])
        for _ in range(n):
            f = int(rng.choice(grp.index.to_numpy()))
            t0 = int(rng.integers(0, T))
            dur = int(rng.integers(ef["duration_days"][0], ef["duration_days"][1] + 1))
            start = t0 + int(rng.integers(*ef["travel_start_after"]))
            span = int(rng.integers(*ef["travel_window"]))
            apply(
                [f], t0, dur, start, start + span, rng.uniform(*ef["price_mult"]),
                False, 1.0, "錯誤票價", flights.at[f, "route"], flights.at[f, "airline"],
                flights.at[f, "direction"],
            )
    return ev_log, ev_id, pd.DataFrame(rows)


def simulate(seed: int = C.SEED) -> SimResult:
    rng = np.random.default_rng(seed)
    airports = load_airports()
    flights = build_flights(airports)
    F = len(flights)

    as_of = np.datetime64(C.AS_OF)
    obs_dates = as_of - np.arange(C.OBS_DAYS - 1, -1, -1)  # [T]
    dep_dates = obs_dates[0] + np.arange(C.OBS_DAYS + C.HORIZON)  # [D]
    T, D = len(obs_dates), len(dep_dates)
    lead = (dep_dates[:, None] - obs_dates[None, :]).astype(int)  # [D, T]
    valid = (lead >= 1) & (lead <= C.HORIZON)

    # --- 期望價（無雜訊） ---
    base_log = np.log(flights["base_price"].to_numpy())
    season = np.stack(
        [season_curve(dep_dates, r, d) for r, d in zip(flights["region"], flights["direction"])]
    )  # [F, D]
    lead_c = np.clip(lead, 1, C.HORIZON).astype(float)  # 無效格（還沒開賣/已起飛）先夾住，最後會被遮掉
    curves = {k: lead_curve(k, lead_c) for k in ("FSC", "LCC")}  # [D, T]
    lead_eff = np.stack([curves[k] for k in flights["kind"]])  # [F, D, T]
    mu = (base_log[:, None, None] + season[:, :, None] + lead_eff).astype(np.float32)
    del lead_eff

    # --- 雜訊 ---
    kinds = flights["kind"].to_numpy()
    sig_static = np.array([C.NOISE[k]["static"] for k in kinds], dtype=np.float32)
    sig_dyn = np.array([C.NOISE[k]["dynamic"] for k in kinds], dtype=np.float32)
    static = sig_static[:, None] * rng.standard_normal((F, D)).astype(np.float32)
    dyn = _ar1(rng, (F, D), sig_dyn[:, None], C.NOISE_RHO, T)
    groups = flights["group"].astype("category")
    g_codes = groups.cat.codes.to_numpy()
    market = _ar1(rng, (len(groups.cat.categories),), C.MARKET_SHOCK["sigma"], C.MARKET_SHOCK["rho"], T)

    # --- 異常事件 ---
    ev_log, ev_id, events = _inject_events(rng, flights, dep_dates, obs_dates, lead, valid)

    latent = mu + static[:, :, None] + dyn + market[g_codes][:, None, :] + ev_log
    del dyn

    # --- 票價階梯 + 四捨五入 ---
    step = C.FARE_LADDER_STEP
    offset = rng.random(F).astype(np.float32)[:, None, None]  # 每個航班自己的階梯位置
    q = (np.round(latent / step - offset) + offset) * step
    price = np.round(np.exp(q)).astype(np.float32)
    del q, latent

    # --- 缺值 ---
    miss = np.broadcast_to(~valid, price.shape).copy()
    fail = rng.random((len(groups.cat.categories), T)) < C.COLLECTION_FAIL_RATE  # 整條航線方向當天抓失敗
    miss |= fail[g_codes][:, None, :]
    soldout = (rng.random(price.shape) < C.SOLD_OUT_RATE) & (lead[None] <= 7)
    miss |= soldout
    price[miss] = np.nan

    expected = np.exp(mu).astype(np.float32)
    expected[np.broadcast_to(~valid, expected.shape)] = np.nan
    ev_id[miss] = -1

    return SimResult(
        flights=flights, dep_dates=dep_dates, obs_dates=obs_dates, lead=lead,
        price=price, expected=expected, event_id=ev_id, events=events,
        airports=airports, seed=seed,
    )


def to_long(sim: SimResult, last_days: int | None = None) -> pd.DataFrame:
    """把立方體攤平成「一列一筆觀測」的表 — 這就是真實抓取器應該輸出的 schema。"""
    T = len(sim.obs_dates)
    t_from = 0 if last_days is None else T - last_days
    f, d, t = np.nonzero(~np.isnan(sim.price[:, :, t_from:]))
    t = t + t_from
    fl = sim.flights
    return pd.DataFrame(
        {
            "observed_on": sim.obs_dates[t],
            "route": fl["route"].to_numpy()[f],
            "direction": fl["direction"].to_numpy()[f],
            "dep_from": fl["dep_from"].to_numpy()[f],
            "dep_to": fl["dep_to"].to_numpy()[f],
            "flight_no": fl["flight_no"].to_numpy()[f],
            "airline": fl["airline"].to_numpy()[f],
            "kind": fl["kind"].to_numpy()[f],
            "dep_date": sim.dep_dates[d],
            "dep_time": fl["dep_time"].to_numpy()[f],
            "red_eye": fl["red_eye"].to_numpy()[f],
            "stops": fl["stops"].to_numpy()[f],
            "lead_days": sim.lead[d, t],
            "price_twd": sim.price[f, d, t].astype(int),
            "truth_event_id": sim.event_id[f, d, t],
        }
    )


if __name__ == "__main__":
    s = simulate()
    n_obs = int((~np.isnan(s.price)).sum())
    print(f"航班 {len(s.flights)}（含去回程）· 出發日 {len(s.dep_dates)} · 觀測日 {len(s.obs_dates)} · 觀測 {n_obs:,} 筆")
    print(s.events.groupby("kind").size())
