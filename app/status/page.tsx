import type { Metadata } from "next";
import Link from "next/link";
import { FreshnessBadge, MAX_AGE_HOURS } from "@/components/Freshness";
import { COLLECTION, type CollectionDay } from "@/lib/collection";
import { SIM_META, TODAY } from "@/lib/deals";
import { slashDate } from "@/lib/format";

export const metadata: Metadata = { title: "資料狀態與保證 — FareAnomaly" };

const REPO = "https://github.com/datafox-tw/FareAnomaly/blob/main";
const pct = (x: number) => `${Math.round(x * 100)}%`;
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function taipeiTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function dayTip(d: CollectionDay): string {
  if (d.missing) return `${md(d.date)}：沒有快照`;
  if (d.expired) return `${md(d.date)}：方案過期，0/${d.total} 查詢成功`;
  return `${md(d.date)}：${d.ok}/${d.total} 查詢成功（${pct(d.ok / d.total)}），${d.offers.toLocaleString("en-US")} 筆航班報價`;
}

function SuccessChart({ days }: { days: CollectionDay[] }) {
  const firstExpired = days.findIndex((d) => d.expired);
  return (
    <figure className="cchart" aria-label="每日成功率長條圖；明細見下方表格">
      <div className="cchart-plot">
        {[25, 50, 75, 100].map((v) => (
          <div key={v} className="cchart-grid" style={{ bottom: `${v}%` }}>
            <span>{v}%</span>
          </div>
        ))}
        <div className="cchart-bars">
          {days.map((d, i) => {
            const rate = d.total ? d.ok / d.total : 0;
            return (
              <div
                key={d.date}
                className={`cchart-col${d.expired ? " is-expired" : ""}`}
                data-tip={dayTip(d)}
                tabIndex={0}
              >
                {d.missing ? (
                  <span className="cchart-missing">無快照</span>
                ) : (
                  <span className="cchart-bar" style={{ height: `${rate * 100}%` }} />
                )}
                {i === firstExpired && <span className="cchart-band-label">方案過期</span>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="cchart-x">
        {days.map((d, i) => (
          <span key={d.date}>{i % 7 === 0 || i === days.length - 1 ? md(d.date) : ""}</span>
        ))}
      </div>
      <figcaption>
        每天 {COLLECTION.queriesPerDay} 次查詢（{COLLECTION.routes} 條航線 × 出發 30／60 天後）成功拿到報價的比例。
        滑過長條看當天數字。
      </figcaption>
    </figure>
  );
}

export default function StatusPage() {
  const c = COLLECTION;
  const [early, late] = c.periods;
  return (
    <div className="container status-page">
      <h1 style={{ fontSize: 28, marginBottom: 6 }}>資料狀態與保證</h1>
      <p style={{ color: "var(--text-dim)", marginTop: 0 }}>
        網站上的每個數字從哪裡來、什麼時候更新、能相信到什麼程度。
      </p>

      <div className="panel">
        <h3 style={{ marginTop: 0 }}>最後更新</h3>
        <div className="kv">
          <span className="k">網站目前的資料</span>
          <span className="v">
            模擬資料（seed {SIM_META.seed}）
          </span>
        </div>
        <div className="kv">
          <span className="k">資料日</span>
          <span className="v">
            {slashDate(SIM_META.asOf)} 09:00（台灣時間）&nbsp;<FreshnessBadge asOf={TODAY.toISOString()} />
          </span>
        </div>
        <div className="kv">
          <span className="k">產生時間</span>
          <span className="v">{taipeiTime(SIM_META.generatedAt)}</span>
        </div>
        <div className="kv">
          <span className="k">最後一筆真實報價</span>
          <span className="v">{slashDate(c.lastDataDay)}（每日抓取排程已暫停）</span>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 20 }}>
        <h3 style={{ marginTop: 0 }}>
          真實資料收集紀錄：{slashDate(c.firstDay)} – {md(c.lastDataDay)}
        </h3>
        <p className="panel-sub">
          模擬器之前，系統用 GitHub Actions 每天自動抓真實票價（TalorData，即時爬 Google Flights），
          抓了一個月。這段紀錄保留在 repo 的 <code>data/snapshots/</code>，以下數字直接從那些檔案算出來。
        </p>

        <div className="stat-row">
          <div className="stat">
            <b>{c.snapshotDays}</b>
            <span>天每日快照</span>
          </div>
          <div className="stat">
            <b>{c.totalOffers.toLocaleString("en-US")}</b>
            <span>筆真實航班報價</span>
          </div>
          <div className="stat">
            <b>{pct(early.okRate)}</b>
            <span>
              {md(early.from)}–{md(early.to)} 成功率
            </span>
          </div>
          {late && (
            <div className="stat">
              <b>{pct(late.okRate)}</b>
              <span>
                {md(late.from)}–{md(late.to)} 成功率
              </span>
            </div>
          )}
        </div>

        <SuccessChart days={c.days} />

        <ul className="timeline">
          <li>
            <b>
              {md(early.from)}–{md(early.to)}
            </b>
            ：大致穩定，平均 {pct(early.okRate)} 的查詢成功（即時爬蟲本來就會間歇失敗，失敗會自動重試）。
          </li>
          {late && (
            <li>
              <b>
                {md(late.from)}–{md(late.to)}
              </b>
              ：成功率掉到 {pct(late.okRate)}，資料開始有明顯缺口。
            </li>
          )}
          {c.days
            .filter((d) => d.missing)
            .map((d) => (
              <li key={d.date}>
                <b>{md(d.date)}</b>：沒有快照。
              </li>
            ))}
          {c.expiredFrom && (
            <li>
              <b>{md(c.expiredFrom)} 起</b>：資料源回「Package has expired」（方案過期），每次執行都失敗，
              所以我們把每日排程暫停，網站改用模擬資料。
            </li>
          )}
        </ul>
        <p className="panel-sub" style={{ marginBottom: 0 }}>
          為什麼這一個月沒有直接拿來當網站的基準？當時每天抓的是「出發 30／60 天後」的票，
          不是同一張票每天的價格軌跡，而偵測器需要的正是後者。換到有授權、能補齊軌跡的資料源後才會切回真實資料，
          評估與法律風險見{" "}
          <a href={`${REPO}/docs/real-data-feasibility.md`} target="_blank" rel="noreferrer">
            真實資料可行性
          </a>
          。
        </p>

        <details className="ctable">
          <summary>看每日明細（表格）</summary>
          <table>
            <thead>
              <tr>
                <th>日期</th>
                <th>成功查詢</th>
                <th>成功率</th>
                <th>航班報價</th>
                <th>備註</th>
              </tr>
            </thead>
            <tbody>
              {c.days.map((d) => (
                <tr key={d.date}>
                  <td>{slashDate(d.date)}</td>
                  <td>{d.missing ? "—" : `${d.ok}/${d.total}`}</td>
                  <td>{d.missing ? "—" : pct(d.ok / d.total)}</td>
                  <td>{d.missing ? "—" : d.offers.toLocaleString("en-US")}</td>
                  <td>{d.missing ? "沒有快照" : d.expired ? "方案過期" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      <div className="panel guarantee" style={{ marginTop: 20 }}>
        <h3 style={{ marginTop: 0 }}>🦊 我們的保證</h3>
        <ol>
          <li>
            <b>每個價格都標日期和來源。</b>每張票都寫明資料日與來源（目前是「模擬器 seed {SIM_META.seed}」），
            Deal 詳情頁也有最後檢查時間。
          </li>
          <li>
            <b>模擬就說模擬。</b>模擬資料一律標示，不會當成真實報價；真實收集紀錄和它的缺口也完整公開在上面。
          </li>
          <li>
            <b>放太久會直接警告。</b>資料超過 {MAX_AGE_HOURS} 小時沒更新，每一頁頂端都會出現警示，
            不會默默顯示舊價格。
          </li>
          <li>
            <b>判斷規則和準確度公開。</b>偵測規則「{SIM_META.rule}」在模擬真值上的 precision{" "}
            {pct(SIM_META.eval.precision)}、recall {pct(SIM_META.eval.recall)}；判錯的票也看得到（每張票的「模擬真值」面板）。
          </li>
          <li>
            <b>通知不洗版。</b>Discord 雷達同一張票同價只通知一次，降價才會再通知。
          </li>
        </ol>
        <h4>我們不保證</h4>
        <ul>
          <li>票還買得到、還是這個價格——下單前請以航空公司或訂票網站為準。</li>
          <li>
            每張上榜的票都是真的異常：一條航線會比較很多日期組合，難免有正常波動被排上來（「可考慮」最常見）。
          </li>
          <li>FareAnomaly 不賣票、不經手付款。</li>
        </ul>
        <p className="panel-sub" style={{ marginBottom: 0 }}>
          方法與限制：<a href={`${REPO}/docs/simulation/README.md`} target="_blank" rel="noreferrer">模擬實驗說明</a>
          ・<Link href="/">回到今日神票榜</Link>
        </p>
      </div>
    </div>
  );
}
