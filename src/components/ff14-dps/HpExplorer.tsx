import { useMemo, useRef, useState, type ComponentProps } from 'react';

import { formatDuration, hpAt } from '../../lib/ff14Dps';
import {
  displayedElapsed,
  elapsedToVideo,
  hpSnapshot,
  measurementPhase,
  videoToElapsed,
  type VideoTimeline,
} from '../../lib/ff14DpsVideo';
import HpChart, { type HpChartSeries } from './HpChart';
import HpSnapshot from './HpSnapshot';
import MeasurementTimeline from './MeasurementTimeline';
import VideoPanel, { type VideoController } from './VideoPanel';

export interface TakeVideo {
  /** テイクのid */
  id: string;
  /** 選択肢とグラフに出す名前（例：ヴァイパー 4:31.32（2026年12月5日）） */
  label: string;
  youtubeId: string;
  timeline: VideoTimeline;
  points: [number, number][];
}

interface Props {
  series: HpChartSeries[];
  videos: TakeVideo[];
  labels: {
    chart: ComponentProps<typeof HpChart>['labels'];
    video: {
      select: string;
      play: string;
      error: string;
      before: string;
      measuring: string;
      after: string;
      seekHint: string;
    };
    timeline: { caption: string; jumpStart: string; jumpLastHit: string; jumpReset: string };
    snapshot: { title: string; current: string; finished: string; diffNote: string };
  };
}

/**
 * HP推移のグラフと、録画（あれば）を連動させる。
 * 再生位置をグラフの縦線と計測区間のバーに示し、グラフやバーを押すとその時点へ録画を移動する。
 */
export default function HpExplorer({ series, videos, labels }: Props) {
  const [selectedId, setSelectedId] = useState(videos[0]?.id);
  const [videoSec, setVideoSec] = useState<number | null>(null);
  const controllerRef = useRef<VideoController | null>(null);
  const video = videos.find((v) => v.id === selectedId);

  // 録画を選んだテイクが比較の系列にない場合（最速でないテイク）は、グラフに加える
  const chartSeries = useMemo(
    () =>
      video && !series.some((s) => s.id === video.id)
        ? [...series, { id: video.id, label: video.label, points: video.points }]
        : series,
    [series, video],
  );

  if (!video) {
    return <HpChart series={series} labels={labels.chart} />;
  }

  const phase = videoSec === null ? null : measurementPhase(videoSec, video.timeline);
  const elapsed = videoSec === null ? null : videoToElapsed(videoSec, video.timeline);
  const hp = phase === 'measuring' && elapsed !== null ? hpAt(video.points, elapsed) : null;
  // 同じ経過時間の各記録のHP%（グラフと同じ順・同じ色）
  const snapshot =
    phase === 'measuring' && elapsed !== null && chartSeries.length > 1
      ? hpSnapshot(chartSeries, elapsed, video.id).map((entry, i) => ({
          ...entry,
          label: chartSeries[i].label,
        }))
      : null;
  const seek = (target: number) => controllerRef.current?.seek(target);

  return (
    <div className="grid gap-6">
      {videos.length > 1 && (
        <label className="grid gap-2 text-sm font-semibold sm:max-w-md">
          {labels.video.select}
          <select
            value={video.id}
            onChange={(event) => {
              setSelectedId(event.target.value);
              setVideoSec(null);
            }}
            className="min-h-11 rounded-md border border-muted/40 bg-subtle px-3 font-normal"
          >
            {videos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="grid gap-3">
        <VideoPanel
          key={video.id}
          videoId={video.youtubeId}
          title={video.label}
          labels={{ play: labels.video.play, error: labels.video.error }}
          onTime={setVideoSec}
          controllerRef={controllerRef}
        />
        {phase !== null && (
          <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm" aria-live="off">
            <span
              className={
                phase === 'measuring' ? 'font-semibold text-accent' : 'font-semibold text-muted'
              }
            >
              {labels.video[phase]}
            </span>
            {/* 計測時間は常に出す（計測前は0、計測の後は計測時間で止める） */}
            {videoSec !== null && (
              <span className="font-mono text-lg tabular-nums">
                {formatDuration(displayedElapsed(videoSec, video.timeline))}
              </span>
            )}
            {hp !== null && (
              <span className="font-mono text-lg tabular-nums">HP {hp.toFixed(1)}%</span>
            )}
          </p>
        )}
        <MeasurementTimeline
          timeline={video.timeline}
          videoSec={videoSec}
          labels={labels.timeline}
          onSeek={seek}
        />
      </div>

      {/* 計測区間のボタンより下に置き、表示が出入りしてもボタンの位置が動かないようにする */}
      {snapshot && <HpSnapshot entries={snapshot} labels={labels.snapshot} />}

      <div className="grid gap-2">
        <p className="text-sm text-muted">{labels.video.seekHint}</p>
        <HpChart
          series={chartSeries}
          labels={labels.chart}
          cursor={phase === 'measuring' ? elapsed : null}
          highlightId={video.id}
          onSeek={(target) => seek(elapsedToVideo(target, video.timeline))}
        />
      </div>
    </div>
  );
}
