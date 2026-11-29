import type { VizbeeSDK } from '@vizbeetv/sdk';
import type { Logger } from '@/services/logger/Logger';

export type PlaybackState = 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';

export interface VizbeeVideoMeta {
  id: string;
  title: string;
  url: string;
  description?: string;
  posterUrl?: string;
  isLive?: boolean;
}

export interface VizbeePlaybackControls {
  play: () => void;
  pause: () => void;
  seek: (timeSec: number) => void;
  stop: () => void;
  position: () => { currentSec: number; durationSec: number };
}

export interface VizbeePlayback {
  notifyState: (state: PlaybackState) => void;
  end: () => void;
}

export interface AttachedPlayback {
  notifyState: (state: PlaybackState) => void;
  detach: (remove: boolean) => void;
}

export function attachPlayback(
  sdk: VizbeeSDK,
  meta: VizbeeVideoMeta,
  guid: string,
  controls: VizbeePlaybackControls,
  state: PlaybackState,
  log: Logger,
): AttachedPlayback | null {
  const { continuity } = sdk;
  const ctx = continuity.ContinuityContext.getInstance();
  const { PlayerState } = continuity.messages;
  const { VideoStopReason } = continuity.adapters;
  const toSdkState: Record<PlaybackState, string> = {
    loading: PlayerState.LOADING,
    playing: PlayerState.PLAYING,
    paused: PlayerState.PAUSED,
    buffering: PlayerState.BUFFERING,
    ended: PlayerState.ENDED,
    error: PlayerState.ERROR,
  };

  const adapter = new continuity.adapters.PlayerAdapter(continuity.adapters.PlayerType.HTML);
  adapter.setVideoInfoGetter(() => {
    const { currentSec, durationSec } = controls.position();
    const status = new continuity.messages.VideoStatus();
    status.guid = guid;
    status.currentPosition = currentSec * 1000;
    status.duration = durationSec * 1000;
    status.isLive = !!meta.isLive;
    return status;
  });
  adapter.setPlayHandler(() => {
    log.info('sender: play');
    controls.play();
  });
  adapter.setPauseHandler(() => {
    log.info('sender: pause');
    controls.pause();
  });
  adapter.setSeekHandler((timeMs) => {
    log.info('sender: seek', { timeSec: Math.round(timeMs / 100) / 10 });
    controls.seek(timeMs / 1000);
  });
  adapter.setStopHandler((reason) => {
    log.info('sender: stop', { reason });
    if (reason === VideoStopReason.STOP_IMPLICIT || reason === VideoStopReason.STOP_REASON_BEFORE_NEXT_VIDEO) return;
    controls.stop();
  });

  const info = new continuity.messages.VideoInfo();
  info.guid = guid;
  info.title = meta.title;
  info.subtitle = '';
  info.desc = meta.description ?? '';
  info.imgUrl = meta.posterUrl ?? '';
  info.isLive = !!meta.isLive;
  info.videoUrl = meta.url;

  if (!ctx.setPlayerAdapterWithVideoInfo(adapter, info)) return null;
  ctx.notifyPlayerState(toSdkState[state]);
  log.info('playback attached', { id: meta.id, guid, state });

  return {
    notifyState: (next) => ctx.notifyPlayerState(toSdkState[next]),
    detach: (remove) => {
      if (remove && ctx.getPlayerAdapter() === adapter) ctx.removePlayerAdapter(adapter);
    },
  };
}
