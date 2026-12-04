// @ts-check
import { defineConfig } from 'astro/config';

import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// 公開URLとサブパスはデプロイ時に `astro build --site ... --base ...` で渡す。
// （GitHub Pagesのプロジェクトページは /<リポジトリ名>/ 配下で配信されるため）
// ローカル開発ではルートパス `/` で動作する。詳細は docs/deployment.md を参照。

// https://astro.build/config
export default defineConfig({
  output: 'static',
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    build: {
      // FF14 DPS Analyzer のグラフ（Apache ECharts、必要な部品のみ）が約570KB（gzip後 約190KB）になるため、
      // 警告の基準をそれより少し上に置く。これを超える場合は分割や代替を検討する。
      chunkSizeWarningLimit: 600,
    },
  },
});
