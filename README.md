# 🦊 FareAnomaly — 機票異常便宜雷達

> 不要問去哪裡，先看哪裡便宜到不合理。

**線上版：https://fareanomaly.vercel.app**（Vercel，用 `npx vercel deploy --prod` 部署）

A daily-updating dashboard that surfaces statistically *abnormally cheap* round-trip flights
from Taiwan (TPE/TSA/KHH), ranked by an anomaly-driven Deal Score. (Fox mascot kept; named
FareAnomaly since the FlightFox name was taken.)

**目前資料：Python 票價模擬器**（`sim/`）— 36 條航線、每天多個航班、336 萬筆模擬報價，
並埋入已知的促銷/錯誤票價當 ground truth，用來量化異常偵測器準不準。
→ [模擬器假設、實驗與結果](docs/simulation/README.md) ·
[真實資料可行性與法律風險](docs/real-data-feasibility.md)

## Run

```bash
npm install
npm run dev              # http://localhost:3000

# 重新產生模擬資料（需要 Python 3.10+、numpy、pandas、matplotlib）
pip install -r sim/requirements.txt
python3 -m sim.run                    # 模擬 → 偵測 → 評估 → 圖表 → data/sim/deals.json
python3 -m sim.run --scenario hard    # 敏感度分析：折扣較淺、雜訊較大
python3 -m sim.run --as-of 2026-12-15 # 把「今天」設成指定日期重新產生（網站最後更新日跟著變）

# 票價雷達 → Discord 推播（設定見下方「Phase 2 — 通知」）
npm run notify -- --dry-run           # 只印出會發什麼
npm run notify                        # 真的送出（同一張票同價只通知一次）
```

## What's here

| Page | Path | PRD ref |
| --- | --- | --- |
| Home + 今日異常便宜榜 + live filters | `/` | §7.1, §7.2, §11.1 |
| Deal detail (new score gauge + weighted breakdown, stats, trust) | `/deals/[id]` | §11.2, §11.4 |
| 票價雷達 alert setup (multi-channel) + saved radars | `/alerts` | §7.5, User Story 6 |
| Simple email login (mock magic-link) | `/login` | new |
| 資料狀態與保證：最後更新、真實收集紀錄（每日成功率）、我們保證／不保證什麼 | `/status` | new |
| TripPicks：挑一張便宜票 → 同行者偏好 → AI 判斷值不值得去＋排行程 | `/trip`、`/trip/[id]` | new |

### Recent decisions (from product owner)
- **Name:** FlightFox → **FareAnomaly** (fox mascot + 狐狸銳評 retained).
- **Origins:** TPE **and** TSA/KHH — Taiwan-wide.
- **Auth:** simple `email`-only mock magic-link (localStorage). Real magic-link + DB in Phase 3;
  intent is an email list of subscribers.
- **Notifications:** **Discord 已接通**（bot 私訊或頻道 webhook，見「Phase 2 — 通知」）；LINE / Telegram / Email 仍只有設定畫面。
- **Deal Score:** kept, with a **new UI** — circular gauge + a stacked bar where each segment's
  width *is* its weighted contribution to the final score.
- **Scoring factors:** hotel cost dropped; **請假天數 (leave days)** shown as a reference factor.

### Implemented from the PRD
- **Deal Score** = 0.45·Anomaly + 0.25·Price + 0.20·Quality + 0.10·Feasibility (§10.5),
  rule-based — `lib/scoring.ts`.
- **z-score → label** (神票 / 很便宜 / 可考慮 / 普通) and **percentile** ("比過去 96% 的票便宜"), §10.1–10.2.
- **Estimated savings** vs. historical median (§10.3) and **quality penalties** (§10.4:
  轉機、紅眼、廉航無行李、偏遠機場、價格過期).
- **Filters** (§7.2): 出發地 / 目的區域 / 出發日期範圍 / 旅程長度 / 最高票價 /
  最低 Deal Score / 只看直飛 / 最多轉機次數 — all client-side & instant.
- **Trust design** (§11.4): 最後檢查時間、資料來源、已重新驗證、價格變動提醒.
- **Empty state** (§11.3): honest "今天這區沒有真正異常便宜的票".
- **狐狸銳評**: natural-language take per deal.

