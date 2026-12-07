const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn, spawnSync } = require('node:child_process');

const core = require('../meter-core');
const collector = require('../meter-collector');

const ROOT = path.resolve(__dirname, '..');
const CODEX_OVERLAY_SRC = fs.readFileSync(path.join(ROOT, 'ag-codex-overlay.js'), 'utf8');
const HANS_OVERLAY_SRC = fs.readFileSync(path.join(ROOT, 'antigravity-hans-overlay.js'), 'utf8');
const RENDERER_SRC = fs.readFileSync(path.join(ROOT, 'meter-renderer.js'), 'utf8');
const LIVE_HOST_SRC = fs.readFileSync(path.join(ROOT, 'live-host.js'), 'utf8');

function matchesSimple(el, sel) {
  if (!el || !el.tagName || el.nodeType !== 1) return false;
  const trimmed = String(sel || '').trim();
  if (!trimmed) return false;
  if (trimmed.includes(',')) return trimmed.split(',').some(p => matchesSimple(el, p));
  if (trimmed.includes(' ')) {
    const parts = trimmed.split(/\s+/);
    if (!matchesSimple(el, parts[parts.length - 1])) return false;
    let anc = el.parentElement;
    let i = parts.length - 2;
    while (anc && i >= 0) {
      if (matchesSimple(anc, parts[i])) i--;
      anc = anc.parentElement;
    }
    return i < 0;
  }
  if (trimmed === '*') return true;
  if (trimmed.startsWith('#')) return el.id === trimmed.slice(1).split(/[\s.\[:]/)[0];
  if (trimmed.startsWith('.')) return el.classList.contains(trimmed.slice(1).split(/[\s.\[:]/)[0]);
  const am = trimmed.match(/^([a-zA-Z0-9_-]+)?\[([^\]]+)\]$/);
  if (am) {
    if (am[1] && el.tagName.toLowerCase() !== am[1].toLowerCase()) return false;
    const inner = am[2];
    const eq = inner.indexOf('=');
    if (eq < 0) return el.getAttribute(inner.trim()) !== null;
    const op = inner[eq - 1] === '^' ? '^=' : inner[eq - 1] === '*' ? '*=' : '=';
    const k = (op === '=' ? inner.slice(0, eq) : inner.slice(0, eq - 1)).trim();
    const expected = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    const actual = el.getAttribute(k);
    if (actual === null) return false;
    if (op === '^=') return String(actual).startsWith(expected);
    if (op === '*=') return String(actual).includes(expected);
    return actual === expected;
  }
  return el.tagName.toLowerCase() === trimmed.toLowerCase();
}

function createFusionDomEnv(options = {}) {
  const storageMap = new Map(Object.entries(options.initialStorage || {}));
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = new Set();
  const fetchCalls = [];
  const shadowElements = new Map();
  const reactiveMutations = Boolean(options.reactiveMutations);
  const activeObservers = new Set();
  const innerHtmlWriteCounts = new Map();
  let mutationCallbackCount = 0;
  let infiniteLoopError = null;

  function isDescendantOrSelf(node, root) {
    let cur = node;
    let guard = 0;
    while (cur && guard++ < 40) {
      if (cur === root) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function emitMutation(record) {
    if (!reactiveMutations || activeObservers.size === 0) return;
    for (const obs of [...activeObservers]) {
      if (!obs.target) continue;
      if (record.type === 'childList' && !obs.opts?.childList) continue;
      if (record.type === 'attributes' && !obs.opts?.attributes) continue;
      const matchesTarget = obs.opts?.subtree
        ? isDescendantOrSelf(record.target, obs.target)
        : record.target === obs.target;
      if (!matchesTarget) continue;
      obs.queue.push(record);
      if (!obs.scheduled) {
        obs.scheduled = true;
        queueMicrotask(() => {
          obs.scheduled = false;
          if (!activeObservers.has(obs)) return;
          const batch = obs.queue.splice(0, obs.queue.length);
          if (batch.length === 0) return;
          mutationCallbackCount++;
          if (mutationCallbackCount > 150) {
            infiniteLoopError = new Error(`MutationObserver runaway detected (${mutationCallbackCount} callbacks)`);
            obs.disconnect();
            return;
          }
          obs.cb(batch, obs);
        });
      }
    }
  }

  function makeEl(tagName = 'div') {
    const attrs = new Map();
    const props = new Map();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tagName).toUpperCase(),
      children: [],
      childNodes: [],
      parentElement: null,
      isConnected: false,
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      scrollTop: 0,
      textContent: '',
      innerText: '',
      _innerHTML: '',
      style: {
        display: '',
        opacity: '',
        colorScheme: '',
        left: '',
        top: '',
        setProperty(k, v) { props.set(String(k), String(v)); },
        removeProperty(k) { props.delete(String(k)); },
        getPropertyValue(k) { return props.get(String(k)) || ''; }
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v || '')); },
      classList: {
        add(...cs) {
          const cur = (attrs.get('class') || '').split(/\s+/).filter(Boolean);
          for (const c of cs) if (c && !cur.includes(c)) cur.push(c);
          attrs.set('class', cur.join(' '));
        },
        remove(...cs) {
          const cur = (attrs.get('class') || '').split(/\s+/).filter(Boolean);
          attrs.set('class', cur.filter(c => !cs.includes(c)).join(' '));
        },
        contains(c) { return (attrs.get('class') || '').split(/\s+/).includes(c); }
      },
      get innerHTML() { return this._innerHTML; },
      set innerHTML(val) {
        const key = this.id || this.tagName;
        innerHtmlWriteCounts.set(key, (innerHtmlWriteCounts.get(key) || 0) + 1);
        this._innerHTML = String(val || '');
        this.children = [];
        this.childNodes = [];
        emitMutation({ type: 'childList', target: this, addedNodes: [], removedNodes: [] });
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const siblings = this.parentElement.children;
        const idx = siblings.indexOf(this);
        return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
      },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      setAttribute(k, v) { attrs.set(String(k), String(v)); },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) { attrs.delete(String(k)); },
      appendChild(child) {
        if (!child) return child;
        if (child.parentElement && child.parentElement !== this) {
          const prev = child.parentElement.children;
          const idx = prev.indexOf(child);
          if (idx >= 0) prev.splice(idx, 1);
        }
        if (!this.children.includes(child)) {
          this.children.push(child);
          this.childNodes.push(child);
        }
        child.parentElement = this;
        const markConn = (n, val) => {
          n.isConnected = val;
          for (const c of n.children || []) markConn(c, val);
        };
        markConn(child, this.isConnected);
        emitMutation({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
        return child;
      },
      insertBefore(newNode, refNode) {
        if (!refNode) return this.appendChild(newNode);
        if (newNode.parentElement) {
          const prev = newNode.parentElement.children;
          const oldIdx = prev.indexOf(newNode);
          if (oldIdx >= 0) prev.splice(oldIdx, 1);
        }
        const idx = this.children.indexOf(refNode);
        if (idx >= 0) {
          this.children.splice(idx, 0, newNode);
          this.childNodes.splice(idx, 0, newNode);
        } else {
          this.children.push(newNode);
          this.childNodes.push(newNode);
        }
        newNode.parentElement = this;
        const markConn = (n, val) => {
          n.isConnected = val;
          for (const c of n.children || []) markConn(c, val);
        };
        markConn(newNode, this.isConnected);
        emitMutation({ type: 'childList', target: this, addedNodes: [newNode], removedNodes: [] });
        return newNode;
      },
      remove() {
        const prevParent = this.parentElement;
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
          const idx2 = this.parentElement.childNodes.indexOf(this);
          if (idx2 >= 0) this.parentElement.childNodes.splice(idx2, 1);
          this.parentElement = null;
        }
        const markConn = (n) => {
          n.isConnected = false;
          for (const c of n.children || []) markConn(c);
        };
        markConn(this);
        if (prevParent) {
          emitMutation({ type: 'childList', target: prevParent, addedNodes: [], removedNodes: [this] });
        }
      },
      replaceChildren() { this.children = []; this.childNodes = []; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev?.type) || [];
        for (const fn of [...list]) fn(ev);
        return true;
      },
      click() {
        this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
      },
      focus() {},
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSimple(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchesSimple(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      getBoundingClientRect() { return { left: 20, top: 20, right: 220, bottom: 60, width: 200, height: 40 }; }
    };
    return el;
  }

  const htmlEl = makeEl('html');
  htmlEl.isConnected = true;
  htmlEl.lang = 'zh-TW';
  const headEl = makeEl('head');
  const bodyEl = makeEl('body');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  const shadowRoot = {
    getElementById(id) {
      if (!shadowElements.has(id)) {
        const el = makeEl('div');
        el.id = id;
        shadowElements.set(id, el);
      }
      return shadowElements.get(id);
    },
    querySelector(sel) {
      if (sel.startsWith('#')) return this.getElementById(sel.slice(1).split(/\s/)[0]);
      return null;
    },
    querySelectorAll() { return []; },
    set innerHTML(v) { this._html = v; }
  };

  const doc = {
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    hidden: false,
    fonts: [{ family: 'Inter', status: 'loaded' }, { family: 'JetBrains Mono', status: 'loaded' }],
    createElement(tag) {
      const el = makeEl(tag);
      if (String(tag).toLowerCase() === 'div') {
        el.attachShadow = () => shadowRoot;
      }
      return el;
    },
    getElementById(id) {
      const find = (n) => {
        if (!n) return null;
        if (n.id === id) return n;
        for (const c of n.children || []) {
          const r = find(c);
          if (r) return r;
        }
        return null;
      };
      return find(htmlEl);
    },
    querySelector(sel) { return htmlEl.querySelector(sel); },
    querySelectorAll(sel) { return htmlEl.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev?.type) || [])]) fn(ev);
    }
  };

  const localStorageObj = {
    getItem(k) { return storageMap.has(String(k)) ? storageMap.get(String(k)) : null; },
    setItem(k, v) { storageMap.set(String(k), String(v)); },
    removeItem(k) { storageMap.delete(String(k)); }
  };

  const CustomEventCtor = function CustomEvent(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  };

  const win = {
    document: doc,
    localStorage: localStorageObj,
    location: { protocol: 'https:', hostname: '127.0.0.1', pathname: '/workbench.html', search: '', href: 'https://127.0.0.1/workbench.html' },
    navigator: { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' },
    history: { state: {}, replaceState(_s, _t, u) { win.location.href = u; win.location.search = new URL(u).search; } },
    electronNative: {
      zoomInCount: 0,
      zoomOutCount: 0,
      resetZoomCount: 0,
      zoomIn() { this.zoomInCount++; },
      zoomOut() { this.zoomOutCount++; },
      resetZoom() { this.resetZoomCount++; },
      setTitleBarOverlay() {}
    },
    CustomEvent: CustomEventCtor,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev?.type) || [])]) fn(ev);
      return true;
    }
  };
  win.window = win;
  win.top = win;

  const sandbox = {
    window: win,
    document: doc,
    localStorage: localStorageObj,
    location: win.location,
    navigator: win.navigator,
    history: win.history,
    CustomEvent: CustomEventCtor,
    MutationObserver: function MutationObserver(cb) {
      const obs = {
        cb,
        target: null,
        opts: null,
        queue: [],
        scheduled: false,
        observe(target, opts = {}) {
          obs.target = target;
          obs.opts = opts;
          if (reactiveMutations) activeObservers.add(obs);
        },
        disconnect() {
          activeObservers.delete(obs);
          obs.queue = [];
        },
        takeRecords() {
          return obs.queue.splice(0, obs.queue.length);
        }
      };
      return obs;
    },
    KeyboardEvent: function KeyboardEvent(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    },
    AbortController,
    URL,
    Date,
    __AGContextMeterCore: core,
    setTimeout(fn, ms) {
      const t = setTimeout(() => { timers.delete(t); fn(); }, Math.min(Number(ms) || 0, 20));
      timers.add(t);
      return t;
    },
    clearTimeout(t) { timers.delete(t); clearTimeout(t); },
    setInterval() { return 1; },
    clearInterval() {},
    getComputedStyle() { return { getPropertyValue() { return ''; } }; },
    fetch(url, opts) {
      fetchCalls.push({ url, opts });
      return Promise.resolve({ ok: true, json: async () => ({ ok: true, fonts: { sans: ['Inter', 'PingFang TC'], mono: ['JetBrains Mono'] } }) });
    }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  win.fetch = sandbox.fetch;
  win.__AGContextMeterLive = { port: 41234, token: 'tok-test' };

  vm.createContext(sandbox);
  return {
    sandbox,
    win,
    doc,
    headEl,
    bodyEl,
    shadowRoot,
    shadowElements,
    localStorage: localStorageObj,
    storageMap,
    docListeners,
    winListeners,
    fetchCalls,
    cleanupTimers() {
      activeObservers.clear();
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
    getMutationStats() {
      return {
        callbackCount: mutationCallbackCount,
        innerHtmlWriteCounts: Object.fromEntries(innerHtmlWriteCounts.entries()),
        infiniteLoopError
      };
    }
  };
}

test('1. ag-codex-overlay pure quota helpers & pool filtering (all / gemini-only / claude-only)', () => {
  assert.equal(
    CODEX_OVERLAY_SRC.match(/globalThis\.__AGCodexOverlay\s*=\s*\{[\s\S]*?version\s*:\s*['"]([^'"]+)['"]/)?.[1],
    '1.1.0'
  );
  const env = createFusionDomEnv();
  try {
    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const h = env.sandbox.__AGCodexOverlay.helpers;

    const nowMs = Date.UTC(2026, 10, 26, 12, 0, 0);
    const rawResp = {
      response: {
        groups: [
          {
            displayName: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Hydrogen, Gemini 4 Carbon.',
            buckets: [
              { window: '5h', remaining: { case: 'remainingFraction', value: 0.91 }, resetTime: { seconds: Math.floor((nowMs + (4 * 60 + 39) * 60000) / 1000), nanos: 0 } },
              { window: 'weekly', remaining: { case: 'remainingFraction', value: 0.97 }, resetTime: { seconds: Math.floor((nowMs + 2 * 86400000) / 1000), nanos: 0 } }
            ]
          },
          {
            displayName: 'Claude and GPT Models',
            description: 'Models within this group: Claude Opus 5.5, GPT-OSS 120B.',
            buckets: [
              { window: '5h', remaining: { case: 'remainingFraction', value: 0.65 }, resetTime: { seconds: Math.floor((nowMs + 120 * 60000) / 1000), nanos: 0 } },
              { window: 'weekly', remaining: { case: 'remainingFraction', value: 0.80 }, resetTime: { seconds: Math.floor((nowMs + 4 * 86400000) / 1000), nanos: 0 } }
            ]
          }
        ]
      }
    };

    const groups = h.parseQuotaSummary(rawResp);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].shortLabel, 'Gemini');
    assert.equal(groups[0].fiveHour.pct, 91);
    assert.equal(groups[0].weekly.pct, 97);
    assert.equal(groups[1].shortLabel, 'Claude·GPT');

    assert.equal(h.formatQuotaModelShort('Gemini 4 Hydrogen (Medium)'), '4 Hydrogen');
    assert.deepEqual(Array.from(h.computeQuotaSegments(50)), [100, 100, 50, 0, 0]);
    assert.equal(h.matchActiveQuotaGroupIndex(groups, 'Gemini 4 Hydrogen (Medium)'), 0);
    assert.equal(h.matchActiveQuotaGroupIndex(groups, 'Claude Opus 5.5 (High)'), 1);

    assert.equal(h.formatQuotaCountdownLabel(groups[0].fiveHour, 'zh-TW', nowMs, false), '4:39 後重設');
    assert.equal(h.formatQuotaCountdownLabel(groups[0].fiveHour, 'zh-CN', nowMs, false), '4:39 后重置');
    assert.equal(h.formatQuotaCountdownLabel(groups[0].fiveHour, 'en', nowMs, false), 'resets 4:39');
    assert.equal(h.formatQuotaCountdownLabel({ remainingFraction: 1, resetMs: null }, 'zh-TW', nowMs, false), '額度全滿');

    // Pin Gemini-only while using Gemini -> shows Gemini + Active badge
    const pinGeminiActive = h.filterQuotaGroupsForDisplay(groups, 'Gemini 4 Hydrogen (Medium)', 'gemini-only');
    assert.equal(pinGeminiActive.displayGroups.length, 1);
    assert.equal(pinGeminiActive.displayGroups[0].shortLabel, 'Gemini');
    assert.equal(pinGeminiActive.isPinned, true);
    assert.equal(pinGeminiActive.isPinnedActive, true);

    // Pin Gemini-only while using Claude -> still shows Gemini, but isPinnedActive=false
    const pinGeminiInactive = h.filterQuotaGroupsForDisplay(groups, 'Claude Opus 5.5 (High)', 'gemini-only');
    assert.equal(pinGeminiInactive.displayGroups.length, 1);
    assert.equal(pinGeminiInactive.displayGroups[0].shortLabel, 'Gemini');
    assert.equal(pinGeminiInactive.isPinned, true);
    assert.equal(pinGeminiInactive.isPinnedActive, false);

    // Pin Claude-only
    const pinClaude = h.filterQuotaGroupsForDisplay(groups, 'Claude Opus 5.5 (High)', 'claude-only');
    assert.equal(pinClaude.displayGroups.length, 1);
    assert.equal(pinClaude.displayGroups[0].shortLabel, 'Claude·GPT');
    assert.equal(pinClaude.isPinnedActive, true);

    assert.equal(h.hasExpiredQuotaBucket(groups, nowMs), false);
    assert.equal(h.hasExpiredQuotaBucket(groups, nowMs + 10 * 86400000), true);
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.cleanupTimers();
  }
});

