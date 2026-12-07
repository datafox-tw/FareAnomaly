#!/usr/bin/env node
// 每日票價快照抓取（Phase 1，第一階：只抓 TPE 出發）。
// 由 GitHub Actions 每天排程執行，把當天快照存成 data/snapshots/<date>.json，
// 累積成自己的歷史，之後給 z-score 異常偵測當基準用。
//
// 本機測試：
//   node scripts/fetch-daily.mjs                 # 讀 .env.local 的 token
//   LEAD_DAYS=30 node scripts/fetch-daily.mjs     # 只抓 30 天後這個 window（省額度）
//
// 環境變數：
//   TP_TOKEN / TALOR_TOKEN   資料源 token（Actions 走 secrets）
//   LEAD_DAYS   出發距今天數清單，逗號分隔，預設 "30,60,90"
//   TRIP_LEN    旅程天數（回程=出發+此值），預設 7
//   CURRENCY    要求幣別，預設 twd（註：TalorData 實測仍回 USD，見研究文件）
//   ONLY        talor | tp | both（預設 both）
//   MAX_QUERIES 單日查詢數上限（保護月額度 5000），預設 150
//   TALOR_RETRY 單次查詢重試次數（指數退避），預設 7
//   EXTRA_PASSES 全部跑完後對失敗槽位的補抓輪數，預設 2

import { writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  loadEnvFile,
  fetchTalor,
  fetchTravelpayouts,
  cheapest,
} from "./lib/flight-sources.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
loadEnvFile(join(ROOT, ".env.local"));
loadEnvFile(join(ROOT, ".env"));

const LEAD_DAYS = (process.env.LEAD_DAYS || "30,60,90")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);
const TRIP_LEN = Number(process.env.TRIP_LEN || 7);
const CURRENCY = (process.env.CURRENCY || "twd").toLowerCase();
const ONLY = (process.env.ONLY || "both").toLowerCase();
const useTalor = (ONLY === "both" || ONLY === "talor") && Boolean(process.env.TALOR_TOKEN);
const useTP = (ONLY === "both" || ONLY === "tp") && Boolean(process.env.TP_TOKEN);

const ORIGIN = "TPE";
// 目的地：lib/airports.ts 的全部 30 條（TPE 出發）。
const DESTS = [
  { code: "NRT", city: "東京成田", region: "日本" },
  { code: "HND", city: "東京羽田", region: "日本" },
  { code: "KIX", city: "大阪關西", region: "日本" },
  { code: "FUK", city: "福岡", region: "日本" },
  { code: "CTS", city: "札幌新千歲", region: "日本" },
  { code: "OKA", city: "沖繩那霸", region: "日本" },
  { code: "NGO", city: "名古屋中部", region: "日本" },
  { code: "ICN", city: "首爾仁川", region: "韓國" },
  { code: "GMP", city: "首爾金浦", region: "韓國" },
  { code: "PUS", city: "釜山", region: "韓國" },
  { code: "CJU", city: "濟州", region: "韓國" },
  { code: "BKK", city: "曼谷蘇凡納布", region: "東南亞" },
  { code: "DMK", city: "曼谷廊曼", region: "東南亞" },
  { code: "SIN", city: "新加坡樟宜", region: "東南亞" },
  { code: "KUL", city: "吉隆坡", region: "東南亞" },
  { code: "SGN", city: "胡志明市", region: "東南亞" },
  { code: "HAN", city: "河內", region: "東南亞" },
  { code: "DAD", city: "峴港", region: "東南亞" },
  { code: "MNL", city: "馬尼拉", region: "東南亞" },
  { code: "CEB", city: "宿霧", region: "東南亞" },
  { code: "HKG", city: "香港", region: "港澳" },
  { code: "MFM", city: "澳門", region: "港澳" },
  { code: "LAX", city: "洛杉磯", region: "北美" },
  { code: "SFO", city: "舊金山", region: "北美" },
  { code: "YVR", city: "溫哥華", region: "北美" },
  { code: "LHR", city: "倫敦", region: "歐洲" },
  { code: "CDG", city: "巴黎", region: "歐洲" },
  { code: "AMS", city: "阿姆斯特丹", region: "歐洲" },
  { code: "HEL", city: "赫爾辛基", region: "歐洲" },
];

const pad = (n) => String(n).padStart(2, "0");
function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

