// 伺服器端才會用到：呼叫 Gemini 產生 TripPicks 行程。API key 只存在伺服器環境變數。

import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { Deal } from "@/lib/deals";
import { tripFacts } from "./context";
import { buildUserPrompt, PLAN_SCHEMA, PROMPT_VERSION, SYSTEM_INSTRUCTION } from "./prompt";
import type { Traveler, TripPlan, TripResponse } from "./types";

export const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";

export class TripPicksError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

let client: GoogleGenAI | null = null;
function ai(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new TripPicksError("伺服器還沒設定 GEMINI_API_KEY", 503);
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

function isPlan(x: unknown): x is TripPlan {
  const p = x as TripPlan;
  return Boolean(
    p &&
      p.verdict &&
      ["go", "maybe", "skip"].includes(p.verdict.decision) &&
      Array.isArray(p.verdict.reasons) &&
      Array.isArray(p.days) &&
      p.days.every((d) => Array.isArray(d.slots)) &&
      p.group &&
      Array.isArray(p.group.perPerson) &&
      p.budget &&
      Array.isArray(p.checklist),
  );
}

export async function generatePlan(deal: Deal, travelers: Traveler[]): Promise<TripResponse> {
  const facts = tripFacts(deal);
  const started = Date.now();
  const res = await ai().models.generateContent({
    model: MODEL,
    contents: buildUserPrompt(facts, travelers),
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseJsonSchema: PLAN_SCHEMA,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      maxOutputTokens: 16000,
      abortSignal: AbortSignal.timeout(55_000),
    },
  });

  const finish = res.candidates?.[0]?.finishReason;
  const text = res.text;
  if (!text) {
    throw new TripPicksError(`模型沒有回傳內容（${finish ?? "unknown"}）`, 502);
  }
  let plan: unknown;
  try {
    plan = JSON.parse(text);
  } catch {
    throw new TripPicksError(`模型回傳的 JSON 不完整（${finish ?? "unknown"}）`, 502);
  }
  if (!isPlan(plan)) throw new TripPicksError("模型回傳的格式不符合行程 schema", 502);

  // 日期以 FareAnomaly 算的為準，避免模型抄錯。
  plan.days.forEach((d, i) => {
    if (facts.dates[i]) d.date = facts.dates[i].date;
  });

  return {
    plan,
    meta: {
      model: MODEL,
      promptVersion: PROMPT_VERSION,
      latencyMs: Date.now() - started,
      inputTokens: res.usageMetadata?.promptTokenCount ?? null,
      outputTokens:
        (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0) || null,
      cached: false,
      generatedAt: new Date().toISOString(),
    },
  };
}
