// 票價雷達 → Discord 推播。
//
// 讀網站同一份資料（lib/deals.ts：Deal Score、標籤、狐狸銳評都跟網站一致），
// 挑出符合 config/radars.json 條件、還沒通知過的票，發到 Discord。
//
//   npm run notify -- --dry-run     只印出會發什麼，不送出
//   npm run notify                  真的送出（已通知過的同價票會跳過）
//   npm run notify -- --force       忽略去重紀錄，全部重發（demo 用）
//
// 送到哪裡（.env.local，擇一）：
//   DISCORD_WEBHOOK_URL                  發到某個頻道的 webhook
//   DISCORD_BOT_TOKEN + DISCORD_USER_ID  用 bot 私訊這位使用者（沿用既有的 Discord 機器人）
//   DISCORD_BOT_TOKEN + DISCORD_CHANNEL_ID  用 bot 發到指定頻道（bot 需要該頻道的 Send Messages 權限）
// 其他：SITE_URL（Deal 連結的網站根網址，預設 http://localhost:3000）
//
// 安全：token / webhook URL 只從環境變數讀，任何錯誤訊息都不會印出它們。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEALS, SIM_META, type Deal } from "../lib/deals";
import { leaveLabel, ntd, shortDate } from "../lib/format";
import type { DealLabel } from "../lib/scoring";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SENT_FILE = join(ROOT, "data", "alerts", "sent.json");
const API = "https://discord.com/api/v10";
const UA = "DiscordBot (local-notifier, 0.1.0)";

interface Radar {
  name: string;
  origin: string; // "ALL" 或 TPE/TSA/KHH
  region: string; // "ALL" 或 日本/韓國/…
  dateStart?: string;
  dateEnd?: string;
  tripMin?: number;
  tripMax?: number;
  maxPrice: number;
  maxZ: number; // z 要 ≤ 這個值；-2 = 只要神票
}

const LABEL_COLOR: Record<DealLabel, number> = {
  神票: 0xffb020,
  很便宜: 0x4ade80,
  可考慮: 0x60a5fa,
  普通: 0x8b93a7,
};

function loadEnv(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export function matches(d: Deal, r: Radar): boolean {
  if (r.origin !== "ALL" && d.origin !== r.origin) return false;
  if (r.region !== "ALL" && d.region !== r.region) return false;
  if (r.dateStart && d.departureDate < r.dateStart) return false;
  if (r.dateEnd && d.departureDate > r.dateEnd) return false;
  if (d.tripLength < (r.tripMin ?? 0) || d.tripLength > (r.tripMax ?? 99)) return false;
  if (d.price > r.maxPrice) return false;
  return d.z <= r.maxZ;
}

function legLine(d: Deal): string {
  const o = d.outbound;
  const i = d.inbound;
  const lcc = o.kind === "LCC" || i.kind === "LCC" ? "（含廉航，未含託運行李）" : "";
  return `去 ${o.flightNo} ${o.departTime}${o.redEye ? " 紅眼" : ""} · 回 ${i.flightNo} ${i.departTime}${i.redEye ? " 紅眼" : ""}\n${d.airline}${lcc}`;
}

function embedFor(d: Deal, radarNames: string[], siteUrl: string) {
  return {
    title: `${d.label}｜${d.origin} → ${d.destination} ${d.destCity}`.slice(0, 256),
    url: `${siteUrl}/deals/${encodeURIComponent(d.id)}`,
    color: LABEL_COLOR[d.label],
    description: [
      `**${ntd(d.price)}** 來回（平常約 ~~${ntd(d.historicalMedian)}~~，省 ${ntd(d.estimatedSavings)}）`,
      d.explanation,
      `> ${d.foxTake}`,
    ].join("\n"),
    fields: [
      {
        name: "日期",
        value: `${shortDate(d.departureDate)} – ${shortDate(d.returnDate)} · ${d.tripLength} 晚 · ${leaveLabel(d.weekendFriendly, d.leaveDaysNeeded)}`,
        inline: false,
      },
      { name: "航班", value: legLine(d), inline: false },
      { name: "Deal Score", value: String(d.score.final), inline: true },
      { name: "z-score", value: d.z.toFixed(2), inline: true },
      { name: "命中雷達", value: radarNames.join("、").slice(0, 1024), inline: true },
    ],
    footer: { text: `模擬資料 · 資料日 ${SIM_META.asOf} · ${SIM_META.rule}` },
  };
}

async function discord(url: string, body: unknown, headers: Record<string, string>): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UA, ...headers },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      const wait = Number((await res.json().catch(() => ({})))?.retry_after ?? 1);
      await new Promise((r) => setTimeout(r, Math.ceil(wait * 1000) + 100));
      continue;
    }
    const text = await res.text();
    if (!res.ok) {
      // Discord 回的錯誤訊息（例如 50007 = 對方不收私訊），不含我們的 token。
      throw new Error(`Discord ${res.status}: ${text.slice(0, 300)}`);
    }
    return text ? JSON.parse(text) : {};
  }
  throw new Error("Discord 一直回 429（rate limit），稍後再試。");
}

