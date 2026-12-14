"use client";

import { useEffect, useRef, useState } from "react";
import {
  BUDGETS,
  LIMITS,
  PACES,
  STYLES,
  type Decision,
  type Style,
  type Traveler,
  type TripResponse,
} from "@/lib/trippicks/types";

const COLORS = ["#ff7a18", "#4ade80", "#60a5fa", "#f472b6"];

const DECISION: Record<Decision, { text: string; cls: string }> = {
  go: { text: "值得衝", cls: "go" },
  maybe: { text: "看情況", cls: "maybe" },
  skip: { text: "建議跳過", cls: "skip" },
};

const blank = (name: string): Traveler => ({
  name,
  styles: [],
  budget: "適中",
  pace: "適中",
  mustDo: "",
  avoid: "",
});

const SAMPLE: Traveler[] = [
  { name: "小狐", styles: ["美食", "咖啡文青"], budget: "適中", pace: "適中", mustDo: "吃一間在地人排隊的早餐", avoid: "" },
  { name: "阿哲", styles: ["購物", "夜生活"], budget: "享受", pace: "塞滿", mustDo: "", avoid: "太早起床" },
  { name: "Mia", styles: ["自然風景", "拍照打卡"], budget: "省錢", pace: "悠閒", mustDo: "", avoid: "人擠人的景點" },
];

function loadingLine(sec: number, people: number): string {
  if (sec < 2) return "讀取這張票的落地與回程時間…";
  if (sec < 5) return people > 1 ? `比對 ${people} 個人的偏好…` : "整理你的偏好…";
  if (sec < 9) return "判斷這趟值不值得去…";
  return "排每一天的行程…";
}

function ntd(n: number): string {
  return `NT$${Math.round(n).toLocaleString("en-US")}`;
}

function asText(r: TripResponse, title: string): string {
  const p = r.plan;
  const lines = [
    `${title}`,
    `【${DECISION[p.verdict.decision].text}】${p.verdict.headline}`,
    ...p.verdict.reasons.map((x) => `・${x}`),
    `注意：${p.verdict.watchOuts.join("；")}`,
    "",
    `可玩時間：${p.timeBudget}`,
    `季節：${p.season}`,
    `住宿：${p.stay.area}（${p.stay.why}）`,
    "",
    ...p.days.flatMap((d) => [
      `${d.date} ${d.title}`,
      ...d.slots.map((s) => `  ${s.time} ${s.title}：${s.detail}`),
    ]),
    "",
    `預算（每人含機票）：${ntd(p.budget.totalMin)}–${ntd(p.budget.totalMax)}`,
    `清單：${p.checklist.join("；")}`,
    "",
    `由 TripPicks（${r.meta.model}）產生，出發前請自行確認細節。`,
  ];
  return lines.join("\n");
}

