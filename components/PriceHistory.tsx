import type { PricePoint } from "@/lib/deals";
import { ntd } from "@/lib/format";

/** 這張來回票最近 30 個觀測日的價格（藍線）vs 偵測器的「平常價」基準（虛線）。 */
export default function PriceHistory({
  points,
  baseline,
  std,
}: {
  points: PricePoint[];
  baseline: number;
  std: number;
}) {
  const W = 560;
  const H = 180;
  const pad = { l: 64, r: 12, t: 12, b: 26 };
  const vals = points.map((p) => p.price).filter((v): v is number => v != null);
  if (vals.length < 2) return null;
  const lo = Math.min(...vals, baseline - std) * 0.95;
  const hi = Math.max(...vals, baseline + std) * 1.03;
  const x = (i: number) => pad.l + (i / (points.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  // 缺值（當天沒抓到）就斷線，不要假裝有資料
  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.price == null) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`;
  });
  if (cur) segs.push(cur);

  const last = points.length - 1;
  const lastPrice = points[last].price;
  const ticks = [lo + (hi - lo) * 0.15, baseline, lo + (hi - lo) * 0.9];

  return (
    <figure className="history">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="最近 30 天價格走勢">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="h-grid" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="h-tick">
              {ntd(Math.round(t / 100) * 100)}
            </text>
          </g>
        ))}
        <rect
          x={pad.l}
          width={W - pad.l - pad.r}
          y={y(baseline + std)}
          height={Math.max(0, y(baseline - std) - y(baseline + std))}
          className="h-band"
        />
        <line x1={pad.l} x2={W - pad.r} y1={y(baseline)} y2={y(baseline)} className="h-base" />
        {segs.map((d) => (
          <path key={d} d={d} className="h-line" />
        ))}
        {lastPrice != null && <circle cx={x(last)} cy={y(lastPrice)} r={5} className="h-dot" />}
        <text x={pad.l} y={H - 6} className="h-tick">
          {points[0].date.slice(5).replace("-", "/")}
        </text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="h-tick">
          今天 {points[last].date.slice(5).replace("-", "/")}
        </text>
      </svg>
      <figcaption>
        <span className="key key-line" /> 這張來回票每天的報價
        <span className="key key-base" /> 偵測器的「平常價」±1σ
        {points.some((p) => p.price == null) && "　· 斷線 = 當天沒抓到"}
      </figcaption>
    </figure>
  );
}
