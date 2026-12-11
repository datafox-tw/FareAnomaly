# 真實資料：可行，但需要補充 —— 以及「買二手爬蟲資料」的法律問題

> 2026-12-12 · 接續 [Phase 1 資料源研究](phase1-data-source-research.md)（2026-11-03）
> ⚠️ 本文整理公開判決與報導，是工程決策用的風險盤點，**不是法律意見**；要對外營運前請找律師確認。

## TL;DR

- **可行性已驗證**：整條管線（每日抓取 → 存快照 → 偵測 → 網站）在真實資料上跑通過；11/3 第一天 24/24 全部抓到。
- **但不夠穩、也不夠完整**：TalorData 成功率 11 月前三週平均約 78%、11/24 之後掉到約 23%，12/4 起回
  `Package has expired`（客服說應該沒問題，但實際一直失敗）。而且現有快照的**抓法**也不夠偵測器用（見 §二）。
- **所以 demo 用模擬資料**：模擬器有 ground truth，能量化偵測器準不準（[模擬器文件](simulation/README.md)）；
  真實資料定位為「已驗證可行、待補強」的下一階段。
- **法律風險是真的**：我們買的是「別人爬 Google Flights 的結果」。爬取方違反 Google 條款；Google 已在 2025 年 12 月
  控告同類供應商 SerpApi。作品集/學術 demo 風險低；**要上線收費前，應換成有授權的資料源**。

## 一、現況證據

<img src="simulation/05-real-data-success.png" alt="TalorData 每日成功率">

| 期間 | 每日成功率 | 說明 |
| --- | --- | --- |
| 11/03 | 24/24（100%） | GitHub Actions 雲端 IP 第一次排程 |
| 11/03–11/23 | 平均約 78%（9~24/24） | 間歇性失敗（`code 300: error, not search`，不計費），重試可部分補回 |
| 11/24–12/02 | 平均約 23%（0~15/24） | 大幅惡化（12/07 的 commit #1 放寬了重試，但那時方案已過期，還沒機會驗證效果） |
| 12/03 | 無快照 | |
| 12/04 起 | 0/24 | `code 400: Package has expired!` |
| 之後 | — | 每日排程暫停（`.github/workflows/fetch-daily.yml` 拿掉 `schedule`，保留手動觸發）；網站 `/status` 公開這段紀錄與每日明細 |

**結論：我們手上有一個月的真實紀錄**（11/03–12/02，30 天快照、5,676 筆航班報價），
前三週大致可用、最後一週品質明顯下滑。網站的「資料狀態」頁直接從 `data/snapshots/` 算這些數字並畫成每日成功率。

失敗不是「這條航線沒有票」，而是供應商當下沒抓到 Google Flights。Google 自 2025 年起加強反爬（SearchGuard），
這類供應商的成功率會隨 Google 的更新波動——這是「買二手爬蟲資料」的結構性問題，不是我們程式的 bug。

## 二、真實資料要補什麼，才能接上偵測器

