'use strict';

const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { isSuiteDisabled, resolveActiveCdpTarget } = require('../asar-engine');
const { installSuiteSettingsSwitch } = require('./suite-settings-switch');

const run = promisify(execFile);
const worldName = 'AntigravitySuiteSettings';
const bindingName = '__agSuiteSettingsToggle';

function readToggle(message, session) {
  const params = message.params;
  if (message.method !== 'Runtime.bindingCalled' || !session.contextId ||
      params?.name !== bindingName || params.executionContextId !== session.contextId) return null;
  try {
    const payload = JSON.parse(params.payload);
    return payload.token === session.token && typeof payload.enabled === 'boolean' ? payload.enabled : null;
  } catch {
    return null;
  }
}

function openSession(target, port, onToggle, onClose) {
  const endpoint = new URL(target.webSocketDebuggerUrl);
  if (endpoint.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(endpoint.hostname) ||
      Number(endpoint.port) !== port || !endpoint.pathname.startsWith('/devtools/page/')) {
    throw new Error('Invalid Antigravity debug window');
  }
  const socket = new WebSocket(endpoint);
  const pending = new Map();
  const session = { contextId: null, token: null, ready: false, initialized: false, socket, call };
  let sequence = 0;

  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Antigravity debug window closed'));
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Antigravity settings timeout: ${method}`));
      }, 3000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  socket.addEventListener('open', () => { session.ready = true; });
  socket.addEventListener('close', () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error('Antigravity debug window closed'));
    }
    pending.clear();
    onClose(session);
  });
  socket.addEventListener('error', () => socket.close());
  socket.addEventListener('message', ({ data }) => {
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message.id) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error || message.result?.exceptionDetails) request.reject(new Error('Antigravity settings script failed'));
      else request.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.executionContextsCleared' ||
        (message.method === 'Runtime.executionContextDestroyed' && message.params?.executionContextId === session.contextId)) {
      session.contextId = null;
      return;
    }
    const enabled = readToggle(message, session);
    if (enabled !== null) onToggle(enabled);
  });
  return session;
}

async function installControl(session, state) {
  if (!session.initialized) {
    await session.call('Runtime.enable');
    await session.call('Runtime.addBinding', { name: bindingName, executionContextName: worldName });
    session.initialized = true;
  }
  const { frameTree: { frame } } = await session.call('Page.getFrameTree');
  if (!/^https?:\/\/127\.0\.0\.1:\d+\//.test(frame.url)) return;
  const { executionContextId } = await session.call('Page.createIsolatedWorld', { frameId: frame.id, worldName });
  session.token = randomUUID();
  session.contextId = executionContextId;
  await session.call('Runtime.evaluate', {
    contextId: executionContextId,
    expression: `(${installSuiteSettingsSwitch})(${JSON.stringify(bindingName)}, ${JSON.stringify(session.token)}, ${JSON.stringify(state)})`
  });
}

function startSettingsControl(command, options, {
  runCommand = run,
  findTargets = resolveActiveCdpTarget,
  connectSession = openSession,
  isDisabled = isSuiteDisabled,
  scanIntervalMs = 1200
} = {}) {
  const sessions = new Map();
  let state = null;
  let scanning = false;
  let stopping = false;
  let lastStateCheck = 0;
  let lastWindowCheck = 0;
  let enableDeadline = 0;

  async function sendState(session) {
    if (!session.contextId) return;
    await session.call('Runtime.evaluate', {
      contextId: session.contextId,
      expression: `globalThis.__agSuiteSettingsControl?.update(${JSON.stringify(state)})`
    }).catch(() => { session.contextId = null; });
  }

  async function readEnabled() {
    if (isDisabled()) return false;
    const mounted = await readMounted();
    if (mounted !== null) return mounted;
    const { stdout } = await runCommand('/bin/bash', [command, 'suite-state'], { timeout: 8000 });
    return stdout.trim() === 'on';
  }

  async function readMounted() {
    const checks = await Promise.all([...sessions.values()].filter((session) => session.ready).map(async (session) => {
      try {
        const response = await session.call('Runtime.evaluate', {
          expression: 'Boolean(window.__AGContextMeter && window.__AGContextMeterLive?.port && window.__AGCodexOverlay?.isAlive?.())',
          returnByValue: true
        });
        return response.result?.value ?? null;
      } catch {
        return null;
      }
    }));
    return checks.some((mounted) => mounted === true) ? true : checks.includes(false) ? false : null;
  }

  async function refreshState() {
    const before = state;
    if (enableDeadline) {
      const mounted = await readMounted();
      if (stopping || state !== before) return;
      if (mounted === true && !isDisabled()) {
        state = { enabled: true, busy: false, message: '' };
      } else if (Date.now() >= enableDeadline) {
        state = { enabled: false, busy: false, message: 'Suite 尚未掛載，請再試一次。' };
      }
      if (state !== before) enableDeadline = 0;
    } else if (!before || (!before.busy && Date.now() - lastStateCheck >= 5000)) {
      const enabled = await readEnabled();
      if (stopping || state !== before) return;
      if (!before || before.enabled !== enabled) state = { enabled, busy: false, message: '' };
      lastStateCheck = Date.now();
    }
    if (state !== before) {
      lastStateCheck = Date.now();
      await Promise.all([...sessions.values()].map(sendState));
    }
  }

  async function toggle(enabled) {
    if (!state || state.busy) return;
    if (state.enabled === enabled) {
      await Promise.all([...sessions.values()].map(sendState));
      return;
    }
    state = { ...state, busy: true, requestedEnabled: enabled, message: '' };
    await Promise.all([...sessions.values()].map(sendState));
    let failure = false;
    try {
      const args = enabled ? ['suite-on', '--defer-attach'] : ['suite-off'];
      await runCommand('/bin/bash', [command, ...args, ...options], { timeout: 15000 });
      if (enabled) {
        enableDeadline = Date.now() + 25000;
        return;
      }
    } catch (error) {
      failure = true;
      console.error(error.stderr || error.stdout || error.message);
    }
    let enabledAfter = failure ? state.enabled : enabled;
    try { enabledAfter = await readEnabled(); } catch { failure = true; }
    state = { enabled: enabledAfter, busy: false, message: failure ? '切換未完成，請再試一次。' : '' };
    lastStateCheck = Date.now();
    await Promise.all([...sessions.values()].map(sendState));
  }

  async function scan() {
    if (scanning || stopping) return;
    scanning = true;
    try {
      const { port, targets } = await findTargets({ timeoutMs: 1200 });
      const activeIds = new Set(targets.map(({ id }) => id));
      for (const [id, session] of sessions) {
        if (!activeIds.has(id)) session.socket.close();
      }
      if (!targets.length) {
        if (enableDeadline) await refreshState();
        if (Date.now() - lastWindowCheck >= 4000) {
          lastWindowCheck = Date.now();
          await runCommand('/bin/bash', [command, '_settings-prepare-window'], { timeout: 30000 });
        }
        return;
      }
      await refreshState();
      if (stopping) return;
      await Promise.all(targets.map(async (target) => {
        try {
          let session = sessions.get(target.id);
          if (!session) {
            session = connectSession(target, port, toggle, (closed) => {
              if (sessions.get(target.id) === closed) sessions.delete(target.id);
            });
            sessions.set(target.id, session);
          }
          if (session.ready && !session.contextId) await installControl(session, state);
        } catch (error) {
          const session = sessions.get(target.id);
          if (session) session.socket.close();
          console.error(error.message);
        }
      }));
    } catch (error) {
      console.error(error.stderr || error.message);
    } finally {
      scanning = false;
    }
  }

  const timer = setInterval(scan, scanIntervalMs);
  void scan();
  return async () => {
    stopping = true;
    clearInterval(timer);
    await Promise.all([...sessions.values()].map(async (session) => {
      if (session.contextId) {
        await session.call('Runtime.evaluate', {
          contextId: session.contextId, expression: 'globalThis.__agSuiteSettingsControl?.dispose()'
        }).catch(() => {});
      }
      session.socket.close();
    }));
  };
}

if (require.main === module) {
  const [command, ...options] = process.argv.slice(2);
  if (!command) throw new Error('Missing Antigravity Suite command path');
  const stop = startSettingsControl(command, options);
  const shutdown = () => { void stop().finally(() => process.exit()); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

module.exports = { readToggle, startSettingsControl };
