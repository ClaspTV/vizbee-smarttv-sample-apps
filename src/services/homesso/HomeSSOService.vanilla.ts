import type { HomeSSOService as RealHomeSSOService } from './HomeSSOService';
import type { AuthState } from './HomeSSOAuthStore';

const SIGNED_OUT: AuthState = { account: null, pending: null };

export class HomeSSOService implements Pick<RealHomeSSOService, keyof RealHomeSSOService> {
  async init(): Promise<void> {}

  status(): ReturnType<RealHomeSSOService['status']> {
    return { ready: false, variant: null, version: null };
  }

  deploymentDate(): Promise<string | null> {
    return Promise.resolve(null);
  }

  showInformational(): void {}

  showProgress(): void {}

  showSuccess(): void {}

  hide(): void {}

  authState(): AuthState {
    return SIGNED_OUT;
  }

  isSignedIn(): boolean {
    return false;
  }

  onAuthChange(): () => void {
    return () => {};
  }

  signOut(): void {}
}
