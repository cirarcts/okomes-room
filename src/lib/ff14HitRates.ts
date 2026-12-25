/** FF14 DPS Analyzer：バトルログから数えた判定ごとの件数と、クリティカル率・ダイレクトヒット率。 */

/** 判定ごとの件数。1ヒットを1つの分類だけに数える。 */
export interface HitCounts {
  normal: number;
  /** クリティカルのみ */
  critical: number;
  /** ダイレクトヒットのみ */
  directHit: number;
  /** クリティカルとダイレクトヒットの両方 */
  criticalDirectHit: number;
  /** ダメージは読めたが、判定を決められなかった件数。率の計算には使わない。 */
  unclassified: number;
}

export interface HitRates {
  /** 率の計算に使った件数 */
  hits: number;
  /** クリティカル率（%）。両方が出たヒットを含む。 */
  critical: number;
  /** ダイレクトヒット率（%）。両方が出たヒットを含む。 */
  directHit: number;
}

/** 複数のテイクは、テイクごとの率の平均ではなく件数を合算して求める。 */
export function hitRates(counts: readonly HitCounts[]): HitRates | null {
  let hits = 0;
  let critical = 0;
  let directHit = 0;
  for (const count of counts) {
    hits += count.normal + count.critical + count.directHit + count.criticalDirectHit;
    critical += count.critical + count.criticalDirectHit;
    directHit += count.directHit + count.criticalDirectHit;
  }
  if (hits === 0) return null;
  return { hits, critical: (critical / hits) * 100, directHit: (directHit / hits) * 100 };
}