test('2. ag-codex-overlay DOM mount, cloudCodeService tap/untap, native settings, theme/fonts & dispose cleanup', async () => {
  const env = createFusionDomEnv();
  try {
    const nowMs = Date.now();
    const rawQuota = {
      response: {
        groups: [
          {
            displayName: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Hydrogen.',
            buckets: [
              { window: '5h', remaining: { case: 'remainingFraction', value: 0.91 }, resetTime: { seconds: Math.floor((nowMs + 4 * 3600000 + 39 * 60000) / 1000) } },
              { window: 'weekly', remaining: { case: 'remainingFraction', value: 0.97 }, resetTime: { seconds: Math.floor((nowMs + 2 * 86400000) / 1000) } }
            ]
          },
          {
            displayName: 'Claude and GPT Models',
            description: 'Models within this group: Claude Opus 5.5.',
            buckets: [
              { window: '5h', remaining: { case: 'remainingFraction', value: 0.72 }, resetTime: { seconds: Math.floor((nowMs + 2 * 3600000) / 1000) } }
            ]
          }
        ]
      }
    };

    const origRetrieve = async () => rawQuota;
    const svc = { retrieveUserQuotaSummary: origRetrieve };
    const sidebarWrap = env.doc.createElement('div');
    const settingsBtn = env.doc.createElement('button');
    settingsBtn.setAttribute('data-testid', 'settings-button');
    settingsBtn.__reactFiber$test = {
      return: {
        memoizedProps: { value: { core: { cloudCodeService: svc } } },
        return: null
      }
    };
    sidebarWrap.appendChild(settingsBtn);
    env.bodyEl.appendChild(sidebarWrap);

    const modelTrigger = env.doc.createElement('button');
    modelTrigger.setAttribute('data-testid', 'model-selector-trigger');
    modelTrigger.setAttribute('aria-label', 'Select model, current: Gemini 4 Hydrogen (Medium)');
    env.bodyEl.appendChild(modelTrigger);

    // Mount native Settings dialog structure
    const dlg = env.doc.createElement('div');
    dlg.setAttribute('role', 'dialog');
    const splitRow = env.doc.createElement('div');
    splitRow.className = 'relative flex w-full h-full';
    const settingsSidebar = env.doc.createElement('div');
    settingsSidebar.setAttribute('data-testid', 'settings-sidebar');
    const listRoot = env.doc.createElement('div');
    const navGroup = env.doc.createElement('div');
    const nativeNavBtn = env.doc.createElement('button');
    nativeNavBtn.setAttribute('data-testid', 'settings-nav-item-General');
    navGroup.appendChild(nativeNavBtn);
    listRoot.appendChild(env.doc.createElement('div'));
    listRoot.appendChild(navGroup);
    settingsSidebar.appendChild(listRoot);
    const rightPane = env.doc.createElement('div');
    splitRow.appendChild(settingsSidebar);
    splitRow.appendChild(rightPane);
    dlg.appendChild(splitRow);
    env.bodyEl.appendChild(dlg);

    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const api = env.sandbox.__AGCodexOverlay;
    assert.ok(api && api.isAlive(), 'ag-codex-overlay should mount and report alive');

    await api.refreshQuota(true);
    const quotaEl = env.doc.getElementById('ag-quota');
    assert.ok(quotaEl, '#ag-quota should be mounted above settings-button');
    assert.equal(quotaEl.getAttribute('data-ag-enhancer'), 'codex');
    assert.equal(quotaEl.nextElementSibling, settingsBtn);
    assert.equal(quotaEl.getAttribute('data-style'), 'bar');
    assert.equal(quotaEl.getAttribute('data-ostyle'), 'hidden');
    assert.ok(quotaEl.innerHTML.includes('Gemini'));
    assert.ok(quotaEl.innerHTML.includes('目前'));
    assert.ok(quotaEl.innerHTML.includes('4 Hydrogen'));
    assert.ok(quotaEl.innerHTML.includes('ag-quota-cbar-main'));
    assert.ok(!quotaEl.innerHTML.includes('Claude·GPT'), 'hidden otherStyle should hide Claude·GPT');

    // Passive tap should wrap cloudCodeService.retrieveUserQuotaSummary
    assert.notEqual(svc.retrieveUserQuotaSummary, origRetrieve, 'cloudCodeService should be tapped');

    // Native settings tab mounted
    const navBtn = env.doc.getElementById('ag-settings-nav-btn');
    const pane = env.doc.getElementById('ag-settings-pane');
    assert.ok(navBtn && pane, 'Native settings nav button and pane should mount');
    assert.equal(env.doc.getElementById('ag-settings-nav-wrap').getAttribute('data-ag-enhancer'), 'codex');
    assert.match(pane.innerHTML, /開啟 Antigravity Suite 功能設定/);
    assert.match(pane.innerHTML, /ag-s-sw-quota-sidebar/);
    assert.match(pane.innerHTML, /啟用側邊欄模型額度顯示/);
    assert.doesNotMatch(pane.innerHTML, /data-pool-filter|data-font-mode|ag-s-sw-codex-theme/);

    // Toggle Codex theme & fonts
    api.updateConfig({ codexTheme: true, fonts: { mode: 'split', ui: 'Inter', chat: 'PingFang TC', code: 'JetBrains Mono' } });
    assert.ok(env.doc.getElementById('ag-codex-theme-style'), 'Codex theme style should be injected when enabled');
    assert.equal(env.doc.documentElement.getAttribute('data-ag-preset'), 'codex-pure-white');
    const fontStyle = env.doc.getElementById('ag-user-fonts');
    assert.ok(fontStyle && fontStyle.textContent.includes('JetBrains Mono'), 'Split custom font CSS should include JetBrains Mono');

    // Zoom shortcut guard
    let prevented = false;
    env.win.dispatchEvent({
      type: 'keydown',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      key: '=',
      code: 'Equal',
      preventDefault() { prevented = true; },
      stopPropagation() {}
    });
    assert.equal(prevented, true);
    assert.equal(env.win.electronNative.zoomInCount, 1);

    // Dispose cleans up everything cleanly including cloudCodeService untap
    api.dispose();
    assert.equal(api.isAlive(), false);
    assert.equal(svc.retrieveUserQuotaSummary, origRetrieve, 'dispose() must restore original retrieveUserQuotaSummary');
    assert.equal(env.doc.getElementById('ag-quota'), null);
    assert.equal(env.doc.getElementById('ag-codex-theme-style'), null);
    assert.equal(env.doc.getElementById('ag-user-fonts'), null);
    assert.equal(env.doc.getElementById('ag-settings-pane'), null);
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.cleanupTimers();
  }
});

test('3. Backend scanUserInstalledFonts, codexUi sanitization/persistence, and live-host /list-fonts route', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-codex-fusion-'));
  try {
    const clean = collector.sanitizeCodexUiConfig({
      quotaSidebar: false,
      quotaStyle: 'RINGS',
      quotaOtherStyle: 'invalid-val',
      quotaPoolFilter: 'gemini-only',
      codexTheme: true,
      fonts: { mode: 'split', ui: 'Inter";body{', chat: 'Noto Sans TC', code: 'Fira Code' }
    });
    assert.deepEqual(clean, {
      quotaSidebar: false,
      quotaStyle: 'rings',
      quotaOtherStyle: 'hidden',
      quotaPoolFilter: 'gemini-only',
      codexTheme: true,
      deadlockHealer: true,
      zoomShortcuts: true,
      activityViewToggle: true,
      activityPreviewExpanded: false,
      fonts: { mode: 'split', global: '', ui: 'Interbody', chat: 'Noto Sans TC', code: 'Fira Code' }
    });

    const saved = collector.savePluginSettings({
      uiPreferences: { codexUi: { quotaStyle: 'segments', codexTheme: true, fonts: { ui: 'Inter' } } }
    }, { targetDir: tmpDir });
    assert.equal(saved.ok, true);
    assert.equal(saved.uiPreferences.codexUi.quotaStyle, 'segments');
    assert.equal(saved.uiPreferences.codexUi.codexTheme, true);
    assert.equal(saved.uiPreferences.codexUi.fonts.ui, 'Inter');

    const merged = collector.savePluginSettings({
      uiPreferences: { codexUi: { quotaPoolFilter: 'gemini-only', fonts: { code: 'JetBrains Mono' } } }
    }, { targetDir: tmpDir });
    assert.equal(merged.uiPreferences.codexUi.quotaStyle, 'segments');
    assert.equal(merged.uiPreferences.codexUi.fonts.ui, 'Inter');
    assert.equal(merged.uiPreferences.codexUi.fonts.code, 'JetBrains Mono');

    const cleared = collector.savePluginSettings({ uiPreferences: { codexUi: null } }, { targetDir: tmpDir });
    assert.equal(cleared.uiPreferences.codexUi, undefined);

    const emptyScan = collector.scanUserInstalledFonts({ dirs: [tmpDir], force: true });
    assert.deepEqual(emptyScan, { sans: [], mono: [] });
    assert.ok(LIVE_HOST_SRC.includes("'/list-fonts'"), 'live-host.js should expose /list-fonts route');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. Electron native context menu interceptor localization & zh-TW/en toggle in antigravity-hans-overlay.js', () => {
  const env = createFusionDomEnv();
  env.sandbox.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9 };
  env.sandbox.NodeFilter = { SHOW_TEXT: 4, SHOW_ELEMENT: 1 };
  env.doc.createTreeWalker = () => ({ nextNode: () => null });
  env.localStorage.setItem('antigravityHansLang', 'zh-TW');
  const shownTemplates = [];
  env.win.electronNative = {
    showContextMenu(template) {
      shownTemplates.push(template);
      return Promise.resolve(null);
    }
  };
  const listeners = new Map();
  env.doc.documentElement.addEventListener = (type, fn) => { listeners.set(type, fn); };
  env.doc.documentElement.removeEventListener = (type) => { listeners.delete(type); };
  try {
    vm.runInContext(HANS_OVERLAY_SRC, env.sandbox);
    const handler = listeners.get('contextmenu');
    assert.equal(typeof handler, 'function', 'contextmenu interceptor should be mounted');
    const targetEl = {
      nodeType: 1,
      closest: () => null,
      parentElement: null,
      __reactFiber$test: {
        type: 'div',
        memoizedProps: { onContextMenu() {} },
        stateNode: { contains: () => true },
        return: {
          type: function DkMenu() {},
          memoizedProps: {
            items: [
              { id: 'pin', label: 'Pin', accelerator: '', onClick() {} },
              { id: 'copy-path', label: 'Copy Path', accelerator: '⌘C', onClick() {} },
              { id: 'project-myproj', label: 'My Workspace', accelerator: '', onClick() {} }
            ]
          },
          return: null
        }
      }
    };
    let prevented = false;
    handler({ target: targetEl, defaultPrevented: false, preventDefault() { prevented = true; }, stopPropagation() {} });
    assert.equal(prevented, true);
    assert.equal(shownTemplates.length, 1);
    assert.equal(shownTemplates[0][0].label, '釘選');
    assert.equal(shownTemplates[0][1].label, '複製路徑');
    assert.equal(shownTemplates[0][2].label, 'My Workspace', 'Dynamic project-* entry must not be translated');

    env.win.__antigravityZhSetLang('en');
    let preventedEn = false;
    handler({ target: targetEl, defaultPrevented: false, preventDefault() { preventedEn = true; }, stopPropagation() {} });
    assert.equal(preventedEn, false, 'Switching to en should bypass native menu interception');
  } finally {
    env.win.__antigravityZhPatchCleanup?.();
    env.cleanupTimers();
  }
});

test('5. Two-way sync between Suite Settings (#panel-settings) and ag-codex-overlay', () => {
  const env = createFusionDomEnv();
  try {
    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    vm.runInContext(RENDERER_SRC, env.sandbox);

    const meterApi = env.sandbox.__AGContextMeter;
    const codexApi = env.sandbox.__AGCodexOverlay;
    assert.ok(meterApi && codexApi, 'Both __AGContextMeter and __AGCodexOverlay should be active');

    // Change from Suite Settings -> ag-codex-overlay updates immediately
    const selPool = env.shadowRoot.getElementById('set-codex-pool-filter');
    const selStyle = env.shadowRoot.getElementById('set-codex-quota-style');
    const chkTheme = env.shadowRoot.getElementById('set-codex-theme');
    assert.ok(selPool && selStyle && chkTheme);

    selPool.value = 'gemini-only';
    selPool.dispatchEvent({ type: 'change', target: selPool });
    assert.equal(codexApi.getConfig().quotaPoolFilter, 'gemini-only');

    selStyle.value = 'rings';
    selStyle.dispatchEvent({ type: 'change', target: selStyle });
    assert.equal(codexApi.getConfig().quotaStyle, 'rings');

    // Change from ag-codex-overlay (native settings) -> Suite Settings syncs via ag-codex-config-changed
    codexApi.updateConfig({ codexTheme: true, quotaPoolFilter: 'all', quotaStyle: 'segments' });
    assert.equal(chkTheme.checked, true);
    assert.equal(selPool.value, 'all');
    assert.equal(selStyle.value, 'segments');

    // The visibility switch lives in Agy Settings while styling stays in this panel.
    const advancedHtml = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/suite-settings.html'), 'utf8');
    assert.doesNotMatch(advancedHtml, /id="set-feat-sidebar-quota"/);
    const zoomSwitch = env.shadowRoot.getElementById('set-suite-zoom-shortcuts');
    zoomSwitch.checked = false;
    zoomSwitch.dispatchEvent({ type: 'change', target: zoomSwitch });
    assert.equal(codexApi.getConfig().zoomShortcuts, false);
    const fontMode = env.shadowRoot.getElementById('set-suite-font-mode');
    fontMode.value = 'split';
    fontMode.dispatchEvent({ type: 'change', target: fontMode });
    assert.equal(codexApi.getConfig().fonts.mode, 'split');
    assert.doesNotMatch(advancedHtml, /id="set-feat-quota"/);

    codexApi.dispose();
    meterApi.dispose?.();
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.sandbox.__AGContextMeter?.dispose?.();
    env.cleanupTimers();
  }
});

