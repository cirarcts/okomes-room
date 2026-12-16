import { FF14_JOB_CODES, type Take } from './ff14Dps';

type VariationTake = Pick<Take, 'job' | 'status' | 'durationSec'> & {
  patch?: string;
  itemLevel?: number;
  measurementSet?: string;
};

interface TimeSeries {
  job: Take['job'];
  measurementSet?: string;
  /** 計測時間の短い順。同じタイムもテイクごとに1件として数える。 */
  times: number[];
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

export function summarizeTimeVariation(takes: readonly VariationTake[]): TimeVariation[] {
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
    const times = group.map((take) => take.durationSec).sort((a, b) => a - b);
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
      times,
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
