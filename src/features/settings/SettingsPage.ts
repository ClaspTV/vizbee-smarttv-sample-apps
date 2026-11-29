import { createToggle } from '@/components/Toggle';
import { createRadioGroup } from '@/components/RadioGroup';
import { createTextField } from '@/components/TextField';
import { createFocusableButton } from '@/components/FocusableButton';
import { services } from '@/services/ServiceContainer';
import { FLAG_LABELS, FLAG_OPTIONS } from '@/services/feature-flags/flags';

export function renderSettingsPage(root: HTMLElement): () => void {
  root.innerHTML = '';

  const page = document.createElement('div');
  page.className = 'settings-page';

  // Header
  const header = document.createElement('header');
  header.className = 'settings-header';
  const title = document.createElement('h1');
  title.className = 'settings-header__title';
  title.textContent = 'Settings';
  const subtitle = document.createElement('p');
  subtitle.className = 'settings-header__subtitle';
  subtitle.textContent = 'Toggle features for this device. Changes are saved instantly.';
  header.appendChild(title);
  header.appendChild(subtitle);

  // --- Reload banner -------------------------------------------------------
  // Shows once any reload-requiring flag changed; hit it once to reload all changes.
  const pendingReloads = new Set<string>();

  const reloadBanner = document.createElement('div');
  reloadBanner.className = 'settings-reload-banner';

  const bannerLeft = document.createElement('div');
  bannerLeft.className = 'settings-reload-banner__left';

  const bannerIcon = document.createElement('span');
  bannerIcon.className = 'settings-reload-banner__icon';
  bannerIcon.textContent = '⚠';

  const bannerText = document.createElement('span');
  bannerText.className = 'settings-reload-banner__text';

  const reloadBtn = createFocusableButton({
    label: 'Reload now  →',
    className: 'settings-reload-btn',
    onActivate: () => window.location.reload(),
  });

  bannerLeft.appendChild(bannerIcon);
  bannerLeft.appendChild(bannerText);
  reloadBanner.appendChild(bannerLeft);
  reloadBanner.appendChild(reloadBtn);

  const markPending = (label: string): void => {
    pendingReloads.add(label);
    bannerText.textContent = `${[...pendingReloads].join(' · ')} changed — reload to apply`;
    reloadBanner.classList.add('settings-reload-banner--visible');
  };

  const vizbeeSections = __VZB_ENABLED__ ? createVizbeeSections(markPending) : null;

  // Section: Device info (right-hand column — see .settings-body)
  const infoSection = document.createElement('section');
  infoSection.className = 'settings-section settings-section--device';

  const infoTitle = document.createElement('h2');
  infoTitle.className = 'settings-section__title';
  infoTitle.textContent = 'Device';

  const info = services().platform.getDeviceInfo();
  const infoList = document.createElement('dl');
  infoList.className = 'settings-info';
  appendInfo(infoList, 'Platform', info.platform);
  if (info.model) appendInfo(infoList, 'Model', info.model);
  if (info.version) appendInfo(infoList, 'Version', info.version);
  appendInfo(infoList, 'App', services().config.get().appName);
  appendInfo(infoList, 'App Version', __APP_VERSION__);
  const offVizbeeInfo = __VZB_ENABLED__ ? appendVizbeeInfo(infoList) : null;
  appendInfo(infoList, 'Source', `${window.location.origin}${window.location.pathname}`);
  appendInfo(infoList, 'Built', __BUILD_TIME__);

  infoSection.appendChild(infoTitle);
  infoSection.appendChild(infoList);

  // Two-column body: left column stacks feature flags + HomeSSO preview;
  // device info sits on the right.
  const main = document.createElement('div');
  main.className = 'settings-main';
  for (const section of vizbeeSections?.sections ?? []) main.appendChild(section);

  const body = document.createElement('div');
  body.className = 'settings-body';
  body.appendChild(main);
  body.appendChild(infoSection);

  page.appendChild(header);
  page.appendChild(reloadBanner);
  page.appendChild(body);
  root.appendChild(page);

  if (vizbeeSections) services().focus.setFocus(vizbeeSections.firstFocus);

  // BACK action: route home (menu also reachable via LEFT).
  const off = services().remoteKeys.on(({ action }) => {
    if (action === 'BACK') services().router.back('/home');
  });

  return () => {
    off();
    offVizbeeInfo?.();
  };
}

