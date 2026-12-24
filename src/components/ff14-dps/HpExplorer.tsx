import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';

import { DPS_WINDOWS, playbackDps, formatDps, type DpsWindow } from '../../lib/ff14EstimatedDps';
import { formatDuration, hpAt } from '../../lib/ff14Dps';
import {
  displayedElapsed,
  elapsedToVideo,
  hpSnapshot,
  measurementPhase,
  videoToElapsed,
  type VideoTimeline,
} from '../../lib/ff14DpsVideo';
import { FOLLOW_MODES, type FollowMode } from './chartZoom';
import HpChart, { type HpChartSeries } from './HpChart';
import HpSnapshot from './HpSnapshot';
import MeasurementTimeline from './MeasurementTimeline';
import VideoPanel, { type VideoController } from './VideoPanel';
import './HpExplorer.css';

const FOLLOW_STORAGE_KEY = 'okomes-room:ff14-dps:follow-mode';
const THEATER_MODE_STORAGE_KEY = 'okomes-room:ff14-dps:theater-mode';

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
    dps: {
      live: string;
      title: string;
      mode: string;
      cumulative: string;
      rolling: string;
      note: string;
    };
    gap: {
      title: string;
      note: string;
      interval: string;
      seconds: string;
      all: string;
      base: string;
      axis: string;
      description: string;
    };
    video: {
      select: string;
      theater: string;
      play: string;
      error: string;
      before: string;
      measuring: string;
      after: string;
      seekHint: string;
    };
    timeline: { caption: string; jumpStart: string; jumpLastHit: string; jumpReset: string };
    snapshot: ComponentProps<typeof HpSnapshot>['labels'];
  };
}

/**
 * HP推移のグラフと、録画（あれば）を連動させる。
 * 再生位置をグラフの縦線と計測区間のバーに示し、グラフやバーを押すとその時点へ録画を移動する。
 */