### Data model (`lib/`)
- `airports.ts` — 30 destinations across 日本/韓國/東南亞/港澳/北美/歐洲 (§13) with metadata (§8.2).
- `deals.ts` — 讀 `data/sim/deals.json`（模擬器輸出），用 `scoring.ts` 算 Deal Score 後排名。
- `scoring.ts` — z-score, normal-CDF percentile, weighted Deal Score.

## Phase 1 — 真實票價抓取（進行中）

開始接真實票價、累積自己的歷史基準。資料源選型與實測見
[`docs/phase1-data-source-research.md`](docs/phase1-data-source-research.md)。

**每日快照排程**（TPE 出發，`lib/airports.ts` 全部 29 條 × 出發 30/60/90 天 = 87 查詢/天，月額度 5000 內約用 2,700）
- `scripts/fetch-daily.mjs` — 對 TPE→29 個目的地（日韓、東南亞、港澳、北美、歐洲），
  抓 TalorData（Google Flights）+ Travelpayouts，存成 `data/snapshots/<date>.json`。
- `.github/workflows/fetch-daily.yml` — 原本每天 01:00 UTC（09:00 台灣）自動跑並把快照 commit 回 repo；
  **2026-12 起排程已暫停**（見下方），只保留手動觸發。
- `scripts/lib/flight-sources.mjs` — 兩個資料源的呼叫/正規化（含 TalorData 間歇性失敗的重試）。
- `scripts/probe-data-sources.mjs` — 一次性的覆蓋實測工具（選型階段用）。

**設定**
1. 本機：`cp .env.example .env.local`，填入 `TP_TOKEN`、`TALOR_TOKEN`，然後 `node scripts/fetch-daily.mjs`。
2. 排程：在 repo **Settings → Secrets → Actions** 設定 `TP_TOKEN`、`TALOR_TOKEN`，
   或用 gh（值從 .env.local 讀，不外露）：
   ```bash
   gh secret set TP_TOKEN --body "$(grep '^TP_TOKEN=' .env.local | cut -d= -f2-)"
   gh secret set TALOR_TOKEN --body "$(grep '^TALOR_TOKEN=' .env.local | cut -d= -f2-)"
   ```

**實跑狀態（2026-11-03）**：GitHub Actions 已成功跑過，TalorData 對 12 條 ×（30/60 天）**24/24 全命中**（含長途倫敦/洛杉磯）。
**Travelpayouts 在 CI 會 401**——同一把 token 本機（台灣 IP）正常，但從 GitHub Actions 的雲端 IP 被擋，
故**排程預設只跑 TalorData**；TP 留作本機/手動補充。

**2026-12 更新**：TalorData 成功率 11 月下旬掉到約兩成，12/4 起回 `Package has expired`，
所以網站改用模擬資料，每日排程也暫停（之後每次都會失敗）。手上有一個月的真實紀錄
（11/03–12/02，30 天快照、5,676 筆航班報價），網站 `/status` 直接從 `data/snapshots/` 算出每日成功率公開
（`lib/collection.ts`）。真實資料的定位（可行但需補充）與「買二手爬蟲資料」的法律風險見
[`docs/real-data-feasibility.md`](docs/real-data-feasibility.md)。

**資料新鮮度保證**：每頁都看得到最後更新日；資料超過 48 小時沒更新，每一頁頂端會出現警示
（`components/Freshness.tsx`，在使用者瀏覽器用當下時間判斷，所以靜態網站放久了也抓得到）。
demo 當天想讓資料是「今天」，跑 `python3 -m sim.run --as-of <當天日期>` 再重新 build。

**已知待辦**：抓取改成「固定出發日每天重抓」（偵測器需要同一張票的軌跡）、存全部航班、USD→TWD、
寫 adapter 把快照轉成模擬器的觀測 schema、換有授權的資料源。

## Phase 1.5 — 票價模擬器（`sim/`）

| 模組 | 做什麼 |
| --- | --- |
| `sim/config.py` | 全部假設：航空公司（FSC/LCC）、紅眼折扣、提前天數曲線、季節、波動、缺值、異常事件 |
| `sim/simulate.py` | 每條航線 × 每個航班 × 每個出發日 × 每個觀測日的單程價 |
| `sim/detect.py` | 四種「平常價」基準：天真版 / 同類版 / 軌跡版 / 混合版 |
| `sim/evaluate.py` | 用 ground truth 算 precision / recall / AP、事件層級 recall |
| `sim/export_deals.py` | 組來回票 → `data/sim/deals.json`（網站讀這個） |

