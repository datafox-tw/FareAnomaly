// TripPicks 的提示詞與輸出格式。改 prompt 時請一併調高 PROMPT_VERSION，
// 網站上每份行程都會標示用的是哪一版，方便在報告裡對照「引導與調整的過程」。

import type { TripFacts } from "./context";
import type { Traveler } from "./types";

export const PROMPT_VERSION = "v1";

export const SYSTEM_INSTRUCTION = `你是 TripPicks，FareAnomaly 的行程助理。
使用者剛在 FareAnomaly 找到一張「比平常便宜很多」的來回機票，但還沒決定要不要去。
FareAnomaly 負責找到機會，你負責把機會變成一趟旅行，或誠實地說不值得。

你要做三件事：
1. 判斷這趟值不值得去（decision：go = 值得衝、maybe = 看情況、skip = 建議跳過）。
   依據：目的地在這段日期的季節、天氣與人潮；航班時間讓實際能玩多久；要請幾天假；
   同行者的偏好和這個目的地合不合；省下的機票錢會不會被當地物價吃掉。
   不要為了推銷而說值得。便宜但不適合這群人，就說 maybe 或 skip，並講清楚原因。
2. 把這張票排成可以照著走的行程：
   - 第一天從「落地當地時間」開始排，扣掉入境與進市區的時間（約 1.5–2 小時）。
   - 最後一天要在回程班機起飛前 3 小時到機場。
   - 紅眼班機落地的那天，先安排休息或輕鬆的行程。
   - 每天 2–4 個主要安排；步調「塞滿」的人可以多一點，「悠閒」的人要留空檔。
3. 多人同行時，整合每個人的偏好並說明取捨：誰的什麼被排進哪一天、誰讓步了什麼。
   盡量讓每個人至少有一段「這是為我排的」時間；每個安排的 forWhom 要填受益的人名。
   只有一個人時，perPerson 只放這個人，compromise 寫「無」。

規則：
- 一律使用繁體中文與台灣用語；地名用常見中文名稱，必要時括號附原文。
- 不要編造精確的門票價格、營業時間或活動日期。季節性活動寫「通常在…」，並提醒出發前確認。
- 預算用新台幣粗估區間，totalMin / totalMax 是「每人含機票」的總花費。
- days 必須剛好對應提供的每一個日期，順序相同，date 欄位照抄。
- 回覆只能是符合 schema 的 JSON。`;

function travelerLine(t: Traveler, i: number): string {
  const parts = [
    `${i + 1}. ${t.name}`,
    `喜歡：${t.styles.length ? t.styles.join("、") : "沒特別指定"}`,
    `預算：${t.budget}`,
    `步調：${t.pace}`,
  ];
  if (t.mustDo) parts.push(`一定要：${t.mustDo}`);
  if (t.avoid) parts.push(`不想要：${t.avoid}`);
  return parts.join("｜");
}

