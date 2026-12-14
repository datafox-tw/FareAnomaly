import Link from "next/link";
import { notFound } from "next/navigation";
import { DEALS, dealById } from "@/lib/deals";
import { airportOf } from "@/lib/deals";
import {
  checkedAtLabel,
  duration,
  leaveLabel,
  ntd,
  slashDate,
} from "@/lib/format";
import ScoreGauge from "@/components/ScoreGauge";
import ScoreBreakdown from "@/components/ScoreBreakdown";
import PriceHistory from "@/components/PriceHistory";
import type { LegInfo, TruthEvent } from "@/lib/deals";

function Leg({ title, date, leg }: { title: string; date: string; leg: LegInfo }) {
  return (
    <div className="kv">
      <span className="k">{title}</span>
      <span className="v">
        {slashDate(date).slice(5)} {leg.departTime} · {leg.flightNo} {leg.airline}
        {leg.kind === "LCC" ? "（廉航）" : ""}
        {leg.redEye ? " · 紅眼" : ""} · {ntd(leg.price)}
      </span>
    </div>
  );
}

function truthText(e: TruthEvent | null): string {
  if (!e) return "正常價格（沒有促銷）";
  return `${e.kind} ${Math.round(e.discount * 100)}% off（${slashDate(e.saleFrom).slice(5)}–${slashDate(e.saleTo).slice(5)}）`;
}

export function generateStaticParams() {
  return DEALS.map((d) => ({ id: d.id }));
}

