import { defineCollection, reference } from 'astro:content';
import { file, glob, type Loader } from 'astro/loaders';
import { z } from 'astro/zod';

import videoChannelsJson from './content/video-shelf/channels.json';
import { DPS_CATEGORIES, FF14_JOB_CODES, TAKE_STATUSES, TAKE_VARIANTS } from './lib/ff14Dps';
import { GEAR_SLOT_IDS, MATERIA_IDS } from './lib/ff14Materia';
import { locales } from './lib/locale';
import { EFFECT_CATEGORIES } from './lib/kemperEffectCategories';
import { CHANNEL_ID_PATTERN, VIDEO_ID_PATTERN, VIDEO_KINDS } from './lib/videoShelf';
import { TIMESTAMP_PATTERN } from './lib/videoPlaylist';
import { MAX_UPLOADS_PER_KIND, fetchChannelUploads } from './lib/youtubeUploads';

const setting = z.object({
  label: z.string().min(1),
  // 小数点以下の桁数や <0.0> など、Rig Managerで見える表記を保つ。
  value: z.string().min(1),
});

const stackModule = z.object({
  name: z.string().min(1),
  settings: z.array(setting).min(1),
});

const effectParameter = z.object({
  label: z.string().min(1),
  // null は未設定。配列を省略した場合はパラメータ未取得。
  value: z.union([z.number(), z.boolean(), z.string().min(1), z.null()]),
  unit: z.string().min(1).optional(),
});

function effectStage<const Slots extends readonly [string, ...string[]]>(slots: Slots) {
  const effect = z.object({
    slot: z.enum(slots),
    name: z.string().min(1).nullable(),
    category: z.enum(EFFECT_CATEGORIES).optional(),
    enabled: z.boolean().optional(),
    parameters: z.array(effectParameter).optional(),
  });

  return z.union([
    z.array(z.string().min(1)),
    z
      .array(effect)
      .max(slots.length)
      .refine(
        (entries) =>
          entries.every(
            (entry, index) =>
              index === 0 || slots.indexOf(entries[index - 1].slot) < slots.indexOf(entry.slot),
          ),
        'スロットは重複させず、信号の順に並べてください。',
      ),
  ]);
}

const kemperRigs = defineCollection({
  loader: glob({
    pattern: '*.json',
    base: './src/content/kemper-rigs',
    generateId: ({ entry }) => {
      const slug = entry.slice(0, -'.json'.length);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        throw new Error(`Rigのファイル名は固定slugを使用してください: ${entry}`);
      }
      return slug;
    },
  }),
  schema: z.object({
    name: z.string().min(1),
    author: z.string().min(1).optional(),
    fictional: z.boolean().default(false),
    concept: z.string().min(1).optional(),
    conceptEn: z.string().min(1).optional(),
    rigVolume: z.string().min(1).optional(),
    amplifier: stackModule,
    cabinet: stackModule,
    beforeStack: effectStage(['A', 'B', 'C', 'D']),
    afterStack: effectStage(['X', 'MOD', 'DLY', 'REV']),
  }),
});

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const VIDEO_CHANNELS_FILE = './src/content/video-shelf/channels.json';

const videoChannel = z.object({
  id: z
    .string()
    .regex(SLUG_PATTERN, 'チャンネルのidは英小文字・数字・ハイフンで指定してください。'),
  channelId: z.string().regex(CHANNEL_ID_PATTERN, 'チャンネルIDは UC から始まる24文字です。'),
  name: z.string().min(1),
  // カテゴリの id（categories.json）。存在しない id はページ生成時にエラーにする。
  categories: z.array(z.string().regex(SLUG_PATTERN)).default([]),
  // 大きいほど上に並べる。同じ値なら名前順。
  priority: z.number().int().default(0),
  // 管理人自身のチャンネル。推しチャンネルとは分けて、ページ下部の専用コーナーに表示する（1つまで）。
  owner: z.boolean().default(false),
  enabled: z.boolean().default(true),
  // 種類（動画・ショート・ライブ）ごとに取得する直近の動画数。省略時は既定値（100本）。
  uploadsPerKind: z.number().int().min(1).max(MAX_UPLOADS_PER_KIND).optional(),
  // YouTubeのチャンネルタブで確認した分類。自動判定より優先する。
  videoKinds: z
    .record(z.string().regex(VIDEO_ID_PATTERN), z.enum(['regular', 'shorts', 'live']))
    .default({}),
});

