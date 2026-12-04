'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const vm = require('node:vm');
const { readToggle, startSettingsControl } = require('../scripts/macos-suite-settings-control');
const { installSuiteSettingsSwitch } = require('../scripts/suite-settings-switch');

test('the Settings switch can re-enable Suite and only accepts a trusted click', () => {
  const elements = [];
  const requests = [];
  let observed;
  let sidebarOpen = false;
  let overlayAvailable = false;
  let overlayPageOpen = false;
  let insertedAfter;
  const sidebar = { addEventListener() {}, removeEventListener() {}, toggleAttribute() {} };
  const navGroup = { parentElement: sidebar };
  const wrap = (name, parentElement) => ({
    parentElement, matches: () => false,
    after(host) { insertedAfter = name; host.isConnected = true; }
  });
  const general = { parentElement: wrap('General', navGroup), closest: () => null };
  const browser = { parentElement: wrap('Browser', navGroup), closest: () => null };
  const suitePage = { parentElement: wrap('Suite appearance', navGroup), closest: () => ({}) };
  const project = { parentElement: wrap('Project settings', {}), closest: () => null };
  sidebar.querySelectorAll = () => [general, browser, suitePage, project];
  function connect(element, connected) {
    element.isConnected = connected;
    for (const child of element.children) connect(child, connected);
  }
  const makeElement = (tag) => {
    const element = {
      tag, attributes: {}, children: [], isConnected: false,
      style: { setProperty(key, value) { this[key] = value; } },
      setAttribute(key, value) { this.attributes[key] = value; },
      append(...children) {
        for (const child of children) {
          child.remove();
          child.parent = this;
          this.children.push(child);
          connect(child, this.isConnected);
        }
      },
      prepend(child) {
        this.append(child);
        this.children.unshift(this.children.pop());
      },
      get firstElementChild() { return this.children[0]; },
      get parentElement() { return this.parent || null; },
      toggleAttribute(key, value) { this.attributes[key] = value; },
      attachShadow() { return makeElement('shadow'); },
      addEventListener(name, callback) { this[name] = callback; },
      remove() {
        if (this.parent) {
          this.parent.children = this.parent.children.filter((child) => child !== this);
          this.parent = null;
        }
        connect(this, false);
      }
    };
    elements.push(element);
    return element;
  };
  const rightPane = makeElement('pane');
  rightPane.isConnected = true;
  const advancedSections = makeElement('sections');
  advancedSections.isConnected = true;
  const activeNav = { toggleAttribute() {}, removeAttribute() {}, click() { overlayPageOpen = true; observed(); } };
  const dialog = {
    querySelector: () => overlayAvailable ? advancedSections : null,
    hasAttribute: () => overlayPageOpen
  };
  sidebar.querySelector = () => overlayAvailable ? activeNav : null;
  sidebar.closest = (selector) => selector === '.settings-modal-container' ? dialog : { children: [sidebar, rightPane] };
  const world = vm.createContext({
    getComputedStyle: () => ({ padding: '4px 8px', margin: '0px 8px', borderRadius: '8px', lineHeight: '22px' }),
    document: {
      documentElement: {},
      head: makeElement('head'),
      querySelector: () => sidebarOpen ? sidebar : null,
      getElementById: () => null,
      createElement: makeElement
    },
    MutationObserver: class {
      constructor(callback) { observed = callback; }
      observe() {}
      disconnect() {}
    },
    __agSuiteSettingsToggle: (payload) => requests.push(JSON.parse(payload))
  });
  vm.runInContext(`(${installSuiteSettingsSwitch})('__agSuiteSettingsToggle', 'token', { enabled: false, busy: false })`, world);
  const host = elements.find((el) => el.id === 'ag-suite-master-switch');
  const button = elements.find((el) => el.attributes.role === 'switch');
  assert.equal(host.isConnected, false, 'no toggle outside Settings');
  sidebarOpen = true;
  observed();
  assert.equal(host.isConnected, true);
  assert.equal(insertedAfter, 'Browser');
  const fallbackNav = elements.find((el) => el.id === 'ag-suite-standby-nav');
  const fallbackPane = elements.find((el) => el.id === 'ag-suite-standby-pane');
  assert.equal(fallbackNav.textContent, 'Antigravity Suite');
  assert.equal(fallbackPane.hidden, true, 'the switch is inside the settings page');
  assert.equal(fallbackNav.style.margin, '0px 8px');
  assert.equal(fallbackNav.style.padding, '4px 8px');
  fallbackNav.click();
  assert.equal(fallbackPane.hidden, false);
  assert.equal(button.attributes['aria-label'], '啟用 Antigravity Suite');
  assert.equal(button.attributes['aria-checked'], 'false');
  button.click({ isTrusted: false });
  assert.deepEqual(requests, []);
  button.click({ isTrusted: true });
  button.click({ isTrusted: true });
  assert.deepEqual(requests, [{ token: 'token', enabled: true }]);
  assert.ok(elements.some((el) => el.tag === 'small' && el.textContent === '正在啟用 Antigravity Suite…'));
  overlayAvailable = true;
  observed();
  world.__agSuiteSettingsControl.update({ enabled: true, busy: false });
  assert.equal(fallbackNav.isConnected, false, 'enabled Suite owns the only settings tab');
  assert.equal(advancedSections.firstElementChild, host, 'the master switch sits before enabled features');
  assert.equal(button.attributes['aria-checked'], 'true');
  button.click({ isTrusted: true });
  assert.deepEqual(requests[1], { token: 'token', enabled: false });
  overlayAvailable = false;
  overlayPageOpen = false;
  observed();
  world.__agSuiteSettingsControl.update({ enabled: false, busy: false });
  assert.equal(fallbackPane.hidden, false, 'the settings tab stays open after disabling Suite');
  assert.equal(host.parent.parent, fallbackPane);
  world.__agSuiteSettingsControl.dispose();
  assert.equal(host.isConnected, false);
});

