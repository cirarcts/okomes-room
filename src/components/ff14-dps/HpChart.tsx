import { LineChart, type LineSeriesOption } from 'echarts/charts';
import {
  DataZoomComponent,
  GridComponent,
  MarkLineComponent,
  MarkAreaComponent,
  TooltipComponent,
  type DataZoomComponentOption,
  type GridComponentOption,
  type MarkLineComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { init, use as registerEcharts, type ComposeOption, type ECharts } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useEffect, useMemo, useRef, useState } from 'react';

import { formatDuration, hpAt } from '../../lib/ff14Dps';

import { burstWindows, damageGap, formatGap } from '../../lib/ff14DamageGap';
import { dpsSeries, estimatedDpsAt, formatDps, type DpsWindow } from '../../lib/ff14EstimatedDps';
import { chartColorToken } from './chartColors';
import {
  FOLLOW_MODES,
  followRange,
  type FollowMode,
  panRange,
  zoomRange,
  ZOOM_LEVELS,
  type ZoomRange,
} from './chartZoom';

// 使う部品だけを読み込み、JavaScriptの量を抑える
registerEcharts([
  LineChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkAreaComponent,
  SVGRenderer,
]);

type ChartOption = ComposeOption<
  | LineSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | DataZoomComponentOption
  | MarkLineComponentOption
>;

/** 描画範囲の余白（px）。右と下には拡大時のスクロールバーを置く。 */
const GRID = { left: 48, right: 32, top: 16, bottom: 64 } as const;

/** dataZoom の並び。0が横軸（経過時間）、1が縦軸（HP%）。 */
const X_ZOOM = 0;
const Y_ZOOM = 1;
type ZoomAxis = typeof X_ZOOM | typeof Y_ZOOM;

/** ホイールの量を px にそろえる（行・ページ単位で届く環境がある） */
function wheelPixels(event: WheelEvent, delta: number, pageSize: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return delta * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return delta * pageSize;
  return delta;
}

function readZoom(chart: ECharts, axis: ZoomAxis): ZoomRange {
  const zooms = chart.getOption().dataZoom as { start?: number; end?: number }[] | undefined;
  const zoom = zooms?.[axis];
  return { start: zoom?.start ?? 0, end: zoom?.end ?? 100 };
}

function applyZoom(chart: ECharts, axis: ZoomAxis, range: ZoomRange) {
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: axis, ...range });
}

/** 再生位置を示す縦線を持たせる、データのない系列のid */
const CURSOR_SERIES_ID = '__cursor';

/** 再生位置の縦線のデータ。null なら縦線を出さない。 */
function cursorMarks(cursor: number | null) {
  return cursor === null ? [] : [{ xAxis: Math.max(0, cursor) }];
}

export interface HpChartSeries {
  id: string;
  /** 凡例と表示切り替えに出す名前（例：ヴァイパー 4:31.32） */
  label: string;
  /** [開始からの経過秒, HP%] */
  points: [number, number][];
}

