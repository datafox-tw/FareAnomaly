import Link from "next/link";
import { DEALS } from "@/lib/deals";
import { leaveLabel, ntd, shortDate } from "@/lib/format";

export const metadata = { title: "TripPicks — 把便宜機票變成一趟旅行" };

export default function TripIndex() {
  const picks = DEALS.filter((d) => d.label === "神票" || d.label === "很便宜").slice(0, 9);

  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <div className="tp-hero" style={{ marginTop: 28 }}>
        <div>
          <div className="tp-brand">
            Trip<span className="accent">Picks</span>
          </div>
          <p>
            大部分旅遊工具假設你已經決定要去哪。TripPicks 反過來：先看哪裡便宜到不合理，
            再幫你或一群朋友決定值不值得去、去了做什麼。
          </p>
        </div>
      </div>

      <ol className="tp-steps">
        <li className="done">
          <span>1</span>有空的日子
        </li>
        <li className="now">
          <span>2</span>挑一張異常便宜的票
        </li>
        <li>
          <span>3</span>值不值得去？
        </li>
        <li>
          <span>4</span>變成一趟旅行
        </li>
      </ol>

      <h3>先挑一張票</h3>
      <p className="panel-sub">
        以下是今天 FareAnomaly 判為「神票」或「很便宜」的票。想依自己有空的日期篩選，請到{" "}
        <Link href="/#board" style={{ textDecoration: "underline" }}>
          今日神票榜
        </Link>
        。
      </p>
      <div className="tp-picks">
        {picks.map((d) => (
          <Link key={d.id} href={`/trip/${d.id}`} className="tp-pick">
            <div className="tp-deal-main">
              <strong>
                {d.origin} → {d.destCity}
              </strong>
              <span className={`label-badge label-${d.label}`}>{d.label}</span>
            </div>
            <div className="tp-deal-price">
              <span className="price-now">{ntd(d.price)}</span>
              <span className="price-was">
                平常約 <s>{ntd(d.historicalMedian)}</s>
              </span>
            </div>
            <div className="tp-deal-meta">
              <span>
                {shortDate(d.departureDate)} – {shortDate(d.returnDate)} · {d.tripLength} 晚
              </span>
              <span>🗓 {leaveLabel(d.weekendFriendly, d.leaveDaysNeeded)}</span>
            </div>
            <span className="tp-pick-go">用 TripPicks 規劃 →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
