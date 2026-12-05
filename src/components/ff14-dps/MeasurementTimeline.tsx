import type { MouseEvent } from 'react';

import { formatDuration } from '../../lib/ff14Dps';
import { recordingToVideo, timelinePercent, type VideoTimeline } from '../../lib/ff14DpsVideo';

interface Props {
  timeline: VideoTimeline;
  /** 現在の再生位置（YouTubeの時刻）。プレイヤーがなければ null。 */
  videoSec: number | null;
  labels: {
    caption: string;
    jumpStart: string;
    jumpLastHit: string;
    jumpReset: string;
  };
  /** YouTubeの再生位置（秒）へ移動する */
  onSeek: (videoSec: number) => void;
}

/** 録画全体の長さに対する計測区間を示すバー。印の時刻へ移動するボタンを添える。 */
export default function MeasurementTimeline({ timeline, videoSec, labels, onSeek }: Props) {
  const percent = (recordingSec: number) => `${timelinePercent(recordingSec, timeline)}%`;
  const startLeft = timelinePercent(timeline.startSec, timeline);
  const resetLeft = timelinePercent(timeline.resetSec, timeline);

  // バーを押した位置へ移動する（マウス向けの補助。キーボードでは下のボタンとプレイヤーで操作する）
  function seekByPointer(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    onSeek(recordingToVideo(ratio * timeline.durationSec, timeline));
  }

  const marks = [
    { key: 'start', at: timeline.startSec, label: labels.jumpStart },
    { key: 'last', at: timeline.lastHpChangeSec, label: labels.jumpLastHit },
    { key: 'reset', at: timeline.resetSec, label: labels.jumpReset },
  ];

  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted">{labels.caption}</p>
      <div
        aria-hidden="true"
        onClick={seekByPointer}
        className="relative h-5 cursor-pointer rounded-sm border border-muted/30 bg-subtle"
      >
        <span
          className="absolute inset-y-0 border-x border-accent/80 bg-accent/35"
          style={{ left: `${startLeft}%`, width: `${resetLeft - startLeft}%` }}
        />
        <span
          className="absolute inset-y-0 w-0.5 bg-warm"
          style={{ left: percent(timeline.lastHpChangeSec) }}
        />
        {videoSec !== null && (
          <span
            className="absolute -inset-y-1 w-0.5 rounded-full bg-fg"
            style={{ left: percent(videoSec - timeline.offsetSec) }}
          />
        )}
      </div>
      <div className="flex justify-between font-mono text-xs text-muted tabular-nums">
        <span>{formatDuration(0)}</span>
        <span>{formatDuration(timeline.durationSec)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {marks.map((mark) => (
          <button
            key={mark.key}
            type="button"
            onClick={() => onSeek(recordingToVideo(mark.at, timeline))}
            className="flex min-h-11 items-center gap-2 rounded-md border border-muted/30 bg-subtle px-3 text-sm hover:border-accent/70"
          >
            {mark.key === 'last' && (
              <span aria-hidden="true" className="h-3 w-0.5 rounded-full bg-warm" />
            )}
            {mark.label}
            <span className="font-mono text-xs text-muted tabular-nums">
              {formatDuration(mark.at)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
