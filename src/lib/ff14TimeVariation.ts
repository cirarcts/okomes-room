import { FF14_JOB_CODES, type Take, type TakeVariant } from './ff14Dps';

type PlotTake = Pick<Take, 'id' | 'recordedOn' | 'durationSec'> & { recordedAt?: string };

type VariationTake = PlotTake &
  Pick<Take, 'job' | 'status' | 'variant'> & {
    patch?: string;
    itemLevel?: number;
    measurementSet?: string;
  };

export interface TimeSeries {
  job: Take['job'];
  measurementSet?: string;
  /** 計測時間の短い順。同じタイムもテイクごとに1件として数える。 */
  takes: PlotTake[];
  fastest: number;
  slowest: number;
  mean: number;
  range: number;
  sampleSd: number | null;
  cvPercent: number | null;
}

export interface TimeVariation {
  patch: string;
  itemLevel: number;
  series: TimeSeries[];
}

/** 基準条件の有効テイクを、パッチ・IL・ジョブ・測定セットごとに集計する。 */
export function summarizeTimeVariation(takes: readonly VariationTake[]): TimeVariation[] {
  return summarize(takes.filter(({ variant }) => variant === undefined));
}

export interface VariantComparison {
  patch: string;
  itemLevel: number;
  jobs: {
    job: Take['job'];
    baseline: TimeSeries;
    variant: TimeSeries;
    /** 条件を変えた記録 − 基準の記録（秒）。マイナスは条件を変えた方が速い。 */
    fastestDiffSec: number;
    meanDiffSec: number;
    /** 基準の平均タイムに対する、平均の差の割合 */
    meanDiffPercent: number;
  }[];
}

/**
 * 同じパッチ・IL・ジョブの基準の記録と、条件を1つ変えた記録を比べる。
 * どちらか一方しかないジョブは差を出せないため除く。
 * 装備の変更で測定セットのIDが変わるため、測定セットでは分けない。
 */
export function compareVariant(
  takes: readonly VariationTake[],
  target: TakeVariant,
): VariantComparison[] {
  const merged = takes.map((take) => ({ ...take, measurementSet: undefined }));
  const variants = summarize(merged.filter(({ variant }) => variant === target));
  return summarizeTimeVariation(merged).flatMap(({ patch, itemLevel, series }) => {
    const changed = variants.find((v) => v.patch === patch && v.itemLevel === itemLevel)?.series;
    const jobs = series.flatMap((baseline) => {
      const variant = changed?.find(({ job }) => job === baseline.job);
      if (!variant) return [];
      const meanDiffSec = variant.mean - baseline.mean;
      return [
        {
          job: baseline.job,
          baseline,
          variant,
          fastestDiffSec: variant.fastest - baseline.fastest,
          meanDiffSec,
          meanDiffPercent: (meanDiffSec / baseline.mean) * 100,
        },
      ];
    });
    return jobs.length > 0 ? [{ patch, itemLevel, jobs }] : [];
  });
}

function summarize(takes: readonly VariationTake[]): TimeVariation[] {
  const conditions = new Map<string, TimeVariation>();
  const groups = new Map<string, VariationTake[]>();
  for (const take of takes) {
    const { status, patch, itemLevel, job, measurementSet } = take;
    if (status !== 'valid' || patch === undefined || itemLevel === undefined) continue;

    const conditionKey = JSON.stringify([patch, itemLevel]);
    if (!conditions.has(conditionKey)) {
      conditions.set(conditionKey, { patch, itemLevel, series: [] });
    }

    const key = JSON.stringify([patch, itemLevel, job, measurementSet]);
    const group = groups.get(key);
    if (group) group.push(take);
    else groups.set(key, [take]);
  }

  for (const group of groups.values()) {
    const { patch, itemLevel, job, measurementSet } = group[0];
    const takes = group
      .map(({ id, recordedOn, recordedAt, durationSec }) => ({
        id,
        recordedOn,
        recordedAt,
        durationSec,
      }))
      .sort((a, b) => a.durationSec - b.durationSec || a.id.localeCompare(b.id));
    const times = takes.map(({ durationSec }) => durationSec);
    const count = times.length;
    const fastest = times[0];
    const slowest = times[count - 1];
    const mean = times.reduce((sum, sec) => sum + sec, 0) / count;
    const sampleSd =
      count > 1
        ? Math.sqrt(times.reduce((sum, sec) => sum + (sec - mean) ** 2, 0) / (count - 1))
        : null;

    conditions.get(JSON.stringify([patch, itemLevel]))?.series.push({
      job,
      measurementSet,
      takes,
      fastest,
      slowest,
      mean,
      range: slowest - fastest,
      sampleSd,
      cvPercent: sampleSd === null ? null : (sampleSd / mean) * 100,
    });
  }

  for (const condition of conditions.values()) {
    condition.series.sort(
      (a, b) =>
        FF14_JOB_CODES.indexOf(a.job) - FF14_JOB_CODES.indexOf(b.job) ||
        (a.measurementSet ?? '').localeCompare(b.measurementSet ?? ''),
    );
  }

  return [...conditions.values()].sort(
    (a, b) => b.patch.localeCompare(a.patch, 'en', { numeric: true }) || b.itemLevel - a.itemLevel,
  );
}
