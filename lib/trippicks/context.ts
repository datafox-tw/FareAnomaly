// 把一張 Deal 整理成 AI 需要的「行程事實」：落地與回程的當地時間、可玩天數、請假、簽證。
// 這些都由程式算好再交給模型，不讓模型自己猜時差或航班時間。

import { airportOf, type Deal } from "@/lib/deals";

const TW_TZ = 8; // 出發地都在台灣
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

export interface LocalTime {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
}

export interface TripFacts {
  route: string;
  destCity: string;
  country: string;
  region: string;
  dates: { date: string; weekday: string }[];
  nights: number;
  outbound: { flight: string; depart: LocalTime; arrive: LocalTime; redEye: boolean; lcc: boolean };
  inbound: { flight: string; depart: LocalTime; arrive: LocalTime; redEye: boolean; lcc: boolean };
  stops: number;
  oneWayMinutes: number;
  priceTwd: number;
  usualPriceTwd: number;
  savingsTwd: number;
  label: string;
  leaveDaysNeeded: number;
  visaNote: string;
  hotelCost: string;
  destTags: string[];
  lccNoBaggage: boolean;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 某地當地時間 + 飛行分鐘數 → 另一地的當地時間。 */
function shift(date: string, hhmm: string, fromTz: number, minutes: number, toTz: number): LocalTime {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hh, mm) - fromTz * 3600_000;
  const local = new Date(utcMs + minutes * 60_000 + toTz * 3600_000);
  return {
    date: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
  };
}

function dateRange(from: string, to: string): { date: string; weekday: string }[] {
  const out: { date: string; weekday: string }[] = [];
  const cur = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    out.push({ date: iso, weekday: WEEKDAY[cur.getUTCDay()] });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function tripFacts(deal: Deal): TripFacts {
  const ap = airportOf(deal.destination);
  const destTz = ap?.tzOffset ?? TW_TZ;
  const out = deal.outbound;
  const back = deal.inbound;
  return {
    route: `${deal.origin} → ${deal.destination}`,
    destCity: deal.destCity,
    country: ap?.country ?? "",
    region: deal.region,
    dates: dateRange(deal.departureDate, deal.returnDate),
    nights: deal.tripLength,
    outbound: {
      flight: `${out.flightNo} ${out.airline}`,
      depart: { date: deal.departureDate, time: out.departTime },
      arrive: shift(deal.departureDate, out.departTime, TW_TZ, deal.durationMinutes, destTz),
      redEye: out.redEye,
      lcc: out.kind === "LCC",
    },
    inbound: {
      flight: `${back.flightNo} ${back.airline}`,
      depart: { date: deal.returnDate, time: back.departTime },
      arrive: shift(deal.returnDate, back.departTime, destTz, deal.durationMinutes, TW_TZ),
      redEye: back.redEye,
      lcc: back.kind === "LCC",
    },
    stops: deal.stops,
    oneWayMinutes: deal.durationMinutes,
    priceTwd: deal.price,
    usualPriceTwd: deal.historicalMedian,
    savingsTwd: deal.estimatedSavings,
    label: deal.label,
    leaveDaysNeeded: deal.leaveDaysNeeded,
    visaNote: ap?.visaNote ?? "請自行確認",
    hotelCost: ap?.hotelCost ?? "mid",
    destTags: ap?.tags ?? [],
    lccNoBaggage: deal.lccNoBaggage,
  };
}
