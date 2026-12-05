import { LineChart, type LineSeriesOption } from 'echarts/charts';
import {
  DataZoomComponent,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
  type DataZoomComponentOption,
  type GridComponentOption,
  type MarkLineComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { init, use as registerEcharts, type ComposeOption, type ECharts } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useEffect, useRef, useState } from 'react';

import { formatDuration, hpAt } from '../../lib/ff14Dps';

// 使う部品だけを読み込み、JavaScriptの量を抑える
registerEcharts([
  LineChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  MarkLineComponent,
  SVGRenderer,
]);

type ChartOption = ComposeOption<
  | LineSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | DataZoomComponentOption
  | MarkLineComponentOption
>;

/** 再生位置を示す縦線を持たせる、データのない系列のid */
const CURSOR_SERIES_ID = '__cursor';

export interface HpChartSeries {
  id: string;
  /** 凡例と表示切り替えに出す名前（例：ヴァイパー 4:31.32） */
  label: string;
  /** [開始からの経過秒, HP%] */
  points: [number, number][];
}

interface Props {
  series: HpChartSeries[];
  labels: {
    /** 表示切り替えのグループ名 */
    toggle: string;
    xAxis: string;
    yAxis: string;
    /** グラフ全体の説明（スクリーンリーダー向け） */
    description: string;
  };
  /** 再生位置（計測開始からの経過秒）。縦線で示す。null なら表示しない。 */
  cursor?: number | null;
  /** グラフを押したときに、その経過秒を受け取る（録画の再生位置の移動に使う） */
  onSeek?: (elapsedSec: number) => void;
}

/**
 * 系列の色。global.css の --color-chart-* を順に使う。
 * Tailwind はソースに書かれた名前の変数だけを出力するため、名前は組み立てずにそのまま書く。
 */
const COLOR_TOKENS = [
  '--color-chart-1',
  '--color-chart-2',
  '--color-chart-3',
  '--color-chart-4',
  '--color-chart-5',
  '--color-chart-6',
];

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

/** 木人のHP推移を重ねて表示する。系列はチェックボックスで表示を切り替える。 */
export default function HpChart({ series, labels, cursor = null, onSeek }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  // 非表示にした系列。後から加わった系列（録画を選んだテイクなど）は表示する。
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const onSeekRef = useRef(onSeek);
  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);
  const visible = (id: string) => !hidden.has(id);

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
    return () => {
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

    const option: ChartOption = {
      animation: !reduceMotion,
      textStyle: { color: muted },
      grid: { left: 48, right: 16, top: 16, bottom: 72 },
      xAxis: {
        type: 'value',
        name: labels.xAxis,
        nameLocation: 'middle',
        nameGap: 28,
        min: 0,
        max: 'dataMax',
        axisLabel: { formatter: (value: number) => formatElapsed(value) },
        axisLine: { lineStyle: { color: muted } },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: labels.yAxis,
        min: 0,
        max: 100,
        interval: 25,
        axisLine: { show: true, lineStyle: { color: muted } },
        splitLine: { lineStyle: { color: muted, opacity: 0.2 } },
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: surface,
        borderColor: muted,
        textStyle: { color: fg },
        // 系列ごとに変化の時刻が違うため、指した時刻の値を各系列から求めて並べる
        formatter: (params) => {
          const first = Array.isArray(params) ? params[0] : params;
          // trigger: 'axis' のときは指した軸の値が axisValue に入る（型定義にはない）
          const { axisValue } = (first ?? {}) as { axisValue?: unknown };
          const elapsed = Number(axisValue ?? 0);
          const rows = series.flatMap((s, index) => {
            const hp = visible(s.id) ? hpAt(s.points, elapsed) : null;
            if (hp === null) return [];
            const color = escapeHtml(cssColor(COLOR_TOKENS[index % COLOR_TOKENS.length]));
            return [
              `<div style="display:flex;gap:12px;justify-content:space-between">` +
                `<span><span style="color:${color}">●</span> ${escapeHtml(s.label)}</span>` +
                `<strong>${hp.toFixed(1)}%</strong></div>`,
            ];
          });
          return [`<div>${escapeHtml(formatDuration(elapsed))}</div>`, ...rows].join('');
        },
        axisPointer: {
          type: 'line',
          label: { show: false },
          lineStyle: { color: muted },
        },
      },
      dataZoom: [
        {
          type: 'slider',
          xAxisIndex: 0,
          filterMode: 'none',
          bottom: 8,
          height: 20,
          labelFormatter: (value: number) => formatElapsed(value),
          textStyle: { color: muted },
          borderColor: muted,
          // トークンは #rrggbb なので、末尾に透明度（約15%）を付ける
          fillerColor: `${accent}26`,
          handleStyle: { color: surface, borderColor: muted },
          moveHandleStyle: { color: muted },
          dataBackground: { lineStyle: { color: muted }, areaStyle: { opacity: 0 } },
          selectedDataBackground: { lineStyle: { color: fg }, areaStyle: { opacity: 0 } },
        },
      ],
      series: [
        ...series.map((s, index): LineSeriesOption => ({
          id: s.id,
          name: s.label,
          type: 'line',
          // 値はその時刻から次の変化まで続く
          step: 'end',
          showSymbol: false,
          data: visible(s.id) ? s.points : [],
          lineStyle: { width: 2 },
          color: cssColor(COLOR_TOKENS[index % COLOR_TOKENS.length]),
        })),
        {
          id: CURSOR_SERIES_ID,
          type: 'line',
          data: [],
          silent: true,
          markLine: {
            symbol: 'none',
            silent: true,
            animation: false,
            label: { show: false },
            lineStyle: { color: fg, type: 'solid', width: 1 },
            data: [],
          },
        },
      ],
    };
    // 系列の増減を反映するため、系列は置き換える
    chart.setOption(option, { replaceMerge: ['series'] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visible は hidden から決まる
  }, [series, labels, hidden]);

  // 再生位置の縦線。再生中は頻繁に変わるため、縦線だけを更新する。
  // 系列を置き換えた直後にも引き直すよう、hidden と series も依存に入れる。
  useEffect(() => {
    chartRef.current?.setOption({
      series: [
        {
          id: CURSOR_SERIES_ID,
          markLine: { data: cursor === null ? [] : [{ xAxis: Math.max(0, cursor) }] },
        },
      ],
    });
  }, [cursor, series, hidden]);

  function toggle(id: string) {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="grid gap-4">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{labels.toggle}</legend>
        {series.map((s, index) => (
          <label
            key={s.id}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-muted/30 bg-subtle px-3 text-sm has-[:checked]:border-accent/70"
          >
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={visible(s.id)}
              onChange={() => toggle(s.id)}
            />
            <span
              aria-hidden="true"
              className="h-0.5 w-4 rounded-full"
              style={{ background: `var(${COLOR_TOKENS[index % COLOR_TOKENS.length]})` }}
            />
            {s.label}
          </label>
        ))}
      </fieldset>
      <div
        ref={containerRef}
        role="img"
        aria-label={labels.description}
        className={`h-72 w-full sm:h-96 ${onSeek ? 'cursor-pointer' : ''}`}
      />
    </div>
  );
}