test('only the isolated Settings connection may request either toggle state', () => {
  const session = { contextId: 7, token: 'token' };
  const event = (executionContextId, payload) => ({
    method: 'Runtime.bindingCalled',
    params: { name: '__agSuiteSettingsToggle', executionContextId, payload: JSON.stringify(payload) }
  });
  assert.equal(readToggle(event(7, { token: 'token', enabled: false }), session), false);
  assert.equal(readToggle(event(7, { token: 'token', enabled: true }), session), true);
  assert.equal(readToggle(event(8, { token: 'token', enabled: true }), session), null);
  assert.equal(readToggle(event(7, { token: 'wrong', enabled: true }), session), null);
  assert.equal(readToggle(event(7, { token: 'token', enabled: 'suite-on' }), session), null);
});

test('the switch follows live mounting after the enable request has been accepted', async (t) => {
  const updates = [];
  const commands = [];
  let attached = false;
  let mountChecks = 0;
  let requestToggle;
  const session = {
    ready: true,
    socket: { close() {} },
    async call(method, params) {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame', url: 'https://127.0.0.1:1234/' } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
      if (params?.returnByValue) {
        mountChecks++;
        return { result: { value: attached } };
      }
      const stateUpdate = params?.expression?.match(/^globalThis\.__agSuiteSettingsControl\?\.update\((.*)\)$/);
      if (stateUpdate) updates.push(JSON.parse(stateUpdate[1]));
      return {};
    }
  };
  const stop = startSettingsControl('/mock/ag-context-meter', [], {
    scanIntervalMs: 5,
    isDisabled: () => false,
    findTargets: async () => ({ port: 1234, targets: [{ id: 'window' }] }),
    runCommand: async (_executable, args) => {
      commands.push(args.slice(1));
      return { stdout: args[1] === 'suite-state' ? 'off\n' : '' };
    },
    connectSession(_target, _port, toggle) {
      requestToggle = toggle;
      return session;
    }
  });
  t.after(stop);
  const until = async (condition) => {
    const deadline = Date.now() + 1500;
    while (!condition() && Date.now() < deadline) await delay(5);
    assert.ok(condition(), 'controller did not reach the expected state');
  };
  await until(() => session.contextId === 7);
  await requestToggle(true);
  assert.ok(commands.some((args) => args.join(' ') === 'suite-on --defer-attach'));
  await until(() => mountChecks >= 2);
  assert.deepEqual(updates.at(-1), { enabled: false, busy: true, requestedEnabled: true, message: '' });
  attached = true;
  await until(() => updates.at(-1)?.enabled);
  assert.deepEqual(updates.at(-1), { enabled: true, busy: false, message: '' });
});