// 動画の棚：チャンネルに付けるカテゴリの定義。表示順は `order` の小さい順。
const videoCategories = defineCollection({
  loader: file('./src/content/video-shelf/categories.json'),
  schema: z.object({
    id: z.string().regex(SLUG_PATTERN),
    name: z.string().min(1),
    nameEn: z.string().min(1),
    order: z.number().int(),
  }),
});

// 動画の棚：表示対象として手動で選んだチャンネル。`id` は設定内の固定slug。
const videoChannels = defineCollection({
  loader: file(VIDEO_CHANNELS_FILE),
  schema: videoChannel,
});

/**
 * 有効なチャンネルの新着をYouTube Data APIからビルド時に取得する。
 * 結果はAstroのデータストア（Git管理外）にのみ置き、ビルドごとに取り直す。
 * APIキーが未設定の場合や取得に失敗した場合も、ビルドは止めない。
 */
function youtubeUploadsLoader(): Loader {
  return {
    name: 'youtube-uploads',
    load: async ({ store, logger, parseData }) => {
      store.clear();
      // サーバー側の環境変数（`.env` を含む）。クライアントには渡らない。
      const apiKey: unknown = import.meta.env.YOUTUBE_API_KEY;
      if (typeof apiKey !== 'string' || apiKey === '') {
        logger.info('YOUTUBE_API_KEY が未設定のため、チャンネルの新着取得を省略します。');
        return;
      }

      const channels = z
        .array(videoChannel)
        .parse(videoChannelsJson)
        .filter((channel) => channel.enabled);
      const results = await fetchChannelUploads(channels, apiKey);

      for (const result of results) {
        if (result.status === 'error') {
          logger.warn(`チャンネル "${result.channel}" の新着を取得できませんでした。`);
        }
        const data = await parseData({ id: result.channel, data: { ...result } });
        store.set({ id: result.channel, data });
      }
      logger.info(
        `${results.filter((result) => result.status === 'ok').length}/${results.length} チャンネルの新着を取得しました。`,
      );
    },
  };
}

const uploadVideo = z.object({
  id: z.string().regex(VIDEO_ID_PATTERN),
  title: z.string().min(1),
  publishedAt: z.coerce.date(),
  thumbnailUrl: z.url().optional(),
  kind: z.enum(VIDEO_KINDS),
  durationSeconds: z.number().int().nonnegative().optional(),
});

// 動画の棚：チャンネルごとの新着（自動取得）。`id` はチャンネルのslug。
// 再生プリセット。1つの棚を、決めた再生方法で流す（対象の棚の存在はページのビルド時に確かめる）。
const videoPresets = defineCollection({
  loader: file('./src/content/video-shelf/presets.json'),
  schema: z.object({
    id: z
      .string()
      .regex(SLUG_PATTERN, 'プリセットのidは英小文字・数字・ハイフンで指定してください。'),
    name: z.string().min(1),
    nameEn: z.string().min(1),
    // 小さいほど前に並べる。
    order: z.number().int().default(0),
    // 対象の棚（キューの識別子）か、タグ（プレイリストの項目の tags）のどちらか一方を指定する。
    queue: z.string().min(1).optional(),
    tag: z.string().trim().min(1).optional(),
    playOrder: z.enum(['ordered', 'shuffle']).default('ordered'),
    repeat: z.boolean().default(false),
  }),
});

const channelUploads = defineCollection({
  loader: youtubeUploadsLoader(),
  schema: z.object({
    channel: z.string().regex(SLUG_PATTERN),
    status: z.enum(['ok', 'error']),
    fetchedAt: z.coerce.date(),
    videos: z.array(uploadVideo),
    // 管理人のチャンネルのみ：視聴回数の多い順の代表作。
    popular: z.array(uploadVideo.extend({ viewCount: z.number().int().nonnegative() })).optional(),
  }),
});

// 動画の棚：手動で登録した公開動画。`id` はYouTubeの動画ID。
const shelfVideos = defineCollection({
  loader: file('./src/content/video-shelf/videos.json'),
  schema: z.object({
    id: z.string().regex(VIDEO_ID_PATTERN, '動画IDは11文字です。'),
    channel: z.string().regex(SLUG_PATTERN),
    title: z.string().min(1),
    publishedAt: z.coerce.date(),
    // 任意。省略した場合は種別未取得として扱い、種別での絞り込みでは表示しない。
    kind: z.enum(VIDEO_KINDS).optional(),
  }),
});

// 動画の棚：手動のプレイリスト（全編・区間）。動画の情報はすべて手動で記入し、APIのデータは結び付けない。
const timestamp = z
  .string()
  .regex(TIMESTAMP_PATTERN, '時刻は ss・m:ss・h:mm:ss のいずれかで指定してください（例：12:30）。');