interface Props {
  series: HpChartSeries[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
  recordingLabel?: (id: string) => string | undefined;
  onSelectRecording?: (id: string) => void;
  /** 火力差の表示間隔。0は全変化点。 */
  gapInterval?: number;
  dpsWindow?: DpsWindow;
  labels: {
    /** 表示切り替えのグループ名 */
    toggle: string;
    burst: string;
    xAxis: string;
    yAxis: string;
    /** グラフ全体の説明（スクリーンリーダー向け） */
    description: string;
    /** 拡大操作のグループ名 */
    zoom: string;
    /** 倍率を変える軸の名前（ボタンの隣に出す） */
    zoomX: string;
    zoomY: string;
    /** ボタンの読み上げ名。{axis} は軸の名前に置き換える。 */
    zoomIn: string;
    zoomOut: string;
    zoomReset: string;
    follow: { label: string } & Record<FollowMode, string>;
    /** 強調している系列に添える札（例：再生中） */
    current: string;
  };
  /** 再生位置（計測開始からの経過秒）。縦線で示す。null なら表示しない。 */
  cursor?: number | null;
  followMode?: FollowMode;
  onFollowChange?: (mode: FollowMode) => void;
  /** グラフを押したときに、その経過秒を受け取る（録画の再生位置の移動に使う） */
  onSeek?: (elapsedSec: number) => void;
  /** 強調する系列のid（再生中の録画）。線を太くして手前に出し、ほかの系列を薄くする。 */
  highlightId?: string | null;
}

/** 強調表示の見た目。動きは使わず、太さ・濃さ・重なり順で示す。 */
const LINE_WIDTH = 2;
const HIGHLIGHT_LINE_WIDTH = 3.5;
const DIMMED_OPACITY = 0.4;

function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** 木人のHP推移・累積火力差・推定DPSを重ねて表示する。系列はチェックボックスで表示を切り替える。 */
export default function HpChart({
  series,
  hidden,
  onToggle,
  recordingLabel,
  onSelectRecording,
  gapInterval,
  dpsWindow,
  labels,
  cursor = null,
  followMode = 'off',
  onFollowChange,
  onSeek,
  highlightId = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const dps = dpsWindow !== undefined;
  const gap = gapInterval !== undefined;
  const base = gap ? series.find((s) => s.id === highlightId)?.points : undefined;
  // HPグラフは表示中の最長記録まで、火力差は基準の録画まで帯を描く。
  const end =
    base?.at(-1)?.[0] ??
    Math.max(0, ...series.map((s) => (hidden.has(s.id) ? 0 : (s.points.at(-1)?.[0] ?? 0))));
  // 表示だけを間引く。ツールチップでは他の系列の終了時刻でも元のHPから差を求める。
  const plotted = useMemo(
    () =>
      series.map((s) => {
        if (dpsWindow !== undefined) return dpsSeries(s.points, dpsWindow);
        if (base && gapInterval !== undefined) return damageGap(base, s.points, gapInterval);
        return s.points;
      }),
    [series, base, gapInterval, dpsWindow],
  );
  // 軸ごとの倍率（ZOOM_LEVELS の添字）。拡大中の位置はグラフ側（dataZoom）が持つ。
  const [xLevel, setXLevel] = useState(0);
  const [yLevel, setYLevel] = useState(0);
  const xZoomed = xLevel > 0;
  const yZoomed = yLevel > 0;
  // グラフを組み直すとき（倍率・強調・表示の切り替え）に、今の再生位置で縦線を引き直すために持つ。
  // 一時停止中は cursor が変わらないため、縦線だけの更新では引き直されない。
  const cursorRef = useRef(cursor);
  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);
  const onSeekRef = useRef(onSeek);
  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);
  const visible = (id: string) => !hidden.has(id);
  // 強調する系列を非表示にしているときは、ほかの系列を薄くしない
  const highlighted = highlightId !== null && visible(highlightId) ? highlightId : null;

  // グラフの生成と破棄。大きさは親の幅に合わせて変える。
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = init(container, undefined, { renderer: 'svg' });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(container);
    // グラフの描画範囲を押したら、その経過秒へ録画を移動する
    chart.getZr().on('click', (event) => {
      const point = [event.offsetX, event.offsetY];
      if (!onSeekRef.current || !chart.containPixel({ gridIndex: 0 }, point)) return;
      const [elapsed] = chart.convertFromPixel({ gridIndex: 0 }, point) as number[];
      if (Number.isFinite(elapsed)) onSeekRef.current(Math.max(0, elapsed));
    });
    // 拡大中は、ホイール・トラックパッドで表示範囲を動かす。
    // 縦の操作は縦軸、横の操作（Shift+ホイールを含む）は横軸を動かす。
    // 動かせないとき（全体表示・端に着いた）は、ページのスクロールに任せる。
    const onWheel = (event: WheelEvent) => {
      let dx = event.deltaX;
      let dy = event.deltaY;
      if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0];
      const plotWidth = Math.max(container.clientWidth - GRID.left - GRID.right, 1);
      const plotHeight = Math.max(container.clientHeight - GRID.top - GRID.bottom, 1);
      const nextX = dx
        ? panRange(readZoom(chart, X_ZOOM), wheelPixels(event, dx, plotWidth) / plotWidth)
        : null;
      // 縦軸は上が100%なので、下へのスクロールで値の小さい側へ動かす
      const nextY = dy
        ? panRange(readZoom(chart, Y_ZOOM), -wheelPixels(event, dy, plotHeight) / plotHeight)
        : null;
      if (!nextX && !nextY) return;
      event.preventDefault();
      if (nextX) applyZoom(chart, X_ZOOM, nextX);
      if (nextY) applyZoom(chart, Y_ZOOM, nextY);
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', onWheel);
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const fg = cssColor('--color-fg');
    const muted = cssColor('--color-muted');
    const surface = cssColor('--color-surface');
    const accent = cssColor('--color-accent');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scrollbar: DataZoomComponentOption = {
      type: 'slider',
      filterMode: 'none',
      zoomLock: true,
      brushSelect: false,
      showDetail: false,
      showDataShadow: false,
      handleSize: 0,
      moveHandleSize: 0,
      borderColor: 'transparent',
      // トークンは #rrggbb なので、末尾に透明度を付ける
      backgroundColor: `${muted}26`,
      fillerColor: `${accent}80`,
    };