export default function HpExplorer({ series, videos, labels }: Props) {
  const [selectedId, setSelectedId] = useState(videos[0]?.id);
  const [videoSec, setVideoSec] = useState<number | null>(null);
  const [followMode, setFollowMode] = useState<FollowMode>('center');
  const [theaterMode, setTheaterMode] = useState(false);
  const theaterRef = useRef<HTMLDivElement>(null);
  const theaterToggleRef = useRef<HTMLButtonElement>(null);
  const previousTheaterMode = useRef(false);
  const controllerRef = useRef<VideoController | null>(null);
  const video = videos.find((v) => v.id === selectedId);

  useLayoutEffect(() => {
    try {
      if (window.localStorage.getItem(THEATER_MODE_STORAGE_KEY) === 'true') {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- ブラウザに保存した設定を初回表示に反映する。
        setTheaterMode(true);
      }
    } catch {
      // ストレージを利用できない場合は通常表示から始める。
    }
  }, []);

  useLayoutEffect(() => {
    if (previousTheaterMode.current === theaterMode) return;
    previousTheaterMode.current = theaterMode;
    if (!theaterToggleRef.current?.getClientRects().length) return;
    theaterRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [theaterMode]);

  useLayoutEffect(() => {
    function playTake(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;

      const takeId =
        event.target.closest<HTMLAnchorElement>('a[data-ff14-play-take]')?.dataset.ff14PlayTake;
      if (!takeId || !videos.some(({ id }) => id === takeId)) return;
      event.preventDefault();

      if (takeId !== selectedId) {
        // クリックの処理中に新しいプレイヤーを用意し、そのまま再生を要求する。
        flushSync(() => {
          setSelectedId(takeId);
          setVideoSec(null);
        });
      }

      theaterRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
      controllerRef.current?.play();
    }

    document.addEventListener('click', playTake);
    return () => document.removeEventListener('click', playTake);
  }, [selectedId, videos]);

  useLayoutEffect(() => {
    try {
      const saved = window.localStorage.getItem(FOLLOW_STORAGE_KEY);
      const mode = FOLLOW_MODES.find((value) => value === saved);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- SSRと初回描画を揃え、保存済みの設定を復元する。
      if (mode) setFollowMode(mode);
    } catch {
      // 保存できない環境では中央固定から始める。
    }
  }, []);

  function changeFollowMode(mode: FollowMode) {
    setFollowMode(mode);
    try {
      window.localStorage.setItem(FOLLOW_STORAGE_KEY, mode);
    } catch {
      // 保存できない場合も3グラフには反映する。
    }
  }

  function toggleTheaterMode() {
    const enabled = !theaterMode;
    setTheaterMode(enabled);
    try {
      window.localStorage.setItem(THEATER_MODE_STORAGE_KEY, String(enabled));
    } catch {
      // ストレージを利用できない場合も、開いているページでは切り替えられる。
    }
  }

  // 録画を選んだテイクが比較の系列にない場合（最速でないテイク）は、グラフに加える
  const chartSeries = useMemo(
    () =>
      video && !series.some((s) => s.id === video.id)
        ? [...series, { id: video.id, label: video.label, points: video.points }]
        : series,
    [series, video],
  );

  const [dpsWindow, setDpsWindow] = useState<DpsWindow>(10);
  const dpsLabels = useMemo(
    () => ({
      ...labels.chart,
      description: labels.dps.title,
      yAxis: 'DPS',
      zoomY: 'DPS',
    }),
    [labels],
  );
  const [interval, setIntervalSec] = useState(5);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  function toggle(id: string) {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const gapLabels = useMemo(
    () => ({
      ...labels.chart,
      description: labels.gap.description,
      current: labels.gap.base,
      yAxis: labels.gap.axis,
      zoomY: labels.gap.axis,
    }),
    [labels],
  );
  const shared = { hidden, onToggle: toggle };

  if (!video) {
    return <HpChart {...shared} series={series} labels={labels.chart} />;
  }

  const phase = videoSec === null ? null : measurementPhase(videoSec, video.timeline);
  const elapsed = videoSec === null ? null : videoToElapsed(videoSec, video.timeline);
  const rate = elapsed === null ? null : playbackDps(video.points, elapsed);
  const hp = phase === 'measuring' && elapsed !== null ? hpAt(video.points, elapsed) : null;
  // 計測タイムはリセット時に止めるが、他の記録との比較は録画の再生位置に合わせて続ける。
  const snapshot =
    elapsed !== null && elapsed >= 0 && chartSeries.length > 1
      ? hpSnapshot(chartSeries, elapsed, video.id).map((entry, i) => ({
          ...entry,
          label: chartSeries[i].label,
          dps: entry.id === video.id ? rate : playbackDps(chartSeries[i].points, elapsed),
        }))
      : null;
  const seek = (target: number) => controllerRef.current?.seek(target);

  function selectRecording(id: string) {
    if (id === selectedId) return;
    setSelectedId(id);
    setVideoSec(null);
  }

  const sync = {
    followMode,
    onFollowChange: changeFollowMode,
    recordingLabel: (id: string) => videos.find((v) => v.id === id)?.label,
    onSelectRecording: selectRecording,
    cursor: phase === 'measuring' ? elapsed : null,
    highlightId: video.id,
    onSeek: (target: number) => seek(elapsedToVideo(target, video.timeline)),
  };
  const gap = labels.gap;
  return (
    <div
      ref={theaterRef}
      className="ff14-theater grid grid-cols-1 gap-6"
      data-theater={theaterMode}
    >
      <div className={videos.length > 1 ? 'flex items-end justify-between gap-4' : 'contents'}>
        {videos.length > 1 && (
          <label className="grid min-w-0 flex-1 gap-2 text-sm font-semibold sm:max-w-md">
            {labels.video.select}
            <select
              value={video.id}
              onChange={(event) => selectRecording(event.target.value)}
              className="min-h-11 w-full rounded-md border border-muted/40 bg-subtle px-3 font-normal"
            >
              {videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          ref={theaterToggleRef}
          type="button"
          aria-pressed={theaterMode}
          onClick={toggleTheaterMode}
          className="ff14-theater-toggle min-h-11 shrink-0 items-center justify-self-end rounded-md border border-muted/40 bg-subtle px-3 text-sm font-semibold hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent"
        >
          {labels.video.theater}
        </button>
      </div>

      <div className="ff14-theater-screen">
        <div className="ff14-theater-player">
          <VideoPanel
            key={video.id}
            videoId={video.youtubeId}
            title={video.label}
            labels={{ play: labels.video.play, error: labels.video.error }}
            onTime={setVideoSec}
            controllerRef={controllerRef}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6">
        <div className="grid grid-cols-1 gap-3">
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
              {phase !== 'before' && (
                <span className="flex items-baseline gap-2">
                  {labels.dps.live}
                  <strong className="font-mono text-lg text-accent tabular-nums">
                    {formatDps(rate)}
                  </strong>
                </span>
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
        {snapshot && elapsed !== null && (
          <HpSnapshot entries={snapshot} elapsed={elapsed} labels={labels.snapshot} />
        )}

        <div className="grid gap-2">
          <p className="text-sm text-muted">{labels.video.seekHint}</p>
          <HpChart {...shared} series={chartSeries} labels={labels.chart} {...sync} />
        </div>
        {chartSeries.length > 1 && (
          <section
            className="grid min-w-0 gap-4 border-t border-muted/25 pt-6"
            aria-label={gap.title}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid gap-1">
                <h3 className="text-lg font-semibold sm:text-xl">{gap.title}</h3>
                <p className="text-sm text-accent">
                  {gap.base} · {video.label}
                </p>
              </div>
              <label className="flex items-center gap-3 text-sm">
                {gap.interval}
                <select
                  className="min-h-11 rounded-md border border-muted/40 bg-subtle px-3"
                  value={interval}
                  onChange={(e) => setIntervalSec(Number(e.target.value))}
                >
                  {[5, 10, 30].map((n) => (
                    <option key={n} value={n}>
                      {n}
                      {gap.seconds}
                    </option>
                  ))}
                  <option value={0}>{gap.all}</option>
                </select>
              </label>
            </div>
            <p className="text-sm text-muted">{gap.note}</p>
            <HpChart
              {...shared}
              {...sync}
              series={chartSeries}
              labels={gapLabels}
              gapInterval={interval}
            />
          </section>
        )}
        <section
          className="grid min-w-0 gap-4 border-t border-muted/25 pt-6"
          aria-label={labels.dps.title}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold sm:text-xl">{labels.dps.title}</h3>
            <label className="flex items-center gap-3 text-sm">
              {labels.dps.mode}
              <select
                className="min-h-11 rounded-md border border-muted/40 bg-subtle px-3"
                value={dpsWindow}
                onChange={(event) => setDpsWindow(DPS_WINDOWS[event.target.selectedIndex])}
              >
                {DPS_WINDOWS.map((w) => (
                  <option key={w} value={w}>
                    {w === 0 ? labels.dps.cumulative : labels.dps.rolling.replace('{n}', String(w))}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-sm text-muted">{labels.dps.note}</p>
          <HpChart
            {...shared}
            {...sync}
            series={chartSeries}
            labels={dpsLabels}
            dpsWindow={dpsWindow}
          />
        </section>
      </div>
    </div>
  );
}