async function send(payload: { content: string; embeds: unknown[] }): Promise<string> {
  const body = { ...payload, allowed_mentions: { parse: [] as string[] } };
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (webhook) {
    await discord(`${webhook}?wait=true`, { ...body, username: "FareAnomaly 狐狸" }, {});
    return "webhook 頻道";
  }
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new Error("沒有 DISCORD_WEBHOOK_URL，也沒有 DISCORD_BOT_TOKEN（請放在 .env.local）。");
  const auth = { Authorization: `Bot ${token}` };
  let channelId = process.env.DISCORD_CHANNEL_ID;
  let where = "指定頻道";
  if (!channelId) {
    const userId = process.env.DISCORD_USER_ID;
    if (!userId || !/^\d+$/.test(userId)) throw new Error("用 bot 私訊需要 DISCORD_USER_ID（數字）。");
    const dm = await discord(`${API}/users/@me/channels`, { recipient_id: userId }, auth);
    channelId = dm.id as string;
    where = "私訊";
  }
  await discord(`${API}/channels/${channelId}/messages`, body, auth);
  return where;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const force = args.has("--force");
  loadEnv(join(ROOT, ".env.local"));
  loadEnv(join(ROOT, ".env"));
  const siteUrl = (process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");

  const cfg = JSON.parse(readFileSync(join(ROOT, "config", "radars.json"), "utf8")) as {
    maxPerRun?: number;
    radars: Radar[];
  };
  const sent: Record<string, string> = existsSync(SENT_FILE)
    ? JSON.parse(readFileSync(SENT_FILE, "utf8"))
    : {};
  const key = (d: Deal) => `${d.id}@${d.price}`; // 同一張票降價了會再通知一次

  const hits = DEALS.map((d) => ({ d, radars: cfg.radars.filter((r) => matches(d, r)).map((r) => r.name) }))
    .filter((h) => h.radars.length > 0)
    .filter((h) => force || !sent[key(h.d)])
    .sort((a, b) => b.d.score.final - a.d.score.final);

  const max = Math.min(cfg.maxPerRun ?? 5, 10); // Discord 一則訊息最多 10 個 embed
  // 每個雷達先保證拿到自己最好的一張，剩下名額再依分數補，避免一個雷達洗版。
  const picked = new Set<(typeof hits)[number]>();
  for (const r of cfg.radars) {
    const best = hits.find((h) => !picked.has(h) && h.radars.includes(r.name));
    if (best && picked.size < max) picked.add(best);
  }
  for (const h of hits) if (picked.size < max) picked.add(h);
  const top = hits.filter((h) => picked.has(h));
  console.log(`雷達 ${cfg.radars.length} 個 · 今日榜單 ${DEALS.length} 張 · 符合且未通知 ${hits.length} 張 · 本次發 ${top.length} 張`);
  for (const h of top)
    console.log(`  [${h.d.label}] ${h.d.origin}→${h.d.destination} ${h.d.departureDate} ${ntd(h.d.price)}（平常 ${ntd(h.d.historicalMedian)}）Score ${h.d.score.final} ← ${h.radars.join("、")}`);
  if (!top.length) {
    console.log("沒有新的票要通知。");
    return;
  }

  const more = hits.length > top.length ? `（另外 ${hits.length - top.length} 張請看網站）` : "";
  const payload = {
    content: `🦊 **FareAnomaly 票價雷達**｜今天有 ${hits.length} 張票符合你的雷達${more}\n-# 模擬資料 · 資料日 ${SIM_META.asOf} · 點標題看分數拆解與價格走勢`,
    embeds: top.map((h) => embedFor(h.d, h.radars, siteUrl)),
  };

  if (dryRun) {
    console.log(`\n--dry-run：不送出。payload ${JSON.stringify(payload).length} 字元，第一張 embed：`);
    console.log(JSON.stringify(payload.embeds[0], null, 2));
    return;
  }

  const where = await send(payload);
  const now = new Date().toISOString();
  for (const h of top) sent[key(h.d)] = now;
  mkdirSync(dirname(SENT_FILE), { recursive: true });
  writeFileSync(SENT_FILE, JSON.stringify(sent, null, 2));
  console.log(`✓ 已發送到 Discord（${where}），去重紀錄 → data/alerts/sent.json`);
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