    const option: ChartOption = {
      animation: !reduceMotion,
      animationDurationUpdate: 0,
      textStyle: { color: muted },
      grid: { ...GRID },
      xAxis: {
        type: 'value',
        name: labels.xAxis,
        nameLocation: 'middle',
        nameGap: 28,
        min: 0,
        max: end || 'dataMax',
        // 全体表示ではバーストの目安を読み取りやすいように毎分の目盛りを出す。
        interval: (!xZoomed ? 60 : null) as number,
        axisLabel: {
          color: muted,
          hideOverlap: true,
          formatter: (value: number) => formatElapsed(value),
        },
        axisLine: { onZero: !gap, lineStyle: { color: muted } },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: labels.yAxis,
        min: gap ? undefined : 0,
        max: gap || dps ? undefined : 100,
        // 全体表示では25刻み。拡大中はEChartsに切りのよい間隔を選ばせ、
        // 範囲の端（例：40.2）の目盛りは出さない。
        // interval は型上 number のみだが、null で自動に戻せる
        interval: (gap || dps || yZoomed ? null : 25) as number,
        splitNumber: 5,
        axisLabel: {
          color: muted,
          showMinLabel: !yZoomed,
          showMaxLabel: !yZoomed,
          formatter: dps
            ? (value: number) => (value >= 1000 ? value / 1000 + 'k' : String(value))
            : undefined,
        },
        axisLine: { show: true, lineStyle: { color: muted } },
        splitLine: { lineStyle: { color: muted, opacity: 0.2 } },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        extraCssText: 'max-width:100%;white-space:normal;font-size:12px;',
        backgroundColor: surface,
        borderColor: muted,
        textStyle: { color: fg },
        // 系列ごとに変化の時刻が違うため、指した時刻の値を各系列から求めて並べる
        formatter: (params) => {
          const first = Array.isArray(params) ? params[0] : params;
          // trigger: 'axis' のときは指した軸の値が axisValue に入る（型定義にはない）
          const { axisValue } = (first ?? {}) as { axisValue?: unknown };
          const elapsed = Number(axisValue ?? 0);
          const baseHp = base && hpAt(base, elapsed);
          const rows = series.flatMap((s, index) => {
            const hp = visible(s.id) ? hpAt(s.points, elapsed) : null;
            if (hp === null || baseHp === null) return [];
            const rate =
              dpsWindow === undefined ? null : estimatedDpsAt(s.points, elapsed, dpsWindow);
            if (dps && rate === null) return [];
            const value = dps
              ? formatDps(rate) + ' DPS'
              : baseHp !== undefined
                ? formatGap(Math.round((baseHp - hp) * 10) / 10)
                : hp.toFixed(1) + '%';
            const color = escapeHtml(cssColor(chartColorToken(index)));
            return [
              `<div style="display:flex;gap:12px;justify-content:space-between">` +
                `<span><span style="color:${color}">●</span> ${escapeHtml(s.label)}</span>` +
                `<strong style="white-space:nowrap">${value}</strong></div>`,
            ];
          });
          return [`<div>${escapeHtml(formatDuration(elapsed))}</div>`, ...rows].join('');
        },
        axisPointer: {
          type: 'line',
          snap: gap || dps,
          label: { show: false },
          lineStyle: { color: muted },
        },
      },
      // 拡大中だけ出すスクロールバー。幅は＋−ボタンで決め、ここでは位置だけを動かせる。
      dataZoom: [
        {
          ...scrollbar,
          xAxisIndex: 0,
          show: xZoomed,
          left: GRID.left,
          right: GRID.right,
          bottom: 8,
          height: 10,
        },
        {
          ...scrollbar,
          yAxisIndex: 0,
          orient: 'vertical',
          show: yZoomed,
          top: GRID.top,
          bottom: GRID.bottom,
          right: 8,
          width: 10,
        },
      ],
      series: [
        ...series.map((s, index): LineSeriesOption => ({
          id: s.id,
          name: s.label,
          type: 'line',
          // 推定DPSと間引いた火力差は折れ線、全変化点とHPは階段状に描く
          step: dps || gapInterval ? false : 'end',
          showSymbol: false,
          data: visible(s.id) ? plotted[index] : [],
          // 強調中は、その系列を太く手前に、ほかを薄くする
          z: s.id === highlighted ? 3 : 2,
          lineStyle: {
            type: gap && s.id === highlighted ? 'dashed' : 'solid',
            width: !gap && s.id === highlighted ? HIGHLIGHT_LINE_WIDTH : LINE_WIDTH,
            opacity: gap || highlighted === null || s.id === highlighted ? 1 : DIMMED_OPACITY,
          },
          color: cssColor(chartColorToken(index)),
        })),
        {
          id: CURSOR_SERIES_ID,
          type: 'line',
          data: [],
          silent: true,
          markArea: {
            silent: true,
            animation: false,
            label: { show: false },
            itemStyle: { color: cssColor('--color-warm'), opacity: 0.13 },
            data: burstWindows(end).map(([start, stop]) => [{ xAxis: start }, { xAxis: stop }]),
          },
          markLine: {
            symbol: 'none',
            silent: true,
            animation: false,
            label: { show: false },
            lineStyle: { color: fg, type: 'solid', width: 1 },
            data: cursorMarks(cursorRef.current),
          },
        },
      ],
    };
    // 系列の増減を反映するため、系列は置き換える
    chart.setOption(option, { replaceMerge: ['series'] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visible は hidden から決まる
  }, [
    series,
    labels,
    hidden,
    highlighted,
    xZoomed,
    yZoomed,
    gap,
    gapInterval,
    end,
    base,
    plotted,
    dps,
    dpsWindow,
  ]);

