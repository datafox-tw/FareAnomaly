// 真實票價收集紀錄（data/snapshots/*.json）的摘要。
// 只在伺服器端（build time）讀檔，數字直接從快照算，不寫死在頁面上。

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CollectionDay {
  date: string; // YYYY-MM-DD
  ok: number; // 成功拿到報價的查詢數
  total: number; // 當天查詢數（航線 × 出發窗）
  offers: number; // 成功查詢拿到的航班報價數
  expired: boolean; // 資料源回 Package has expired
  missing: boolean; // 當天沒有快照檔
}

export interface CollectionSummary {
  days: CollectionDay[];
  firstDay: string;
  lastDataDay: string; // 最後一天有拿到報價
  lastSnapshotDay: string;
  snapshotDays: number; // firstDay … lastDataDay 之間有快照的天數
  daysWithData: number;
  totalOffers: number;
  routes: number;
  queriesPerDay: number;
  expiredFrom: string | null;
  /** 依成功率分期（連續 3 天以上低於 50% 視為品質轉差） */
  periods: { from: string; to: string; okRate: number }[];
}

interface Snapshot {
  captureDate: string;
  routes?: { queries?: { sources?: { talordata?: { ok?: boolean; offerCount?: number; error?: string } } }[] }[];
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function load(): CollectionSummary {
  const dir = join(process.cwd(), "data", "snapshots");
  const byDate = new Map<string, CollectionDay>();
  let routes = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const s = JSON.parse(readFileSync(join(dir, f), "utf8")) as Snapshot;
    const day: CollectionDay = { date: s.captureDate, ok: 0, total: 0, offers: 0, expired: false, missing: false };
    routes = Math.max(routes, s.routes?.length ?? 0);
    for (const r of s.routes ?? [])
      for (const q of r.queries ?? []) {
        const t = q.sources?.talordata ?? {};
        day.total += 1;
        const good = Boolean(t.ok && (t.offerCount ?? 0) > 0);
        day.ok += good ? 1 : 0;
        day.offers += good ? t.offerCount ?? 0 : 0;
        day.expired ||= (t.error ?? "").includes("expired");
      }
    byDate.set(day.date, day);
  }

  const dates = [...byDate.keys()].sort();
  const firstDay = dates[0];
  const lastSnapshotDay = dates[dates.length - 1];
  const days: CollectionDay[] = [];
  for (let d = firstDay; d <= lastSnapshotDay; d = addDays(d, 1))
    days.push(byDate.get(d) ?? { date: d, ok: 0, total: 0, offers: 0, expired: false, missing: true });

  const withData = days.filter((d) => d.ok > 0);
  const lastDataDay = withData[withData.length - 1]?.date ?? firstDay;
  const active = days.filter((d) => d.date <= lastDataDay && !d.missing);

  // 第一次「連續 3 天成功率 < 50%」的起點，切成前後兩期。
  let breakAt = -1;
  for (let i = 0; i + 2 < active.length; i++)
    if ([0, 1, 2].every((k) => active[i + k].ok / active[i + k].total < 0.5)) {
      breakAt = i;
      break;
    }
  const rate = (xs: CollectionDay[]) => xs.reduce((a, d) => a + d.ok, 0) / Math.max(1, xs.reduce((a, d) => a + d.total, 0));
  const parts = breakAt > 0 ? [active.slice(0, breakAt), active.slice(breakAt)] : [active];
  const periods = parts.map((p) => ({ from: p[0].date, to: p[p.length - 1].date, okRate: rate(p) }));

  return {
    days,
    firstDay,
    lastDataDay,
    lastSnapshotDay,
    snapshotDays: active.length,
    daysWithData: withData.length,
    totalOffers: days.reduce((a, d) => a + d.offers, 0),
    routes,
    queriesPerDay: Math.max(...days.map((d) => d.total)),
    expiredFrom: days.find((d) => d.expired)?.date ?? null,
    periods,
  };
}

export const COLLECTION = load();
