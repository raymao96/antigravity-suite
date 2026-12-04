'use strict';

function installSuiteSettingsSwitch(bindingName, token, initialState) {
  const controlKey = '__agSuiteSettingsControl';
  const hostId = 'ag-suite-master-switch';
  globalThis[controlKey]?.dispose();
  document.getElementById(hostId)?.remove();

  const host = document.createElement('div');
  host.id = hostId;
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host { display: block; color: inherit; }
    h3 { margin: 0 0 10px; font-size: 13px; font-weight: 600; }
    button {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      box-sizing: border-box; width: 100%; padding: 12px 16px;
      border: 1px solid var(--ag-s-border, color-mix(in srgb, currentColor 16%, transparent));
      border-radius: 12px; background: var(--ag-s-card, transparent); color: inherit;
      font: inherit; font-size: 13px; line-height: 19px; font-weight: 500;
      text-align: left; cursor: pointer;
    }
    button:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    button:disabled { cursor: wait; opacity: .7; }
    .label { display: block; min-width: 0; }
    small { display: block; margin-top: 2px; font-size: 12px; line-height: 17px; font-weight: 400; opacity: .7; }
    .track {
      display: flex; flex: 0 0 36px; align-items: center; box-sizing: border-box;
      height: 20px; padding: 2px; border-radius: 12px;
      background: color-mix(in srgb, currentColor 22%, transparent);
    }
    .track::before {
      content: ''; width: 16px; height: 16px; border-radius: 50%; background: white;
      box-shadow: 0 1px 2px #0003;
    }
    button[aria-checked="true"] .track { justify-content: flex-end; background: var(--ag-s-primary, #1672b9); }
    button[data-error="true"] .track { outline: 1px solid #d76515; }
    .announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  `;
  const heading = document.createElement('h3');
  heading.textContent = 'Antigravity Suite 總開關';
  const toggleLabel = '啟用 Antigravity Suite';
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-label', toggleLabel);
  const label = document.createElement('span');
  label.className = 'label';
  const name = document.createElement('span');
  name.textContent = toggleLabel;
  const description = document.createElement('small');
  description.textContent = '關閉後恢復原生介面，保留 Suite 設定。';
  label.append(name, description);
  const track = document.createElement('span');
  track.className = 'track';
  track.setAttribute('aria-hidden', 'true');
  button.append(label, track);
  const message = document.createElement('span');
  message.className = 'announcement';
  message.setAttribute('role', 'status');
  shadow.append(style, heading, button, message);

  const fallbackNav = document.createElement('button');
  fallbackNav.id = 'ag-suite-standby-nav';
  fallbackNav.type = 'button';
  fallbackNav.textContent = 'Antigravity Suite';
  fallbackNav.setAttribute('aria-controls', 'ag-suite-standby-pane');
  const fallbackPane = document.createElement('div');
  fallbackPane.id = 'ag-suite-standby-pane';
  fallbackPane.hidden = true;
  const fallbackContent = document.createElement('div');
  const fallbackTitle = document.createElement('h2');
  fallbackTitle.textContent = 'Antigravity Suite';
  fallbackContent.append(fallbackTitle);
  fallbackPane.append(fallbackContent);

  const fallbackStyle = document.createElement('style');
  fallbackStyle.textContent = `
    #ag-suite-standby-nav { display:block; box-sizing:border-box; width:calc(100% - var(--suite-nav-insets, 16px));
      border:0; color:inherit; background:transparent; text-align:left; }
    #ag-suite-standby-nav:hover, #ag-suite-standby-nav[aria-current="page"] {
      background:color-mix(in srgb, currentColor 8%, transparent);
    }
    [data-ag-suite-standby-nav-active] button[data-testid^="settings-nav-item-"]:not(:hover) { background:transparent !important; }
    [data-ag-suite-standby-suppressed] { display:none !important; }
    [data-ag-suite-standby-open] > :not(#ag-suite-standby-pane):not(button):not([data-testid*="close"]) { display:none !important; }
    #ag-suite-standby-pane { box-sizing:border-box; width:100%; height:100%; overflow:auto; padding:36px 32px 28px; }
    #ag-suite-standby-pane[hidden] { display:none; }
    #ag-suite-standby-pane > div { max-width:624px; width:100%; margin:0 auto; }
    #ag-suite-standby-pane h2 { margin:0 0 24px; font-size:18px; font-weight:600; }
  `;
  document.head.append(fallbackStyle);

  let state;
  let sidebar;
  let rightPane;
  let stayOnSuitePage = false;
  function update(next) {
    state = next;
    button.setAttribute('aria-checked', String(state.enabled));
    button.disabled = state.busy;
    button.title = state.message || (state.enabled ? '停用 Antigravity Suite，恢復原生介面' : toggleLabel);
    button.setAttribute('data-error', String(Boolean(state.message)));
    const progress = state.busy ? (state.requestedEnabled ? '正在啟用 Antigravity Suite…' : '正在恢復原生介面…') : '';
    description.textContent = progress || state.message || '關閉後恢復原生介面，保留 Suite 設定。';
    message.textContent = state.message || progress;
    mount();
  }

  button.addEventListener('click', (event) => {
    if (!event.isTrusted || state.busy) return;
    const enabled = !state.enabled;
    stayOnSuitePage = true;
    update({ ...state, busy: true, requestedEnabled: enabled, message: '' });
    globalThis[bindingName](JSON.stringify({ token, enabled }));
  });

  function showFallback(open) {
    if (rightPane) rightPane.toggleAttribute('data-ag-suite-standby-open', open);
    sidebar?.toggleAttribute('data-ag-suite-standby-nav-active', open);
    fallbackNav.setAttribute('aria-current', open ? 'page' : 'false');
    fallbackPane.hidden = !open;
  }

  fallbackNav.addEventListener('click', () => showFallback(true));

  function leaveFallback(event) {
    const clicked = event.target?.closest?.('button');
    if (!clicked || clicked === fallbackNav || clicked.id === 'ag-settings-nav-btn') return;
    stayOnSuitePage = false;
    showFallback(false);
  }

  function mount() {
    const foundSidebar = document.querySelector('[data-testid="settings-sidebar"]');
    if (foundSidebar !== sidebar) {
      sidebar?.removeEventListener('click', leaveFallback, true);
      showFallback(false);
      fallbackNav.remove();
      fallbackPane.remove();
      rightPane = null;
      stayOnSuitePage = false;
      sidebar = foundSidebar;
      sidebar?.addEventListener('click', leaveFallback, true);
    }
    if (!sidebar) return;
    const dialog = sidebar.closest('.settings-modal-container') || sidebar.closest('[role="dialog"]');
    if (!dialog) return;
    const activeNav = sidebar.querySelector('#ag-settings-nav-btn');
    const activeSections = dialog.querySelector('#ag-settings-pane .ag-s-sections');
    activeNav?.toggleAttribute('data-ag-suite-standby-suppressed', !activeSections);
    if (activeNav && activeSections) {
      const reopen = (stayOnSuitePage || !fallbackPane.hidden) && !dialog.hasAttribute('data-ag-codex-settings-open');
      showFallback(false);
      fallbackNav.remove();
      fallbackPane.remove();
      if (reopen) {
        stayOnSuitePage = false;
        activeNav.click();
        return;
      }
      if (activeSections.firstElementChild !== host) activeSections.prepend(host);
      return;
    }

    const splitRow = sidebar.closest('.relative.flex.w-full.h-full') || dialog.querySelector('.relative.flex.w-full.h-full');
    rightPane = splitRow?.children[1];
    if (!rightPane) return;
    if (fallbackNav.isConnected && fallbackPane.parentElement === rightPane) {
      if (!state.busy && !state.enabled) stayOnSuitePage = false;
      return;
    }
    const nativeItems = Array.from(sidebar?.querySelectorAll('[data-testid^="settings-nav-item-"]') || [])
      .filter((item) => !item.closest('[data-ag-enhancer]'));
    const first = nativeItems[0];
    if (!first) return;
    const wrapped = first.parentElement !== sidebar && !first.parentElement.matches('nav,[role="group"]');
    const group = wrapped ? first.parentElement.parentElement : first.parentElement;
    const last = nativeItems.filter((item) => (wrapped ? item.parentElement.parentElement : item.parentElement) === group).at(-1);
    const anchor = wrapped ? last.parentElement : last;
    const nativeRow = getComputedStyle(last);
    const nativeLabel = getComputedStyle(last.firstElementChild || last);
    const margin = getComputedStyle(anchor);
    fallbackNav.style.margin = margin.margin;
    fallbackNav.style.setProperty('--suite-nav-insets', `calc(${margin.marginLeft} + ${margin.marginRight})`);
    fallbackNav.style.padding = nativeRow.padding;
    fallbackNav.style.borderRadius = nativeRow.borderRadius;
    for (const property of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing']) {
      fallbackNav.style[property] = nativeLabel[property];
    }
    anchor.after(fallbackNav);
    rightPane.append(fallbackPane);
    fallbackContent.append(host);
    if (stayOnSuitePage) showFallback(true);
  }

  const observer = new MutationObserver(mount);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  globalThis[controlKey] = {
    update,
    dispose() {
      observer.disconnect();
      sidebar?.removeEventListener('click', leaveFallback, true);
      sidebar?.querySelector('#ag-settings-nav-btn')?.removeAttribute('data-ag-suite-standby-suppressed');
      showFallback(false);
      fallbackNav.remove();
      fallbackPane.remove();
      fallbackStyle.remove();
      host.remove();
      delete globalThis[controlKey];
    }
  };
  update(initialState);
}

module.exports = { installSuiteSettingsSwitch };
