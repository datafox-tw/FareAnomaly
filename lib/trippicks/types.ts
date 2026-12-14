// TripPicks：FareAnomaly 找到便宜票之後，幫一個人或一群人決定「要不要去、去了做什麼」。
// 這個檔案前後端共用：偏好問答的選項、送給 API 的請求、AI 回傳的行程格式。

export const STYLES = [
  "美食",
  "購物",
  "自然風景",
  "文化歷史",
  "咖啡文青",
  "拍照打卡",
  "夜生活",
  "放鬆泡湯",
  "主題樂園",
  "戶外運動",
] as const;
export type Style = (typeof STYLES)[number];

export const BUDGETS = ["省錢", "適中", "享受"] as const;
export type Budget = (typeof BUDGETS)[number];

export const PACES = ["悠閒", "適中", "塞滿"] as const;
export type Pace = (typeof PACES)[number];

export interface Traveler {
  name: string;
  styles: Style[];
  budget: Budget;
  pace: Pace;
  mustDo: string; // 一定要做的事（可空）
  avoid: string; // 不想要的（可空）
}

export interface TripRequest {
  dealId: string;
  travelers: Traveler[];
}

export const LIMITS = {
  maxTravelers: 4,
  maxStyles: 5,
  nameLen: 12,
  freeTextLen: 80,
} as const;

// ---------- AI 回傳的行程（JSON schema 見 prompt.ts） ----------

export type Decision = "go" | "maybe" | "skip";

export interface Slot {
  time: string; // 「上午」「14:00」之類
  title: string;
  detail: string;
  forWhom: string[]; // 這段是為誰排的（旅伴名字）
}

export interface DayPlan {
  date: string; // YYYY-MM-DD
  title: string;
  slots: Slot[];
}

export interface TripPlan {
  verdict: {
    decision: Decision;
    headline: string;
    reasons: string[];
    watchOuts: string[];
  };
  season: string;
  timeBudget: string;
  group: {
    summary: string;
    perPerson: { name: string; gets: string; compromise: string }[];
  };
  stay: { area: string; why: string };
  days: DayPlan[];
  budget: {
    lodging: string;
    daily: string;
    totalMin: number;
    totalMax: number;
    note: string;
  };
  checklist: string[];
}

export interface TripMeta {
  model: string;
  promptVersion: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cached: boolean;
  generatedAt: string;
}

export interface TripResponse {
  plan: TripPlan;
  meta: TripMeta;
}
