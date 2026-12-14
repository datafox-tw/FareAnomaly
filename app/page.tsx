import Link from "next/link";
import DealBoard from "@/components/DealBoard";
import { FreshnessBadge } from "@/components/Freshness";
import { DEALS, SIM_META, TODAY } from "@/lib/deals";
import { slashDate } from "@/lib/format";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="container">
          <h1>
            找到便宜到<span className="accent">不合理</span>的機票。
          </h1>
          <p>
            FareAnomaly 每天掃描台灣出發的機票市場，找出低於平常價格的異常便宜旅行機會。
            不要問去哪裡，先看哪裡便宜到不合理。
          </p>
          <ol className="tp-steps" style={{ justifyContent: "center" }}>
            <li className="now">
              <span>1</span>選你有空的日子
            </li>
            <li className="now">
              <span>2</span>找異常便宜的票
            </li>
            <li>
              <span>3</span>TripPicks 判斷值不值得去
            </li>
            <li>
              <span>4</span>變成一趟旅行
            </li>
          </ol>
          <div className="cta-row">
            <a href="#board" className="btn btn-primary">
              查看今日神票
            </a>
            <Link href="/trip" className="btn">
              用 TripPicks 規劃行程
            </Link>
            <Link href="/alerts" className="btn">
              設定我的票價雷達
            </Link>
          </div>
        </div>
      </section>

      <div className="container">
        <div className="sim-banner">
          <strong>🧪 目前是模擬資料</strong>
          <span>
            資料日 {slashDate(SIM_META.asOf)} · {SIM_META.routes} 條航線、{SIM_META.flights} 個航班、
            {SIM_META.observations.toLocaleString("en-US")} 筆模擬報價（seed {SIM_META.seed}）。
            偵測規則「{SIM_META.rule}」在模擬真值上：precision {Math.round(SIM_META.eval.precision * 100)}%、
            recall {Math.round(SIM_META.eval.recall * 100)}%；評估期 {SIM_META.eval.evalDays} 天內的{" "}
            {SIM_META.eval.evalEvents} 個促銷／錯誤票價事件抓到 {Math.round(SIM_META.eval.eventRecall * 100)}%。
          </span>
        </div>
        <div className="data-line">
          <span>最後更新 {slashDate(SIM_META.asOf)} 09:00</span>
          <FreshnessBadge asOf={TODAY.toISOString()} />
          <Link href="/status">資料狀態與我們的保證 →</Link>
        </div>
      </div>

      <div id="board" />
      <DealBoard deals={DEALS} />
    </>
  );
}