function createVizbeeSections(
  markPending: (label: string) => void,
): { sections: HTMLElement[]; firstFocus: HTMLElement } {
  const section = document.createElement('section');
  section.className = 'settings-section';

  const sectionTitle = document.createElement('h2');
  sectionTitle.className = 'settings-section__title';
  sectionTitle.textContent = 'Vizbee';

  const list = document.createElement('div');
  list.className = 'settings-list';

  const flags = services().flags;

  const appIdField = createTextField({
    label: 'Vizbee App ID',
    value: services().config.get().vizbeeAppId,
    onCommit: (value) => {
      services().config.setVizbeeAppId(value);
      markPending('App ID');
    },
  });
  list.appendChild(appIdField);

  section.appendChild(sectionTitle);
  section.appendChild(list);

  // Section: HomeSSO modal preview. Momentary controls (not persisted flags) that
  // drive the SDK's sign-in toasts with dummy data; one shows at a time.
  const ssoSection = document.createElement('section');
  ssoSection.className = 'settings-section';

  const ssoTitle = document.createElement('h2');
  ssoTitle.className = 'settings-section__title';
  ssoTitle.textContent = 'HomeSSO modal preview';

  const ssoList = document.createElement('div');
  ssoList.className = 'settings-list';

  // Style selector (SDK default vs DAZN) — persisted homeSSOStyle flag, read at show time.
  ssoList.appendChild(
    createRadioGroup({
      label: FLAG_LABELS.homeSSOStyle,
      options: FLAG_OPTIONS.homeSSOStyle!,
      initialValue: flags.get('homeSSOStyle'),
      onChange: (value) => flags.set('homeSSOStyle', value as never),
    }),
  );

  // Localization (LTR default vs RTL) — persisted homeSSOLocale flag, applied via `direction`.
  ssoList.appendChild(
    createRadioGroup({
      label: FLAG_LABELS.homeSSOLocale,
      options: FLAG_OPTIONS.homeSSOLocale!,
      initialValue: flags.get('homeSSOLocale'),
      onChange: (value) => flags.set('homeSSOLocale', value as never),
    }),
  );

  const homeSSO = services().homeSSO;
  const ssoModals: ReadonlyArray<{ label: string; show: () => void }> = [
    { label: 'Informational modal', show: () => homeSSO.showInformational() },
    { label: 'Progress modal', show: () => homeSSO.showProgress() },
    { label: 'Success modal', show: () => homeSSO.showSuccess() },
  ];
  for (const modal of ssoModals) {
    ssoList.appendChild(
      createToggle({
        label: modal.label,
        initialValue: false,
        onChange: (on) => (on ? modal.show() : homeSSO.hide()),
      }),
    );
  }

  ssoSection.appendChild(ssoTitle);
  ssoSection.appendChild(ssoList);

  return { sections: [section, ssoSection], firstFocus: appIdField };
}

function appendVizbeeInfo(infoList: HTMLElement): () => void {
  appendInfo(infoList, 'App ID', services().config.get().vizbeeAppId);
  appendInfo(infoList, 'SDK Version', services().vizbee.sdkVersion() ?? '—');
  appendInfo(infoList, 'SDK Build', __VIZBEE_SDK__ ? __VIZBEE_SDK__.replace('@vizbeetv/sdk/', '') : 'none');
  // HomeSSO SDK: version + async deployment date + ES variant. Reads
  // window.vizbee.homesso.VERSION ("unknown" on older bundles); '—' before load.
  const sso = services().homeSSO.status();
  const buildSsoValue = (date: string | null): string => {
    if (!sso.variant) return '—';
    const ver = sso.ready ? (sso.version ?? 'unknown') : 'loading…';
    const datePart = date ? ` (${date})` : '';
    return `${ver}${datePart} · ${sso.variant.toUpperCase()}`;
  };
  const ssoDd = appendInfo(infoList, 'HomeSSO SDK', buildSsoValue(null));
  if (sso.variant && sso.ready) {
    void services().homeSSO.deploymentDate().then((date) => {
      if (date) ssoDd.textContent = buildSsoValue(date);
    });
  }
  // HomeSSO account (app-owned state). Live-updates on sign in/out while Settings is open.
  const accountValue = (state = services().homeSSO.authState()): string =>
    state.account ? `Signed in as ${state.account.login}` : 'Not signed in';
  const accountDd = appendInfo(infoList, 'HomeSSO Account', accountValue());
  const offAuth = services().homeSSO.onAuthChange((state) => {
    accountDd.textContent = accountValue(state);
  });

  return offAuth;
}

// Returns the value cell so callers can patch it later (e.g. async SDK date).
function appendInfo(parent: HTMLElement, label: string, value: string): HTMLElement {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  parent.appendChild(dt);
  parent.appendChild(dd);
  return dd;
}