  // 縦線と時間軸を同じ描画で更新する。停止中の手動移動ではこの処理は走らない。
  useEffect(() => {
    const range = followRange(followMode, ZOOM_LEVELS[xLevel], cursor, end);
    chartRef.current?.setOption({
      ...(range && { dataZoom: [range] }),
      series: [{ id: CURSOR_SERIES_ID, markLine: { data: cursorMarks(cursor) } }],
    });
  }, [cursor, end, followMode, xLevel]);

  /** 倍率を変える。今見ている範囲の中心を保つ。 */
  function changeLevel(axis: ZoomAxis, level: number) {
    const chart = chartRef.current;
    if (!chart) return;
    applyZoom(chart, axis, zoomRange(readZoom(chart, axis), ZOOM_LEVELS[level]));
    if (axis === X_ZOOM) setXLevel(level);
    else setYLevel(level);
  }

  return (
    <div className="grid gap-4">
      <p className="flex items-center gap-2 text-sm text-muted">
        <span
          aria-hidden="true"
          className="h-4 w-5 shrink-0 rounded-sm border border-warm/50 bg-warm/15"
        />
        {labels.burst}
      </p>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{labels.toggle}</legend>
        {series.map((s, index) => {
          const recording = recordingLabel?.(s.id);
          const current = s.id === highlightId;
          const content = (
            <>
              <span
                aria-hidden="true"
                className="h-0.5 w-4 shrink-0 rounded-full"
                style={{ background: `var(${chartColorToken(index)})` }}
              />
              {s.label}
              {current && (
                <span className="text-xs font-semibold text-accent">{labels.current}</span>
              )}
            </>
          );
          const rowClass =
            'flex min-h-11 w-full items-center gap-2 rounded-md pl-9 pr-3 text-left text-sm';
          return (
            <div
              key={s.id}
              className={`relative max-w-full rounded-md border border-muted/30 has-[:checked]:border-accent/70 ${current ? 'bg-accent/10' : 'bg-subtle'}`}
            >
              <input
                type="checkbox"
                aria-label={s.label}
                className="absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 cursor-pointer accent-accent"
                checked={visible(s.id)}
                onChange={() => onToggle(s.id)}
              />
              {recording && onSelectRecording ? (
                <button
                  type="button"
                  className={rowClass + ' cursor-pointer hover:bg-accent/10'}
                  aria-label={recording}
                  aria-pressed={current}
                  onClick={() => onSelectRecording(s.id)}
                >
                  {content}
                </button>
              ) : (
                <span className={rowClass}>{content}</span>
              )}
            </div>
          );
        })}
      </fieldset>
      <div
        role="group"
        aria-label={labels.zoom}
        className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm sm:justify-end"
      >
        {onFollowChange && (
          <label className="flex items-center gap-2 text-muted">
            {labels.follow.label}
            <select
              className="min-h-11 rounded-md border border-muted/40 bg-subtle px-3 text-fg"
              value={followMode}
              onChange={(event) => onFollowChange(FOLLOW_MODES[event.currentTarget.selectedIndex])}
            >
              {FOLLOW_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {labels.follow[mode]}
                </option>
              ))}
            </select>
          </label>
        )}
        <ZoomControl
          axisLabel={labels.zoomX}
          level={xLevel}
          labels={labels}
          onChange={(level) => changeLevel(X_ZOOM, level)}
        />
        <ZoomControl
          axisLabel={labels.zoomY}
          level={yLevel}
          labels={labels}
          onChange={(level) => changeLevel(Y_ZOOM, level)}
        />
        <button
          type="button"
          className={ZOOM_BUTTON_CLASS + ' px-3'}
          disabled={!xZoomed && !yZoomed}
          onClick={() => {
            changeLevel(X_ZOOM, 0);
            changeLevel(Y_ZOOM, 0);
          }}
        >
          {labels.zoomReset}
        </button>
      </div>
      <div
        ref={containerRef}
        role="img"
        aria-label={labels.description}
        className={`h-72 w-full overflow-hidden sm:h-96 ${onSeek ? 'cursor-pointer' : ''}`}
      />
    </div>
  );
}