// 把一組 offers 壓成精簡摘要（存最便宜 + 前 5 筆，控制檔案大小）。
function summarize(result) {
  if (!result.ok) return { ok: false, error: result.error, attempts: result.attempts };
  const c = cheapest(result.offers);
  const top = [...result.offers]
    .filter((o) => typeof o.price === "number")
    .sort((a, b) => a.price - b.price)
    .slice(0, 5)
    .map((o) => ({
      price: o.price,
      priceRaw: o.priceRaw,
      airline: o.airline,
      direct: o.direct,
      stops: o.stops,
      departAt: o.departAt,
    }));
  return {
    ok: true,
    currency: result.currency,
    offerCount: result.offers.length,
    minPrice: c ? c.price : null,
    cheapest: c
      ? { price: c.price, airline: c.airline, direct: c.direct, stops: c.stops }
      : null,
    top,
    attempts: result.attempts,
  };
}

const srcOk = (s) => Boolean(s && s.ok && s.offerCount > 0);

// 合併既有當日快照（完全加性）：
//  - 新抓成功就用新的；當次沒成功則保留舊檔的成功結果（標 carriedOver）。
//  - 新快照沒涵蓋到的 (目的地, lead) 槽位，也從舊檔整個保留。
// 避免任何部分執行（只跑某來源、某 window、或當次失敗）洗掉先前的好資料。
function mergeWithPrevious(prev, next) {
  const routeByDest = new Map(next.routes.map((r) => [r.destination, r]));
  const nextQ = new Map();
  for (const r of next.routes)
    for (const q of r.queries) nextQ.set(`${r.destination}|${q.leadDays}`, q);

  for (const pr of prev.routes || [])
    for (const pq of pr.queries || []) {
      const nq = nextQ.get(`${pr.destination}|${pq.leadDays}`);
      if (nq) {
        for (const k of ["talordata", "travelpayouts"]) {
          if (!srcOk(nq.sources[k]) && srcOk(pq.sources?.[k]))
            nq.sources[k] = { ...pq.sources[k], carriedOver: true };
        }
      } else {
        // 新快照沒有這個槽位 → 把舊檔的成功來源整個帶過來。
        let nr = routeByDest.get(pr.destination);
        if (!nr) {
          nr = { destination: pr.destination, city: pr.city, region: pr.region, queries: [] };
          next.routes.push(nr);
          routeByDest.set(pr.destination, nr);
        }
        const carried = { ...pq, sources: {} };
        for (const [k, v] of Object.entries(pq.sources || {}))
          if (srcOk(v)) carried.sources[k] = { ...v, carriedOver: true };
        if (Object.keys(carried.sources).length) nr.queries.push(carried);
      }
    }
  return next;
}

