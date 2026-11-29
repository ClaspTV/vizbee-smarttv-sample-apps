import type { VizbeeService as RealVizbeeService, VizbeePlayback } from './VizbeeService';

const NO_PLAYBACK: VizbeePlayback = { notifyState: () => {}, end: () => {} };

export class VizbeeService implements Pick<RealVizbeeService, keyof RealVizbeeService> {
  init(): void {}

  sdkReady(): Promise<null> {
    return Promise.resolve(null);
  }

  sdkVersion(): string | null {
    return null;
  }

  takeStartPosition(): number {
    return 0;
  }

  startPlayback(): VizbeePlayback {
    return NO_PLAYBACK;
  }

  reset(): void {}
}