const ZOOM_BUTTON_CLASS =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-muted/30 bg-subtle ' +
  'hover:border-accent/70 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-muted/30';

/** 1つの軸の倍率を−／＋で切り替える */
function ZoomControl({
  axisLabel,
  level,
  labels,
  onChange,
}: {
  axisLabel: string;
  level: number;
  labels: Pick<Props['labels'], 'zoomIn' | 'zoomOut'>;
  onChange: (level: number) => void;
}) {
  const name = (template: string) => template.replace('{axis}', axisLabel);
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-8 text-muted">{axisLabel}</span>
      <button
        type="button"
        className={ZOOM_BUTTON_CLASS}
        aria-label={name(labels.zoomOut)}
        disabled={level <= 0}
        onClick={() => onChange(level - 1)}
      >
        <span aria-hidden="true">−</span>
      </button>
      <output className="w-8 text-center font-mono tabular-nums" aria-live="polite">
        ×{ZOOM_LEVELS[level]}
      </output>
      <button
        type="button"
        className={ZOOM_BUTTON_CLASS}
        aria-label={name(labels.zoomIn)}
        disabled={level >= ZOOM_LEVELS.length - 1}
        onClick={() => onChange(level + 1)}
      >
        <span aria-hidden="true">＋</span>
      </button>
    </div>
  );
}
