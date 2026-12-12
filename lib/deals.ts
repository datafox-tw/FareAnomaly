// Deal 資料層：讀 Python 模擬器（sim/）輸出的 data/sim/deals.json，
// 再用 lib/scoring.ts 算 Deal Score / 標籤 / 狐狸銳評 — 產品的「大腦」只有一份。
// 重新產生資料：python3 -m sim.run
//
// 資料流：sim.simulate（假票價）→ sim.detect（混合版 z-score 基準）→ sim.export_deals
//        → data/sim/deals.json → 這裡 → 網站。真實資料接上後，只要換掉最前面的來源。

import simFile from "@/data/sim/deals.json";
import {
  AIRPORT_BY_CODE,
  type Airport,
  type Origin,
  type Region,
} from "./airports";
import {
  cheaperThanPct,
  labelFromZ,
  scoreDeal,
  type DealLabel,
  type ScoreBreakdown,
} from "./scoring";

export interface LegInfo {
  flightNo: string;
  airline: string;
  kind: "FSC" | "LCC";
  departTime: string; // HH:MM 當地起飛
  redEye: boolean;
  price: number; // 單程 NT$
}

export interface TruthEvent {
  kind: string; // 閃購促銷 / 錯誤票價
  discount: number; // 0.42 = 打 58 折
  saleFrom: string;
  saleTo: string;
}

/** 只有模擬器知道的「真相」— 用來在 demo 時驗證偵測器有沒有判對。 */
export interface SimTruth {
  anomalous: boolean;
  expectedPrice: number;
  outbound: TruthEvent | null;
  inbound: TruthEvent | null;
}

export interface PricePoint {
  date: string;
  price: number | null;
}

export interface SimMeta {
  dataMode: "simulated";
  asOf: string;
  seed: number;
  scenario: string;
  generatedAt: string;
  detector: string;
  rule: string;
  routes: number;
  flights: number;
  observations: number;
  events: number;
  eval: {
    precision: number;
    recall: number;
    ap: number;
    eventRecall: number;
    evalEvents: number;
    evalDays: number;
    naiveAp: number;
  };
}

interface SimDeal {
  id: string;
  origin: Origin;
  destination: string;
  destCity: string;
  region: Region;
  departureDate: string;
  returnDate: string;
  tripLength: number;
  price: number;
  historicalMedian: number;
  historicalMean: number;
  historicalStd: number;
  sampleSize: number;
  z: number;
  stops: number;
  durationMinutes: number;
  airline: string;
  outbound: LegInfo;
  inbound: LegInfo;
  redEye: boolean;
  lccNoBaggage: boolean;
  remoteAirport: boolean;
  checkedAt: string;
  priceHistory: PricePoint[];
  truth: SimTruth;
}

export interface Deal {
  id: string;
  origin: Origin;
  destination: string;
  destCity: string;
  region: Region;
  departureDate: string; // YYYY-MM-DD
  returnDate: string;
  tripLength: number; // nights
  price: number; // NT$, round trip
  historicalMean: number;
  historicalMedian: number;
  historicalStd: number;
  sampleSize: number;
  estimatedSavings: number;
  z: number;
  percentileCheaper: number;
  stops: number;
  durationMinutes: number; // one-way
  airline: string;
  redEye: boolean;
  lccNoBaggage: boolean;
  direct: boolean;
  label: DealLabel;
  score: ScoreBreakdown;
  weekendFriendly: boolean;
  leaveDaysNeeded: number;
  explanation: string;
  foxTake: string;
  source: string;
  bookingUrl: string;
  checkedAt: string; // ISO
  revalidated: boolean;
  stale: boolean;
  outbound: LegInfo;
  inbound: LegInfo;
  priceHistory: PricePoint[];
  truth: SimTruth;
}

const SIM = simFile as unknown as { meta: SimMeta; deals: SimDeal[] };

export const SIM_META: SimMeta = SIM.meta;

/** 「今天」= 模擬器的最後一個觀測日（台灣時間早上 9 點抓快照）。 */
export const TODAY = new Date(`${SIM.meta.asOf}T09:00:00+08:00`);

