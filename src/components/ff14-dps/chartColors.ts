/**
 * グラフの系列色。global.css の --color-chart-* を順に使う。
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

/** index 番目の系列の色を表すCSS変数名（グラフと、グラフ外の凡例・一覧で共通） */
export function chartColorToken(index: number): string {
  return COLOR_TOKENS[index % COLOR_TOKENS.length];
}
