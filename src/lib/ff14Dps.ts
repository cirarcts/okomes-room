// 通常配置のLv100木人の総HP（docs/ff14-dps-analyzer.md）。
export const DUMMY_HP = 9_415_000;

/**
 * FF14 DPS Analyzer：木人の計測記録を、ジョブ比較とHP推移グラフ用に整える。
 * 解析ツールの出力（docs/ff14-dps-analyzer.md）と、手で書く測定条件（takes.json）を結び付ける。
 */

/** DPSジョブの略称と表示名。並び順は表示の既定順（ロール順）。 */
export const FF14_JOBS = {
  MNK: { role: 'melee', ja: 'モンク', en: 'Monk' },
  DRG: { role: 'melee', ja: '竜騎士', en: 'Dragoon' },
  NIN: { role: 'melee', ja: '忍者', en: 'Ninja' },
  SAM: { role: 'melee', ja: '侍', en: 'Samurai' },
  RPR: { role: 'melee', ja: 'リーパー', en: 'Reaper' },
  VPR: { role: 'melee', ja: 'ヴァイパー', en: 'Viper' },
  BRD: { role: 'ranged', ja: '吟遊詩人', en: 'Bard' },
  MCH: { role: 'ranged', ja: '機工士', en: 'Machinist' },
  DNC: { role: 'ranged', ja: '踊り子', en: 'Dancer' },
  BLM: { role: 'caster', ja: '黒魔道士', en: 'Black Mage' },
  SMN: { role: 'caster', ja: '召喚士', en: 'Summoner' },
  RDM: { role: 'caster', ja: '赤魔道士', en: 'Red Mage' },
  PCT: { role: 'caster', ja: 'ピクトマンサー', en: 'Pictomancer' },
} as const;

export type Ff14Job = keyof typeof FF14_JOBS;
export const FF14_JOB_CODES = Object.keys(FF14_JOBS) as [Ff14Job, ...Ff14Job[]];

/** 測定時点の分類。パッチで変わりうるため、ジョブではなく記録ごとに持つ。 */
export const DPS_CATEGORIES = ['pure', 'synergy'] as const;
export type DpsCategory = (typeof DPS_CATEGORIES)[number];

/**
 * 記録の扱い。
 * - valid：測定ルールを満たす有効テイク
 * - trial：測定条件を統一していない試験記録（ツールの検証用など）
 * - invalid：操作ミスなどで除外したテイク（比較には使わない）
 */
export const TAKE_STATUSES = ['valid', 'trial', 'invalid'] as const;
export type TakeStatus = (typeof TAKE_STATUSES)[number];

/**
 * 基準の測定条件から1つだけ変えた条件。省略した記録は基準条件とみなす。
 * 基準条件の順位や集計には混ぜず、同じジョブの基準記録との差を見るために使う。
 * - materia：装備にマテリアを装着
 */
export const TAKE_VARIANTS = ['materia'] as const;
export type TakeVariant = (typeof TAKE_VARIANTS)[number];

export interface Take {
  id: string;
  job: Ff14Job;
  category: DpsCategory;
  status: TakeStatus;
  variant?: TakeVariant;
  recordedOn: Date;
  /** 計測時間（開始からリセットまで、秒） */
  durationSec: number;
}

export interface JobResult {
  job: Ff14Job;
  category: DpsCategory;
  /** 最速のテイク（代表テイク） */
  best: Take;
  /** 比較に使ったテイクの数 */
  takeCount: number;
  /** 全ジョブの最速との差（秒） */
  gapSec: number;
  /** 相対火力（%）。最速のジョブを100とし、計測時間の逆数の比で表す。 */
  relativePower: number;
}

export interface Comparison {
  /** 比較に使った記録の扱い。有効テイクがなければ試験記録で比較する。 */
  basis: 'valid' | 'trial';
  results: JobResult[];
}

/**
 * ジョブごとの最速テイクを選び、計測時間の短い順に並べる。
 * 有効テイクが1件でもあれば有効テイクだけで比較し、試験記録とは混ぜない。
 * 条件を変えた記録（variant）は使わない。
 */
export function compareJobs(takes: readonly Take[]): Comparison | null {
  const baseline = takes.filter((take) => take.variant === undefined);
  const basis = baseline.some((take) => take.status === 'valid') ? 'valid' : 'trial';
  const eligible = baseline.filter((take) => take.status === basis);
  if (eligible.length === 0) return null;

  const byJob = new Map<Ff14Job, Take[]>();
  for (const take of eligible) {
    byJob.set(take.job, [...(byJob.get(take.job) ?? []), take]);
  }

  const bests = [...byJob.values()]
    .map((jobTakes) => ({
      takes: jobTakes,
      // 同じ時間なら先に記録したテイクを代表にする
      best: jobTakes.reduce((a, b) =>
        b.durationSec < a.durationSec ||
        (b.durationSec === a.durationSec && b.recordedOn < a.recordedOn)
          ? b
          : a,
      ),
    }))
    .sort((a, b) => a.best.durationSec - b.best.durationSec);

  const fastest = bests[0].best.durationSec;
  return {
    basis,
    results: bests.map(({ takes: jobTakes, best }) => ({
      job: best.job,
      category: best.category,
      best,
      takeCount: jobTakes.length,
      gapSec: best.durationSec - fastest,
      relativePower: (fastest / best.durationSec) * 100,
    })),
  };
}

/** 解析ツールの出力のうち、グラフに使う部分。 */
export interface HpAnalysis {
  events: { startSec: number; resetSec: number };
  hpPercent: readonly (readonly [number, number])[];
}

/**
 * HPの推移を、開始からの経過秒と HP% の組にする（グラフ用）。
 * 先頭に開始時の100%、末尾にリセット（削り切った時点）の0%を加える。
 * HP%の表示は0.0%にならないが、リセットは削り切った直後に起きることを検証済み。
 */
export function toHpSeries(analysis: HpAnalysis): [number, number][] {
  const { startSec, resetSec } = analysis.events;
  const elapsed = (t: number) => Math.round((t - startSec) * 1000) / 1000;
  return [
    [0, 100],
    ...analysis.hpPercent.map(([t, hp]): [number, number] => [elapsed(t), hp]),
    [elapsed(resetSec), 0],
  ];
}

/** 秒を「m:ss.ss」で表す（例：271.321 → 4:31.32）。 */
export function formatDuration(seconds: number): string {
  const hundredths = Math.round(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  const rest = (hundredths % 6000) / 100;
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
}

/**
 * HP推移（toHpSeries の結果）から、ある経過秒の時点で表示されていたHP%を求める。
 * 値は変化した時刻から次の変化まで続く。範囲外（開始前・リセット後）は null。
 */
export function hpAt(
  series: readonly (readonly [number, number])[],
  elapsedSec: number,
): number | null {
  if (series.length === 0 || elapsedSec < series[0][0]) return null;
  if (elapsedSec > series[series.length - 1][0]) return null;
  // 時刻は昇順なので二分探索で「elapsedSec 以下の最後の点」を探す
  let low = 0;
  let high = series.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (series[mid][0] <= elapsedSec) low = mid;
    else high = mid - 1;
  }
  return series[low][1];
}