function utcDay(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** 出發日到回程日之間要請幾天假（週一到週五才算；晚上 6 點後起飛的出發日不算）。
 *  未計入國定假日 — 是「參考」因子，不是硬規則。 */
function leaveDays(dep: string, ret: string, outDepartTime: string): number {
  const start = utcDay(dep);
  const end = utcDay(ret);
  let days = 0;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const isDepDay = d.getTime() === start.getTime();
    if (isDepDay && Number(outDepartTime.slice(0, 2)) >= 18) continue; // 下班後出發
    days++;
  }
  return days;
}

function buildExplanation(z: number, pct: number, savings: number): string {
  if (savings <= 0) return "跟這張票平常的價格差不多，沒有特別便宜。";
  const fmt = `NT$${savings.toLocaleString("en-US")}`;
  return `比過去 ${pct}% 的同類票都便宜，低於平常約 ${Math.abs(z).toFixed(1)} 個標準差，預估省下 ${fmt}。`;
}

function buildFoxTake(
  label: DealLabel,
  s: ScoreBreakdown,
  weekendFriendly: boolean,
  region: Region,
): string {
  if (label === "神票") {
    if (s.quality >= 80 && weekendFriendly)
      return "狐狸銳評：這張是真的神票，時間也漂亮，可以認真考慮。";
    if (s.quality < 60)
      return "狐狸銳評：價格是真的香，但航班品質普通，看你受不受得了。";
    return "狐狸銳評：價格非常罕見，值得點進去確認一下細節。";
  }
  if (label === "很便宜") {
    if (region === "歐洲" || region === "北美")
      return "狐狸銳評：長途票能到這個價算不錯，想衝可以開始查住宿了。";
    return "狐狸銳評：明顯低於平常，短途又順，值得認真看。";
  }
  if (label === "可考慮") {
    return "狐狸銳評：比平常便宜一些，但還沒到非搶不可，可以再等等。";
  }
  return "狐狸銳評：其實只是正常價格，不用硬買。";
}

function toDeal(s: SimDeal): Deal {
  const ap: Airport | undefined = AIRPORT_BY_CODE[s.destination];
  const leave = leaveDays(s.departureDate, s.returnDate, s.outbound.departTime);
  const weekendFriendly = Boolean(ap?.weekendSuitable) && s.tripLength <= 4 && leave === 0;
  const stale = false; // 模擬資料每天全量重抓，沒有過期問題
  const score = scoreDeal({
    z: s.z,
    price: s.price,
    stops: s.stops,
    durationMinutes: s.durationMinutes,
    baseDurationMinutes: ap?.baseDuration ?? s.durationMinutes,
    redEye: s.redEye,
    lccNoBaggage: s.lccNoBaggage,
    remoteAirport: s.remoteAirport,
    weekendFriendly,
    leaveDaysNeeded: leave,
    stale,
  });
  const label = labelFromZ(s.z);
  const pct = cheaperThanPct(s.z);
  const savings = Math.max(0, s.historicalMedian - s.price);
  return {
    ...s,
    direct: s.stops === 0,
    estimatedSavings: savings,
    percentileCheaper: pct,
    label,
    score,
    weekendFriendly,
    leaveDaysNeeded: leave,
    explanation: buildExplanation(s.z, pct, savings),
    foxTake: buildFoxTake(label, score, weekendFriendly, s.region),
    source: `模擬器（seed ${SIM.meta.seed}）`,
    bookingUrl: `https://www.google.com/travel/flights?q=${s.origin}%20${s.destination}%20${s.departureDate}%20${s.returnDate}`,
    revalidated: false,
    stale,
  };
}

export const DEALS: Deal[] = SIM.deals
  .map(toDeal)
  // Rank by final deal score (PRD §10.5).
  .sort((a, b) => b.score.final - a.score.final);

export function dealById(id: string): Deal | undefined {
  return DEALS.find((d) => d.id === id);
}

export function airportOf(code: string): Airport | undefined {
  return AIRPORT_BY_CODE[code];
}