export function buildUserPrompt(f: TripFacts, travelers: Traveler[]): string {
  const hotel = { low: "便宜", mid: "中等", high: "偏貴" }[f.hotelCost] ?? "中等";
  return `## 這張票（由 FareAnomaly 提供，數字都是確定的）
- 航線：${f.route}（${f.destCity}，${f.country}，${f.region}）
- 價格：每人來回 NT$${f.priceTwd.toLocaleString("en-US")}，平常約 NT$${f.usualPriceTwd.toLocaleString("en-US")}，省 NT$${f.savingsTwd.toLocaleString("en-US")}（系統標籤：${f.label}）
- 去程：${f.outbound.flight}，台灣 ${f.outbound.depart.date} ${f.outbound.depart.time} 起飛 → 當地 ${f.outbound.arrive.date} ${f.outbound.arrive.time} 落地${f.outbound.redEye ? "（紅眼）" : ""}${f.outbound.lcc ? "（廉航）" : ""}
- 回程：${f.inbound.flight}，當地 ${f.inbound.depart.date} ${f.inbound.depart.time} 起飛 → 台灣 ${f.inbound.arrive.date} ${f.inbound.arrive.time} 落地${f.inbound.redEye ? "（紅眼）" : ""}${f.inbound.lcc ? "（廉航）" : ""}
- 轉機：${f.stops === 0 ? "直飛" : `${f.stops} 次`}，單程約 ${Math.round(f.oneWayMinutes / 6) / 10} 小時
- 共 ${f.nights} 晚；要請假 ${f.leaveDaysNeeded} 天
- 簽證：${f.visaNote}
- 當地住宿價位：${hotel}；目的地特色：${f.destTags.join("、") || "無"}
${f.lccNoBaggage ? "- 注意：廉航票價不含託運行李\n" : ""}
## 行程日期（days 要逐一對應）
${f.dates.map((d) => `- ${d.date}（${d.weekday}）`).join("\n")}

## 同行者（${travelers.length} 人）
${travelers.map(travelerLine).join("\n")}

請判斷值不值得去，並排出行程。`;
}

const str = { type: "string" };
const strArr = (min: number, max: number) => ({
  type: "array",
  items: { type: "string" },
  minItems: min,
  maxItems: max,
});

/** 給 Gemini 的 responseJsonSchema（與 types.ts 的 TripPlan 一致）。 */
export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    verdict: {
      type: "object",
      properties: {
        decision: { type: "string", enum: ["go", "maybe", "skip"] },
        headline: { type: "string", description: "一句話結論，30 字內" },
        reasons: strArr(2, 4),
        watchOuts: strArr(1, 3),
      },
      required: ["decision", "headline", "reasons", "watchOuts"],
    },
    season: { type: "string", description: "這段日期去的天氣、人潮與季節特色" },
    timeBudget: {
      type: "string",
      description: "依落地與回程時間算出實際可玩多久，例如「落地 13:05、回程 18:40 起飛，實際可玩約 3.5 天」",
    },
    group: {
      type: "object",
      properties: {
        summary: { type: "string", description: "這群人怎麼整合偏好的一段話" },
        perPerson: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: str,
              gets: { type: "string", description: "這趟為他排了什麼" },
              compromise: { type: "string", description: "他讓步了什麼；沒有就寫「無」" },
            },
            required: ["name", "gets", "compromise"],
          },
        },
      },
      required: ["summary", "perPerson"],
    },
    stay: {
      type: "object",
      properties: {
        area: { type: "string", description: "建議住的區域" },
        why: str,
      },
      required: ["area", "why"],
    },
    days: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string", description: "YYYY-MM-DD，照抄提供的日期" },
          title: { type: "string", description: "這天的主題" },
          slots: {
            type: "array",
            minItems: 1,
            maxItems: 6,
            items: {
              type: "object",
              properties: {
                time: { type: "string", description: "例如「上午」「14:00」「晚上」" },
                title: str,
                detail: { type: "string", description: "做什麼、為什麼排在這、交通提示，60 字內" },
                forWhom: { type: "array", items: { type: "string" } },
              },
              required: ["time", "title", "detail", "forWhom"],
            },
          },
        },
        required: ["date", "title", "slots"],
      },
    },
    budget: {
      type: "object",
      properties: {
        lodging: { type: "string", description: "每人每晚住宿粗估，例如「NT$1,500–2,500」" },
        daily: { type: "string", description: "每人每天吃喝交通粗估" },
        totalMin: { type: "integer", description: "每人含機票總花費下限（NT$）" },
        totalMax: { type: "integer", description: "每人含機票總花費上限（NT$）" },
        note: str,
      },
      required: ["lodging", "daily", "totalMin", "totalMax", "note"],
    },
    checklist: strArr(3, 7),
  },
  required: ["verdict", "season", "timeBudget", "group", "stay", "days", "budget", "checklist"],
} as const;
