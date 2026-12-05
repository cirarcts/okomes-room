import type { HpSnapshotEntry } from '../../lib/ff14DpsVideo';
import { chartColorToken } from './chartColors';

interface Props {
  /** グラフと同じ順（色もグラフに合わせる） */
  entries: (HpSnapshotEntry & { label: string })[];
  labels: { title: string; current: string; finished: string; diffNote: string };
}

function formatDiff(diff: number): string {
  if (diff === 0) return '±0.0';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)}`;
}

/** 再生中の経過時間における、各記録のHP%。再生中の記録との差を添える。 */
export default function HpSnapshot({ entries, labels }: Props) {
  return (
    <section className="grid gap-2" aria-label={labels.title}>
      <p className="text-sm text-muted">
        {labels.title}
        <span className="ml-2 text-xs">{labels.diffNote}</span>
      </p>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
        {entries.map((entry, index) => {
          const current = entry.diff === null;
          return (
            <li
              key={entry.id}
              className={`grid gap-1 rounded-md border bg-subtle px-3 py-2 ${
                current ? 'border-accent/70' : 'border-muted/30'
              }`}
            >
              <span className="flex items-center gap-2 text-xs">
                <span
                  aria-hidden="true"
                  className="h-0.5 w-4 shrink-0 rounded-full"
                  style={{ background: `var(${chartColorToken(index)})` }}
                />
                <span className="truncate">{entry.label}</span>
              </span>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-lg tabular-nums">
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
            </li>
          );
        })}
      </ul>
    </section>
  );
}