模擬實驗的結論是：**最準的基準是「同一張票自己的歷史」**（[結果](simulation/README.md#四結果)）。
這對**抓取方式**有直接要求，而現在的快照做不到：

| 偵測器需要 | 現在的快照 | 要補的 |
| --- | --- | --- |
| 同一張票（同航班、同出發日）**每天**都有觀測 | 抓「30/60 天後」的滾動窗 → 出發日每天都換，同一張票只被看到一次 | 改成**固定一組出發日每天重抓**（例如未來每個週五/週二），才累積得出軌跡 |
| 每個航班的價格 | 只存最便宜 + 前 5 筆 | 存全部航班（或至少每家航空公司最低價） |
| 單程、去回分開 | 7 晚來回組合價 | 分開抓單程，或固定旅程天數 |
| 新台幣 | 實際回 USD | 換匯（存原幣 + 匯率 + 抓取時間） |
| 穩定的每日覆蓋 | 成功率 0~100% 浮動 | 多資料源備援；偵測器本來就容忍缺值（模擬器裡 5% 抓失敗） |
| 至少 4~8 週歷史 | 實際有效約 3 週 | 時間 |

好消息是 **schema 已經定好**：模擬器輸出的觀測表（`observed_on, route, flight_no, airline, dep_date, price_twd, …`）
就是真實抓取器該寫出的格式。換資料源 = 寫一個 adapter 把快照轉成這張表，`sim/detect.py` 與網站都不用改。

## 三、法律：「買二手爬蟲資料」的好處與風險

TalorData、SerpApi 這類服務的本質：**它去爬 Google Flights，我們付費拿結果**。法律上我們不是爬的人，但也不是完全沒關係。

### 好處（為什麼一開始選它）

- **覆蓋最好**：Google Flights 幾乎有所有台灣出發航線（含長途），免費的 Travelpayouts 長途全空。
- **便宜、零維運**：不用自己養代理 IP、處理驗證碼、追 Google 改版；按成功次數計費。
- **風險轉嫁（部分）**：存取 Google 的是供應商，不是我們的伺服器。
- **適合原型**：兩天內就能驗證「每日抓取 → 累積歷史」這條路走不走得通（它確實走得通）。

### 風險

| 風險 | 說明 | 參考 |
| --- | --- | --- |
| **上游違反服務條款** | Google 條款禁止以自動化方式存取服務。我們跟 Google 沒有契約，直接違約風險在供應商，但我們的產品建立在別人違約的資料上 | — |
| **反規避／供應商可能被告倒** | Google 於 2025-12 依 DMCA §1201（規避技術保護措施）控告 SerpApi 繞過 SearchGuard。2026-07 法院駁回 DMCA 請求，Google 8 月修正起訴，案件仍在進行；Reddit 另案告 SerpApi 的 DMCA 請求則被准許繼續 | [Google 官方說明](https://blog.google/technology/safety-security/serpapi-lawsuit/)、[駁回報導](https://searchengineland.com/google-loses-key-dmca-claims-against-serpapi-in-scraping-lawsuit-483185)、[修正起訴](https://www.searchenginejournal.com/google-amends-serpapi-suit-with-content-licensing-terms/) |
| **航空公司本身很會告**（對歐洲版特別重要） | **Ryanair v PR Aviation（歐盟法院 C-30/14, 2015）**：即使資料不受資料庫權保護，網站仍可用使用條款禁止爬取。**Ryanair v Booking.com（美國德拉瓦）**：2024 年陪審團認定 Booking.com 違反 CFAA（判賠 5,000 美元），2025-01 被法官以損害未達門檻推翻 | [PR Aviation 評析](https://www.pinsentmasons.com/out-law/news/website-operators-can-prohibit-screen-scraping-of-unprotected-data-via-terms-and-conditions-says-eu-court-in-ryanair-case)、[推翻判決](https://blog.ericgoldman.org/archives/2025/03/court-overturns-a-bad-jury-verdict-against-scraping-ryanair-v-booking-guest-blog-post.htm) |
| **契約責任比電腦犯罪更實際** | hiQ v LinkedIn：爬公開資料不必然違反 CFAA，但法院認定違反使用者條款可成立違約，最後 hiQ 以 50 萬美元同意判決＋永久禁制令收場 | [ZwillGen 整理](https://www.zwillgen.com/alternative-data/hiq-v-linkedin-wrapped-up-web-scraping-lessons-learned/) |
| **台灣** | 法源 v. 七法（Lawsnote）：爬取法規資料案。一審（新北地院）判創辦人 4 年、2 年徒刑並連帶賠償約 1.05 億；**二審（智慧財產及商業法院，2026-12-03）改判全部無罪**，民事求償一併駁回。理由：法規沿革欠缺著作權要求的創作性；刑法 §359 部分，法院**仍認定爬取超出法源容許的範圍**，但沒有「致生損害」的證據，所以不成罪。**尚未確定**——法源已表示將請檢察官上訴。啟示：無罪的關鍵是「沒造成實質損害」與「資料不受著作權保護」，不是「爬蟲本身沒問題」；風險仍看個案（是否破解防護、是否重製受保護內容、是否造成損害） | [數位時代（二審）](https://www.bnext.com.tw/article/93337/lawsnote-lawbank-second-instance-acquittal)、[INSIDE](https://www.inside.com.tw/article/43106-lawsnote-second-instance-acquitted-founders-crawler-case-nt105-million-damages-revoked)、[鏡週刊（法源將上訴）](https://www.mirrormedia.mg/story/20261203-161inv-180831) |
| **資料來源不透明** | 我們無法稽核供應商怎麼爬（用了誰的 IP、是否繞過驗證）。若供應商使用來源可疑的代理網路，風險會沿著資料鏈傳下來 | — |
| **再散布** | 單純的價格是事實、通常不受著作權保護；但把整批爬來的價格**公開在網站上、拿來做商業服務**，比「內部分析」顯眼得多，也是 Google／航空公司最在意的用途 | — |
| **營運風險** | 供應商沒有 SLA、可能隨時漲價、改版、被告停業。我們這個月已經親身經歷：成功率崩跌 → 方案過期 | 本文 §一 |

### 我們的立場與降低風險的做法

1. **現階段（作品集、課堂 demo）**：只抓少量路線、不收費、不公開大量原始價格；網站標明資料來源與時間。風險低。
2. **只發布衍生結果**：對外只顯示「這張票比平常便宜 X%」與連結，原始價格歷史留在內部當統計基準。
3. **導購而非轉售**：「前往訂票」走官方或聯盟連結（Travelpayouts affiliate 本來就是這個商業模式）。
4. **上線前換授權資料源**：
   - Travelpayouts Data API（已在用，免費、有授權，缺點是覆蓋 patchy）
   - 航空公司／OTA 的聯盟計畫、Duffel（NDC，搜尋按次計費）
   - 若要 Google Flights 等級的覆蓋，只能談正式授權（例如 ATPCO、OTA 資料合作）——這是歐洲版最大的成本項目。
5. **不自己繞過任何防護**（驗證碼、IP 封鎖）——這是各國判決裡最一致的紅線。

## 四、Demo 時怎麼講（建議口徑）

> 「真實資料這條路我們已經跑通過：每天排程抓 Google Flights 等級的資料、存成快照，第一天 24/24 全中。
> 但我們也親身遇到二手爬蟲資料的兩個問題：**供應商不穩**（成功率從 100% 掉到 0），以及**法律上站不住**
> （Google 正在告同類供應商、航空公司有勝訴前例）。所以 demo 改用模擬器——它還有一個真實資料給不了的好處：
> **標準答案**，讓我們能量化『跟誰比』這個核心設計到底對不對。真實資料定位為下一階段：換授權來源、
> 改成固定出發日每日重抓，用它來校準模擬器。」