結果摘要：混合版 AP 0.97（天真版 0.40）；上線規則在評估期內 93 個促銷事件全數抓到、當天就抓到。
細節與限制見 [`docs/simulation/README.md`](docs/simulation/README.md)。

## Phase 2 — 通知（Discord）

`scripts/notify-discord.ts` 讀網站同一份榜單（`lib/deals.ts`，Deal Score 與標籤完全一致），
挑出符合 [`config/radars.json`](config/radars.json) 條件、還沒通知過的票，整理成一則 Discord 訊息
（每張票一張卡片：價格 vs 平常價、日期與請假天數、航班、Deal Score、z-score、命中哪個雷達，標題連到 Deal 詳情頁）。

- **雷達條件放設定檔**：網站 `/alerts` 的雷達存在瀏覽器 localStorage，伺服器端讀不到；
  在 `/alerts` 按「複製成設定檔」貼進 `config/radars.json` 即可。
- **公平分配**：每則最多 `maxPerRun` 張，每個雷達先保證拿到自己最好的一張，剩下名額依 Deal Score 補。
- **去重**：`data/alerts/sent.json` 記錄 `票 id@價格`，同一張票同價不重發、降價會再通知；送出失敗不記錄。`--force` 忽略去重（demo 用）。
- **送到哪裡**（`.env.local`，擇一）：
  - `DISCORD_WEBHOOK_URL` — 頻道 webhook（頻道設定 → 整合 → Webhook → 複製網址）
  - `DISCORD_BOT_TOKEN` + `DISCORD_USER_ID` — 用 bot 私訊（bot 必須和你在同一個伺服器，否則 Discord 回 50278）
  - `DISCORD_BOT_TOKEN` + `DISCORD_CHANNEL_ID` — 用 bot 發到頻道（需要 Send Messages 權限）
- 網址連結用 `SITE_URL`（預設 `http://localhost:3000`）。

## TripPicks — 從便宜機票到決定好的旅行（Gemini）

> FareAnomaly finds the opportunity. TripPicks turns it into a trip.

每張票的詳情頁都有「用 TripPicks 規劃」。填 1–4 位同行者的偏好（喜歡什麼、預算、步調、一定要／不想要），
`POST /api/trippicks` 把**這張票的確定事實**（程式算好的當地落地／回程起飛時間、晚數、請假天數、簽證、
省多少錢）和偏好一起交給 Gemini，用 JSON schema 拿回結構化結果：

- **值不值得去**：go / maybe / skip，附理由與要注意的事（便宜但不適合這群人就直說）
- **實際可玩時間、季節、住哪一區、每人總花費（含機票）**
- **多人取捨**：每個人得到什麼、讓步什麼；行程每一段標示是為誰排的
- **逐日行程**：第一天從落地時間開始、最後一天提早 3 小時到機場

| 檔案 | 作用 |
| --- | --- |
| `lib/trippicks/context.ts` | Deal → 行程事實（時差換算、日期清單），不讓模型自己猜 |
| `lib/trippicks/prompt.ts` | system prompt、user prompt、回傳 JSON schema；`PROMPT_VERSION` 會顯示在每份行程上 |
| `lib/trippicks/gemini.ts` | 呼叫 Gemini（`@google/genai`，預設 `gemini-3.5-flash`，thinking level LOW） |
| `app/api/trippicks/route.ts` | 只接受站內 deal id、偏好白名單與長度上限、相同請求快取 6 小時、IP 限流 |
| `components/TripPicks.tsx` | 偏好問答與結果呈現 |

設定：`.env.local` 放 `GEMINI_API_KEY`（Google AI Studio 取得）；可選 `GEMINI_MODEL` 換模型。
部署到 Vercel 時在專案的 Environment Variables 設同一個變數，並建議在 Google AI Studio 設花費上限。

## Not in scope (yet)
資料庫與真正的登入（雷達仍需手動貼進設定檔）、LINE / Telegram / Email 推播、排程自動推播。See PRD §14 Phase 3.
