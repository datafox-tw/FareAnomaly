"use client";

// 資料新鮮度：在使用者的瀏覽器用「現在時間」對照資料日。
// 靜態網站 build 完就不會再變，所以這個判斷一定要在 client 端做，才抓得到「放太久沒更新」。

import Link from "next/link";
import { useEffect, useState } from "react";

/** 我們的保證：資料超過這麼久沒更新，每一頁都會顯示警示。 */
export const MAX_AGE_HOURS = 48;

function useAgeHours(asOfIso: string): number | null {
  const [hours, setHours] = useState<number | null>(null); // SSR／第一次繪製不顯示，避免 hydration 不一致
  useEffect(() => {
    const update = () => setHours((Date.now() - new Date(asOfIso).getTime()) / 36e5);
    update();
    const t = setInterval(update, 60_000);
    return () => clearInterval(t);
  }, [asOfIso]);
  return hours;
}

function ageText(h: number): string {
  if (h < 1) return "剛更新";
  if (h < 48) return `${Math.floor(h)} 小時前更新`;
  return `已 ${Math.floor(h / 24)} 天未更新`;
}

/** 小標籤：🟢 24 小時內、🟡 24–48 小時、🔴 超過保證時間。 */
export function FreshnessBadge({ asOf }: { asOf: string }) {
  const h = useAgeHours(asOf);
  if (h === null) return null;
  const level = h > MAX_AGE_HOURS ? "stale" : h >= 24 ? "aging" : "fresh";
  const dot = level === "stale" ? "🔴" : level === "aging" ? "🟡" : "🟢";
  return (
    <span className={`fresh-badge fresh-${level}`} title={`保證：超過 ${MAX_AGE_HOURS} 小時未更新會在每頁顯示警示`}>
      {dot} {h < 0 ? "最新" : ageText(h)}
    </span>
  );
}

/** 全站警示列：只有超過保證時間才出現。 */
export function StaleBar({ asOf, asOfLabel }: { asOf: string; asOfLabel: string }) {
  const h = useAgeHours(asOf);
  if (h === null || h <= MAX_AGE_HOURS) return null;
  return (
    <div className="stale-bar" role="status">
      <div className="container">
        ⚠️ 資料{ageText(h)}（最後更新 {asOfLabel}）。超過 {MAX_AGE_HOURS} 小時我們就會提醒你：
        下面的價格與排名可能已經不準。<Link href="/status">資料狀態 →</Link>
      </div>
    </div>
  );
}
