'use strict';
/**
 * Antigravity 统一模块管理与配置中心 (modules-config.js)
 * 职责：
 * 1. 统一管理 ContextMeter、Chinese (汉化)、ProxyNoTun (免 TUN 代理) 三大独立子模块的配置与状态；
 * 2. 提供旧独立版 (AntigravityProxyNoTun, AntigravityChinese) 的平滑识别与迁移合并；
 * 3. 提供跨模块分层网络连通性探测 (配置合法性、本地代理可达、实际外网可用、模型请求通过)；
 * 4. 提供基于文件锁的安装/改写并发互斥机制。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { getStateDir } = require('./asar-engine');

const SCHEMA_VERSION = '0.8.5';
const PROJECT_VERSION = '0.8.5';

const DEFAULT_CONFIG = {
  schemaVersion: SCHEMA_VERSION,
  modules: {
    meter: {
      enabled: true
    },
    chinese: {
      enabled: false,
      language: 'en', // 'zh-CN' | 'zh-TW' | 'en'
      brandTitle: 'english', // 'english' | 'hidden' | 'translated'
      desktopOnly: true,
      lastUpdated: null
    },
    proxy: {
      enabled: false,
      proxyUrl: 'http://127.0.0.1:7897',
      bypassList: 'localhost,127.0.0.1,::1,127.0.0.0/8,10.0.0.0/8,192.168.0.0/16,172.16.0.0/12,<local>',
      lastTestedAt: null
    }
  }
};

function normalizeBrandTitle(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'hidden' || s === 'hide' || s === 'off' || s === 'none') return 'hidden';
  if (s === 'translated' || s === 'zh' || s === 'cn' || s === 'fanzhongli' || s === 'anti-gravity') return 'translated';
  return 'english';
}

function normalizeClientLanguage(val, enabledHint) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'zh-tw' || s === 'zh-hant' || s === 'zh-hk' || s === 'tw' || s.startsWith('zh-tw-') || s.startsWith('zh-hant-')) return 'zh-TW';
  if (s === 'zh-cn' || s === 'zh' || s === 'zh-hans' || s === 'cn') return 'zh-CN';
  if (s === 'en' || s === 'english' || s === 'en-us') return 'en';
  if (enabledHint === true) return 'zh-CN';
  return 'en';
}

function getModulesConfigPath() {
  return path.join(getStateDir(), 'modules.json');
}

/**
 * 迁移旧独立版配置（识别已有独立版的机器状态，避免静默改变用户偏好）
 */
function detectAndMigrateLegacyConfigs() {
  const migrations = [];
  const home = os.homedir();
  const localApp = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
    : path.join(home, '.local', 'state');

  // 1. 检查独立版 AntigravityProxyNoTun 配置
  const legacyProxyPaths = [
    path.join(localApp, 'AntigravityProxyNoTun', 'config.json'),
    path.join(getStateDir(), 'proxy.json')
  ];
  let legacyProxyFound = null;
  for (const lp of legacyProxyPaths) {
    if (fs.existsSync(lp)) {
      try {
        const raw = JSON.parse(fs.readFileSync(lp, 'utf8'));
        if (raw.proxyUrl || raw.httpProxy) {
          legacyProxyFound = {
            enabled: raw.enabled !== false,
            proxyUrl: raw.proxyUrl || raw.httpProxy || 'http://127.0.0.1:7897',
            bypassList: raw.bypassList || raw.noProxy || DEFAULT_CONFIG.modules.proxy.bypassList,
            source: lp
          };
          break;
        }
      } catch {}
    }
  }

  // 2. 检查独立版 AntigravityChinese 安装痕迹
  const legacyChinesePaths = [
    path.join(localApp, 'AntigravityChinese', 'installation.json'),
    path.join(localApp, 'AntigravityChinese', 'config.json')
  ];
  let legacyChineseFound = null;
  for (const lcp of legacyChinesePaths) {
    if (fs.existsSync(lcp)) {
      legacyChineseFound = {
        detected: true,
        source: lcp
      };
      break;
    }
  }

  return {
    proxy: legacyProxyFound,
    chinese: legacyChineseFound
  };
}

/**
 * 读取统一模块配置，自动合并默认值与旧版迁移记录
 */
function loadModulesConfig() {
  const cfgPath = getModulesConfigPath();
  let current = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && parsed.modules) {
        current.modules.meter = Object.assign({}, DEFAULT_CONFIG.modules.meter, parsed.modules.meter || {});
        current.modules.chinese = Object.assign({}, DEFAULT_CONFIG.modules.chinese, parsed.modules.chinese || {});
        current.modules.chinese.language = normalizeClientLanguage(
          parsed.modules.chinese?.language,
          current.modules.chinese.enabled === true
        );
        current.modules.chinese.brandTitle = normalizeBrandTitle(parsed.modules.chinese?.brandTitle);
        current.modules.chinese.enabled = current.modules.chinese.language === 'zh-CN' || current.modules.chinese.language === 'zh-TW';
        current.modules.proxy = Object.assign({}, DEFAULT_CONFIG.modules.proxy, parsed.modules.proxy || {});
        return current;
      }
    } catch {}
  }

  // 若无统一配置，尝试识别旧独立版并平滑继承
  const legacy = detectAndMigrateLegacyConfigs();
  if (legacy.proxy) {
    current.modules.proxy.enabled = legacy.proxy.enabled;
    current.modules.proxy.proxyUrl = legacy.proxy.proxyUrl;
    current.modules.proxy.bypassList = legacy.proxy.bypassList;
    current.modules.proxy.migratedFrom = legacy.proxy.source;
  }
  if (legacy.chinese && legacy.chinese.detected) {
    current.modules.chinese.enabled = true;
    current.modules.chinese.language = 'zh-CN';
    current.modules.chinese.migratedFrom = legacy.chinese.source;
  }

  saveModulesConfig(current);
  return current;
}

