import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { EMBED_BASE_URL, youtubeThumbnailUrl } from '../../lib/videoShelf';
import { attachPlayer, createPlayerFrame, type YouTubePlayer } from '../../lib/youtubePlayer';

/** 親から再生位置を動かすための操作。 */
export interface VideoController {
  /** 既存のプレイヤーを再開するか、録画の先頭から再生する。 */
  play(): void;
  /** YouTubeの再生位置（秒）へ移動する。プレイヤーがまだなければ、その位置から再生を始める。 */
  seek(videoSec: number): void;
}

interface Props {
  videoId: string;
  title: string;
  labels: { play: string; error: string };
  /** 再生位置（YouTubeの時刻、秒）を受け取る。プレイヤーがない間は呼ばない。 */
  onTime: (videoSec: number) => void;
  controllerRef: RefObject<VideoController | null>;
}

/** 再生位置を読む間隔。表示の追従に十分で、負荷の小さい値。 */
const POLL_INTERVAL_MS = 200;

/**
 * YouTubeの録画を、押すまで読み込まない形で埋め込む（動画の棚と同じ方式）。
 * 読み込み後は IFrame Player API で再生位置を読み、親に知らせる。
 */
export default function VideoPanel({ videoId, title, labels, onTime, controllerRef }: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(false);
  const onTimeRef = useRef(onTime);
  useEffect(() => {
    onTimeRef.current = onTime;
  }, [onTime]);

  // 片付け。録画の切り替えは親が key を変えて作り直す。
  useEffect(() => {
    const frame = frameRef.current;
    return () => {
      playerRef.current?.destroy();
      playerRef.current = null;
      frame?.replaceChildren();
    };
  }, []);

  function start(startSeconds = 0) {
    const frame = frameRef.current;
    if (!frame) return;
    setActive(true);
    const iframe = createPlayerFrame({
      embedBaseUrl: EMBED_BASE_URL,
      videoId,
      title,
      autoplay: true,
      startSeconds: Math.floor(startSeconds),
    });
    frame.replaceChildren(iframe);
    iframe.focus({ preventScroll: true });
    attachPlayer(iframe, {
      onError: () => {
        if (iframe.isConnected) setError(true);
      },
    })
      .then((player) => {
        if (!iframe.isConnected) {
          player.destroy();
          return;
        }
        playerRef.current = player;
        // 秒未満の位置は埋め込みの start で指定できないため、準備ができてから合わせる
        if (startSeconds % 1 !== 0) player.seekTo(startSeconds, true);
      })
      // APIを使えなくても、通常の埋め込みとして再生はできる（グラフとの連動だけ止まる）
      .catch(() => undefined);
  }

  // 再生位置の読み取り
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      const time = playerRef.current?.getCurrentTime();
      if (typeof time === 'number' && Number.isFinite(time)) onTimeRef.current(time);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active]);

  useLayoutEffect(() => {
    controllerRef.current = {
      play() {
        if (playerRef.current) playerRef.current.playVideo();
        else if (!active) start();
      },
      seek(videoSec) {
        const player = playerRef.current;
        if (player) {
          player.seekTo(videoSec, true);
          onTimeRef.current(videoSec);
        } else if (!active) {
          start(videoSec);
        }
      },
    };
    return () => {
      controllerRef.current = null;
    };
  });

  return (
    <div className="grid gap-2">
      <div className="relative aspect-video overflow-hidden rounded-md border border-muted/25 bg-base">
        <div ref={frameRef} className="absolute inset-0" />
        {!active && (
          <button
            type="button"
            onClick={() => start()}
            className="group absolute inset-0 grid place-items-center"
          >
            <img
              src={youtubeThumbnailUrl(videoId, 'hqdefault')}
              alt=""
              loading="lazy"
              className="absolute inset-0 size-full object-cover opacity-70 transition-opacity group-hover:opacity-90"
            />
            <span className="relative flex items-center gap-2 rounded-full border border-accent/70 bg-base/80 px-5 py-3 text-sm font-semibold text-fg">
              <span aria-hidden="true">▶</span>
              {labels.play}
            </span>
          </button>
        )}
      </div>
      {error && (
        <p role="status" className="text-sm text-warm">
          {labels.error}
        </p>
      )}
    </div>
  );
}