test('6. Phase 1: Antigravity 2.38.0 sidebar quota hoisting, Orchestrator pool mapping & weekly exhausted dimming', () => {
  const env = createFusionDomEnv();
  try {
    // 模擬 Antigravity 2.37.0+ / 2.38.0：settings-button 位於水平 flex 列中，外層為垂直側邊欄容器
    const sidebarCol = env.doc.createElement('div');
    sidebarCol.className = 'flex flex-col';
    const settingsRow = env.doc.createElement('div');
    settingsRow.className = 'flex items-center gap-1';
    const settingsBtn = env.doc.createElement('button');
    settingsBtn.setAttribute('data-testid', 'settings-button');
    settingsRow.appendChild(settingsBtn);
    sidebarCol.appendChild(settingsRow);
    env.bodyEl.appendChild(sidebarCol);

    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const h = env.sandbox.__AGCodexOverlay.helpers;

    const target = h.resolveQuotaMountTarget(settingsBtn);
    assert.equal(target.parent, sidebarCol, '2.38.0 水平設定列應自動往上 hoist 至垂直容器');
    assert.equal(target.anchor, settingsRow, '應掛載於水平設定列之前');

    // Orchestrator 短名與模型池映射（不得漏計或誤歸其他模型池）
    assert.equal(h.formatQuotaModelShort('Orchestrator (Argon)'), 'Orch·Argon');
    assert.equal(h.formatQuotaModelShort('Orchestrator (Neon)'), 'Orch·Neon');
    assert.equal(core.getModelPoolKey('Orchestrator'), 'gemini-4-argon');
    assert.equal(core.getSharedQuotaGroupKey('Orchestrator'), 'shared_gemini_argon');
    assert.equal(core.getModelPoolKey('Gemini 4 Future'), 'gemini-4-neon');

    // 週限額歸零 & disabled bucket 保留置灰顯示與「週限額已用盡」倒數文案
    const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
    const groups = h.parseQuotaSummary({
      response: {
        groups: [
          {
            displayName: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Neon, Orchestrator (Argon).',
            buckets: [
              {
                window: '5h',
                disabled: true,
                description: 'Paused while weekly limit is reached',
                remaining: { case: 'remainingFraction', value: 0.4 },
                resetTime: { seconds: Math.floor((nowMs + 3 * 3600000) / 1000), nanos: 0 }
              },
              {
                window: 'weekly',
                remaining: { case: 'remainingFraction', value: 0 },
                resetTime: { seconds: Math.floor((nowMs + 2 * 86400000) / 1000), nanos: 0 }
              }
            ]
          },
          {
            displayName: 'Claude and GPT Models',
            description: 'Models within this group: Claude Opus 5.5, GPT-OSS 120B.',
            buckets: [
              { window: '5h', remaining: { case: 'remainingFraction', value: 0.9 }, resetTime: { seconds: Math.floor((nowMs + 3600000) / 1000), nanos: 0 } }
            ]
          }
        ]
      }
    });
    assert.equal(groups.length, 2);
    assert.equal(groups[0].fiveHour.disabled, true, 'disabled 5h bucket 應保留而非丟棄');
    assert.equal(h.bucketLevel(groups[0].fiveHour), 'disabled');
    assert.equal(h.isWeeklyExhaustedBucket(groups[0].weekly), true);
    assert.equal(h.bucketLevel(groups[0].weekly), 'disabled', '週限額歸零時進度條應置灰');
    const weeklyLabel = h.formatQuotaCountdownLabel(groups[0].weekly, 'zh-TW', nowMs, false);
    assert.ok(weeklyLabel.includes('週限額已用盡'), `應顯示週限額已用盡，實際: ${weeklyLabel}`);
    assert.ok(weeklyLabel.includes('重設'), `應附帶重置倒數，實際: ${weeklyLabel}`);
    assert.equal(h.matchActiveQuotaGroupIndex(groups, 'Orchestrator (Argon)'), 0);
    assert.equal(h.matchActiveQuotaGroupIndex(groups, 'Claude Sonnet 5.5'), 1);

    env.sandbox.__AGCodexOverlay.dispose();
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.cleanupTimers();
  }
});

test('7. Phase 2: Sidebar Activity View toggle (Opt+Cmd+U), pending grouping, unpaired project, fold preview, rename & drag reorder', () => {
  const env = createFusionDomEnv();
  try {
    const headerBar = env.doc.createElement('div');
    const searchBtn = env.doc.createElement('button');
    searchBtn.setAttribute('data-testid', 'sidebar-search-button');
    headerBar.appendChild(searchBtn);

    const listWrap = env.doc.createElement('div');
    const listSidebar = env.doc.createElement('div');
    listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
    listWrap.appendChild(listSidebar);
    env.bodyEl.appendChild(headerBar);
    env.bodyEl.appendChild(listWrap);

    const nowMs = Date.UTC(2026, 11, 6, 14, 0, 0);
    const convProjectMap = new Map([
      ['conv-wait', { projectId: 'proj-a', projectName: 'AlphaApp' }]
    ]);
    env.win.__AGEnhancer = {
      getSidebarCatalog: () => ({
        projects: [{ id: 'proj-a', name: 'AlphaApp' }],
        convProjectMap,
        conversations: [
          { id: 'conv-wait', title: '核准部署腳本', projectId: 'proj-a', hasWaiting: true, timeKey: nowMs - 1000, preview: '等待核准執行 deploy.sh' },
          { id: 'conv-unpaired', title: '臨時筆記', projectId: 'outside-of-project', domUnread: true, timeKey: nowMs - 2000, preview: '未讀摘要預覽' },
          { id: 'conv-today', title: '今日功能開發', projectId: 'proj-a', projectName: 'AlphaApp', timeKey: nowMs - 3600000 },
          { id: 'conv-yest', title: '昨日除錯紀錄', projectId: 'proj-a', projectName: 'AlphaApp', timeKey: nowMs - 26 * 3600000 },
          { id: 'conv-old', title: '上週重構', projectId: 'proj-a', projectName: 'AlphaApp', timeKey: nowMs - 5 * 86400000 }
        ],
        dockState: { unreadIds: ['conv-unpaired'] }
      })
    };

    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const api = env.sandbox.__AGCodexOverlay;
    const h = api.helpers;

    // 快捷鍵判定（Mac ⌥⌘U 含 dead key '¨' 與非 Mac Ctrl+Alt+U）
    assert.equal(h.isToggleActivityShortcut({ metaKey: true, altKey: true, ctrlKey: false, shiftKey: false, code: 'KeyU', key: '¨' }, 'MacIntel'), true);
    assert.equal(h.isToggleActivityShortcut({ metaKey: false, altKey: true, ctrlKey: true, shiftKey: false, code: 'KeyU', key: 'u' }, 'Win32'), true);

    // 專案配對與未配對專案標記
    assert.equal(h.resolveActivityProjectLabel({ id: 'conv-wait', projectId: 'proj-a' }, convProjectMap, {}, 'zh-TW'), 'AlphaApp');
    assert.equal(h.resolveActivityProjectLabel({ id: 'conv-unpaired', projectId: 'outside-of-project' }, convProjectMap, {}, 'zh-TW'), '未配對專案');

    // 工具列按鈕掛載且附帶 data-ag-enhancer="codex"（與 antigravity-hans-overlay 和平共存）
    const toggleBtn = env.doc.getElementById('ag-activity-toggle-btn');
    assert.ok(toggleBtn, '應於搜尋鈕左側掛載動態檢視切換按鈕');
    assert.equal(toggleBtn.getAttribute('data-ag-enhancer'), 'codex');

    // 預設摺疊預覽，切換開啟後掛載 #ag-activity-view
    assert.equal(api.getActivityViewState().showPreviews, false, '預覽預設應為摺疊狀態');
    api.setActivityViewOpen(true);
    assert.equal(env.doc.documentElement.getAttribute('data-ag-activity-open'), 'true');
    const panel = env.doc.getElementById('ag-activity-view');
    assert.ok(panel, '開啟動態檢視後應掛載 #ag-activity-view');
    assert.equal(panel.getAttribute('data-ag-enhancer'), 'codex');
    assert.ok(panel.innerHTML.includes('待處理'), '應顯示置頂待處理區塊');
    assert.ok(panel.innerHTML.includes('未配對專案'), '未配對專案應統一顯示「未配對專案」');
    assert.ok(panel.innerHTML.includes('顯示預覽'), '摺疊狀態下按鈕應顯示「顯示預覽」');
    assert.ok(panel.innerHTML.includes('連按兩下標題可重新命名；拖曳卡片可調整順序。'));
    assert.equal(panel.innerHTML.includes('等待核准執行 deploy.sh'), false, '預覽摺疊時不應顯示回覆預覽文字');

    // 分組驗證（今天 / 昨天 / 更早 + 篩選晶片）
    const groupedAll = h.groupActivityItems(
      [
        { id: 'w1', hasWaiting: true, recencyMs: nowMs - 1000 },
        { id: 'e1', hasError: true, recencyMs: nowMs - 2000 },
        { id: 't1', recencyMs: nowMs - 3600000 },
        { id: 'y1', recencyMs: nowMs - 26 * 3600000 },
        { id: 'o1', recencyMs: nowMs - 5 * 86400000 }
      ],
      { filter: 'all', nowMs }
    );
    assert.equal(groupedAll.pending.length, 2);
    assert.equal(groupedAll.today.length, 1);
    assert.equal(groupedAll.yesterday.length, 1);
    assert.equal(groupedAll.earlier.length, 1);

    // 重新命名與拖曳排序
    api.commitActivityRename('conv-wait', '正式版部署腳本');
    assert.ok(env.doc.getElementById('ag-activity-view').innerHTML.includes('正式版部署腳本'));
    api.reorderActivityCards('conv-unpaired', 'conv-wait');
    assert.equal(api.getActivityViewState().order[0], 'conv-unpaired');

    // 關閉切換按鈕開關時隱藏第一格按鈕
    api.updateConfig({ activityViewToggle: false }, { persist: false, broadcast: false });
    assert.equal(env.doc.getElementById('ag-activity-toggle-btn'), null);

    api.dispose();
    assert.equal(env.doc.getElementById('ag-activity-view'), null);
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.cleanupTimers();
  }
});

