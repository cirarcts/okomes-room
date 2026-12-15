import { formatDuration } from '../../lib/ff14Dps';
import { formatDps } from '../../lib/ff14EstimatedDps';
import type { HpSnapshotEntry } from '../../lib/ff14DpsVideo';
import { chartColorToken } from './chartColors';

interface Props {
  elapsed: number;
  /** グラフと同じ順（色もグラフに合わせる） */
  entries: (HpSnapshotEntry & { label: string; dps: number | null })[];
  labels: { dps: string; title: string; current: string; finished: string; diffNote: string };
}

function formatDiff(diff: number): string {
  if (diff === 0) return '±0.0';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)}`;
}

/** 再生中の経過時間における、各記録のHP%と累積推定DPS。再生中の記録との差を添える。 */
export default function HpSnapshot({ entries, elapsed, labels }: Props) {
  return (
    <section className="grid gap-2" aria-label={labels.title}>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-muted">
        <span>{labels.title}</span>
        <span className="font-mono text-fg tabular-nums">{formatDuration(elapsed)}</span>
        <span className="text-xs">{labels.diffNote}</span>
      </p>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
        {entries.map((entry, index) => {
          const current = entry.diff === null;
          return (
            <li
              key={entry.id}
              className={`grid min-w-0 gap-1 rounded-md border bg-subtle px-3 py-2 ${
                current ? 'border-accent/70' : 'border-muted/30'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 text-xs">
                <span
                  aria-hidden="true"
                  className="h-0.5 w-4 shrink-0 rounded-full"
                  style={{ background: `var(${chartColorToken(index)})` }}
                />
                <span className="truncate">{entry.label}</span>
              </span>
              <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span
                  className={
                    entry.finished
                      ? 'text-sm font-semibold text-fg'
                      : 'font-mono text-lg tabular-nums'
                  }
                >
                  {entry.finished ? labels.finished : `${entry.hp.toFixed(1)}%`}
                </span>
                {current ? (
                  <span className="text-xs font-semibold text-accent">{labels.current}</span>
                ) : (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      entry.diff !== null && entry.diff < 0 ? 'text-accent' : 'text-warm'
                    }`}
                  >
                    {formatDiff(entry.diff ?? 0)}
                  </span>
                )}
              </span>
              <span className="flex flex-wrap items-baseline justify-between gap-x-2 border-t border-muted/15 pt-1">
                <span className="text-xs text-muted">{labels.dps}</span>
                <span
                  className={`font-mono leading-6 font-semibold tabular-nums ${current ? 'text-accent' : 'text-fg'}`}
                >
                  {formatDps(entry.dps)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