test('Suite off persists, removes both overlays, and Suite on only restores Suite', { skip: process.platform !== 'darwin' }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-suite-switch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'app');
  const bin = path.join(root, 'bin');
  const agents = path.join(root, 'Library', 'LaunchAgents');
  for (const dir of [app, bin, agents]) fs.mkdirSync(dir, { recursive: true });

  const suiteLabel = 'com.test.ag-live-helper';
  const legacyLabel = 'com.antigravity.codex-theme';
  const marker = path.join(root, '.config', 'antigravity-context-meter', 'suite-disabled');
  const log = path.join(root, 'cleanup.log');
  for (const label of [suiteLabel, legacyLabel]) {
    fs.writeFileSync(path.join(agents, label + '.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>RunAtLoad</key><true/></dict></plist>');
    fs.writeFileSync(path.join(root, label + '.loaded'), '');
  }
  fs.writeFileSync(path.join(bin, 'launchctl'), `#!/bin/bash
label="${'\$'}{2##*/}"
case "$1" in
  print)
    if [ -f "$HOME/$label.unloading" ]; then
      rm -f "$HOME/$label.unloading" "$HOME/$label.loaded"
      exit 0
    fi
    test -f "$HOME/$label.loaded"
    ;;
  bootout) if [ -f "$HOME/$label.loaded" ]; then touch "$HOME/$label.unloading"; fi ;;
  disable) touch "$HOME/$label.disabled" ;;
  enable) rm -f "$HOME/$label.disabled" ;;
  bootstrap) label="${'\$'}{3##*/}"; touch "$HOME/${'\$'}{label%.plist}.loaded" ;;
esac
`, { mode: 0o755 });
  for (const command of ['pgrep', 'pkill']) {
    fs.writeFileSync(path.join(bin, command), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  }
  fs.writeFileSync(path.join(app, 'cli.js'), `
if (process.argv[2] === 'live') require('node:fs').appendFileSync(process.env.TEST_CLEANUP_LOG, 'live\\n');
console.log(JSON.stringify({ liveWindow: {} }));
`);
  fs.writeFileSync(path.join(app, 'asar-engine.js'), `
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
let suiteActive = true;
global.window = {
  __AGCodexOverlay: {
    isAlive: () => suiteActive,
    dispose: () => { suiteActive = false; fs.appendFileSync(process.env.TEST_CLEANUP_LOG, 'suite\\n'); }
  },
  __ag_cleanup_fns: [() => fs.appendFileSync(process.env.TEST_CLEANUP_LOG, 'legacy\\n')]
};
global.document = { getElementById: () => suiteActive };
global.WebSocket = class extends EventEmitter {
  constructor() { super(); setImmediate(() => this.emit('open')); }
  addEventListener(name, callback) { this.on(name, callback); }
  send(body) {
    const request = JSON.parse(body);
    const value = require('node:vm').runInThisContext(request.params.expression);
    this.emit('message', { data: JSON.stringify({ id: request.id, result: { result: { value } } }) });
  }
  close() {}
};
exports.resolveActiveCdpTarget = async () => ({ targets: process.env.TEST_CONNECTED ? [{ webSocketDebuggerUrl: 'mock' }] : [] });
exports.inspectAntigravityHostProcess = () => ({ running: false });
`);
  const env = {
    ...process.env,
    HOME: root,
    TMPDIR: root,
    PATH: [bin, path.dirname(process.execPath), process.env.PATH].join(':'),
    AG_DEFAULT_NODE_PATHS: '',
    AG_SUITE_DIR: app,
    AG_LIVE_LABEL: suiteLabel,
    TEST_CLEANUP_LOG: log
  };
  const command = path.resolve(__dirname, '../bin/ag-context-meter');
  const run = (name, connected = false, expected = 0, args = []) => {
    const result = spawnSync('/bin/bash', [command, name, ...args], {
      env: { ...env, TEST_CONNECTED: connected ? '1' : '' }, encoding: 'utf8', timeout: 10000
    });
    assert.equal(result.status, expected, result.stderr || result.error?.message);
    return result.stdout.trim();
  };

  assert.equal(run('suite-state'), 'on');
  run('stop', true);
  assert.equal(fs.readFileSync(log, 'utf8'), 'suite\n');
  assert.ok(!fs.existsSync(marker));

  run('suite-off', true);
  assert.equal(fs.readFileSync(log, 'utf8'), 'suite\nlegacy\nsuite\n');
  assert.ok(fs.existsSync(marker));
  assert.ok(fs.existsSync(path.join(root, suiteLabel + '.disabled')));
  assert.ok(fs.existsSync(path.join(root, legacyLabel + '.disabled')));
  assert.equal(run('suite-state'), 'off');
  run('_auto-trigger');
  run('live', false, 1);

  run('suite-on');
  assert.ok(!fs.existsSync(marker));
  assert.ok(!fs.existsSync(path.join(root, suiteLabel + '.disabled')));
  assert.equal(run('suite-state'), 'on');
  assert.ok(!fs.existsSync(path.join(root, legacyLabel + '.loaded')));

  run('suite-off');
  run('suite-on', true, 0, ['--defer-attach', '--no-remote']);
  assert.ok(!fs.existsSync(marker));
  assert.equal(run('suite-state'), 'on');
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /live/);
  assert.match(fs.readFileSync(path.join(agents, suiteLabel + '.plist'), 'utf8'), /<key>AG_DISABLE_MOBILE_REMOTE<\/key>\s*<string>1<\/string>/);
});