/**
 * 持久化保存统一配置
 */
function saveModulesConfig(cfg) {
  const cfgPath = getModulesConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
}

/**
 * 分层检测代理配置健康状态
 * 分级：
 * 1. configValid: 配置格式合法
 * 2. proxyReachable: 本地代理服务端口 TCP 可达 / CONNECT 握手成功
 * 3. internetReachable: 实际外网/Google 连通
 * 4. modelCallVerified: 实际模型交互通过 (需真实模型会话，此项由真实请求证明)
 */
async function testProxyHealth(proxyUrlStr) {
  const report = {
    configValid: false,
    proxyReachable: false,
    internetReachable: false,
    modelCallVerified: false,
    error: null,
    testedAt: new Date().toISOString()
  };

  if (!proxyUrlStr || typeof proxyUrlStr !== 'string') {
    report.error = '代理位址為空或格式無效';
    return report;
  }

  let u = null;
  try {
    u = new URL(proxyUrlStr);
    if (!['http:', 'https:', 'socks5:'].includes(u.protocol)) {
      report.error = `不支援的代理通訊協定: ${u.protocol}`;
      return report;
    }
    report.configValid = true;
  } catch (e) {
    report.error = `代理位址格式錯誤: ${e.message}`;
    return report;
  }

  // 阶段 2: 本地代理端口可达性检测
  try {
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    const reachable = await new Promise(resolve => {
      const req = http.request({
        host: u.hostname,
        port: port,
        method: 'CONNECT',
        path: 'www.google.com:443',
        timeout: 2500
      });
      req.on('connect', () => { req.destroy(); resolve(true); });
      req.on('error', () => { req.destroy(); resolve(false); });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end();
    });

    report.proxyReachable = reachable;
    if (!reachable) {
      report.error = `本機代理連接埠 (${u.hostname}:${port}) 無法連線，請確認代理軟體已啟動`;
      return report;
    }
  } catch (e) {
    report.error = `本機代理連接埠偵測異常: ${e.message}`;
    return report;
  }

  // 阶段 3: 外网连通性检测 (通过代理探测 Google)
  try {
    const internetOk = await new Promise(resolve => {
      const req = http.request({
        host: u.hostname,
        port: Number(u.port) || 80,
        method: 'GET',
        path: 'http://www.google.com/generate_204',
        timeout: 3500,
        headers: { Host: 'www.google.com' }
      }, res => {
        resolve(res.statusCode >= 200 && res.statusCode < 400);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end();
    });
    report.internetReachable = internetOk;
    if (!internetOk) {
      report.error = '代理連接埠可連線，但外網存取無回應，可能節點異常或未接通公網';
    }
  } catch (e) {
    report.error = `外網連通性測試異常: ${e.message}`;
  }

  return report;
}

/**
 * 针对目标文件的跨进程互斥文件锁
 */
function acquireFileLock(targetPath, timeoutMs = 6000) {
  const lockFile = targetPath + '.lock';
  const start = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return {
        lockFile,
        release: () => {
          try { fs.unlinkSync(lockFile); } catch {}
        }
      };
    } catch (e) {
      if (Date.now() - start >= timeoutMs) {
        throw new Error(`获取目标文件互斥锁超时 (${lockFile})：当前有其他安装或卸载任务正在操作该目标。`);
      }
      // 避免死锁：检查持有者进程是否存活
      try {
        const pid = parseInt(fs.readFileSync(lockFile, 'utf8'), 10);
        if (pid && !isNaN(pid)) {
          let running = true;
          try { process.kill(pid, 0); } catch { running = false; }
          if (!running) {
            fs.unlinkSync(lockFile);
            continue;
          }
        }
      } catch {}
      const endWait = Date.now() + 50;
      while (Date.now() < endWait) {} // 短暂自旋避让
    }
  }
}

/**
 * 纯只读探测 Antigravity 安装目录与零改包运行模式说明（绝不读取/拆解/修改 app.asar）
 */
function inspectDiskModules(customPath = null) {
  const { findAsarPath } = require('./asar-engine');
  let asarPath = null;
  try { asarPath = findAsarPath(customPath); } catch {}
  if (!asarPath || !fs.existsSync(asarPath)) {
    return {
      found: false,
      asarPath: null,
      zeroPatchMode: true,
      meter: false,
      meterReady: false,
      chinese: false,
      chineseReady: false,
      chineseStatus: 'live_overlay',
      chineseReason: '找不到 Antigravity 安裝資料夾（目前採用 100% 零改包熱掛載模式）',
      proxy: false,
      proxyReady: false,
      proxyStatus: 'live_only',
      proxyReason: '找不到 Antigravity 安裝資料夾'
    };
  }

  return {
    found: true,
    asarPath,
    zeroPatchMode: true,
    meter: false,
    meterReady: false,
    chinese: false,
    chineseReady: false,
    chineseGate: true,
    chineseStatus: 'live_overlay',
    chineseReason: '100% 零改包模式：介面增強會在執行時透過熱掛載生效，絕不修改 app.asar',
    proxy: false,
    proxyReady: false,
    proxyStatus: 'live_only',
    proxyReason: '只會讀取代理伺服器設定，並將 CLI 環境變數原樣傳遞'
  };
}

module.exports = {
  SCHEMA_VERSION,
  PROJECT_VERSION,
  DEFAULT_CONFIG,
  normalizeBrandTitle,
  normalizeClientLanguage,
  getModulesConfigPath,
  loadModulesConfig,
  saveModulesConfig,
  detectAndMigrateLegacyConfigs,
  testProxyHealth,
  acquireFileLock,
  inspectDiskModules
};