const videoPlaylists = defineCollection({
  loader: file('./src/content/video-shelf/playlists.json'),
  schema: z.object({
    id: z
      .string()
      .regex(SLUG_PATTERN, 'プレイリストのidは英小文字・数字・ハイフンで指定してください。'),
    name: z.string().min(1),
    nameEn: z.string().min(1),
    // 小さいほど上に並べる。
    order: z.number().int().default(0),
    items: z
      .array(
        z.object({
          video: z.string().regex(VIDEO_ID_PATTERN, '動画IDは11文字です。'),
          channel: z.string().regex(SLUG_PATTERN),
          title: z.string().min(1),
          start: timestamp.optional(),
          end: timestamp.optional(),
          note: z.string().min(1).optional(),
          // ランダム再生の重み。大きいほど周の前のほうに来やすい。
          weight: z.number().int().min(1).max(10).optional(),
          // シーンを探すためのタグ（例：["ティガレックス", "神回"]）。絞り込みと検索に使う。
          tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
        }),
      )
      .min(1),
  }),
});

// FF14 DPS Analyzer：解析ツールの出力（scripts/ff14-dps-analyzer）。ファイル名がテイクのid。
// ツールの出力をそのまま置き、手で編集しない。表示に使わない項目は検証しない。
const ff14Seconds = z.number().nonnegative();
const ff14HitCount = z.number().int().nonnegative();
const ff14Analyses = defineCollection({
  loader: glob({
    pattern: '*.json',
    base: './src/content/ff14-dps/analyses',
    generateId: ({ entry }) => {
      const slug = entry.slice(0, -'.json'.length);
      if (!SLUG_PATTERN.test(slug)) {
        throw new Error(`解析結果のファイル名は英小文字・数字・ハイフンにしてください: ${entry}`);
      }
      return slug;
    },
  }),
  schema: z
    .object({
      schemaVersion: z.literal(1),
      source: z.object({ durationSec: z.number().positive() }),
      events: z.object({
        startSec: ff14Seconds,
        lastHpChangeSec: ff14Seconds,
        resetSec: ff14Seconds,
      }),
      durations: z.object({ toResetSec: z.number().positive(), toLastHpChangeSec: ff14Seconds }),
      finalHpPercent: z.number().min(0).max(100),
      hpPercent: z.array(z.tuple([ff14Seconds, z.number().min(0).max(100)])).min(1),
      // バトルログを読めた録画だけにある（2026-12-25以降の解析）。
      hitCounts: z
        .object({
          normal: ff14HitCount,
          critical: ff14HitCount,
          directHit: ff14HitCount,
          criticalDirectHit: ff14HitCount,
          unclassified: ff14HitCount,
        })
        .optional(),
    })
    .refine(
      ({ events }) =>
        events.startSec <= events.lastHpChangeSec && events.lastHpChangeSec <= events.resetSec,
      '開始・最後のHP変化・リセットの時刻は、この順に並んでいる必要があります。',
    )
    .refine(
      ({ events, source }) => events.resetSec <= source.durationSec,
      'リセットの時刻が録画の長さを超えています。',
    ),
});

// FF14 DPS Analyzer：手で書く測定記録。`id` は analyses/ の解析結果のファイル名。
const ff14Takes = defineCollection({
  loader: file('./src/content/ff14-dps/takes.json'),
  schema: z
    .object({
      id: z.string().regex(SLUG_PATTERN),
      job: z.enum(FF14_JOB_CODES),
      category: z.enum(DPS_CATEGORIES),
      status: z.enum(TAKE_STATUSES),
      // 基準の測定条件から1つだけ変えた条件。基準どおりの記録では省略する。
      variant: z.enum(TAKE_VARIANTS).optional(),
      recordedOn: z.coerce.date(),
      recordedAt: z.iso.datetime({ offset: true }).optional(),
      patch: z
        .string()
        .regex(/^\d+\.\d+[a-z]?$/, 'パッチは 7.4 のように記入してください。')
        .optional(),
      itemLevel: z.number().int().positive().optional(),
      measurementSet: z.string().regex(SLUG_PATTERN).optional(),
      note: z.string().min(1).optional(),
      noteEn: z.string().min(1).optional(),
      // 録画（YouTubeの限定公開）。offsetSec は YouTubeの時刻 − 録画の時刻（変換でずれた場合の補正）。
      youtube: z
        .object({
          id: z.string().regex(VIDEO_ID_PATTERN, '動画IDは11文字です。'),
          offsetSec: z.number().min(-5).max(5).default(0),
        })
        .optional(),
    })
    .refine(
      ({ measurementSet, patch, itemLevel }) =>
        measurementSet === undefined || (patch !== undefined && itemLevel !== undefined),
      { message: '測定セットにはパッチとILが必要です。', path: ['measurementSet'] },
    )
    .refine(
      ({ variant, patch, itemLevel }) =>
        variant === undefined || (patch !== undefined && itemLevel !== undefined),
      { message: '条件を変えた記録にはパッチとILが必要です。', path: ['variant'] },
    ),
});