export default async function DealDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const deal = dealById(id);
  if (!deal) notFound();
  const ap = airportOf(deal.destination);

  return (
    <div className="container">
      <Link href="/" className="back">
        ← 回到今日神票榜
      </Link>

      <div className="detail-grid">
        <div>
          <div className="panel">
            <div className="deal-top">
              <div>
                <h2>
                  {deal.origin} → {deal.destination}
                </h2>
                <div className="meta-line">
                  <span>
                    {deal.destCity}
                    {ap ? ` · ${ap.country}` : ""}
                  </span>
                  <span>
                    {slashDate(deal.departureDate)} –{" "}
                    {slashDate(deal.returnDate)}
                  </span>
                  <span>來回 {deal.tripLength} 晚</span>
                  <span
                    className={`leave ${deal.weekendFriendly || deal.leaveDaysNeeded === 0 ? "leave-ok" : ""}`}
                  >
                    🗓 {leaveLabel(deal.weekendFriendly, deal.leaveDaysNeeded)}
                  </span>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <ScoreGauge
                  value={deal.score.final}
                  label={deal.label}
                  size={84}
                />
                <span className={`label-badge label-${deal.label}`}>
                  {deal.label}
                </span>
              </div>
            </div>

            <div className="price-row">
              <span className="price-now">{ntd(deal.price)}</span>
              <span className="price-was">
                平常約 <s>{ntd(deal.historicalMedian)}</s>
              </span>
              {deal.estimatedSavings > 0 && (
                <span className="savings">
                  省 {ntd(deal.estimatedSavings)}
                </span>
              )}
            </div>

            <p className="explain">{deal.explanation}</p>
            <p className="fox-take">{deal.foxTake}</p>

            {deal.score.penalties.length > 0 && (
              <div className="penalties">
                {deal.score.penalties.map((p) => (
                  <span className="penalty" key={p}>
                    ⚠ {p}
                  </span>
                ))}
              </div>
            )}

            <a
              href={deal.bookingUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary"
              style={{ marginTop: 18 }}
            >
              前往查詢 / 訂票 ↗
            </a>

            <div className="notice">
              最後檢查：{checkedAtLabel(deal.checkedAt)}（來源：{deal.source}）。
              目前為模擬資料，價格不是真實報價；外部連結僅供示意。FareAnomaly 不負責訂票。{" "}
              <Link href="/status" style={{ color: "inherit", textDecoration: "underline" }}>
                資料狀態與我們的保證
              </Link>
            </div>
          </div>

          <div className="panel tp-cta" style={{ marginTop: 20 }}>
            <div>
              <h3>這張票值得你去嗎？</h3>
              <p>
                告訴 TripPicks 誰要去、各自喜歡什麼，AI 會依這張票的落地與回程時間，判斷值不值得，並排出行程。
              </p>
            </div>
            <Link href={`/trip/${deal.id}`} className="btn btn-primary">
              用 TripPicks 規劃 →
            </Link>
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>這張票最近 30 天</h3>
            <p className="panel-sub">
              基準不是「整條航線的平均」，而是<strong>同一張票自己的歷史</strong>
              （先扣掉「越接近出發越貴」的趨勢）— 所以春節、週五這些天生就貴的日期不會被誤判。
            </p>
            <PriceHistory
              points={deal.priceHistory}
              baseline={deal.historicalMedian}
              std={deal.historicalStd}
            />
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>Deal Score 拆解</h3>
            <p
              style={{
                color: "var(--text-faint)",
                fontSize: 12.5,
                marginTop: 0,
                marginBottom: 16,
              }}
            >
              每一段的寬度就是它對最終分數的實際貢獻：分數 × 權重。四段相加 ={" "}
              {deal.score.final}。
            </p>
            <ScoreBreakdown score={deal.score} />
          </div>
        </div>

        <aside>
          <div className="panel">
            <h3 style={{ marginTop: 0 }}>統計細節</h3>
            <div className="kv">
              <span className="k">z-score</span>
              <span className="v">{deal.z.toFixed(2)}</span>
            </div>
            <div className="kv">
              <span className="k">百分位</span>
              <span className="v">低於 {deal.percentileCheaper}% 同類票</span>
            </div>
            <div className="kv">
              <span className="k">歷史中位數</span>
              <span className="v">{ntd(deal.historicalMedian)}</span>
            </div>
            <div className="kv">
              <span className="k">歷史平均</span>
              <span className="v">{ntd(deal.historicalMean)}</span>
            </div>
            <div className="kv">
              <span className="k">標準差</span>
              <span className="v">{ntd(deal.historicalStd)}</span>
            </div>
            <div className="kv">
              <span className="k">樣本數</span>
              <span className="v">{deal.sampleSize} 筆</span>
            </div>
          </div>

          <div className="panel truth-panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>🧪 模擬真值</h3>
            <p className="panel-sub">只有模擬器知道、偵測器看不到 — 拿來檢查系統有沒有判對。</p>
            <div className="kv">
              <span className="k">系統判斷</span>
              <span className="v">{deal.label}</span>
            </div>
            <div className="kv">
              <span className="k">真相</span>
              <span
                className="v"
                style={{ color: deal.truth.anomalous ? "var(--cheap)" : "var(--text-dim)" }}
              >
                {deal.truth.anomalous ? "真的有促銷 / 錯誤票價" : "只是正常波動"}
              </span>
            </div>
            <div className="kv">
              <span className="k">去程</span>
              <span className="v">{truthText(deal.truth.outbound)}</span>
            </div>
            <div className="kv">
              <span className="k">回程</span>
              <span className="v">{truthText(deal.truth.inbound)}</span>
            </div>
            <div className="kv">
              <span className="k">模擬器的真實期望價</span>
              <span className="v">{ntd(deal.truth.expectedPrice)}</span>
            </div>
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>航班資訊</h3>
            <Leg title="去程" date={deal.departureDate} leg={deal.outbound} />
            <Leg title="回程" date={deal.returnDate} leg={deal.inbound} />
            <div className="kv">
              <span className="k">轉機</span>
              <span className="v">
                {deal.direct ? "直飛" : `${deal.stops} 次`}
              </span>
            </div>
            <div className="kv">
              <span className="k">飛行時間（單程）</span>
              <span className="v">{duration(deal.durationMinutes)}</span>
            </div>
            <div className="kv">
              <span className="k">紅眼班機</span>
              <span className="v">{deal.redEye ? "是" : "否"}</span>
            </div>
            {ap && (
              <>
                <div className="kv">
                  <span className="k">簽證</span>
                  <span className="v">{ap.visaNote}</span>
                </div>
                <div className="kv">
                  <span className="k">請假天數（參考）</span>
                  <span className="v">
                    {leaveLabel(deal.weekendFriendly, deal.leaveDaysNeeded)}
                  </span>
                </div>
                <div className="kv">
                  <span className="k">標籤</span>
                  <span className="v">{ap.tags.join("、")}</span>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