test('8. Phase 3: Usage & Analytics TTFT/TPS, 7x24 heatmap, SSH read-only sync boundary & zh-TW terminology audit', async () => {
  const nowMs = Date.UTC(2026, 11, 6, 10, 30, 0);
  const sampleCalls = [
    {
      callId: 'c1',
      timestamp: nowMs - 3600 * 1000,
      model: 'Gemini 4 Neon (High)',
      project: 'AlphaApp',
      effort: 'High',
      isSubagent: false,
      inputTokens: 10000,
      cacheReadTokens: 8000,
      outputTokens: 600,
      ttftSec: 1.8,
      streamingSec: 6.0,
      status: 'ok',
      promptPreview: '重構登入驗證流程',
      sourceHost: 'local'
    },
    {
      callId: 'c2',
      timestamp: nowMs - 2 * 3600 * 1000,
      model: 'Claude Opus 5.5 (Extra High)',
      project: 'BetaCore',
      effort: 'Extra High',
      isSubagent: true,
      inputTokens: 5000,
      cacheReadTokens: 2000,
      outputTokens: 200,
      ttftSec: 8.5,
      streamingSec: 20.0,
      status: 'ok',
      promptPreview: '慢速深度分析',
      sourceHost: 'dev-box'
    },
    {
      callId: 'c3',
      timestamp: nowMs - 3 * 3600 * 1000,
      model: 'Gemini 4 Argon',
      project: 'AlphaApp',
      effort: 'Low',
      isSubagent: false,
      inputTokens: 3000,
      cacheReadTokens: 0,
      outputTokens: 50,
      ttftSec: 0.9,
      streamingSec: 0.01, // TPS 尖峰防護：50/0.01 = 5000 > 1500 應被濾除
      status: 'error',
      errorMessage: '503 overloaded',
      promptPreview: '異常失敗測試',
      sourceHost: 'local'
    }
  ];

  const repAll = core.computeUsageAnalytics(sampleCalls, { range: '24h', nowMs });
  assert.equal(repAll.summary.totalCalls, 3);
  assert.equal(repAll.summary.slowCount, 1);
  assert.equal(repAll.summary.errorCount, 1);
  assert.equal(repAll.summary.subagentCount, 1);
  assert.equal(repAll.hourlyMatrix7x24.length, 7);
  assert.equal(repAll.hourlyMatrix7x24[0].length, 24);
  assert.ok(repAll.summary.medianTtftSec > 0);
  assert.ok(repAll.summary.medianTps > 0 && repAll.summary.medianTps <= core.MAX_STREAMING_TPS_GUARD);

  // 只看主對話 + 異常請求過濾 + 關鍵字搜尋
  const repMainOnly = core.computeUsageAnalytics(sampleCalls, { range: '24h', agentScope: 'main', nowMs });
  assert.equal(repMainOnly.summary.totalCalls, 2);
  const repErrors = core.computeUsageAnalytics(sampleCalls, { range: '24h', issueFilter: 'error', keyword: 'overloaded', nowMs });
  assert.equal(repErrors.summary.totalCalls, 1);
  assert.equal(repErrors.requests[0].callId, 'c3');

  // SSH 主機驗證與唯讀 SQLite 指令邊界
  assert.equal(collector.validateSshHost('-oProxyCommand=evil').ok, false, '必須阻擋連字號參數注入');
  assert.equal(collector.validateSshHost('user@host;rm -rf /').ok, false, '必須阻擋 shell metacharacters');
  assert.equal(collector.validateSshHost('nanamao@dev-server.local').ok, true);

  const pyScript = collector.buildReadOnlySshAnalyticsScript(182);
  assert.ok(pyScript.includes('?mode=ro&immutable=1'), '遠端讀取腳本必須以 SQLite mode=ro&immutable=1 唯讀開啟');
  assert.ok(pyScript.includes('PRAGMA query_only = ON'), '必須啟用 PRAGMA query_only = ON');
  assert.ok(pyScript.includes('ORDER BY created_at DESC'), '查詢 generations 含 created_at 時應依 created_at DESC 排序');
  assert.ok(pyScript.includes('LIMIT 400'), '應限制單庫查詢筆數上限為 400');
  assert.equal(/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i.test(pyScript), false, '唯讀腳本不得包含任何 SQL 寫入語句');

  // 遠端 SSH 同步分叉去重與 182 天保留期驗證
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ssh-analytics-'));
  try {
    const expiredTs = nowMs - 200 * 86400000;
    const syncRes = await collector.syncRemoteSshAnalytics(['user@gpu-box'], {
      agDir: tmpDir,
      nowMs,
      execSsh: () => ({
        status: 0,
        stdout: JSON.stringify({
          ok: true,
          calls: [
            { callId: 'dup-1', model: 'Gemini 4 Neon', inputTokens: 100, outputTokens: 50, created_at: nowMs - 1000 },
            { callId: 'dup-1', model: 'Gemini 4 Neon', inputTokens: 100, outputTokens: 50, created_at: nowMs - 1000 },
            { callId: 'too-old', model: 'Gemini 4 Neon', inputTokens: 100, outputTokens: 50, created_at: expiredTs }
          ]
        })
      })
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.totalRemoteCalls, 1, '重複分叉紀錄應去重，且超過 182 天的舊紀錄應被裁切');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 台灣繁體中文定案用語與禁用詞驗證
  const { convertZhCNToZhTW } = require('../src/i18n/zh-tw-converter');
  const checks = [
    ['活动视图', '動態檢視'],
    ['项目视图', '專案檢視'],
    ['切换活动视图', '切換動態檢視'],
    ['收起预览', '摺疊預覽'],
    ['展开预览', '顯示預覽'],
    ['未归属项目', '未配對專案'],
    ['只读拉取历史记录', '唯讀同步過往紀錄'],
    ['分时热力图 (7×24)', '分時段熱力圖 (7×24)'],
    ['流式速度', '串流速度'],
    ['首字耗时 (TTFT)', '首字耗時 (TTFT)'],
    ['周限额已耗尽', '週限額已用盡'],
    ['语言服务回退', '語言服務備援']
  ];
  for (const [src, expected] of checks) {
    const out = convertZhCNToZhTW(src);
    assert.equal(out, expected, `繁中轉換不符定案用語: ${src} -> ${out} (期望 ${expected})`);
    assert.equal(/[会视归历只]|收合|流式/.test(out), false, `不應出現非定案或簡體詞彙: ${out}`);
  }
});

test('9. P0 Regression: MutationObserver triggered by innerHTML/DOM writes must not cause infinite loop in ag-codex-overlay', async () => {
  const env = createFusionDomEnv({ reactiveMutations: true });
  try {
    const headerBar = env.doc.createElement('div');
    const searchBtn = env.doc.createElement('button');
    searchBtn.setAttribute('data-testid', 'sidebar-search-button');
    headerBar.appendChild(searchBtn);

    const listWrap = env.doc.createElement('div');
    const listSidebar = env.doc.createElement('div');
    listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
    listWrap.appendChild(listSidebar);

    const settingsBar = env.doc.createElement('div');
    const settingsBtn = env.doc.createElement('button');
    settingsBtn.setAttribute('data-testid', 'settings-button');
    settingsBar.appendChild(settingsBtn);

    env.bodyEl.appendChild(headerBar);
    env.bodyEl.appendChild(listWrap);
    env.bodyEl.appendChild(settingsBar);

    let hasWaitingItem = false;
    const nowMs = Date.UTC(2026, 11, 6, 15, 0, 0);
    env.win.__AGEnhancer = {
      getSidebarCatalog: () => ({
        projects: [{ id: 'proj-a', name: 'AlphaApp' }],
        convProjectMap: new Map([['conv-1', { projectId: 'proj-a', projectName: 'AlphaApp' }]]),
        conversations: [
          { id: 'conv-1', title: '穩定性測試對話', projectId: 'proj-a', hasWaiting: hasWaitingItem, timeKey: nowMs - 1000 }
        ],
        dockState: { unreadIds: [] }
      })
    };

    const waitTick = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const api = env.sandbox.__AGCodexOverlay;
    await waitTick(60);

    const toggleBtn = env.doc.getElementById('ag-activity-toggle-btn');
    assert.ok(toggleBtn, '啟動後應成功掛載動態檢視切換按鈕');
    const afterBoot = env.getMutationStats();
    assert.equal(afterBoot.infiniteLoopError, null, '啟動與掛載階段絕不可觸發 MutationObserver 無限迴圈');
    assert.equal(afterBoot.innerHtmlWriteCounts['ag-activity-toggle-btn'], 1, '狀態未變時 #ag-activity-toggle-btn 的 innerHTML 只應寫入 1 次');

    // 模擬外部 DOM 連續變動，確認防抖與狀態比對不會重複覆寫 btn.innerHTML
    for (let i = 0; i < 5; i++) {
      const ext = env.doc.createElement('div');
      ext.id = `ext-node-${i}`;
      env.bodyEl.appendChild(ext);
    }
    await waitTick(80);
    const afterExternal = env.getMutationStats();
    assert.equal(afterExternal.infiniteLoopError, null, '外部 DOM 變動後絕不可形成重入死迴圈');
    assert.equal(afterExternal.innerHtmlWriteCounts['ag-activity-toggle-btn'], 1, '注意狀態未變時，外部 DOM 變動不可重寫 #ag-activity-toggle-btn 的 innerHTML');

    // 開啟動態檢視並再次觸發外部變動，驗證 #ag-activity-view 亦不會重複重寫
    api.setActivityViewOpen(true);
    await waitTick(60);
    const afterOpen = env.getMutationStats();
    assert.equal(afterOpen.infiniteLoopError, null);
    const panelWritesBefore = afterOpen.innerHtmlWriteCounts['ag-activity-view'] || 0;
    assert.equal(panelWritesBefore, 1, '開啟動態檢視時 #ag-activity-view 應僅渲染 1 次');

    const ext2 = env.doc.createElement('div');
    ext2.id = 'ext-node-after-open';
    env.bodyEl.appendChild(ext2);
    await waitTick(80);
    const afterOpenExt = env.getMutationStats();
    assert.equal(afterOpenExt.infiniteLoopError, null);
    assert.equal(afterOpenExt.innerHtmlWriteCounts['ag-activity-view'], panelWritesBefore, '資料未變時外部 DOM 變動不可重複覆寫 #ag-activity-view');

    // 當狀態實際變化（出現等待核准項目）並伴隨外部 DOM 變動時，才應更新一次紅點並恢復穩定
    hasWaitingItem = true;
    const ext3 = env.doc.createElement('div');
    ext3.id = 'ext-node-attn-change';
    env.bodyEl.appendChild(ext3);
    await waitTick(80);
    const afterAttn = env.getMutationStats();
    assert.equal(afterAttn.infiniteLoopError, null);
    assert.equal(afterAttn.innerHtmlWriteCounts['ag-activity-toggle-btn'], 2, '僅在 hasAttn 狀態實際改變時才允許更新 btn.innerHTML');
    assert.ok(toggleBtn.innerHTML.includes('ag-av-toggle-dot'), '狀態改變後應渲染待處理紅點');

    // 若外部 React 卸載按鈕，防抖檢查應自動重新掛載且不形成迴圈
    toggleBtn.remove();
    await waitTick(80);
    const afterRemount = env.getMutationStats();
    assert.equal(afterRemount.infiniteLoopError, null);
    assert.ok(env.doc.getElementById('ag-activity-toggle-btn'), '被外部移除後應自動透過防抖重新掛載按鈕');

    api.dispose();
  } finally {
    env.sandbox.__AGCodexOverlay?.dispose?.();
    env.cleanupTimers();
  }
});

test('10. P1/P2 Regression: Async SSH sync non-blocking, timeout/maxBuffer guard, SQLite ORDER BY created_at DESC, and host removal cache cleanup', async () => {
  const nowMs = Date.UTC(2026, 11, 6, 16, 0, 0);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ssh-async-'));
  try {
    // 1. 驗證 syncRemoteSshAnalytics 為非同步 Promise 且不阻塞事件迴圈
    let timerTickedWhileSyncing = false;
    const syncPromise = collector.syncRemoteSshAnalytics(['user@gpu-a', 'user@gpu-b'], {
      agDir: tmpDir,
      nowMs,
      spawnFn: (_cmd, args) => {
        const host = args[args.length - 3];
        const isHostA = host === 'user@gpu-a';
        const payload = JSON.stringify({
          ok: true,
          calls: [
            {
              callId: `call-${host}-1`,
              conversationId: isHostA ? 'conv-host-a' : 'conv-host-b',
              model: 'Gemini 4 Neon',
              inputTokens: isHostA ? 120 : 240,
              outputTokens: isHostA ? 60 : 90,
              created_at: nowMs - (isHostA ? 2000 : 12000)
            }
          ]
        });
        return spawn(
          process.execPath,
          ['-e', `setTimeout(() => { process.stdout.write(${JSON.stringify(payload)}); process.exit(0); }, 60);`],
          { stdio: ['pipe', 'pipe', 'pipe'] }
        );
      }
    });
    assert.equal(typeof syncPromise.then, 'function', 'syncRemoteSshAnalytics 必須回傳 Promise');
    await new Promise((resolve) => setTimeout(() => {
      timerTickedWhileSyncing = true;
      resolve();
    }, 15));
    const syncRes = await syncPromise;
    assert.equal(timerTickedWhileSyncing, true, '非同步 SSH 執行期間不可阻塞 Node 事件迴圈');
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.totalRemoteCalls, 2);
    assert.ok(syncRes.hosts['user@gpu-a'] && syncRes.hosts['user@gpu-b']);

    // 2. 驗證移除主機時同步清除 ssh-analytics-cache.json 的 hosts 與對應 sourceHost 呼叫快取
    const cleanupRes = collector.removeSshAnalyticsHostFromCache('user@gpu-a', { agDir: tmpDir, nowMs });
    assert.equal(cleanupRes.removedHost, true);
    assert.equal(cleanupRes.removedCalls, 1);
    const cacheAfterRemove = collector.loadSshAnalyticsCache({ agDir: tmpDir });
    assert.equal(Object.prototype.hasOwnProperty.call(cacheAfterRemove.hosts, 'user@gpu-a'), false, '移除主機後 hosts 應刪除該主機');
    assert.equal(Object.prototype.hasOwnProperty.call(cacheAfterRemove.hosts, 'user@gpu-b'), true, '其他主機快取應保留');
    assert.equal(cacheAfterRemove.calls.length, 1);
    assert.equal(cacheAfterRemove.calls[0].sourceHost, 'user@gpu-b');

    // 確認 live-host.js 使用 await syncRemoteSshAnalytics 與 removeSshAnalyticsHostFromCache
    assert.match(LIVE_HOST_SRC, /await\s+syncRemoteSshAnalytics\(/, 'live-host.js 必須以 await 呼叫非同步 syncRemoteSshAnalytics');
    assert.match(LIVE_HOST_SRC, /removeSshAnalyticsHostFromCache\(/, 'live-host.js 移除主機時必須呼叫 removeSshAnalyticsHostFromCache 清理快取');

    // 3. 驗證非同步逾時保護
    const timeoutRes = await collector.syncRemoteSshAnalytics(['user@slow-box'], {
      agDir: tmpDir,
      nowMs,
      timeoutMs: 250,
      spawnFn: () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000);'], { stdio: ['pipe', 'pipe', 'pipe'] })
    });
    assert.equal(timeoutRes.results[0].ok, false);
    assert.match(timeoutRes.results[0].error, /timed out/i);

    // 4. 驗證輸出大小上限保護（maxBufferBytes）
    const overflowRes = await collector.syncRemoteSshAnalytics(['user@huge-box'], {
      agDir: tmpDir,
      nowMs,
      maxBufferBytes: 2048,
      spawnFn: () => spawn(process.execPath, ['-e', 'process.stdout.write("x".repeat(8192));'], { stdio: ['pipe', 'pipe', 'pipe'] })
    });
    assert.equal(overflowRes.results[0].ok, false);
    assert.match(overflowRes.results[0].error, /maxBuffer/i);

    // 5. 實跑 Python 唯讀腳本驗證 SQLite 超過 400 筆時會以 ORDER BY created_at DESC 保留最新 400 筆
    const pyCheck = spawnSync('python3', ['--version'], { encoding: 'utf8' });
    if (pyCheck.status === 0) {
      const fakeHome = path.join(tmpDir, 'fake-home');
      const convDir = path.join(fakeHome, '.gemini', 'antigravity', 'conversations');
      fs.mkdirSync(convDir, { recursive: true });
      const dbFile = path.join(convDir, 'conv-order-test.db');
      const seedPy = [
        'import sqlite3, sys',
        'conn = sqlite3.connect(sys.argv[1])',
        'conn.execute("CREATE TABLE generations (id TEXT, model TEXT, input_tokens INT, output_tokens INT, created_at INT)")',
        'rows = [(f"g-{i:04d}", "Gemini 4 Neon", 10, 5, 1700000000000 + i * 1000) for i in range(1, 451)]',
        'conn.executemany("INSERT INTO generations VALUES (?, ?, ?, ?, ?)", rows)',
        'conn.commit(); conn.close()'
      ].join('\n');
      const seedRes = spawnSync('python3', ['-c', seedPy, dbFile], { encoding: 'utf8' });
      assert.equal(seedRes.status, 0, seedRes.stderr);

      const pyScript = collector.buildReadOnlySshAnalyticsScript(182);
      const runPy = spawnSync('python3', ['-'], {
        input: pyScript,
        encoding: 'utf8',
        env: { ...process.env, HOME: fakeHome }
      });
      assert.equal(runPy.status, 0, runPy.stderr);
      const parsed = JSON.parse(runPy.stdout.trim());
      assert.equal(parsed.ok, true);
      assert.equal(parsed.calls.length, 400, '應限制回傳 400 筆');
      assert.equal(parsed.calls[0].callId, 'g-0450', '應依 created_at DESC 優先回傳最新紀錄');
      assert.equal(parsed.calls[399].callId, 'g-0051', '最舊 50 筆（g-0001..g-0050）應被裁切而非截斷最新紀錄');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 11: Revision 4 P1 #1 — 設定面板 6 分頁列與用量明細表格不透明表頭/欄寬回歸
// ============================================================================

test('Revision 4 P1 #1: 6 分頁列 CSS Grid 與用量明細表頭不透明/欄寬配置', () => {
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'suite-settings.css'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'meter-renderer.js'), 'utf8');

  assert.match(cssSrc, /\.settings-tabs-bar\{[\s\S]*?grid-template-columns:repeat\(6,minmax\(0,1fr\)\);/, '.settings-tabs-bar 必須設為 6 等寬欄');
  assert.match(cssSrc, /\.analytics-req-table-wrap\{[\s\S]*?overflow:auto;[\s\S]*?isolation:isolate;/, '.analytics-req-table-wrap 必須支援捲動並隔離層疊上下文');
  assert.match(cssSrc, /\.analytics-req-table\{[\s\S]*?table-layout:fixed;[\s\S]*?border-collapse:separate;/, '.analytics-req-table 必須使用 fixed 佈局與 separate 邊框');

  const thBlockMatch = cssSrc.match(/\.analytics-req-table th\{([\s\S]*?)\}/);
  assert.ok(thBlockMatch, '應存在 .analytics-req-table th 規則');
  const thBlock = thBlockMatch[1];
  assert.match(thBlock, /position:sticky;/);
  assert.match(thBlock, /top:0;/);
  assert.match(thBlock, /z-index:2;/);
  assert.match(thBlock, /background-color:#222227;/, '表頭必須有實色基底防止穿透重疊');
  assert.doesNotMatch(thBlock, /var\(--ag-bg-subcard\)/, '表頭不得使用半透明 --ag-bg-subcard');
  assert.match(thBlock, /border-bottom:1px solid/);

  for (let col = 1; col <= 7; col++) {
    assert.ok(
      cssSrc.includes(`.analytics-req-table th:nth-child(${col}),.analytics-req-table td:nth-child(${col})`),
      `應為第 ${col} 欄明確配置欄寬與對齊`
    );
  }
  assert.ok(rendererSrc.includes('grid-template-columns:repeat(6,minmax(0,1fr));'), '編譯後的 meter-renderer.js 應包含 6 分頁 CSS');
  assert.ok(rendererSrc.includes('z-index:2;'), '編譯後的 meter-renderer.js 應包含表頭 z-index:2');
});

// ============================================================================
// Test 12: Revision 4 P1 #2 — 專案歸屬反查與 ttftSec / streamingSec / tps 傳遞驗證
// ============================================================================

test('Revision 4 P1 #2: 專案歸屬多來源反查與 transcript ttftSec / streamingSec / tps 完整傳遞', async () => {
  const { spawnSync } = require('node:child_process');
  const collector = require('../meter-collector');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-rev4-analytics-'));
  const agDir = path.join(tmpDir, 'antigravity');
  const agCliDir = path.join(tmpDir, 'antigravity-cli');
  const stateDir = path.join(tmpDir, 'state');
  fs.mkdirSync(agDir, { recursive: true });
  fs.mkdirSync(agCliDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  try {
    const nowMs = Date.UTC(2026, 11, 7, 1, 0, 0);
    const createdIso = new Date(nowMs - 600000).toISOString();

    // 1. 建立唯讀 SQLite conversation_summaries.db（桌面端 + CLI 端含 parent 繼承與泛型覆蓋）
    const pyCheck = spawnSync('python3', ['--version'], { encoding: 'utf8' });
    if (pyCheck.status === 0) {
      const seedDb = (dbPath, summaryRows, ftsRows) => {
        const script = [
          'import sqlite3, sys, json',
          'conn = sqlite3.connect(sys.argv[1])',
          'conn.execute("CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, workspace_uris TEXT NOT NULL DEFAULT \'\', parent_conversation_id TEXT NOT NULL DEFAULT \'\')")',
          'conn.execute("CREATE TABLE conversations_fts (conversation_id TEXT, workspace TEXT, project TEXT)")',
          'conn.executemany("INSERT INTO conversation_summaries VALUES (?, ?, ?)", json.loads(sys.argv[2]))',
          'conn.executemany("INSERT INTO conversations_fts VALUES (?, ?, ?)", json.loads(sys.argv[3]))',
          'conn.commit(); conn.close()'
        ].join('\n');
        const r = spawnSync('python3', ['-c', script, dbPath, JSON.stringify(summaryRows), JSON.stringify(ftsRows)], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
      };
      seedDb(
        path.join(agDir, 'conversation_summaries.db'),
        [
          ['conv-db-desktop', '["file:///Users/dev/Projects/AlphaSuite"]', ''],
          ['conv-db-child', '', 'conv-db-desktop']
        ],
        [['conv-db-desktop', 'AlphaSuite', 'AlphaSuite']]
      );
      seedDb(
        path.join(agCliDir, 'conversation_summaries.db'),
        [['conv-db-cli', '["file:///Users/dev/Projects/CliRunner"]', '']],
        [['conv-db-cli', 'CliRunner', 'CLI Project']]
      );
    }

    // 2. 建立 session-catalog-v1.json 驗證前端目錄反查
    fs.writeFileSync(
      path.join(stateDir, 'session-catalog-v1.json'),
      JSON.stringify({
        projects: [{ id: 'proj-cat-1', name: 'CatalogRepo' }],
        conversations: [{ id: 'conv-catalog', projectId: 'proj-cat-1', projectName: 'CatalogRepo' }]
      }),
      'utf8'
    );

    // 3. 建立 brain/<cid> transcript.jsonl（含 Active Workspaces 與 timeToFirstToken / streamingDuration）
    const txDir = path.join(agCliDir, 'brain', 'conv-tx-cli', '.system_generated', 'logs');
    fs.mkdirSync(txDir, { recursive: true });
    const txLines = [
      JSON.stringify({
        step_index: 0,
        created_at: createdIso,
        content: 'Active Workspaces:\n- /Users/dev/Projects/TranscriptApp\nCommand Working Directory: /Users/dev/Projects/TranscriptApp'
      }),
      JSON.stringify({
        step_index: 1,
        responseId: 'call-tx-speed-1',
        cascadeId: 'conv-tx-cli',
        created_at: createdIso,
        status: 'DONE',
        model: 'gemini-2.5-pro',
        input_tokens: 1200,
        cache_read_tokens: 400,
        output_tokens: 300,
        chatModel: {
          model: 'gemini-2.5-pro',
          timeToFirstToken: '1.45s',
          streamingDuration: '5.0s'
        }
      }),
      JSON.stringify({
        step_index: 2,
        responseId: 'call-tx-nospeed-2',
        cascadeId: 'conv-tx-cli',
        created_at: createdIso,
        status: 'DONE',
        model: 'gemini-2.5-pro',
        input_tokens: 500,
        cache_read_tokens: 0,
        output_tokens: 120
      })
    ];
    fs.writeFileSync(path.join(txDir, 'transcript.jsonl'), txLines.join('\n') + '\n', 'utf8');

    // 4. 寫入既有 pricing_ledger_v1.json（均不帶 project 欄位，模擬升級前真實環境）
    collector.savePricingLedger({
      version: 1,
      calls: {
        'call-db-desktop': {
          callId: 'call-db-desktop',
          source: 'desktop',
          cascadeId: 'conv-db-desktop',
          model: 'claude-sonnet-4-6',
          inputTokens: 1000,
          outputTokens: 200,
          totalTokens: 1200,
          ttftSec: 1.2,
          streamingSec: 4.0,
          status: 'final',
          created_at: createdIso,
          timestamp: nowMs - 500000
        },
        'call-db-child': {
          callId: 'call-db-child',
          source: 'desktop',
          cascadeId: 'conv-db-child',
          model: 'claude-sonnet-4-6',
          inputTokens: 800,
          outputTokens: 100,
          totalTokens: 900,
          status: 'final',
          created_at: createdIso,
          timestamp: nowMs - 450000
        },
        'call-db-cli': {
          callId: 'call-db-cli',
          source: 'cli',
          cascadeId: 'conv-db-cli',
          model: 'claude-sonnet-4-6',
          inputTokens: 900,
          outputTokens: 150,
          totalTokens: 1050,
          status: 'final',
          created_at: createdIso,
          timestamp: nowMs - 400000
        },
        'call-catalog': {
          callId: 'call-catalog',
          source: 'desktop',
          cascadeId: 'conv-catalog',
          model: 'claude-sonnet-4-6',
          inputTokens: 700,
          outputTokens: 100,
          totalTokens: 800,
          status: 'final',
          created_at: createdIso,
          timestamp: nowMs - 350000
        },
        'call-truly-unpaired': {
          callId: 'call-truly-unpaired',
          source: 'desktop',
          cascadeId: 'conv-nowhere-xyz',
          model: 'claude-sonnet-4-6',
          inputTokens: 400,
          outputTokens: 50,
          totalTokens: 450,
          status: 'final',
          created_at: createdIso,
          timestamp: nowMs - 300000
        }
      }
    }, agDir);

    // 5. 執行 collectTokenHistoryAsync，驗證 transcript 中的 ttftSec / streamingSec / project 寫入 ledger
    await collector.collectTokenHistoryAsync({ agDir, agCliDir, force: true });
    const ledgerAfterScan = collector.loadPricingLedger(agDir);
    assert.ok(ledgerAfterScan.calls['call-tx-speed-1'], 'transcript 呼叫應落盤至 ledger');
    assert.equal(ledgerAfterScan.calls['call-tx-speed-1'].ttftSec, 1.45, 'reqObj 應傳遞 rec.ttftSec 至 ledger');
    assert.equal(ledgerAfterScan.calls['call-tx-speed-1'].streamingSec, 5, 'reqObj 應傳遞 rec.streamingSec 至 ledger');
    assert.equal(ledgerAfterScan.calls['call-tx-speed-1'].project, 'TranscriptApp', 'transcript 應反查出專案名稱');

    // 6. 呼叫 getUsageAnalyticsReport 驗證專案配對與 TTFT / TPS 計算
    const repRes = await collector.getUsageAnalyticsReport(
      { range: '7d' },
      { agDir, agCliDir, stateDir, nowMs }
    );
    assert.equal(repRes.ok, true);
    const byId = new Map(repRes.report.requests.map((r) => [r.callId, r]));

    if (pyCheck.status === 0) {
      assert.equal(byId.get('call-db-desktop')?.project, 'AlphaSuite');
      assert.equal(byId.get('call-db-child')?.project, 'AlphaSuite', '子對話應沿 parent_conversation_id 繼承父專案');
      assert.equal(byId.get('call-db-cli')?.project, 'CliRunner', 'CLI 紀錄應以具體工作區目錄名覆蓋泛型 CLI Project');
    }
    assert.equal(byId.get('call-catalog')?.project, 'CatalogRepo');
    assert.equal(byId.get('call-tx-speed-1')?.project, 'TranscriptApp');
    assert.equal(byId.get('call-truly-unpaired')?.project, '未配對專案', '僅確實無對應來源時才顯示未配對專案');

    assert.equal(byId.get('call-tx-speed-1')?.ttftSec, 1.45);
    assert.equal(byId.get('call-tx-speed-1')?.streamingSec, 5);
    assert.equal(byId.get('call-tx-speed-1')?.tps, 60, '300 outputTokens / 5s 應算出 60 tok/s');
    assert.equal(byId.get('call-tx-nospeed-2')?.ttftSec, null, '原始紀錄無耗時資料時才維持 null');
    assert.equal(byId.get('call-tx-nospeed-2')?.tps, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 13: Revision 4 P1 #3 — 動態檢視跨午夜時間分組與多欄位時間戳提取
// ============================================================================

test('Revision 4 P1 #3: 跨午夜時間分組（00:40 檢視 22:40 歸入昨天）與多欄位時間戳提取', () => {
  const env = createFusionDomEnv();
  try {
    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const overlay = env.sandbox.__AGCodexOverlay;
    const { parseActivityTimestampMs, pickFirstActivityTimestampMs, groupActivityItems, collectActivityItems } = overlay.helpers;

    // 本地時間 2026-12-07 00:40:00 檢視 2026-12-06 22:40:00（僅 2 小時前但跨午夜）
    const nowMidnight = new Date(2026, 11, 7, 0, 40, 0).getTime();
    const today0015 = new Date(2026, 11, 7, 0, 15, 0).getTime();
    const yesterday2240 = new Date(2026, 11, 6, 22, 40, 0).getTime();
    const twoDaysAgo2200 = new Date(2026, 11, 5, 22, 0, 0).getTime();

    // 1. 測試多格式時間戳解析（ISO、proto {seconds, nanos}、秒級數值、毫秒數值、巢狀物件）
    assert.equal(parseActivityTimestampMs(new Date(yesterday2240).toISOString()), yesterday2240);
    assert.equal(
      parseActivityTimestampMs({ seconds: Math.floor(yesterday2240 / 1000), nanos: 0 }),
      yesterday2240
    );
    assert.equal(
      parseActivityTimestampMs({ seconds: String(Math.floor(yesterday2240 / 1000)), nanos: 0 }),
      yesterday2240
    );
    assert.equal(parseActivityTimestampMs(Math.floor(today0015 / 1000)), today0015);
    assert.equal(
      pickFirstActivityTimestampMs(undefined, '', {}, 0, { seconds: Math.floor(yesterday2240 / 1000), nanos: 0 }),
      yesterday2240,
      '遇到無效空物件時不得短路，應續查後續候選欄位'
    );

    // 2. 跨午夜分組與多欄位輸入驗證
    const grouped = groupActivityItems(
      [
        { id: 'c-today-iso', title: '今日 ISO', updatedAt: new Date(today0015).toISOString() },
        { id: 'c-yest-proto', title: '跨午夜 22:40', lastModifiedTime: { seconds: Math.floor(yesterday2240 / 1000), nanos: 0 } },
        { id: 'c-yest-nested', title: '巢狀 conversation 時間', conversation: { lastModifiedTime: new Date(yesterday2240 - 60000).toISOString() } },
        { id: 'c-earlier', title: '前天對話', timeKey: twoDaysAgo2200 },
        { id: 'c-viewing-no-ts', title: '正在檢視中無時間戳', active: true }
      ],
      { nowMs: nowMidnight }
    );

    assert.deepEqual(
      Array.from(grouped.today, (x) => x.id).sort(),
      ['c-today-iso', 'c-viewing-no-ts'],
      '今日對話與正在檢視中的無時間戳對話應歸入今天，不得掉入更早'
    );
    assert.deepEqual(
      Array.from(grouped.yesterday, (x) => x.id),
      ['c-yest-proto', 'c-yest-nested'],
      '00:40 檢視 22:40 對話必須歸入昨天而非更早'
    );
    assert.deepEqual(Array.from(grouped.earlier, (x) => x.id), ['c-earlier']);

    // 3. 驗證 collectActivityItems 透過 __AGEnhancer.getSidebarCatalog 接收多欄位時間戳與正在檢視保護
    env.win.__AGEnhancer = {
      getSidebarCatalog: () => ({
        projects: [{ id: 'p1', name: 'SuiteRepo' }],
        convProjectMap: new Map(),
        conversations: [
          { id: 'cat-yest', title: '來自 Sidebar 目錄', projectId: 'p1', timeKey: 0, lastModifiedTime: new Date(yesterday2240).toISOString() },
          { id: 'cat-active-no-ts', title: '正在檢視', projectId: 'p1', active: true, timeKey: 0 }
        ]
      })
    };
    const collected = collectActivityItems();
    const yestItem = collected.find((x) => x.id === 'cat-yest');
    const activeItem = collected.find((x) => x.id === 'cat-active-no-ts');
    assert.equal(yestItem.recencyMs, yesterday2240);
    assert.ok(activeItem.recencyMs > 0, '正在檢視中的活躍對話缺時間戳時不得為 0');

    // 4. 驗證 ag-enhancer-overlay.js 已具備多欄位時間戳提取邏輯
    const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
    assert.ok(enhancerSrc.includes('function resolveSidebarEntryTimestampMs('));
    assert.ok(enhancerSrc.includes('entry?.conversation?.lastModifiedTime'));
    assert.ok(enhancerSrc.includes('sumMeta?.lastModifiedTime'));
    assert.ok(enhancerSrc.includes('sumMeta?.mtime'));

    overlay.dispose();
  } finally {
    env.cleanupTimers();
  }
});

// ============================================================================
// Test 14: Revision 4 P2 #4 — 全域繁體中文（台灣）用語統一驗證
// ============================================================================

test('Revision 4 P2 #4: 繁中用語統一（自動追問建議 / 潤飾 / 改進一下 / 效能調校 / 最佳化 / 點選 / 恢復）', () => {
  const { convertZhCNToZhTW } = require('../src/i18n/zh-tw-converter');

  // 1. 轉換器核心規則驗證
  assert.equal(convertZhCNToZhTW('输入框智能追问建议 (Tab / →)'), '輸入框自動追問建議 (Tab / →)');
  assert.equal(convertZhCNToZhTW('优化一下'), '改進一下');
  assert.equal(convertZhCNToZhTW('性能优化与体验改进'), '效能調校與體驗改善');
  assert.equal(convertZhCNToZhTW('分析数据并优化数据库工作负载'), '分析資料並最佳化資料庫工作負載');
  assert.equal(convertZhCNToZhTW('点击打开设置，點擊確認'), '點選開啟設定，點選確認');
  assert.equal(convertZhCNToZhTW('按点击付费与按點擊付費'), '按點擊付費與按點擊付費', '專有名詞「按點擊付費」必須保留');
  assert.equal(convertZhCNToZhTW('确认撤销，此操作无法撤销。'), '確認恢復，此操作無法恢復。');
  assert.equal(convertZhCNToZhTW('对古代文献进行文本复原'), '對古代文獻進行文字復原', '古文碑刻修復語義必須保留文字復原');

  // 2. i18n/zh-TW.json 與 src/i18n/zh-TW.json 一致性與專項檢核
  for (const rel of ['i18n/zh-TW.json', 'src/i18n/zh-TW.json']) {
    const dict = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.equal(dict.exact['Revoke'], '撤銷', `${rel} 中 Revoke 應維持「撤銷」`);
    assert.equal(dict.exact['Undo'], '恢復');
    assert.equal(dict.exact['Confirm Undo'], '確認恢復');
    assert.equal(dict.exact['Undo To Here'], '恢復到此處');
    assert.equal(dict.exact['Undo to Here'], '恢復到此處');
    assert.equal(dict.exact['This cannot be undone.'], '此操作無法恢復。');
    assert.equal(dict.exact['This action cannot be undone.'], '此操作不可恢復。');

    const gcKey = Object.keys(dict.exact).find((k) => k.includes('optimize your database workload'));
    assert.ok(gcKey && dict.exact[gcKey].includes('並最佳化資料庫工作負載'), `${rel} 應將 Google Cloud 描述更新為「並最佳化資料庫工作負載」`);

    const ancientKey = Object.keys(dict.exact).find((k) => k.includes('Ancient text restoration'));
    assert.ok(ancientKey && dict.exact[ancientKey].includes('文字復原'), `${rel} 應保留古文修復描述「文字復原」`);
  }

  // 3. ag-enhancer-overlay.js 與 mobile-remote.js 關鍵語境文案驗證
  const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.ok(enhancerSrc.includes("tr('优化', 'Optimize', '潤飾')"));
  assert.ok(enhancerSrc.includes("tr('优化中…', 'Optimizing…', '潤飾中…')"));
  assert.ok(enhancerSrc.includes("tr('正在优化提示词，点击可立即取消', 'Optimizing prompt, click to cancel', '正在潤飾提示詞，點選可立即取消')"));
  assert.ok(enhancerSrc.includes("tr('提示词已优化（可点击 ↩ 撤回）', 'Prompt optimized (click ↩ Undo to revert)', '提示詞已潤飾（可點選 ↩ 恢復）')"));
  assert.ok(enhancerSrc.includes("tr('撤回优化，恢复原始草稿', 'Undo optimization and restore original draft', '恢復潤飾，還原原始草稿')"));

  const mobileSrc = fs.readFileSync(path.join(ROOT, 'mobile-remote.js'), 'utf8');
  assert.ok(mobileSrc.includes("'tpl-optimize': '改進一下'"));
  assert.ok(mobileSrc.includes("'优化一下': '改進一下'"));
  assert.equal(mobileSrc.includes("'优化一下': '優化一下'"), false);
});

// ============================================================================
// Test 15: Revision 7 — 下一步追問建議、13 處 Toast、reload 與熱門模板繁中文案覆蓋
// ============================================================================

test('Revision 7: ag-enhancer-overlay 13 處 showQuickToast、reload 與 POPULAR_QUICK_PROMPT_TEMPLATES 台灣繁中文案', () => {
  const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/suite-settings.js'), 'utf8');

  // 1. 驗證 13 處 showQuickToast 均已改經 tr(...) 輸出台灣繁中，無裸簡中字串殘留
  const expectedToastTwSnippets = [
    "'目前頁面未包含對話 ID'",
    "'正在匯出對話 Markdown…'",
    "'已匯出至 ~/Downloads 並複製 Markdown'",
    '`已匯出至 ${data.savedPath}`',
    "`已改由瀏覽器下載 Markdown（${err?.message || '本機服務暫時無法使用'}）`",
    "'已擷取對話並下載 Markdown'",
    "'目前對話暫無可顯示的思考區塊'",
    "'⚠️ 偵測到高風險指令，已略過自動確認'",
    '`已自動確認：${rawText}`',
    "`無法儲存：${res?.error || '本機服務未連線'}`",
    "'檔案已儲存'",
    "'未偵測到目前開啟的本機檔案'",
    "`無法編輯：${res?.error || '無法讀取檔案'}`",
    "'自動確認已開啟（僅限安全確認按鈕）'",
    "'自動確認已關閉'"
  ];
  for (const snippet of expectedToastTwSnippets) {
    assert.ok(enhancerSrc.includes(snippet), `ag-enhancer-overlay.js 應包含台灣繁中 Toast 文案: ${snippet}`);
  }

  const forbiddenRawToasts = [
    "showQuickToast('当前页面未包含会话 ID')",
    "showQuickToast('正在导出会话 Markdown…')",
    "showQuickToast('已提取对话并下载 Markdown')",
    "showQuickToast('当前对话暂无可展开的思考块')",
    "showQuickToast('⚠️ 检测到高危命令，已跳过自动确认')",
    'showQuickToast(`已自动确认: ${rawText}`)',
    "showQuickToast('文件已保存')",
    "showQuickToast('未检测到当前打开的本地文件')"
  ];
  for (const raw of forbiddenRawToasts) {
    assert.equal(enhancerSrc.includes(raw), false, `不應再存在未經 tr() 包裝的簡中 Toast: ${raw}`);
  }

  // 2. 驗證 reload 內建指令與設定頁常用提示詞模板均含完整台灣繁中文案
  assert.ok(enhancerSrc.includes("textTw: '重新讀取 AGENTS'"), 'ag-enhancer-overlay.js reload 應明確定義 textTw');
  assert.ok(enhancerSrc.includes("const fillText = tr(item.text || '', item.textEn || item.text || '', item.textTw);"));
  assert.ok(settingsSrc.includes("textTw: '重新讀取 AGENTS'"), 'suite-settings.js reload 應明確定義 textTw');

  const expectedTemplateTwPairs = [
    "labelTw: '直接實作', text: '直接实现', textEn: 'Implement directly', textTw: '直接實作'",
    "labelTw: '用中文回答', text: '用中文回答', textEn: 'Reply in Chinese', textTw: '用中文回答'",
    "labelTw: '繼續', text: '继续', textEn: 'Continue', textTw: '繼續'",
    "labelTw: '不用說明', text: '不要解释', textEn: 'No explanation, just give the result', textTw: '不用說明'",
    "labelTw: '修正這個錯誤', text: '修复这个报错：\\n', textEn: 'Fix this error:\\n', textTw: '修正這個錯誤：\\n'",
    "labelTw: '依這項需求實作', text: '按这个需求做：\\n', textEn: 'Implement per this requirement:\\n', textTw: '依這項需求實作：\\n'",
    "labelTw: '執行一下', text: '跑一下', textEn: 'Run and verify', textTw: '執行一下'",
    "labelTw: '改進一下', text: '优化一下', textEn: 'Optimize this', textTw: '改進一下'",
    "labelTw: '為什麼無法執行', text: '为什么不行', textEn: 'Why did this fail?', textTw: '為什麼無法執行'",
    "labelTw: '再改一版', text: '再改一版', textEn: 'Revise another version', textTw: '再改一版'"
  ];
  for (const pair of expectedTemplateTwPairs) {
    assert.ok(settingsSrc.includes(pair), `POPULAR_QUICK_PROMPT_TEMPLATES 應包含台灣繁中定義: ${pair}`);
  }
});

// ============================================================================
// Test 16: Revision 8 — 熱力圖 [hidden] CSS、GetAllCascadeTrajectories 補查與標題／時間分組修正
// ============================================================================

test('Revision 8 P0 #1 & P2 #4: 熱力圖 [hidden] CSS 規則與檔案編輯器狀態列繁中輸出', () => {
  const settingsCss = fs.readFileSync(path.join(ROOT, 'src/renderer/suite-settings.css'), 'utf8');
  const settingsJs = fs.readFileSync(path.join(ROOT, 'src/renderer/suite-settings.js'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'meter-renderer.js'), 'utf8');
  const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');

  assert.match(
    settingsCss,
    /\.analytics-heatmap-7x24\[hidden\],\s*\.analytics-heatmap-26w\[hidden\]\{\s*display:none!important;\s*\}/,
    'suite-settings.css 必須為熱力圖容器補齊 [hidden] { display:none!important } 規則'
  );
  assert.match(
    rendererSrc,
    /\.analytics-heatmap-7x24\[hidden\],\s*\.analytics-heatmap-26w\[hidden\]\{\s*display:none!important;\s*\}/,
    'meter-renderer.js 建置產物必須同步包含熱力圖 [hidden] 隱藏規則'
  );
  assert.ok(
    settingsJs.includes('renderAnalyticsHeatmapBox(usageAnalyticsState.lastReport || null)'),
    '熱力圖分頁切換應無條件呼叫 renderAnalyticsHeatmapBox 同步更新 hidden 狀態'
  );

  // P2 #4: saveFileEditor() 兩處狀態列文案改經 tr() 輸出台灣繁中
  assert.ok(enhancerSrc.includes('`無法儲存：${res?.error || \'本機服務未連線\'}`'));
  assert.ok(enhancerSrc.includes('`已儲存 (${res.bytes} 位元組)`'));
  assert.equal(enhancerSrc.includes('updateFileEditorStatusBar(`保存失败:'), false);
  assert.equal(enhancerSrc.includes('updateFileEditorStatusBar(`已保存 (${res.bytes} 字节)`'), false);
});

test('Revision 8 P0 #2 & #3: GetAllCascadeTrajectories 補查觸發、rpcCache 覆寫 8 碼 UUID 標題與非 active 時間分組穩定性', async () => {
  const env = createFusionDomEnv();
  try {
    const nowMs = new Date(2026, 11, 7, 10, 0, 0).getTime();
    const todayTs = new Date(2026, 11, 7, 8, 30, 0).getTime();
    const yesterdayTs = new Date(2026, 11, 6, 21, 15, 0).getTime();
    const earlierTs = new Date(2026, 11, 4, 15, 0, 0).getTime();

    const idToday = '8a3598a0-1111-4000-8000-000000000001';
    const idYest = 'b62e5d93-2222-4000-8000-000000000002';
    const idEarlier = '3cc68ebc-3333-4000-8000-000000000003';

    let activeId = idToday;
    env.win.__APP_CONFIG__ = { csrfToken: 'csrf-rev8' };
    env.win.__AGEnhancer = {
      getSidebarCatalog: () => ({
        projects: [{ id: 'proj-suite', name: 'antigravity-suite' }],
        convProjectMap: new Map(),
        conversations: [
          { id: idToday, title: idToday.slice(0, 8), projectId: 'proj-suite', active: activeId === idToday, timeKey: 0 },
          { id: idYest, title: '', projectId: 'proj-suite', active: activeId === idYest, timeKey: 0 },
          { id: idEarlier, title: idEarlier.slice(0, 8), projectId: 'proj-suite', active: activeId === idEarlier, timeKey: 0 }
        ],
        dockState: { unreadIds: [] }
      })
    };

    const rpcHits = [];
    let scenario = 'partial-list';
    const mockFetch = async (url) => {
      rpcHits.push(url);
      if (url.includes('ListConversations')) {
        if (scenario === 'fail-list') {
          return { ok: false, status: 500, json: async () => null };
        }
        // 模擬 ListConversations 回傳 >0 筆，但其中僅 idToday 有有效 annotations.title 與 state.updateTime，其餘缺漏
        return {
          ok: true,
          json: async () => ({
            conversations: [
              {
                id: idToday,
                annotations: { title: '今天剛重構的對話標題' },
                state: { updateTime: new Date(todayTs).toISOString() },
                metadata: { projectId: 'proj-suite' }
              },
              {
                id: idYest,
                metadata: { projectId: 'proj-suite' }
              }
            ]
          })
        };
      }
      if (url.includes('GetAllCascadeTrajectories')) {
        return {
          ok: true,
          json: async () => ({
            trajectorySummaries: {
              [idYest]: {
                summary: '昨天深夜修完熱力圖的對話',
                lastModifiedTime: new Date(yesterdayTs).toISOString(),
                trajectoryMetadata: { projectId: 'proj-suite' }
              },
              [idEarlier]: {
                summary: '三天前初始化專案結構',
                lastModifiedTime: { seconds: Math.floor(earlierTs / 1000), nanos: 0 },
                trajectoryMetadata: { projectId: 'proj-suite' }
              }
            }
          })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };
    env.sandbox.fetch = mockFetch;
    env.win.fetch = mockFetch;

    vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
    const api = env.sandbox.__AGCodexOverlay;
    const { refreshActivityListConversations, collectActivityItems, groupActivityItems } = api.helpers;

    // 1. ListConversations 回傳 >0 筆但有對話缺時間戳／標題時，必須觸發 GetAllCascadeTrajectories 補查
    await refreshActivityListConversations(true);
    assert.ok(
      rpcHits.some((u) => u.includes('ListConversations')) &&
      rpcHits.some((u) => u.includes('GetAllCascadeTrajectories')),
      '即使 ListConversations 回傳筆數 > 0，只要仍有對話缺少時間戳或真實標題，就必須補查 GetAllCascadeTrajectories'
    );

    // 2. 驗證 rpcCache 覆寫空白與 8 碼短 UUID 標題，且非 active 對話皆取得真實時間戳與正確分組
    const itemsA = collectActivityItems();
    const byIdA = new Map(itemsA.map((it) => [it.id, it]));
    assert.equal(byIdA.get(idToday).title, '今天剛重構的對話標題');
    assert.equal(byIdA.get(idYest).title, '昨天深夜修完熱力圖的對話');
    assert.equal(byIdA.get(idEarlier).title, '三天前初始化專案結構');
    assert.equal(byIdA.get(idToday).recencyMs, todayTs);
    assert.equal(byIdA.get(idYest).recencyMs, yesterdayTs);
    assert.equal(byIdA.get(idEarlier).recencyMs, earlierTs);

    const grpA = groupActivityItems(itemsA, { nowMs });
    assert.deepEqual(Array.from(grpA.today, (x) => x.id), [idToday]);
    assert.deepEqual(Array.from(grpA.yesterday, (x) => x.id), [idYest]);
    assert.deepEqual(Array.from(grpA.earlier, (x) => x.id), [idEarlier]);

    // 3. 切換 active 對話到 idYest 後，原本在「今天」的 idToday 不得掉進「更早」，分組維持穩定
    activeId = idYest;
    const itemsB = collectActivityItems();
    const grpB = groupActivityItems(itemsB, { nowMs });
    assert.deepEqual(Array.from(grpB.today, (x) => x.id), [idToday], '切換 active 對話後，今天對話必須留在今天不得掉進更早');
    assert.deepEqual(Array.from(grpB.yesterday, (x) => x.id), [idYest]);
    assert.deepEqual(Array.from(grpB.earlier, (x) => x.id), [idEarlier]);

    // 4. ListConversations 失敗時也必須觸發 GetAllCascadeTrajectories 補查
    rpcHits.length = 0;
    scenario = 'fail-list';
    await refreshActivityListConversations(true);
    assert.ok(rpcHits.some((u) => u.includes('GetAllCascadeTrajectories')), 'ListConversations 失敗時應補查 GetAllCascadeTrajectories');

    api.dispose();
  } finally {
    env.cleanupTimers();
  }
});

// ============================================================================
// Test 17: Revision 9 — ag-enhancer-overlay 檔案編輯器狀態列與控制項繁中／英文 tr() 防回歸
// ============================================================================

test('Revision 9 P2: ag-enhancer-overlay 檔案編輯器狀態列與控制項繁中／英文 tr() 輸出與防回歸', async () => {
  const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');

  // 1. 靜態檢查：檔案編輯器區塊無殘留裸簡中字串，4 處狀態列文案均已改經 tr() 輸出台灣繁中／英文
  const forbiddenRawEditorStrings = [
    "'● 未保存' : '已同步'",
    "updateFileEditorStatusBar('正在保存...')",
    "updateFileEditorStatusBar('有未保存修改')"
  ];
  for (const raw of forbiddenRawEditorStrings) {
    assert.equal(enhancerSrc.includes(raw), false, `檔案編輯器不應再殘留未經 tr() 包裝的裸簡中字串: ${raw}`);
  }

  const expectedEditorTrSnippets = [
    "tr('● 未保存', '● Unsaved', '● 尚未儲存')",
    "tr('已同步', 'Synced', '已同步')",
    "updateFileEditorStatusBar(tr('正在保存...', 'Saving…', '正在儲存…'))",
    "updateFileEditorStatusBar(tr('有未保存修改', 'Unsaved changes', '有未儲存的變更'))",
    "'⌘S / Ctrl+S 儲存 · Tab 縮排'"
  ];
  for (const snippet of expectedEditorTrSnippets) {
    assert.ok(enhancerSrc.includes(snippet), `ag-enhancer-overlay.js 應包含檔案編輯器繁中文案定義: ${snippet}`);
  }

  const editorStart = enhancerSrc.indexOf('function updateFileEditorStatusBar(text)');
  const editorEnd = enhancerSrc.indexOf('function ensureFileViewerEditor()');
  assert.ok(editorStart > 0 && editorEnd > editorStart, '應可定位檔案編輯器四個目標函式區段');
  const editorBlock = enhancerSrc.slice(editorStart, editorEnd);
  const statusCalls = [...editorBlock.matchAll(/updateFileEditorStatusBar\(([^)]+)\)/g)].map((m) => m[1].trim());
  assert.ok(statusCalls.length >= 5);
  for (const arg of statusCalls) {
    if (/^['"`]/.test(arg)) {
      assert.fail(`updateFileEditorStatusBar 不得直接傳入裸字串常數: ${arg}`);
    }
  }

  // 2. 動態執行驗證：分別於 zh-TW 與 en 語系驗證 enterFileEditor / input / Tab / saveFileEditor 狀態列輸出
  for (const localeCase of [
    {
      locale: 'zh-TW',
      synced: '已同步 · /tmp/demo.js',
      unsaved: '● 尚未儲存 · 有未儲存的變更',
      saving: '● 尚未儲存 · 正在儲存…',
      saved: '已同步 · 已儲存 (15 位元組)',
      shortcutHint: '⌘S / Ctrl+S 儲存 · Tab 縮排',
      saveDirtyBtn: '儲存*',
      saveCleanBtn: '儲存',
      editBtn: '編輯',
      doneBtn: '完成'
    },
    {
      locale: 'en',
      synced: 'Synced · /tmp/demo.js',
      unsaved: '● Unsaved · Unsaved changes',
      saving: '● Unsaved · Saving…',
      saved: 'Synced · Saved (15 bytes)',
      shortcutHint: '⌘S / Ctrl+S Save · Tab Indent',
      saveDirtyBtn: 'Save*',
      saveCleanBtn: 'Save',
      editBtn: 'Edit',
      doneBtn: 'Done'
    }
  ]) {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: localeCase.locale }
    });
    try {
      env.sandbox.Element = function Element() {};
      env.sandbox.HTMLElement = function HTMLElement() {};
      env.sandbox.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
      const origCreateElement = env.doc.createElement.bind(env.doc);
      env.doc.createElement = (tag) => {
        const el = origCreateElement(tag);
        el.dataset = {};
        el.selectionStart = 0;
        el.selectionEnd = 0;
        let _tc = el.textContent || '';
        Object.defineProperty(el, 'textContent', {
          configurable: true,
          get() { return _tc; },
          set(v) {
            _tc = String(v ?? '');
            if (_tc === '' && Array.isArray(el.children)) {
              for (const c of [...el.children]) c.parentElement = null;
              el.children.length = 0;
              if (Array.isArray(el.childNodes)) el.childNodes.length = 0;
            }
          }
        });
        return el;
      };
      env.doc.documentElement.setAttribute('data-ag-suite-locale', localeCase.locale);

      // 建立模擬 File Viewer DOM 結構：header + bodyContainer
      const viewerContainer = env.doc.createElement('div');
      const header = env.doc.createElement('div');
      header.setAttribute('aria-label', 'File Viewer header');
      const uriSpan = env.doc.createElement('span');
      uriSpan.setAttribute('data-uri', 'file:///tmp/demo.js');
      const actionRow = env.doc.createElement('div');
      actionRow.className = 'flex items-center gap-1 shrink';
      header.appendChild(uriSpan);
      header.appendChild(actionRow);

      const bodyContainer = env.doc.createElement('div');
      const nativePreview = env.doc.createElement('pre');
      bodyContainer.appendChild(nativePreview);
      viewerContainer.appendChild(header);
      viewerContainer.appendChild(bodyContainer);
      env.bodyEl.appendChild(viewerContainer);

      const origDocQuerySelector = env.doc.querySelector.bind(env.doc);
      env.doc.querySelector = (sel) => {
        if (String(sel || '').includes('File Viewer header')) return header;
        return origDocQuerySelector(sel);
      };

      let resolveWrite = null;
      const writePending = new Promise((r) => { resolveWrite = r; });
      const mockFetch = async (url) => {
        if (String(url).includes('/read-local-file')) {
          return {
            ok: true,
            json: async () => ({ ok: true, content: 'const a = 1;', filePath: '/tmp/demo.js' })
          };
        }
        if (String(url).includes('/write-local-file')) {
          const writeRes = await writePending;
          return { ok: true, json: async () => writeRes };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      };
      env.sandbox.fetch = mockFetch;
      env.win.fetch = mockFetch;

      vm.runInContext(enhancerSrc, env.sandbox);
      const api = env.sandbox.__AGEnhancer;

      assert.equal(env.doc.getElementById('ag-fedit-toggle')?.textContent, localeCase.editBtn);

      await api.enterFileEditor();
      const wrap = env.doc.getElementById('ag-inline-file-editor-wrap');
      assert.ok(wrap, `${localeCase.locale}: 應建立行內檔案編輯器容器`);
      const statusLeft = wrap.querySelector('.ag-fedit-status-left');
      const statusbar = wrap.querySelector('.ag-fedit-statusbar');
      const statusRight = statusbar?.children?.[1];
      const textarea = env.doc.getElementById('ag-inline-file-textarea');
      assert.equal(statusLeft?.textContent, localeCase.synced);
      assert.equal(statusRight?.textContent, localeCase.shortcutHint);
      assert.equal(env.doc.getElementById('ag-fedit-save')?.textContent, localeCase.saveCleanBtn);
      assert.equal(env.doc.getElementById('ag-fedit-done')?.textContent, localeCase.doneBtn);

      // 觸發 input 事件
      textarea.value = 'const a = 2;';
      textarea.dispatchEvent({ type: 'input', target: textarea });
      assert.equal(statusLeft?.textContent, localeCase.unsaved);
      assert.equal(env.doc.getElementById('ag-fedit-save')?.textContent, localeCase.saveDirtyBtn);

      // 呼叫 saveFileEditor，驗證儲存中與儲存完成狀態列文案
      const savePromise = api.saveFileEditor();
      assert.equal(statusLeft?.textContent, localeCase.saving);
      resolveWrite({ ok: true, bytes: 15 });
      const savedOk = await savePromise;
      assert.equal(savedOk, true);
      assert.equal(statusLeft?.textContent, localeCase.saved);
      assert.equal(env.doc.getElementById('ag-fedit-save')?.textContent, localeCase.saveCleanBtn);

      // 儲存完成後 dirty 已重設為 false，再觸發 Tab keydown 驗證同樣切回未儲存狀態列
      textarea.selectionStart = 0;
      textarea.selectionEnd = 0;
      textarea.dispatchEvent({ type: 'keydown', key: 'Tab', preventDefault() {}, stopPropagation() {} });
      assert.equal(textarea.value.startsWith('  '), true);
      assert.equal(statusLeft?.textContent, localeCase.unsaved);
      assert.equal(env.doc.getElementById('ag-fedit-save')?.textContent, localeCase.saveDirtyBtn);

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }
});

// ============================================================================
// Test 18: Revision 10 — 動態檢視預覽透傳、buildActivityFallbackPreview 與切換視覺差異
// ============================================================================

test('Revision 10 P1 & P2: 動態檢視多來源預覽透傳、備援預覽、展開摺疊切換與 zh-TW/en 雙語系驗證', async () => {
  // 1. 驗證 ag-enhancer-overlay collectSidebarConversations 透傳 preview（含 subtitle / lastMessage / DOM data-preview / GetAllCascadeTrajectories）
  {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: 'zh-TW' }
    });
    try {
      const listSidebar = env.doc.createElement('div');
      listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
      const rowA = env.doc.createElement('div');
      rowA.setAttribute('data-testid', 'conversation-row-sidebar');
      rowA.setAttribute('data-cascade-id', 'conv-dom-prev');
      rowA.setAttribute('data-title', 'DOM 預覽對話');
      rowA.setAttribute('data-preview', '來自 DOM data-preview 的摘要');
      listSidebar.appendChild(rowA);
      env.bodyEl.appendChild(listSidebar);

      // 模擬 React Fiber store groups 帶 subtitle 與 lastMessage
      listSidebar.__reactFiber$test = {
        return: {
          memoizedProps: { items: [] },
          memoizedState: {
            memoizedState: [
              {
                id: 'proj-alpha',
                label: 'AlphaApp',
                kind: 'project',
                entries: [
                  {
                    cascadeId: 'conv-store-sub',
                    title: 'Store Subtitle 對話',
                    subtitle: '來自 storeMeta.subtitle 的預覽',
                    workspaceUri: 'file:///Users/dev/Projects/AlphaApp'
                  },
                  {
                    cascadeId: 'conv-store-last',
                    title: 'Store LastMessage 對話',
                    lastMessage: '來自 storeMeta.lastMessage 的預覽',
                    stepCount: 6,
                    workspaceUri: 'file:///Users/dev/Projects/AlphaApp'
                  }
                ]
              }
            ]
          }
        }
      };

      const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
      vm.runInContext(enhancerSrc, env.sandbox);
      const enhancerApi = env.sandbox.__AGEnhancer;
      const cat = enhancerApi.getSidebarCatalog();
      const byId = new Map(cat.conversations.map((c) => [c.id, c]));
      assert.equal(byId.get('conv-dom-prev')?.preview, '來自 DOM data-preview 的摘要');
      assert.equal(byId.get('conv-store-sub')?.preview, '來自 storeMeta.subtitle 的預覽');
      assert.equal(byId.get('conv-store-last')?.preview, '來自 storeMeta.lastMessage 的預覽');
      assert.equal(byId.get('conv-store-last')?.stepCount, 6);
      enhancerApi.dispose();
    } finally {
      env.cleanupTimers();
    }
  }

  // 2. 驗證 refreshActivityListConversations 多欄位預覽提取 + buildActivityFallbackPreview 純函式（zh-TW / zh-CN / en）
  {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: 'zh-TW' }
    });
    try {
      env.win.__APP_CONFIG__ = { csrfToken: 'csrf-rev10' };
      env.win.__AGEnhancer = {
        getSidebarCatalog: () => ({
          projects: [{ id: 'proj-1', name: 'SuiteRepo' }],
          convProjectMap: new Map(),
          conversations: [
            { id: 'c-list-sub', title: 'List Subtitle', projectId: 'proj-1', timeKey: 0 },
            { id: 'c-list-user', title: 'List LastUser', projectId: 'proj-1', timeKey: 0 },
            { id: 'c-traj-msg', title: 'Traj LastAssistant', projectId: 'proj-1', timeKey: 0 },
            { id: 'c-traj-sum', title: '手動註記標題', projectId: 'proj-1', timeKey: 0 }
          ],
          dockState: { unreadIds: [] }
        })
      };

      const nowMs = new Date(2026, 11, 7, 0, 40, 0).getTime();
      const mockFetch = async (url) => {
        if (url.includes('ListConversations')) {
          return {
            ok: true,
            json: async () => ({
              conversations: [
                {
                  id: 'c-list-sub',
                  title: 'List Subtitle',
                  subtitle: '副標題預覽內容',
                  updatedAt: new Date(nowMs - 600000).toISOString()
                },
                {
                  id: 'c-list-user',
                  title: 'List LastUser',
                  state: { lastUserMessage: '使用者最後提問內容', updateTime: new Date(nowMs - 300000).toISOString() }
                }
              ]
            })
          };
        }
        if (url.includes('GetAllCascadeTrajectories')) {
          return {
            ok: true,
            json: async () => ({
              trajectorySummaries: {
                'c-traj-msg': {
                  summary: 'Traj LastAssistant',
                  lastAssistantMessage: 'AI 最後回覆內容',
                  lastModifiedTime: new Date(nowMs - 120000).toISOString(),
                  stepCount: 9
                },
                'c-traj-sum': {
                  annotations: { title: '手動註記標題' },
                  summary: '與註記標題不同的系統摘要文字',
                  lastModifiedTime: new Date(nowMs - 240000).toISOString()
                }
              }
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      };
      env.sandbox.fetch = mockFetch;
      env.win.fetch = mockFetch;

      vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
      const api = env.sandbox.__AGCodexOverlay;
      const { refreshActivityListConversations, collectActivityItems, buildActivityFallbackPreview } = api.helpers;

      await refreshActivityListConversations(true);
      const items = collectActivityItems();
      const map = new Map(items.map((it) => [it.id, it]));
      assert.equal(map.get('c-list-sub')?.preview, '副標題預覽內容');
      assert.equal(map.get('c-list-user')?.preview, '使用者最後提問內容');
      assert.equal(map.get('c-traj-msg')?.preview, 'AI 最後回覆內容');
      assert.equal(map.get('c-traj-msg')?.stepCount, 9);
      assert.equal(map.get('c-traj-sum')?.preview, '與註記標題不同的系統摘要文字');

      // zh-TW 相對時間 + 工作區路徑（含跨午夜 00:40 檢視昨天 22:40）
      const fbJustNow = buildActivityFallbackPreview(
        { id: 'f1', title: '修正樣式', recencyMs: nowMs - 25000, workspaceUri: 'file:///Users/demo/Projects/SuiteRepo' },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbJustNow, '剛剛 · ~/Projects/SuiteRepo');

      const fbMins = buildActivityFallbackPreview(
        { id: 'f2', title: '檢視紀錄', recencyMs: nowMs - 12 * 60000, projectName: 'AlphaApp' },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbMins, '12 分鐘前 · AlphaApp');

      const todayNoon = new Date(2026, 11, 7, 15, 0, 0).getTime();
      const fbHours = buildActivityFallbackPreview(
        { id: 'f3', title: '上午任務', recencyMs: todayNoon - 3 * 3600000, projectName: 'AlphaApp' },
        { nowMs: todayNoon, locale: 'zh-TW' }
      );
      assert.equal(fbHours, '3 小時前 · AlphaApp');

      const yest2240 = new Date(2026, 11, 6, 22, 40, 0).getTime();
      const fbYest = buildActivityFallbackPreview(
        { id: 'f4', title: '昨夜任務', recencyMs: yest2240, projectName: 'AlphaApp' },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbYest, '昨天 22:40 · AlphaApp');

      const earlierTs = new Date(2026, 11, 4, 15, 5, 0).getTime();
      const fbEarlier = buildActivityFallbackPreview(
        { id: 'f5', title: '更早任務', recencyMs: earlierTs, projectName: 'AlphaApp' },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbEarlier, '12/04 15:05 · AlphaApp');

      // 不可重複標題本身
      const fbNoDupTitle = buildActivityFallbackPreview(
        { id: 'f6', title: 'AlphaApp', recencyMs: nowMs - 12 * 60000, projectName: 'AlphaApp' },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbNoDupTitle, '12 分鐘前');

      // 時間與工作區皆缺失時，僅在有 stepCount 或狀態說明時顯示，絕不輸出空白或重複標題
      const fbStepsStatus = buildActivityFallbackPreview(
        { id: 'f7', title: '待核准腳本', stepCount: 8, hasWaiting: true },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbStepsStatus, '8 步驟 · 等待核准');

      const fbEmpty = buildActivityFallbackPreview(
        { id: 'f8', title: '空對話', recencyMs: 0 },
        { nowMs, locale: 'zh-TW' }
      );
      assert.equal(fbEmpty, '');

      // 台灣繁中不應出現裸簡中字元
      const zhTwSamples = [fbJustNow, fbMins, fbHours, fbYest, fbEarlier, fbStepsStatus].join('\n');
      assert.equal(/分钟前|小时前|刚刚|步骤|归属|等待审批|运行中|失败/.test(zhTwSamples), false, 'zh-TW 備援預覽不可出現簡中詞彙');

      // en 雙語系驗證
      assert.equal(
        buildActivityFallbackPreview(
          { id: 'e1', title: 'Fix style', recencyMs: nowMs - 25000, workspaceUri: 'file:///Users/demo/Projects/SuiteRepo' },
          { nowMs, locale: 'en' }
        ),
        'Just now · ~/Projects/SuiteRepo'
      );
      assert.equal(
        buildActivityFallbackPreview(
          { id: 'e2', title: 'Check logs', recencyMs: nowMs - 12 * 60000, projectName: 'AlphaApp' },
          { nowMs, locale: 'en' }
        ),
        '12m ago · AlphaApp'
      );
      assert.equal(
        buildActivityFallbackPreview(
          { id: 'e3', title: 'Pending task', stepCount: 8, hasWaiting: true },
          { nowMs, locale: 'en' }
        ),
        '8 steps · Awaiting approval'
      );

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }

  // 3. DOM 切換驗證：有真實 preview 與無上游 preview 時，點擊「顯示預覽」／「摺疊預覽」均有明確視覺展開與收合差異（zh-TW 與 en）
  for (const locCase of [
    {
      locale: 'zh-TW',
      showBtn: '顯示預覽',
      foldBtn: '摺疊預覽',
      noDupTitleExpected: 'AlphaRepo',
      stepWaitingExpected: '等待核准'
    },
    {
      locale: 'en',
      showBtn: 'Show preview',
      foldBtn: 'Fold preview',
      noDupTitleExpected: 'AlphaRepo',
      stepWaitingExpected: 'Awaiting approval'
    }
  ]) {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: locCase.locale }
    });
    try {
      const headerBar = env.doc.createElement('div');
      const searchBtn = env.doc.createElement('button');
      searchBtn.setAttribute('data-testid', 'sidebar-search-button');
      headerBar.appendChild(searchBtn);

      const listWrap = env.doc.createElement('div');
      const listSidebar = env.doc.createElement('div');
      listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
      listWrap.appendChild(listSidebar);
      env.bodyEl.appendChild(headerBar);
      env.bodyEl.appendChild(listWrap);

      const nowMs = Date.now();
      env.win.__AGEnhancer = {
        getSidebarCatalog: () => ({
          projects: [{ id: 'proj-a', name: locCase.noDupTitleExpected }],
          convProjectMap: new Map([
            ['conv-real', { projectId: 'proj-a', projectName: locCase.noDupTitleExpected }],
            ['conv-fallback', { projectId: 'proj-a', projectName: locCase.noDupTitleExpected }]
          ]),
          conversations: [
            {
              id: 'conv-real',
              title: '真實預覽對話',
              projectId: 'proj-a',
              projectName: locCase.noDupTitleExpected,
              timeKey: nowMs - 120000,
              preview: '這是來自上游的真實回覆預覽'
            },
            {
              id: 'conv-fallback',
              title: '無上游預覽對話',
              projectId: 'proj-a',
              projectName: locCase.noDupTitleExpected,
              workspaceUri: 'file:///Users/dev/repos/AlphaRepo',
              timeKey: nowMs - 12 * 60000
            },
            {
              id: 'conv-step-only',
              title: '僅有步驟與狀態',
              projectId: 'outside-of-project',
              hasWaiting: true,
              stepCount: 5,
              timeKey: 0
            }
          ],
          dockState: { unreadIds: [] }
        })
      };

      vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
      const api = env.sandbox.__AGCodexOverlay;
      api.setActivityViewOpen(true);

      const panel = env.doc.getElementById('ag-activity-view');
      assert.ok(panel);

      // 初始為摺疊狀態：按鈕顯示「顯示預覽」，畫面完全不應出現 .ag-av-preview
      assert.equal(api.getActivityViewState().showPreviews, false);
      assert.ok(panel.innerHTML.includes(locCase.showBtn));
      assert.equal(panel.innerHTML.includes('class="ag-av-preview"'), false, '摺疊時不應渲染任何 .ag-av-preview');

      // 模擬點擊 #ag-av-preview-toggle 展開預覽
      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '#ag-av-preview-toggle' ? {} : null) },
        preventDefault() {},
        stopPropagation() {}
      });

      assert.equal(api.getActivityViewState().showPreviews, true);
      assert.ok(panel.innerHTML.includes(locCase.foldBtn));
      assert.ok(panel.innerHTML.includes('這是來自上游的真實回覆預覽'), '有真實 preview 時應渲染真實預覽');
      assert.equal(panel.innerHTML.includes('data-preview-kind="fallback"'), false, 'Revision 11 起禁止渲染假備援預覽');
      assert.equal(panel.innerHTML.includes('~/repos/AlphaRepo'), false, '禁止拿工作區路徑冒充對話預覽');
      assert.equal(panel.innerHTML.includes('class="ag-av-preview" data-preview-kind="fallback">無上游預覽對話<'), false);

      // 再次點擊切換回摺疊狀態：所有 .ag-av-preview 應立即消失
      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '#ag-av-preview-toggle' ? {} : null) },
        preventDefault() {},
        stopPropagation() {}
      });

      assert.equal(api.getActivityViewState().showPreviews, false);
      assert.ok(panel.innerHTML.includes(locCase.showBtn));
      assert.equal(panel.innerHTML.includes('class="ag-av-preview"'), false, '切換回摺疊後所有 .ag-av-preview 必須立即消失');

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }
});

// ============================================================================
// Test 19: Revision 11 — 動態檢視懶加載真實最後一則訊息、清除假預覽與三語系載入狀態
// ============================================================================

test('Revision 11 P0 & P1: extractLatestMessagePreviewFromSteps、展開預覽懶加載真實對話與三語系載入文案驗證', async () => {
  // 1. 純函式 extractLatestMessagePreviewFromSteps 驗證
  {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: 'zh-TW' }
    });
    try {
      vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
      const api = env.sandbox.__AGCodexOverlay;
      const { extractLatestMessagePreviewFromSteps } = api.helpers;
      assert.equal(typeof extractLatestMessagePreviewFromSteps, 'function');

      // 優先取尾段 plannerResponse.modifiedResponse / response，忽略 thinking 與 toolCalls
      const aiPreview = extractLatestMessagePreviewFromSteps([
        { userInput: { items: [{ text: '使用者提問' }] } },
        { plannerResponse: { response: '較早的回覆內容' } },
        {
          plannerResponse: {
            modifiedResponse: '## **最後結論**\n```js\nconst ok = true;\n```\n已完成修正與測試。',
            response: '原始未修改回覆',
            thinking: '這是內部思考，不應出現在預覽'
          }
        },
        { plannerResponse: { thinking: '純思考步驟', toolCalls: [{ name: 'read_file' }] } }
      ]);
      assert.equal(aiPreview, '最後結論 const ok = true; 已完成修正與測試。');
      assert.equal(aiPreview.includes('內部思考'), false);
      assert.equal(aiPreview.includes('**'), false);
      assert.equal(aiPreview.includes('```'), false);
      assert.equal(aiPreview.includes('##'), false);

      // modifiedResponse 為空時退回 response
      const respPreview = extractLatestMessagePreviewFromSteps([
        { plannerResponse: { modifiedResponse: '   ', response: '**摘要**\n已更新三個檔案', thinking: '忽略' } }
      ]);
      assert.equal(respPreview, '摘要 已更新三個檔案');

      // 尾段無 AI 回覆時退回 userInput.items，並移除 <user_request> 與 <additional_metadata>
      const userFallback = extractLatestMessagePreviewFromSteps([
        {
          userInput: {
            items: [
              {
                text:
                  '<user_request>\n### 請協助排查 **Codex 預覽** 問題\n```ts\ncheck()\n```\n</user_request>\n<additional_metadata>\nThe current local time is: 2026-12-07\n</additional_metadata>'
              }
            ]
          }
        },
        { plannerResponse: { thinking: '還在思考中', toolCalls: [{ name: 'grep' }] } }
      ]);
      assert.equal(userFallback, '請協助排查 Codex 預覽 問題 check()');
      assert.equal(userFallback.includes('<user_request>'), false);
      assert.equal(userFallback.includes('</user_request>'), false);
      assert.equal(userFallback.includes('<additional_metadata>'), false);
      assert.equal(userFallback.includes('2026-12-07'), false);

      // 超過 160 字元應截斷
      const longText = '測試文字'.repeat(60);
      const truncated = extractLatestMessagePreviewFromSteps([{ plannerResponse: { response: longText } }]);
      assert.ok(truncated.length <= 160, `預覽截斷長度應 <= 160，實際為 ${truncated.length}`);
      assert.ok(truncated.endsWith('…'));

      // 僅有 thinking / toolCalls / 空步驟時回傳空字串
      assert.equal(extractLatestMessagePreviewFromSteps([{ plannerResponse: { thinking: 'only thinking' } }]), '');
      assert.equal(extractLatestMessagePreviewFromSteps([]), '');

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }

  // 2. 摺疊時不發 GetCascadeTrajectorySteps、展開時才懶加載、補查 stepOffset:0、空對話不渲染且不重複專案名
  {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: 'zh-TW' }
    });
    try {
      const headerBar = env.doc.createElement('div');
      const searchBtn = env.doc.createElement('button');
      searchBtn.setAttribute('data-testid', 'sidebar-search-button');
      headerBar.appendChild(searchBtn);

      const listWrap = env.doc.createElement('div');
      const listSidebar = env.doc.createElement('div');
      listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
      listWrap.appendChild(listSidebar);
      env.bodyEl.appendChild(headerBar);
      env.bodyEl.appendChild(listWrap);

      env.win.__APP_CONFIG__ = { csrfToken: 'csrf-rev11' };
      const nowMs = Date.now();
      env.win.__AGEnhancer = {
        getSidebarCatalog: () => ({
          projects: [
            { id: 'proj-x', name: 'XBoard 整合專案' },
            { id: 'proj-y', name: 'AICommandCenter' }
          ],
          convProjectMap: new Map([
            ['conv-ai', { projectId: 'proj-x', projectName: 'XBoard 整合專案' }],
            ['conv-offset0', { projectId: 'proj-y', projectName: 'AICommandCenter' }],
            ['conv-empty', { projectId: 'proj-x', projectName: 'XBoard 整合專案' }],
            ['conv-upstream', { projectId: 'proj-y', projectName: 'AICommandCenter' }]
          ]),
          conversations: [
            {
              id: 'conv-ai',
              title: 'AI 結尾對話',
              projectId: 'proj-x',
              projectName: 'XBoard 整合專案',
              workspaceUri: 'file:///Users/dev/Projects/XBoard',
              stepCount: 24,
              timeKey: nowMs - 60000
            },
            {
              id: 'conv-offset0',
              title: '補查 Offset0 對話',
              projectId: 'proj-y',
              projectName: 'AICommandCenter',
              stepCount: 30,
              timeKey: nowMs - 120000
            },
            {
              id: 'conv-empty',
              title: '純思考無文字對話',
              projectId: 'proj-x',
              projectName: 'XBoard 整合專案',
              stepCount: 4,
              timeKey: nowMs - 180000
            },
            {
              id: 'conv-upstream',
              title: '已有上游預覽',
              projectId: 'proj-y',
              projectName: 'AICommandCenter',
              preview: '上游已提供的真實摘要',
              stepCount: 10,
              timeKey: nowMs - 30000
            }
          ],
          dockState: { unreadIds: [] }
        })
      };

      const stepRequests = [];
      const pendingResolvers = [];
      const mockFetch = (url, init) => {
        if (String(url).includes('GetCascadeTrajectorySteps')) {
          const body = JSON.parse(init?.body || '{}');
          stepRequests.push({
            cascadeId: body.cascadeId,
            stepOffset: body.stepOffset,
            trajectoryVerbosity: body.trajectoryVerbosity,
            csrf: init?.headers?.['x-codeium-csrf-token']
          });
          return new Promise((resolve) => {
            pendingResolvers.push(() => {
              if (body.cascadeId === 'conv-ai') {
                resolve({
                  ok: true,
                  json: async () => ({
                    steps: [
                      { userInput: { items: [{ text: '問題' }] } },
                      { plannerResponse: { modifiedResponse: '已修正動態檢視預覽為真實對話內容。' } }
                    ]
                  })
                });
                return;
              }
              if (body.cascadeId === 'conv-offset0') {
                if (body.stepOffset > 0) {
                  resolve({ ok: true, json: async () => ({ steps: [] }) });
                } else {
                  resolve({
                    ok: true,
                    json: async () => ({
                      steps: [
                        {
                          userInput: {
                            items: [{ text: '<user_request>**請協助檢查** offset 補查邏輯</user_request>' }]
                          }
                        }
                      ]
                    })
                  });
                }
                return;
              }
              if (body.cascadeId === 'conv-empty') {
                resolve({
                  ok: true,
                  json: async () => ({
                    steps: [{ plannerResponse: { thinking: '僅有思考與工具', toolCalls: [{ name: 'ls' }] } }]
                  })
                });
                return;
              }
              resolve({ ok: true, json: async () => ({ steps: [] }) });
            });
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      };
      env.sandbox.fetch = mockFetch;
      env.win.fetch = mockFetch;

      vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
      const api = env.sandbox.__AGCodexOverlay;
      api.setActivityViewOpen(true);

      const panel = env.doc.getElementById('ag-activity-view');
      assert.ok(panel);

      // 展開預覽前：絕不可發送 GetCascadeTrajectorySteps 請求
      assert.equal(api.getActivityViewState().showPreviews, false);
      assert.equal(stepRequests.length, 0, '預覽摺疊時不得發送 GetCascadeTrajectorySteps');
      assert.equal(panel.innerHTML.includes('class="ag-av-preview"'), false);

      // 點擊展開預覽：立即顯示載入文案並觸發第一波請求
      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '#ag-av-preview-toggle' ? {} : null) },
        preventDefault() {},
        stopPropagation() {}
      });

      assert.equal(api.getActivityViewState().showPreviews, true);
      assert.ok(panel.innerHTML.includes('data-preview-kind="loading"'), '背景懶加載期間應顯示 loading 預覽');
      assert.ok(panel.innerHTML.includes('載入預覽中…'));

      // 推進所有待決的 GetCascadeTrajectorySteps 回應（含 stepOffset: 0 補查）
      for (let round = 0; round < 6 && pendingResolvers.length > 0; round++) {
        const batch = pendingResolvers.splice(0, pendingResolvers.length);
        batch.forEach((fn) => fn());
        await new Promise((r) => setTimeout(r, 20));
      }
      await new Promise((r) => setTimeout(r, 80));

      // 驗證 RPC 參數與補查行為
      const aiReq = stepRequests.find((r) => r.cascadeId === 'conv-ai');
      assert.ok(aiReq);
      assert.equal(aiReq.stepOffset, 8, 'stepCount=24 時應從 stepOffset=8 開始拉取');
      assert.equal(aiReq.trajectoryVerbosity, 3);
      assert.equal(aiReq.csrf, 'csrf-rev11');

      const offsetReqs = stepRequests.filter((r) => r.cascadeId === 'conv-offset0');
      assert.deepEqual(
        offsetReqs.map((r) => r.stepOffset),
        [14, 0],
        '帶 stepOffset > 0 回傳空陣列時應以 stepOffset: 0 補查一次'
      );
      assert.equal(
        stepRequests.some((r) => r.cascadeId === 'conv-upstream'),
        false,
        '已有上游 preview 的對話不應重複發送 GetCascadeTrajectorySteps'
      );

      // 驗證畫面渲染結果
      assert.equal(panel.innerHTML.includes('data-preview-kind="loading"'), false, '載入完成後不應殘留 loading 文案');
      assert.equal(panel.innerHTML.includes('data-preview-kind="fallback"'), false, '禁止渲染假日期/專案名備援預覽');
      assert.ok(panel.innerHTML.includes('<div class="ag-av-preview">已修正動態檢視預覽為真實對話內容。</div>'));
      assert.ok(panel.innerHTML.includes('<div class="ag-av-preview">請協助檢查 offset 補查邏輯</div>'));
      assert.ok(panel.innerHTML.includes('<div class="ag-av-preview">上游已提供的真實摘要</div>'));

      // 空對話卡片（conv-empty）在「已查完但確實無文字」時不得渲染 .ag-av-preview
      const emptyCardIdx = panel.innerHTML.indexOf('data-cascade-id="conv-empty"');
      const nextCardIdx = panel.innerHTML.indexOf('data-cascade-id="', emptyCardIdx + 20);
      const emptyCardHtml =
        nextCardIdx > emptyCardIdx ? panel.innerHTML.slice(emptyCardIdx, nextCardIdx) : panel.innerHTML.slice(emptyCardIdx);
      assert.equal(emptyCardHtml.includes('class="ag-av-preview"'), false, '空對話查完後不應渲染 .ag-av-preview');
      assert.equal(emptyCardHtml.includes('僅有思考與工具'), false);

      // 切回篩選再切回全部：已快取與 previewEmpty 的卡片不可重複打 RPC
      const countBeforeFilter = stepRequests.length;
      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '[data-av-filter]' ? { getAttribute: () => 'all' } : null) },
        preventDefault() {},
        stopPropagation() {}
      });
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(stepRequests.length, countBeforeFilter, '已快取或標記為空的對話不應重複發送 steps RPC');

      // 摺疊預覽：所有 .ag-av-preview 必須立即消失
      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '#ag-av-preview-toggle' ? {} : null) },
        preventDefault() {},
        stopPropagation() {}
      });
      assert.equal(api.getActivityViewState().showPreviews, false);
      assert.equal(panel.innerHTML.includes('class="ag-av-preview"'), false, '摺疊後所有 .ag-av-preview 必須立即消失');

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }

  // 3. 三語系載入文案（zh-TW / zh-CN / en）與 zh-TW 無裸簡中字元檢查 + 單批上限 24 張 & 並發 <= 4
  for (const locCase of [
    { locale: 'zh-TW', expectedLoading: '載入預覽中…' },
    { locale: 'zh-CN', expectedLoading: '加载预览中…' },
    { locale: 'en', expectedLoading: 'Loading preview…' }
  ]) {
    const env = createFusionDomEnv({
      initialStorage: { ag_suite_locale: locCase.locale }
    });
    try {
      const headerBar = env.doc.createElement('div');
      const searchBtn = env.doc.createElement('button');
      searchBtn.setAttribute('data-testid', 'sidebar-search-button');
      headerBar.appendChild(searchBtn);
      const listWrap = env.doc.createElement('div');
      const listSidebar = env.doc.createElement('div');
      listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
      listWrap.appendChild(listSidebar);
      env.bodyEl.appendChild(headerBar);
      env.bodyEl.appendChild(listWrap);

      env.win.__APP_CONFIG__ = { csrfToken: 'csrf-cap' };
      const nowMs = Date.now();
      const manyConvs = Array.from({ length: 30 }, (_, idx) => ({
        id: `conv-batch-${idx}`,
        title: `Batch ${idx}`,
        projectId: 'proj-b',
        projectName: 'BatchProj',
        timeKey: nowMs - idx * 1000
      }));
      env.win.__AGEnhancer = {
        getSidebarCatalog: () => ({
          projects: [{ id: 'proj-b', name: 'BatchProj' }],
          convProjectMap: new Map(),
          conversations: manyConvs,
          dockState: { unreadIds: [] }
        })
      };

      let inFlight = 0;
      let maxInFlight = 0;
      const fetchedIds = [];
      const mockFetch = async (url, init) => {
        if (String(url).includes('GetCascadeTrajectorySteps')) {
          const body = JSON.parse(init?.body || '{}');
          fetchedIds.push(body.cascadeId);
          inFlight++;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          await new Promise((r) => setTimeout(r, 8));
          inFlight--;
          return {
            ok: true,
            json: async () => ({
              steps: [{ plannerResponse: { response: `Reply for ${body.cascadeId}` } }]
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      };
      env.sandbox.fetch = mockFetch;
      env.win.fetch = mockFetch;

      vm.runInContext(CODEX_OVERLAY_SRC, env.sandbox);
      const api = env.sandbox.__AGCodexOverlay;
      api.setActivityViewOpen(true);
      const panel = env.doc.getElementById('ag-activity-view');

      panel.dispatchEvent({
        type: 'click',
        target: { closest: (sel) => (sel === '#ag-av-preview-toggle' ? {} : null) },
        preventDefault() {},
        stopPropagation() {}
      });

      assert.ok(panel.innerHTML.includes(locCase.expectedLoading), `${locCase.locale} 應顯示載入文案 ${locCase.expectedLoading}`);
      if (locCase.locale === 'zh-TW') {
        assert.equal(/加载|预览/.test(locCase.expectedLoading), false, 'zh-TW 載入文案不可含裸簡中字元');
      }

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(fetchedIds.length, 24, '單次展開最多應先拉取前 24 張可見卡片');
      assert.ok(maxInFlight >= 1 && maxInFlight <= 4, `並發數應 <= 4，實際 maxInFlight=${maxInFlight}`);

      api.dispose();
    } finally {
      env.cleanupTimers();
    }
  }
});