// FF14 DPS Analyzer：マテリアありの記録で装着したマテリア。ジョブ・パッチ・ILごとに1件。
const ff14Materia = defineCollection({
  loader: file('./src/content/ff14-dps/materia.json'),
  schema: z.object({
    id: z.string().regex(SLUG_PATTERN),
    job: z.enum(FF14_JOB_CODES),
    patch: z.string().regex(/^\d+\.\d+[a-z]?$/, 'パッチは 7.4 のように記入してください。'),
    itemLevel: z.number().int().positive(),
    // 全部位を必須にし、装着していない部位は空の配列にする（書き忘れと区別するため）。
    slots: z.record(z.enum(GEAR_SLOT_IDS), z.array(z.enum(MATERIA_IDS)).max(5)),
  }),
});

const httpsUrl = z
  .url()
  .refine((url) => url.startsWith('https://'), 'リンクは https:// で始めてください。');

const profilePhotoText = z.object({
  alt: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
});

// 管理人のプロフィール。`id` は表示言語（ja / en）。
const profile = defineCollection({
  loader: file('./src/content/profile/profile.json'),
  schema: z.object({
    id: z.enum(locales),
    name: z.string().min(1),
    // トップの名札に出す一文
    summary: z.string().min(1),
    // 「管理人とおへや」ページに出す自己紹介
    bio: z.string().min(1),
    // 「音楽とギター」の紹介文
    music: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1)]),
    musicPhotos: z.object({
      firstGuitars: profilePhotoText,
      arcStandard: profilePhotoText.extend({ bodyAlt: z.string().min(1) }),
      kemper: profilePhotoText,
    }),
    moreGuitars: z.record(
      z.enum(['gibsonSg', 'freedomRsTe', 'leda8', 'mf9', 'suhrModernPro', 'donGrosh']),
      profilePhotoText,
    ),
    // 普段やっていること
    activities: z.array(z.string().min(1)).default([]),
    // つくったもの（サイト外で公開しているもの）
    works: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().min(1).optional(),
          url: httpsUrl,
        }),
      )
      .default([]),
    // 活動しているところ
    links: z
      .array(
        z.object({ id: z.string().min(1).optional(), label: z.string().min(1), url: httpsUrl }),
      )
      .default([]),
  }),
});

// 管理人が遊んできたゲーム。シリーズ単位で、`order` の小さい順に表示する。
const gameSeries = defineCollection({
  loader: file('./src/content/profile/games.json'),
  schema: z.object({
    id: z.string().regex(SLUG_PATTERN),
    order: z.number().int(),
    name: z.string().min(1),
    nameEn: z.string().min(1),
    games: z
      .array(
        z.object({
          title: z.string().min(1),
          // 発売年（遊んだ年ではない）。不明なら null。
          year: z.number().int().min(1970).max(2100).nullable(),
          // 「2007〜」のように続いているシリーズ（アーケードなど）
          ongoing: z.boolean().default(false),
          platform: z.string().min(1).optional(),
        }),
      )
      .min(1),
  }),
});

// 遊んできたゲームと今の趣味のつながり。`order` の小さい順に表示する。
const gameConnections = defineCollection({
  loader: file('./src/content/profile/game-connections.json'),
  schema: z.object({
    id: z.string().regex(SLUG_PATTERN),
    order: z.number().int(),
    // つながっているシリーズ（games.json の id）。存在しない id はビルドエラーになる。
    series: z.array(reference('gameSeries')).min(1),
    hobby: z.string().min(1),
    hobbyEn: z.string().min(1),
    text: z.string().min(1),
    textEn: z.string().min(1),
    // サイト内の関連ページ（ベースパス・言語接頭辞を含まない）
    href: z.string().startsWith('/').optional(),
  }),
});

export const collections = {
  profile,
  gameSeries,
  gameConnections,
  kemperRigs,
  videoCategories,
  videoChannels,
  shelfVideos,
  videoPlaylists,
  videoPresets,
  channelUploads,
  ff14Analyses,
  ff14Takes,
  ff14Materia,
};
