import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import TripPicks from "@/components/TripPicks";
import { DEALS, dealById } from "@/lib/deals";
import { leaveLabel, ntd, slashDate } from "@/lib/format";
import { tripFacts } from "@/lib/trippicks/context";

export function generateStaticParams() {
  return DEALS.map((d) => ({ id: d.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const deal = dealById((await params).id);
  return { title: deal ? `TripPicks — ${deal.destCity} ${ntd(deal.price)}` : "TripPicks" };
}

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const deal = dealById((await params).id);
  if (!deal) notFound();
  const f = tripFacts(deal);
  const md = (iso: string) => slashDate(iso).slice(5);

  return (
    <div className="container">
      <Link href={`/deals/${deal.id}`} className="back">
        ← 回到這張票的詳情
      </Link>

      <ol className="tp-steps">
        <li className="done">
          <span>1</span>有空的日子
        </li>
        <li className="done">
          <span>2</span>異常便宜的票
        </li>
        <li className="now">
          <span>3</span>值不值得去？
        </li>
        <li className="now">
          <span>4</span>變成一趟旅行
        </li>
      </ol>

      <div className="tp-hero">
        <div>
          <div className="tp-brand">
            Trip<span className="accent">Picks</span>
          </div>
          <p>FareAnomaly 找到機會，TripPicks 把它變成一趟旅行，或誠實告訴你不值得。</p>
        </div>
        <div className="tp-deal">
          <div className="tp-deal-main">
            <strong>
              {deal.origin} → {deal.destCity}
            </strong>
            <span className={`label-badge label-${deal.label}`}>{deal.label}</span>
          </div>
          <div className="tp-deal-price">
            <span className="price-now">{ntd(deal.price)}</span>
            <span className="price-was">
              平常約 <s>{ntd(deal.historicalMedian)}</s>
            </span>
          </div>
          <div className="tp-deal-meta">
            <span>
              {slashDate(deal.departureDate)} – {md(deal.returnDate)} · {deal.tripLength} 晚
            </span>
            <span>
              落地 {md(f.outbound.arrive.date)} {f.outbound.arrive.time}（當地）
            </span>
            <span>
              回程 {md(f.inbound.depart.date)} {f.inbound.depart.time} 起飛
            </span>
            <span>🗓 {leaveLabel(deal.weekendFriendly, deal.leaveDaysNeeded)}</span>
          </div>
        </div>
      </div>

      <TripPicks dealId={deal.id} title={`${deal.origin}→${deal.destCity} ${slashDate(deal.departureDate)}–${md(deal.returnDate)} ${ntd(deal.price)}`} />
    </div>
  );
}
