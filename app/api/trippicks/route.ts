// POST /api/trippicks — 一張 FareAnomaly 的票 + 同行者偏好 → Gemini 產生的「值不值得去」與行程。
//
// 公開網站上的 AI API 要防被刷爆：
// - 只接受 FareAnomaly 自己的 deal id，航班事實由伺服器提供，前端只送偏好
// - 偏好欄位白名單 + 長度上限
// - 相同請求 6 小時內回快取，不重打模型
// - 每個 IP 10 分鐘最多 6 次、每個伺服器實例每天最多 300 次（serverless 下是盡力而為，
//   真正的花費上限請在 Google AI Studio 設定）

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { dealById } from "@/lib/deals";
import { generatePlan, TripPicksError } from "@/lib/trippicks/gemini";
import {
  BUDGETS,
  LIMITS,
  PACES,
  STYLES,
  type Budget,
  type Pace,
  type Style,
  type Traveler,
  type TripResponse,
} from "@/lib/trippicks/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const CACHE_TTL_MS = 6 * 3600_000;
const IP_WINDOW_MS = 10 * 60_000;
const IP_MAX = 6;
const DAILY_MAX = 300;

const cache = new Map<string, { at: number; value: TripResponse }>();
const hits = new Map<string, number[]>();
let daily = { day: "", count: 0 };

function clean(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function parseTravelers(raw: unknown): Traveler[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.maxTravelers) return null;
  const names = new Set<string>();
  return raw.map((t, i) => {
    const o = (t ?? {}) as Record<string, unknown>;
    let name = clean(o.name, LIMITS.nameLen) || `旅伴${i + 1}`;
    if (names.has(name)) name = `${name}${i + 1}`;
    names.add(name);
    const styles = (Array.isArray(o.styles) ? o.styles : [])
      .filter((s): s is Style => STYLES.includes(s as Style))
      .slice(0, LIMITS.maxStyles);
    return {
      name,
      styles: [...new Set(styles)],
      budget: BUDGETS.includes(o.budget as Budget) ? (o.budget as Budget) : "適中",
      pace: PACES.includes(o.pace as Pace) ? (o.pace as Pace) : "適中",
      mustDo: clean(o.mustDo, LIMITS.freeTextLen),
      avoid: clean(o.avoid, LIMITS.freeTextLen),
    };
  });
}

function rateLimited(ip: string): string | null {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  if (daily.day !== today) daily = { day: today, count: 0 };
  if (daily.count >= DAILY_MAX) return "今天的 AI 行程額度用完了，明天再來試試。";
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < IP_WINDOW_MS);
  if (recent.length >= IP_MAX) return "產生得太頻繁了，請過幾分鐘再試。";
  recent.push(now);
  hits.set(ip, recent);
  daily.count += 1;
  return null;
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "請求格式錯誤" }, { status: 400 });
  }

  const deal = typeof body.dealId === "string" ? dealById(body.dealId) : undefined;
  if (!deal) return NextResponse.json({ error: "找不到這張票" }, { status: 404 });
  const travelers = parseTravelers(body.travelers);
  if (!travelers) {
    return NextResponse.json({ error: `同行者要 1–${LIMITS.maxTravelers} 人` }, { status: 400 });
  }

  const key = createHash("sha256").update(JSON.stringify([deal.id, travelers])).digest("hex");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS && body.fresh !== true) {
    return NextResponse.json({ ...hit.value, meta: { ...hit.value.meta, cached: true } });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const limited = rateLimited(ip);
  if (limited) return NextResponse.json({ error: limited }, { status: 429 });

  try {
    const value = await generatePlan(deal, travelers);
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return NextResponse.json(value);
  } catch (e) {
    if (e instanceof TripPicksError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("[trippicks]", e);
    return NextResponse.json({ error: "AI 行程產生失敗，請稍後再試。" }, { status: 502 });
  }
}