export default function TripPicks({ dealId, title }: { dealId: string; title: string }) {
  const [travelers, setTravelers] = useState<Traveler[]>([blank("我")]);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [result, setResult] = useState<TripResponse | null>(null);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "loading") return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed((Date.now() - t0) / 1000), 200);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => {
    if (status === "done") resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [status]);

  const update = (i: number, patch: Partial<Traveler>) =>
    setTravelers((cur) => cur.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  const toggleStyle = (i: number, s: Style) =>
    setTravelers((cur) =>
      cur.map((t, j) => {
        if (j !== i) return t;
        if (t.styles.includes(s)) return { ...t, styles: t.styles.filter((x) => x !== s) };
        if (t.styles.length >= LIMITS.maxStyles) return t;
        return { ...t, styles: [...t.styles, s] };
      }),
    );

  async function generate(fresh = false) {
    setStatus("loading");
    setElapsed(0);
    setError("");
    try {
      const res = await fetch("/api/trippicks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dealId, travelers, fresh }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResult(data as TripResponse);
      setStatus("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(asText(result, title));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const colorOf = (name: string) => {
    const i = travelers.findIndex((t) => t.name === name);
    return COLORS[(i >= 0 ? i : 0) % COLORS.length];
  };

  const p = result?.plan;

  return (
    <>
      <div className="panel tp-form" ref={formRef}>
        <div className="tp-form-head">
          <div>
            <h3 style={{ margin: 0 }}>誰要去？各自喜歡什麼？</h3>
            <p className="panel-sub" style={{ margin: "4px 0 0" }}>
              30 秒填完就好。可以加最多 {LIMITS.maxTravelers} 位旅伴，TripPicks 會整合大家的偏好並說明怎麼取捨。
            </p>
          </div>
          <button type="button" className="btn tp-sample" onClick={() => setTravelers(SAMPLE)}>
            帶入範例：3 人朋友團
          </button>
        </div>

        <div className="tp-travelers">
          {travelers.map((t, i) => (
            <div className="tp-traveler" key={i} style={{ borderTopColor: COLORS[i % COLORS.length] }}>
              <div className="tp-traveler-head">
                <input
                  className="tp-input tp-name"
                  value={t.name}
                  maxLength={LIMITS.nameLen}
                  onChange={(e) => update(i, { name: e.target.value })}
                  aria-label="名字"
                />
                {travelers.length > 1 && (
                  <button
                    type="button"
                    className="tp-remove"
                    onClick={() => setTravelers((cur) => cur.filter((_, j) => j !== i))}
                    aria-label={`移除 ${t.name}`}
                  >
                    ✕
                  </button>
                )}
              </div>

              <label className="tp-label">喜歡（最多 {LIMITS.maxStyles} 個）</label>
              <div className="chips">
                {STYLES.map((s) => (
                  <span
                    key={s}
                    className={`chip ${t.styles.includes(s) ? "active" : ""}`}
                    onClick={() => toggleStyle(i, s)}
                  >
                    {s}
                  </span>
                ))}
              </div>

              <div className="tp-row">
                <div>
                  <label className="tp-label">預算</label>
                  <div className="tp-seg">
                    {BUDGETS.map((b) => (
                      <button
                        type="button"
                        key={b}
                        className={t.budget === b ? "on" : ""}
                        onClick={() => update(i, { budget: b })}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="tp-label">步調</label>
                  <div className="tp-seg">
                    {PACES.map((x) => (
                      <button
                        type="button"
                        key={x}
                        className={t.pace === x ? "on" : ""}
                        onClick={() => update(i, { pace: x })}
                      >
                        {x}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="tp-label">一定要做的事</label>
              <input
                className="tp-input"
                value={t.mustDo}
                maxLength={LIMITS.freeTextLen}
                placeholder="例如：吃一間在地人排隊的早餐"
                onChange={(e) => update(i, { mustDo: e.target.value })}
              />
              <label className="tp-label">不想要的</label>
              <input
                className="tp-input"
                value={t.avoid}
                maxLength={LIMITS.freeTextLen}
                placeholder="例如：太早起床、人擠人"
                onChange={(e) => update(i, { avoid: e.target.value })}
              />
            </div>
          ))}

          {travelers.length < LIMITS.maxTravelers && (
            <button
              type="button"
              className="tp-add"
              onClick={() => setTravelers((cur) => [...cur, blank(`旅伴${cur.length + 1}`)])}
            >
              ＋ 加旅伴
            </button>
          )}
        </div>

        <div className="tp-submit">
          <button
            type="button"
            className="btn btn-primary"
            disabled={status === "loading"}
            onClick={() => generate(false)}
          >
            {status === "loading" ? "TripPicks 思考中…" : "讓 TripPicks 幫我們決定 →"}
          </button>
          {status === "loading" && (
            <span className="tp-loading">
              <span className="tp-spinner" /> {loadingLine(elapsed, travelers.length)}（{elapsed.toFixed(1)} 秒）
            </span>
          )}
          {status === "error" && <span className="tp-error">⚠ {error}</span>}
        </div>
      </div>

      {p && result && (
        <div className="tp-result" ref={resultRef}>
          <div className={`panel tp-verdict tp-${DECISION[p.verdict.decision].cls}`}>
            <div className="tp-verdict-top">
              <span className="tp-decision">{DECISION[p.verdict.decision].text}</span>
              <h2>{p.verdict.headline}</h2>
            </div>
            <div className="tp-two">
              <div>
                <h4>為什麼</h4>
                <ul>
                  {p.verdict.reasons.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h4>要注意</h4>
                <ul>
                  {p.verdict.watchOuts.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="tp-facts">
              <div>
                <span className="k">⏱ 實際可玩</span>
                <span>{p.timeBudget}</span>
              </div>
              <div>
                <span className="k">🌤 這時候去</span>
                <span>{p.season}</span>
              </div>
              <div>
                <span className="k">🏨 建議住</span>
                <span>
                  {p.stay.area}：{p.stay.why}
                </span>
              </div>
              <div>
                <span className="k">💰 每人總花費</span>
                <span>
                  {ntd(p.budget.totalMin)}–{ntd(p.budget.totalMax)}（含機票；住宿每晚 {p.budget.lodging}、每天{" "}
                  {p.budget.daily}）{p.budget.note}
                </span>
              </div>
            </div>
          </div>

          {p.group.perPerson.length > 0 && (
            <div className="panel" style={{ marginTop: 20 }}>
              <h3 style={{ marginTop: 0 }}>{travelers.length > 1 ? "怎麼兼顧每個人" : "為你排了什麼"}</h3>
              <p className="panel-sub">{p.group.summary}</p>
              <div className="tp-people">
                {p.group.perPerson.map((x) => (
                  <div className="tp-person" key={x.name} style={{ borderLeftColor: colorOf(x.name) }}>
                    <strong style={{ color: colorOf(x.name) }}>{x.name}</strong>
                    <div>
                      <span className="k">得到</span>
                      {x.gets}
                    </div>
                    {x.compromise && x.compromise !== "無" && (
                      <div>
                        <span className="k">讓步</span>
                        {x.compromise}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>行程</h3>
            <div className="tp-days">
              {p.days.map((d, i) => (
                <div className="tp-day" key={d.date + i}>
                  <div className="tp-day-head">
                    <span className="tp-day-no">Day {i + 1}</span>
                    <span className="tp-day-date">{d.date.slice(5).replace("-", "/")}</span>
                    <strong>{d.title}</strong>
                  </div>
                  {d.slots.map((s, j) => (
                    <div className="tp-slot" key={j}>
                      <span className="tp-time">{s.time}</span>
                      <div>
                        <div className="tp-slot-title">
                          {s.title}
                          {travelers.length > 1 &&
                            s.forWhom.map((n) => (
                              <span key={n} className="tp-who" style={{ background: colorOf(n) }}>
                                {n}
                              </span>
                            ))}
                        </div>
                        <div className="tp-slot-detail">{s.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>出發前清單</h3>
            <ul className="tp-check">
              {p.checklist.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>

          <div className="tp-meta">
            <span className="tp-ai">✨ 由 {result.meta.model} 產生</span>
            <span>
              {(result.meta.latencyMs / 1000).toFixed(1)} 秒 · prompt {result.meta.promptVersion}
              {result.meta.outputTokens ? ` · ${result.meta.outputTokens.toLocaleString("en-US")} tokens` : ""}
              {result.meta.cached ? " · 快取結果" : ""}
            </span>
            <span className="tp-meta-actions">
              <button type="button" className="btn" onClick={copy}>
                {copied ? "已複製 ✓" : "複製成文字"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => formRef.current?.scrollIntoView({ behavior: "smooth" })}
              >
                修改偏好
              </button>
              <button type="button" className="btn" disabled={status === "loading"} onClick={() => generate(true)}>
                重新產生
              </button>
            </span>
          </div>
          <p className="tp-disclaimer">
            AI 生成的建議，景點、營業時間與價格請出發前自行確認。航班時間、票價與省下的金額來自 FareAnomaly（目前為模擬資料）。
          </p>
        </div>
      )}
    </>
  );
}