async function run() {
  const now = new Date();
  const capturedAt = now.toISOString();
  const captureDate = ymd(now);

  console.log(`FareAnomaly 每日抓取 · ${captureDate}`);
  console.log(
    `出發地 ${ORIGIN} · 目的地 ${DESTS.length} 條 · lead ${LEAD_DAYS.join("/")} 天 · 旅程 ${TRIP_LEN} 晚`,
  );
  console.log(
    `來源：TalorData ${useTalor ? "✓" : "✗"} · Travelpayouts ${useTP ? "✓" : "✗"}`,
  );
  if (!useTalor && !useTP) {
    console.error("沒有可用 token（TP_TOKEN / TALOR_TOKEN）。");
    process.exit(1);
  }

  const MAX_QUERIES = Number(process.env.MAX_QUERIES || 150);
  if (DESTS.length * LEAD_DAYS.length > MAX_QUERIES) {
    console.error(
      `查詢數 ${DESTS.length * LEAD_DAYS.length} 超過單日上限 ${MAX_QUERIES}（MAX_QUERIES），中止以保護月額度。`,
    );
    process.exit(1);
  }

  // 同日已有快照：已成功的槽位直接沿用、不再扣額度（第二次排程只補洞）。
  const prevFile = join(ROOT, "data", "snapshots", `${captureDate}.json`);
  const prevOk = new Map();
  if (existsSync(prevFile)) {
    try {
      for (const pr of JSON.parse(readFileSync(prevFile, "utf8")).routes || [])
        for (const pq of pr.queries || [])
          if (srcOk(pq.sources?.talordata))
            prevOk.set(`${pr.destination}|${pq.leadDays}`, pq.sources.talordata);
    } catch {
      /* 壞檔忽略 */
    }
  }

  const windows = LEAD_DAYS.map((lead) => {
    const outbound = addDays(now, lead);
    const ret = addDays(outbound, TRIP_LEN);
    return { leadDays: lead, outboundDate: ymd(outbound), returnDate: ymd(ret) };
  });

  const routes = [];
  let talorHit = 0;
  let tpHit = 0;

  for (const dest of DESTS) {
    const queries = [];
    for (const w of windows) {
      const sources = {};

      const reuse = prevOk.get(`${dest.code}|${w.leadDays}`);
      if (useTalor && reuse) {
        sources.talordata = reuse;
        talorHit++;
      } else if (useTalor) {
        const r = await fetchTalor({
          origin: ORIGIN,
          dest: dest.code,
          outbound: w.outboundDate,
          ret: w.returnDate,
          currency: CURRENCY,
        });
        sources.talordata = summarize(r);
        if (r.ok && r.offers.length) talorHit++;
      }
      if (useTP) {
        const r = await fetchTravelpayouts({
          origin: ORIGIN,
          dest: dest.code,
          month: w.outboundDate.slice(0, 7),
          currency: CURRENCY,
        });
        sources.travelpayouts = summarize(r);
        if (r.ok && r.offers.length) tpHit++;
      }

      queries.push({ ...w, sources, _dest: dest.code });
    }
    routes.push({ destination: dest.code, city: dest.city, region: dest.region, queries });

    // 進度行（每條一行，方便看 Actions log）。
    const parts = [];
    const last = queries[0].sources;
    if (last.talordata)
      parts.push(`Talor ${last.talordata.ok ? `${last.talordata.offerCount}筆/最低${last.talordata.minPrice ?? "—"}` : `✗ ${String(last.talordata.error).slice(0, 120)}`}`);
    if (last.travelpayouts)
      parts.push(`TP ${last.travelpayouts.ok ? `${last.travelpayouts.offerCount}筆/最低${last.travelpayouts.minPrice ?? "—"}` : "✗"}`);
    console.log(`  ${ORIGIN}→${dest.code} ${dest.city}: ${parts.join(" · ")}`);
  }

  // 第二輪：把失敗/空結果的 Talor 槽位再補抓（上游間歇性失敗，隔一段時間常會恢復）。
  const PASSES = Number(process.env.EXTRA_PASSES ?? 2);
  for (let pass = 1; pass <= PASSES && useTalor; pass++) {
    const missing = [];
    for (const r of routes)
      for (const q of r.queries)
        if (!srcOk(q.sources.talordata)) missing.push(q);
    if (!missing.length) break;
    console.log(`\n補抓第 ${pass} 輪：${missing.length} 個槽位失敗，等 20 秒後重試…`);
    await new Promise((r) => setTimeout(r, 20000));
    for (const q of missing) {
      const res = await fetchTalor({
        origin: ORIGIN,
        dest: q._dest,
        outbound: q.outboundDate,
        ret: q.returnDate,
        currency: CURRENCY,
      });
      const sum = summarize(res);
      if (srcOk(sum) || !q.sources.talordata) q.sources.talordata = sum;
      if (srcOk(sum)) talorHit++;
      console.log(`  ${ORIGIN}→${q._dest} ${q.leadDays}d: ${srcOk(sum) ? "✓ 補到" : "✗"}`);
    }
  }
  for (const r of routes) for (const q of r.queries) delete q._dest;

  const snapshot = {
    capturedAt,
    captureDate,
    origin: ORIGIN,
    tripLength: TRIP_LEN,
    requestedCurrency: CURRENCY.toUpperCase(),
    note: "TalorData 價格實測回 USD；requestedCurrency 僅記錄請求值，實際幣別見各 source.currency。",
    routes,
  };

  const outDir = join(ROOT, "data", "snapshots");
  await mkdir(outDir, { recursive: true });
  const outFile = join(outDir, `${captureDate}.json`);

  // 合併同日既有快照，避免部分執行洗掉先前的好資料。
  let toWrite = snapshot;
  if (existsSync(outFile)) {
    try {
      toWrite = mergeWithPrevious(JSON.parse(readFileSync(outFile, "utf8")), snapshot);
    } catch {
      /* 壞檔就直接覆寫 */
    }
  }
  await writeFile(outFile, JSON.stringify(toWrite, null, 2));

  console.log(
    `\n完成：${routes.length} 條路線寫入 ${outFile}` +
      `（命中 Talor ${talorHit} / TP ${tpHit}，共 ${DESTS.length * windows.length} 次查詢/來源）`,
  );

  // 成功率過低（或方案過期）→ 非零結束，讓 Actions 亮紅燈、寄通知，不再靜默「成功」。
  const total = DESTS.length * windows.length;
  const expired = routes.some((r) =>
    r.queries.some((q) => /expired|quota|balance/i.test(q.sources.talordata?.error || "")),
  );
  if (useTalor && (expired || talorHit < total * 0.5)) {
    console.error(
      `::error::Talor 成功 ${talorHit}/${total}${expired ? "（方案過期/額度不足）" : ""}，低於 50% 門檻。`,
    );
    process.exitCode = 1;
  }
}

run().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
