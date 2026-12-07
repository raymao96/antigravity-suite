/**
 * ag-codex-overlay.js — Antigravity Suite Codex Theme, Ink Quota & Native Settings Overlay
 * Self-contained browser runtime bundle (zero external dependencies, idempotent IIFE).
 */
(() => {
  'use strict';

  const g = typeof globalThis !== 'undefined' ? globalThis : window;
  try { g.__AGCodexOverlay?.dispose?.(); } catch {}

  const win = typeof window !== 'undefined' ? window : g;
  const doc = typeof document !== 'undefined' ? document : null;
  if (win && Array.isArray(win.__ag_cleanup_fns)) {
    for (const fn of win.__ag_cleanup_fns.splice(0)) {
      try { if (typeof fn === 'function') fn(); } catch {}
    }
  }

  const IS_SWARM_PLUGIN_FRAME = Boolean(
    win &&
      win.top &&
      win.top !== win &&
      win.location &&
      win.location.protocol === 'plugin:' &&
      /^swarm--/i.test(win.location.hostname || '')
  );
  if (win && win.top && win.top !== win && !IS_SWARM_PLUGIN_FRAME) {
    return;
  }

  const OVERLAY_VERSION = '1.1.0';
  const STORAGE_KEY_CODEX_UI = 'ag_suite_codex_ui';
  const STORAGE_KEY_LOCALE = 'ag_suite_locale';
  const STORAGE_KEY_FEATURE_FLAGS = 'ag_suite_feature_flags';

  const AG_QUOTA_STYLES = ['segments', 'bar', 'rings', 'gauge', 'dots', 'compact'];
  const AG_QUOTA_OTHER_STYLES = ['lines', 'text', 'segments', 'rings', 'rows', 'hidden'];
  const AG_QUOTA_POOL_FILTERS = ['all', 'gemini-only', 'claude-only'];

  const DEFAULT_CODEX_UI = {
    quotaSidebar: true,
    quotaStyle: 'bar',
    quotaOtherStyle: 'hidden',
    quotaPoolFilter: 'all',
    codexTheme: false,
    deadlockHealer: true,
    zoomShortcuts: true,
    activityViewToggle: true,
    activityPreviewExpanded: false,
    fonts: { mode: 'global', global: '', ui: '', chat: '', code: '' }
  };

  let disposed = false;

  /* ============================================================================
   * 1. Pure Helpers (exported via __AGCodexOverlay.helpers)
   * ============================================================================ */

  function normalizeQuotaStyle(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return AG_QUOTA_STYLES.includes(s) ? s : 'bar';
  }

  function normalizeQuotaOtherStyle(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return AG_QUOTA_OTHER_STYLES.includes(s) ? s : 'hidden';
  }

  function normalizeQuotaPoolFilter(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return AG_QUOTA_POOL_FILTERS.includes(s) ? s : 'all';
  }

  function normalizeFontsConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      mode: src.mode === 'split' ? 'split' : 'global',
      global: typeof src.global === 'string' ? src.global : '',
      ui: typeof src.ui === 'string' ? src.ui : '',
      chat: typeof src.chat === 'string' ? src.chat : '',
      code: typeof src.code === 'string' ? src.code : ''
    };
  }

  function normalizeCodexConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      quotaSidebar: src.quotaSidebar !== false,
      quotaStyle: normalizeQuotaStyle(src.quotaStyle || DEFAULT_CODEX_UI.quotaStyle),
      quotaOtherStyle: normalizeQuotaOtherStyle(src.quotaOtherStyle || DEFAULT_CODEX_UI.quotaOtherStyle),
      quotaPoolFilter: normalizeQuotaPoolFilter(src.quotaPoolFilter || DEFAULT_CODEX_UI.quotaPoolFilter),
      codexTheme: Boolean(src.codexTheme),
      deadlockHealer: src.deadlockHealer !== false,
      zoomShortcuts: src.zoomShortcuts !== false,
      activityViewToggle: src.activityViewToggle !== false,
      activityPreviewExpanded: src.activityPreviewExpanded === true,
      fonts: normalizeFontsConfig(src.fonts)
    };
  }

  function normalizeLocaleCode(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s) return '';
    if (s === 'zh-tw' || s === 'zh-hant' || s.startsWith('zh-hant-') || s === 'tw' || s === 'hant') return 'zh-TW';
    if (s === 'zh-cn' || s === 'zh-hans' || s.startsWith('zh-hans-') || s === 'zh' || s === 'cn' || s === 'hans') return 'zh-CN';
    if (s === 'en' || s.startsWith('en-')) return 'en';
    return '';
  }

  function resolveLocaleHint(localeOrIsZh) {
    if (localeOrIsZh === true) return 'zh-TW';
    if (localeOrIsZh === false) return 'en';
    const norm = normalizeLocaleCode(localeOrIsZh);
    return norm || 'zh-TW';
  }

  function cleanModelLabel(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    s = s
      .replace(/^(?:Select model|Model(?:\s+selector)?)(?:,\s*current)?:\s*/i, '')
      .replace(/^模型(?:[選选][擇择]器)?(?:[，,]\s*(?:目前|当前))?[：:]\s*/, '')
      .trim();
    s = s
      .replace(/\.\s+(?:Applies\s+to|Model\s+cannot|Cannot\s+be|Disabled|Locked)[\s\S]*$/i, '')
      .replace(/[。.]\s*(?:適用於|Agent 執行期間|對話中途無法|适用于|智能体运行期间|会话中途无法)[\s\S]*$/, '')
      .replace(/,\s*(?:Model\s+cannot\s+be\s+changed|Cannot\s+be\s+changed|Disabled|Locked)[\s\S]*$/i, '')
      .replace(
        /\s*[（(]\s*(?:Model\s+cannot\s+be\s+changed|Cannot\s+be\s+changed|Agent 執行期間無法切換模型|對話中途無法更改|智能体运行期间无法切换模型|会话中途无法更改)[^）)]*[）)]\s*$/i,
        ''
      )
      .replace(/\s*,\s*[^,]+$/i, (m) =>
        /(?:cannot|while|running|disabled|locked|unavailable|[無无]法|執行期間|运行期间)/i.test(m) ? '' : m
      )
      .trim();
    if (/^(?:Select model|[選选][擇择]模型)$/i.test(s)) return '';
    return s;
  }

  function normalizeModelMatchKey(label) {
    return cleanModelLabel(label)
      .toLowerCase()
      .replace(/\(\s*extra[\s_-]*high\s*\)|\bextra[\s_-]*high\b/g, 'extrahigh')
      .replace(/\(\s*x[\s_-]*high\s*\)|\bx[\s_-]*high\b/g, 'extrahigh')
      .replace(/\(\s*extra\s*\)|\bextra\b/g, 'extrahigh')
      .replace(/[^a-z0-9]+/g, '');
  }

  function parseQuotaResetMs(resetTime) {
    if (!resetTime || typeof resetTime !== 'object') return null;
    const rawSec = resetTime.seconds;
    if (rawSec === undefined || rawSec === null || rawSec === '') return null;
    const sec = Number(rawSec);
    if (!Number.isFinite(sec) || sec <= 0) return null;
    const nanos = Number(resetTime.nanos || 0);
    const ms = sec * 1000 + (Number.isFinite(nanos) ? Math.floor(nanos / 1e6) : 0);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }

  function formatShortPoolLabel(displayName) {
    const raw = String(displayName || '').trim();
    if (!raw) return 'Quota';
    if (/gemini/i.test(raw)) return 'Gemini';
    if (/claude/i.test(raw) && /gpt/i.test(raw)) return 'Claude·GPT';
    const cleaned = raw
      .replace(/\s+models?$/i, '')
      .replace(/\s*(?:and|&|\/)\s*/gi, '·')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length > 14 ? cleaned.slice(0, 13) + '…' : cleaned || raw;
  }

  function extractGroupModelNames(description) {
    const desc = String(description || '');
    const m = desc.match(/models\s+within\s+this\s+group\s*:\s*([^\n]+)/i);
    if (!m || !m[1]) return [];
    const body = m[1].replace(/\.\s*$/, '');
    return body
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function parseQuotaBucket(rawBucket) {
    if (!rawBucket || typeof rawBucket !== 'object') return null;
    const winName = String(rawBucket.window || '').trim().toLowerCase();
    if (winName !== '5h' && winName !== 'weekly') return null;
    const rem = rawBucket.remaining;
    if (!rem || rem.case !== 'remainingFraction') return null;
    const frac = Number(rem.value);
    if (!Number.isFinite(frac)) return null;
    const clampedFrac = Math.max(0, Math.min(1, frac));
    const pct = Math.round(clampedFrac * 100);
    const bucket = {
      window: winName,
      remainingFraction: clampedFrac,
      pct,
      resetMs: parseQuotaResetMs(rawBucket.resetTime)
    };
    if (rawBucket.disabled === true) {
      bucket.disabled = true;
      const reason = String(rawBucket.description || '').trim();
      if (reason) bucket.disabledReason = reason;
    }
    return bucket;
  }

  function parseQuotaSummary(rawResponse) {
    if (!rawResponse || typeof rawResponse !== 'object') return [];
    const inner =
      rawResponse.response && typeof rawResponse.response === 'object' ? rawResponse.response : rawResponse;
    const rawGroups = Array.isArray(inner.groups) ? inner.groups : [];
    const groups = [];
    for (let i = 0; i < rawGroups.length; i++) {
      const grp = rawGroups[i];
      if (!grp || typeof grp !== 'object') continue;
      const rawBuckets = Array.isArray(grp.buckets) ? grp.buckets : [];
      let fiveHour = null;
      let weekly = null;
      for (let j = 0; j < rawBuckets.length; j++) {
        const parsed = parseQuotaBucket(rawBuckets[j]);
        if (!parsed) continue;
        if (parsed.window === '5h' && (!fiveHour || (fiveHour.disabled && !parsed.disabled))) fiveHour = parsed;
        if (parsed.window === 'weekly' && (!weekly || (weekly.disabled && !parsed.disabled))) weekly = parsed;
      }
      if (!fiveHour && !weekly) continue;
      const displayName = String(grp.displayName || '').trim();
      const description = String(grp.description || '').trim();
      groups.push({
        displayName,
        shortLabel: formatShortPoolLabel(displayName),
        description,
        models: extractGroupModelNames(description),
        fiveHour,
        weekly
      });
    }
    return groups;
  }

  function quotaModelMatchKey(label) {
    return normalizeModelMatchKey(label);
  }

  function stripQuotaEffortSuffix(label) {
    return String(label || '')
      .replace(
        /(?:\s*[（(]?\s*(?:extra[\s_-]*high|x[\s_-]*high|minimal|low|medium|high|max|thinking)\s*[）)]?\s*)+$/i,
        ''
      )
      .trim();
  }

  function scoreQuotaModelMatch(modelKey, modelBaseKey, rawModelTokens, itemName) {
    const itemKey = quotaModelMatchKey(itemName);
    if (!modelKey || !itemKey) return 0;
    if (modelKey === itemKey || (modelBaseKey && modelBaseKey === itemKey)) {
      return 1000 + itemKey.length;
    }
    if (
      modelKey.startsWith(itemKey) ||
      itemKey.startsWith(modelKey) ||
      (modelBaseKey && (modelBaseKey.startsWith(itemKey) || itemKey.startsWith(modelBaseKey)))
    ) {
      return 700 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    if (
      modelKey.includes(itemKey) ||
      itemKey.includes(modelKey) ||
      (modelBaseKey && (modelBaseKey.includes(itemKey) || itemKey.includes(modelBaseKey)))
    ) {
      return 400 + Math.min((modelBaseKey || modelKey).length, itemKey.length);
    }
    const itemTokens = String(itemName || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t && t.length >= 2);
    if (rawModelTokens.length > 0 && itemTokens.length > 0) {
      let overlap = 0;
      for (let i = 0; i < rawModelTokens.length; i++) {
        if (itemTokens.includes(rawModelTokens[i])) overlap++;
      }
      if (overlap >= 2) return 150 * overlap;
    }
    return 0;
  }

  function matchActiveQuotaGroupIndex(groups, modelLabel) {
    if (!Array.isArray(groups) || groups.length === 0) return -1;
    const rawLabel = String(modelLabel || '').trim();
    if (!rawLabel) return 0;

    const modelKey = quotaModelMatchKey(rawLabel);
    const modelBaseKey = quotaModelMatchKey(stripQuotaEffortSuffix(rawLabel));
    const rawModelTokens = stripQuotaEffortSuffix(rawLabel)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t && t.length >= 2);

    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < groups.length; i++) {
      const grp = groups[i];
      const models = Array.isArray(grp.models) ? grp.models : extractGroupModelNames(grp.description);
      let groupBest = 0;
      for (let j = 0; j < models.length; j++) {
        const sc = scoreQuotaModelMatch(modelKey, modelBaseKey, rawModelTokens, models[j]);
        if (sc > groupBest) groupBest = sc;
      }
      if (groupBest > bestScore) {
        bestScore = groupBest;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) return bestIdx;

    const geminiIdx = groups.findIndex((grp) => /gemini/i.test(grp.displayName || ''));
    const genericNonGeminiIdx = groups.findIndex(
      (grp) => !/gemini/i.test(grp.displayName || '') && /claude|gpt|3p|other/i.test(grp.displayName || '')
    );
    const nonGeminiIdx =
      genericNonGeminiIdx >= 0
        ? genericNonGeminiIdx
        : groups.findIndex((grp) => !/gemini/i.test(grp.displayName || ''));
    if (/\b(?:claude|gpt)\b/i.test(rawLabel)) {
      return nonGeminiIdx >= 0 ? nonGeminiIdx : 0;
    }
    if (/gemini|orchestrator/i.test(rawLabel)) {
      return geminiIdx >= 0 ? geminiIdx : 0;
    }
    return nonGeminiIdx >= 0 ? nonGeminiIdx : 0;
  }

  function filterQuotaGroupsForDisplay(groups, modelLabel, poolFilter) {
    if (!Array.isArray(groups) || groups.length === 0) {
      return { displayGroups: [], activeIdx: -1, isPinned: false, isPinnedActive: false };
    }
    const filter = normalizeQuotaPoolFilter(poolFilter);
    if (filter === 'all') {
      const activeIdx = Math.max(0, matchActiveQuotaGroupIndex(groups, modelLabel));
      return { displayGroups: groups, activeIdx, isPinned: false, isPinnedActive: true };
    }
    const predicate =
      filter === 'gemini-only'
        ? (grp) => /gemini/i.test(grp.displayName || '')
        : (grp) => !/gemini/i.test(grp.displayName || '');
    const matched = groups.filter(predicate);
    const displayGroups = matched.length > 0 ? matched : groups;
    const realActiveIdx = matchActiveQuotaGroupIndex(groups, modelLabel);
    const realActiveGroup = realActiveIdx >= 0 ? groups[realActiveIdx] : null;
    const isPinnedActive = Boolean(realActiveGroup && displayGroups.includes(realActiveGroup));
    const activeIdx = isPinnedActive ? Math.max(0, displayGroups.indexOf(realActiveGroup)) : 0;
    return {
      displayGroups,
      activeIdx,
      isPinned: matched.length > 0,
      isPinnedActive
    };
  }

  function classifyQuotaLevel(pct) {
    const p = Number(pct);
    if (!Number.isFinite(p)) return 'ok';
    if (p <= 10) return 'crit';
    if (p <= 30) return 'low';
    return 'ok';
  }

  function computeQuotaSegments(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const out = [];
    for (let i = 0; i < 5; i++) {
      const w = Math.max(0, Math.min(1, (clamped - i * 20) / 20)) * 100;
      out.push(Math.round(w * 100) / 100);
    }
    return out;
  }

  function computeQuotaDotLevels(pct, count = 10) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const step = 100 / count;
    const out = [];
    for (let i = 0; i < count; i++) {
      const rem = clamped - i * step;
      if (rem >= step * 0.75) out.push('full');
      else if (rem > 0) out.push('part');
      else out.push('empty');
    }
    return out;
  }

  function formatQuotaCountdown(resetMs, remainingFraction, nowMs = Date.now()) {
    const frac = Number(remainingFraction);
    if (Number.isFinite(frac) && frac >= 0.9999) return '—';
    if (!Number.isFinite(resetMs) || resetMs <= 0) return '—';
    const diffMs = resetMs - nowMs;
    if (diffMs <= 0) return '—';
    const totalMinutes = Math.floor(diffMs / 60000);
    if (totalMinutes >= 24 * 60) {
      return Math.floor(totalMinutes / (24 * 60)) + 'd';
    }
    const mins = Math.max(1, totalMinutes);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h + ':' + String(m).padStart(2, '0');
  }

  function formatQuotaResetDetail(resetMs, remainingFraction, localeOrIsZh, nowMs = Date.now()) {
    const loc = resolveLocaleHint(localeOrIsZh);
    const frac = Number(remainingFraction);
    if (Number.isFinite(frac) && frac >= 0.9999) return '—';
    if (!Number.isFinite(resetMs) || resetMs <= 0) return '—';
    const diffMs = resetMs - nowMs;
    if (diffMs <= 0) return '—';
    const totalMinutes = Math.floor(diffMs / 60000);
    if (totalMinutes < 24 * 60) {
      const mins = Math.max(1, totalMinutes);
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      if (loc === 'zh-TW') {
        if (h > 0 && m > 0) return h + ' 小時 ' + m + ' 分後';
        if (h > 0) return h + ' 小時後';
        return m + ' 分鐘後';
      }
      if (loc === 'zh-CN') {
        if (h > 0 && m > 0) return h + ' 小时 ' + m + ' 分后';
        if (h > 0) return h + ' 小时后';
        return m + ' 分钟后';
      }
      if (h > 0 && m > 0) return 'in ' + h + 'h ' + m + 'm';
      if (h > 0) return 'in ' + h + 'h';
      return 'in ' + m + 'm';
    }
    const d = new Date(resetMs);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (diffMs < 7 * 24 * 3600 * 1000) {
      const daysMap = {
        'zh-TW': ['週日', '週一', '週二', '週三', '週四', '週五', '週六'],
        'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
        en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      };
      const wd = (daysMap[loc] || daysMap.en)[d.getDay()];
      return wd + ' ' + hh + ':' + mm;
    }
    return d.getMonth() + 1 + '/' + d.getDate() + ' ' + hh + ':' + mm;
  }

  function formatQuotaModelShort(modelLabel) {
    let s = cleanModelLabel(modelLabel);
    if (!s) return '';
    s = s.replace(/\.\s+[\s\S]*$/, '').replace(/[。，,]\s*[\s\S]*$/, '').trim();
    let isOrchestrator = false;
    if (/^orchestrator\b/i.test(s)) {
      const rest = s.replace(/^orchestrator\b/i, '').trim();
      if (rest) {
        isOrchestrator = true;
        const parenOnly = rest.match(/^[（(]\s*([^）)]+?)\s*[）)]$/);
        s = parenOnly ? parenOnly[1].trim() : rest;
      }
    }
    s = s.replace(/\s*[（(][^）)]*[）)]\s*$/g, '').trim();
    s = s.replace(/^(?:claude|gemini|gpt)\s+/i, '').trim();
    s = stripQuotaEffortSuffix(s) || s;
    if (isOrchestrator && s) {
      s = 'Orch·' + s;
    }
    return s.length > 18 ? s.slice(0, 17) + '…' : s;
  }

  function isWeeklyExhaustedBucket(bucket) {
    return Boolean(bucket && bucket.window === 'weekly' && Number(bucket.pct) === 0);
  }

  function formatQuotaCountdownLabel(bucket, localeOrIsZh, nowMs = Date.now(), compact = false) {
    if (!bucket) return '';
    const loc = resolveLocaleHint(localeOrIsZh);
    const weeklyZero = isWeeklyExhaustedBucket(bucket);
    const exhaustedText = loc === 'zh-TW' ? '週限額已用盡' : loc === 'zh-CN' ? '周限额已耗尽' : 'Weekly exhausted';
    const frac = Number(bucket.remainingFraction);
    if (Number.isFinite(frac) && frac >= 0.9999) {
      if (loc === 'zh-TW') return '額度全滿';
      if (loc === 'zh-CN') return '额度全满';
      return 'Full';
    }
    let resetStr = '—';
    if (Number.isFinite(bucket.resetMs) && bucket.resetMs > 0) {
      const diffMs = bucket.resetMs - nowMs;
      if (diffMs > 0) {
        const totalMinutes = Math.floor(diffMs / 60000);
        if (totalMinutes < 24 * 60) {
          const mins = Math.max(1, totalMinutes);
          const h = Math.floor(mins / 60);
          const m = mins % 60;
          const hhmm = h + ':' + String(m).padStart(2, '0');
          if (loc === 'zh-TW') resetStr = hhmm + ' 後重設';
          else if (loc === 'zh-CN') resetStr = hhmm + ' 后重置';
          else resetStr = 'resets ' + hhmm;
        } else {
          const detail = formatQuotaResetDetail(bucket.resetMs, bucket.remainingFraction, loc, nowMs);
          if (detail !== '—') {
            if (compact) resetStr = detail;
            else if (loc === 'zh-TW') resetStr = detail + ' 重設';
            else if (loc === 'zh-CN') resetStr = detail + ' 重置';
            else resetStr = 'resets ' + detail;
          }
        }
      }
    }
    if (weeklyZero) {
      return resetStr !== '—' ? exhaustedText + ' · ' + resetStr : exhaustedText;
    }
    if (bucket.disabled && resetStr === '—') {
      return exhaustedText;
    }
    return resetStr;
  }

  function hasExpiredQuotaBucket(groups, nowMs = Date.now()) {
    if (!Array.isArray(groups) || groups.length === 0) return false;
    for (let i = 0; i < groups.length; i++) {
      const grp = groups[i];
      if (!grp || typeof grp !== 'object') continue;
      const buckets = [grp.fiveHour, grp.weekly];
      for (let j = 0; j < buckets.length; j++) {
        const b = buckets[j];
        if (!b || typeof b !== 'object' || b.disabled) continue;
        const frac = Number(b.remainingFraction);
        if (Number.isFinite(frac) && frac >= 0.9999) continue;
        if (Number.isFinite(b.resetMs) && b.resetMs > 0 && nowMs >= b.resetMs) {
          return true;
        }
      }
    }
    return false;
  }

  const AG_DEFAULT_SANS_STACK =
    "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif";
  const AG_DEFAULT_MONO_STACK =
    "'SF Mono', 'Fira Code', Menlo, Monaco, ui-monospace, SFMono-Regular, 'PingFang SC', Consolas, monospace";
  const AG_GENERIC_FONT_KEYWORDS = new Set([
    'serif',
    'sans-serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    'ui-serif',
    'ui-sans-serif',
    'ui-monospace',
    'ui-rounded',
    'emoji',
    'math',
    'fangsong',
    '-apple-system',
    'blinkmacsystemfont'
  ]);

  function sanitizeFontInput(raw) {
    let s = String(raw || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[;{}<>@\\]/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    if (!s || /(?:url\s*\(|expression\s*\(|import\b)/i.test(s)) return '';
    if (s.length > 240) s = s.slice(0, 240).trim();
    return s;
  }

  function buildFontStack(raw, kind) {
    const clean = sanitizeFontInput(raw);
    if (!clean) return '';
    const parts = clean
      .split(',')
      .map((item) => item.trim().replace(/^["']+|["']+$/g, '').trim())
      .filter(Boolean)
      .map((name) => {
        const lower = name.toLowerCase();
        if (AG_GENERIC_FONT_KEYWORDS.has(lower)) return lower;
        const safe = name.replace(/["']/g, '');
        if (!safe) return '';
        return /\s|[^a-zA-Z0-9_-]/.test(safe) ? `"${safe}"` : safe;
      })
      .filter(Boolean);
    if (parts.length === 0) return '';
    const fallback = kind === 'mono' ? AG_DEFAULT_MONO_STACK : AG_DEFAULT_SANS_STACK;
    return `${parts.join(', ')}, ${fallback}`;
  }

  function buildUserFontsCss(fontsCfg) {
    const cfg = fontsCfg && typeof fontsCfg === 'object' ? fontsCfg : {};
    const mode = cfg.mode === 'split' ? 'split' : 'global';
    const uiStack = mode === 'split' ? buildFontStack(cfg.ui, 'sans') : buildFontStack(cfg.global, 'sans');
    const chatStack = mode === 'split' ? buildFontStack(cfg.chat, 'sans') : uiStack;
    const codeStack = mode === 'split' ? buildFontStack(cfg.code, 'mono') : '';

    if (!uiStack && !chatStack && !codeStack) return '';

    const blocks = [];
    if (uiStack) {
      blocks.push(
        `html[data-ag-os], html[data-ag-os] body, html[data-ag-os] body[data-agy-theme], html[data-ag-os] body[data-agy-theme] :where(.font-sans), html[data-ag-os] body[data-agy-font], html[data-ag-os] body[data-agy-font="google-sans"], html[data-ag-os] body[data-agy-font="inter"], html[data-ag-os] body[data-agy-font] :where(.font-sans) { --font-sans: ${uiStack} !important; --vscode-font-family: ${uiStack} !important; --default-font-family: ${uiStack} !important; --sdk-font-family: ${uiStack} !important; --sdk-comment-font-family: ${uiStack} !important; }`,
        `html[data-ag-os] body, html[data-ag-os] body[data-agy-font], html[data-ag-os] :is(button:not(.context-scope-mention button), select, nav, header, aside, [role="dialog"], [role="dialog"] :is(input, textarea), [role="menu"], [role="listbox"], #ag-settings-pane, #ag-quota, #ag-quota-popover) { font-family: ${uiStack} !important; }`
      );
    }

    const effectiveChatStack = chatStack || (mode === 'split' && uiStack ? AG_DEFAULT_SANS_STACK : '');
    if (effectiveChatStack) {
      blocks.push(
        `html[data-ag-os], html[data-ag-os] body { --ag-chat-font: ${effectiveChatStack} !important; }`,
        `html[data-ag-os] :is([data-markdown-root], [data-markdown-root] :is(p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, a, strong, em, del, s, mark, sub, sup, summary, dd, dt, bdi, .context-scope-mention, .context-scope-mention button, .context-scope-mention span):not(code):not(pre):not(pre *):not(.font-mono):not(.codicon):not(.google-symbols), [data-testid="user-message-content"], [data-testid="user-message-content"] :is(p, span, div):not(code):not(pre):not(pre *):not(.codicon):not(.google-symbols), .agy-user-bubble, .agy-user-bubble :is(p, span, div):not(code):not(pre):not(pre *):not(.codicon):not(.google-symbols), .prose, .prose :is(p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th):not(code):not(pre):not(pre *), .markdown, [data-lexical-editor="true"], [data-lexical-editor="true"] :is(p, span, div), #antigravity\\.agentSidePanelInputBox div:has(> [data-lexical-editor="true"]) > p.pointer-events-none) { font-family: ${effectiveChatStack} !important; }`
      );
    }

    if (codeStack) {
      blocks.push(
        `html[data-ag-os], html[data-ag-os] body, html[data-ag-os] body[data-agy-theme] :where(.font-mono), html[data-ag-os] body[data-agy-font] :where(.font-mono) { --font-mono: ${codeStack} !important; --editor-font-family: ${codeStack} !important; --vscode-editor-font-family: ${codeStack} !important; --default-mono-font-family: ${codeStack} !important; --sdk-font-family-mono: ${codeStack} !important; }`,
        `html[data-ag-os] :is(code, pre, kbd, samp, .font-mono, .code-block, .code-block *, [class*="language-"], .monaco-editor, .monaco-editor .view-lines, .cm-editor, .cm-content, .cm-line, .xterm, pre *, .code-line, .code-line .line-content, .code-line .line-content *, [data-testid="code-gutter-diff"], [data-markdown-root] :is(code, pre, kbd, samp, .font-mono), [class*="group/file-title"], [class*="group/file-title"] *, [class*="file-title"], [class*="file-path"], [data-path], [data-file-path]) { font-family: ${codeStack} !important; }`
      );
    }

    return blocks.join('\n');
  }

  /* ============================================================================
   * 1B. Activity View Pure Helpers (exported via __AGCodexOverlay.helpers)
   * ============================================================================ */

  const AG_ACTIVITY_ATTENTION_RANK = Object.freeze({
    waiting: 0,
    error: 1,
    active: 2,
    unread: 3,
    idle: 4
  });

  function isToggleActivityShortcut(ev, platform) {
    if (!ev || typeof ev !== 'object') return false;
    const plat = String(platform || (win && win.navigator && win.navigator.platform) || '').toLowerCase();
    const isMac = plat.includes('mac') || plat === 'darwin';
    const modsOk = isMac
      ? Boolean(ev.metaKey && ev.altKey && !ev.ctrlKey && !ev.shiftKey)
      : Boolean(ev.ctrlKey && ev.altKey && !ev.metaKey && !ev.shiftKey);
    if (!modsOk) return false;
    if (ev.code === 'KeyU') return true;
    const k = String(ev.key || '').toLowerCase();
    return k === 'u' || k === '¨';
  }

  function parseActivityTimestampMs(raw) {
    if (raw === null || raw === undefined) return 0;
    if (raw instanceof Date) {
      const t = raw.getTime();
      return Number.isFinite(t) && t > 0 ? Math.round(t) : 0;
    }
    if (typeof raw === 'bigint') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
    }
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (!s) return 0;
      const num = Number(s);
      if (Number.isFinite(num) && num > 0) return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
      const parsed = Date.parse(s);
      return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
    }
    if (typeof raw === 'object') {
      if (raw.seconds !== undefined || raw.sec !== undefined) {
        const sec = Number(typeof (raw.seconds ?? raw.sec) === 'bigint' ? Number(raw.seconds ?? raw.sec) : (raw.seconds ?? raw.sec));
        if (Number.isFinite(sec) && sec > 0) {
          const nanos = Number(raw.nanos ?? raw.nanoseconds ?? 0);
          return Math.round(sec * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0));
        }
      }
      if (raw.milliseconds !== undefined || raw.ms !== undefined || raw.epochMs !== undefined) {
        return parseActivityTimestampMs(raw.milliseconds ?? raw.ms ?? raw.epochMs);
      }
      if (raw.value !== undefined && raw.value !== raw) {
        return parseActivityTimestampMs(raw.value);
      }
      return 0;
    }
    return 0;
  }

  function pickFirstActivityTimestampMs(...candidates) {
    for (let i = 0; i < candidates.length; i++) {
      const ms = parseActivityTimestampMs(candidates[i]);
      if (ms > 0) return ms;
    }
    return 0;
  }

  function extractWorkspaceBasename(rawUri) {
    let s = String(rawUri || '').trim();
    if (!s) return '';
    try {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) {
        const u = new URL(s);
        s = decodeURIComponent(u.pathname || '');
      }
    } catch {}
    s = s.replace(/[\\/]+$/, '');
    if (!s) return '';
    const parts = s.split(/[\\/]/).filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : '';
  }

  function isUnpairedProjectId(pid) {
    const s = String(pid || '').trim().toLowerCase();
    return !s || s === 'outside-of-project' || s === 'standalone' || s === 'ungrouped' || s === 'default' || s === 'pinned';
  }

  function resolveActivityProjectLabel(item, convProjectMap, projectNameMap, localeOrIsZh) {
    const loc = resolveLocaleHint(localeOrIsZh);
    const unpairedLabel = loc === 'zh-TW' ? '未配對專案' : loc === 'zh-CN' ? '未配对项目' : 'Unpaired Project';
    if (!item || typeof item !== 'object') return unpairedLabel;

    const directName = String(item.projectName || '').trim();
    if (directName && !/^(?:outside[- ]of[- ]project|ungrouped|pinned|未归属项目|未配对项目|未配對專案)$/i.test(directName)) {
      return directName;
    }
    const id = String(item.id || '').trim();
    const mapped = convProjectMap && typeof convProjectMap.get === 'function' ? convProjectMap.get(id) : null;
    const mappedPid = String(mapped?.projectId || item.authoritativeProjectId || item.projectId || '').trim();
    if (mapped && mapped.projectName && !isUnpairedProjectId(mapped.projectId)) {
      const mn = String(mapped.projectName).trim();
      if (mn && !/^(?:outside[- ]of[- ]project|ungrouped|pinned)$/i.test(mn)) return mn;
    }
    if (!isUnpairedProjectId(mappedPid) && projectNameMap && typeof projectNameMap === 'object') {
      const looked = projectNameMap instanceof Map ? projectNameMap.get(mappedPid) : projectNameMap[mappedPid];
      if (looked && String(looked).trim()) return String(looked).trim();
    }
    const wsBase = extractWorkspaceBasename(item.workspaceUri);
    if (wsBase) return wsBase;
    return unpairedLabel;
  }

  function classifyActivityAttention(item) {
    if (!item || typeof item !== 'object') return 'idle';
    if (item.hasWaiting || Number(item.waitingCount || 0) > 0 || Number(item.openCardCount || 0) > 0) {
      return 'waiting';
    }
    if (item.hasError || item.interrupted) {
      return 'error';
    }
    if (item.isActive || item.domBusy) {
      return 'active';
    }
    if (item.isUnread || item.domUnread) {
      return 'unread';
    }
    return 'idle';
  }

  function startOfLocalDayMs(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function groupActivityItems(items, options = {}) {
    const list = Array.isArray(items) ? items : [];
    const filter = ['all', 'priority', 'pinned', 'scheduled', 'unread'].includes(options.filter) ? options.filter : 'all';
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const customOrder = Array.isArray(options.customOrder) ? options.customOrder : [];
    const orderIndex = new Map();
    for (let i = 0; i < customOrder.length; i++) {
      if (customOrder[i]) orderIndex.set(String(customOrder[i]), i);
    }

    const enriched = [];
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw || !raw.id || raw.isArchived) continue;
      const attentionState = classifyActivityAttention(raw);
      let recencyMs = pickFirstActivityTimestampMs(
        raw.recencyMs,
        raw.timeKey,
        raw.updatedAt,
        raw.lastModifiedTime,
        raw.lastUserInputTime,
        raw.mtime,
        raw.createdAt,
        raw.conversation?.lastModifiedTime,
        raw.conversation?.updatedAt,
        raw.trajectoryMetadata?.lastModifiedTime,
        raw.trajectoryMetadata?.updatedAt
      );
      if (recencyMs <= 0 && (raw.active || raw.isActive || raw.domBusy)) {
        recencyMs = nowMs;
      }
      enriched.push(Object.assign({}, raw, { attentionState, recencyMs }));
    }

    const hasAnyAttention = enriched.some((it) => it.attentionState !== 'idle');

    const sortByOrderThenRecency = (arr, isPriority) =>
      arr.slice().sort((a, b) => {
        const oa = orderIndex.has(a.id) ? orderIndex.get(a.id) : Infinity;
        const ob = orderIndex.has(b.id) ? orderIndex.get(b.id) : Infinity;
        if (oa !== ob) return oa - ob;
        if (isPriority) {
          const ra = AG_ACTIVITY_ATTENTION_RANK[a.attentionState] ?? 4;
          const rb = AG_ACTIVITY_ATTENTION_RANK[b.attentionState] ?? 4;
          if (ra !== rb) return ra - rb;
        }
        return (Number(b.recencyMs) || 0) - (Number(a.recencyMs) || 0);
      });

    let filtered = enriched;
    if (filter === 'priority') {
      filtered = enriched.filter((it) => it.attentionState !== 'idle');
    } else if (filter === 'pinned') {
      filtered = enriched.filter((it) => Boolean(it.isPinned || it.pinned));
    } else if (filter === 'scheduled') {
      filtered = enriched.filter((it) => Boolean(it.isScheduled));
    } else if (filter === 'unread') {
      filtered = enriched.filter((it) => it.attentionState === 'unread' || it.attentionState === 'waiting' || it.attentionState === 'error');
    }

    const pending = [];
    const pinned = [];
    const today = [];
    const yesterday = [];
    const earlier = [];

    const todayStart = startOfLocalDayMs(nowMs);
    const yesterdayStart = todayStart - 86400000;

    for (let i = 0; i < filtered.length; i++) {
      const it = filtered[i];
      const isPending = it.attentionState !== 'idle';
      const isPin = Boolean(it.isPinned || it.pinned);
      if (filter === 'pinned') {
        pinned.push(it);
        continue;
      }
      if (isPending) {
        pending.push(it);
        continue;
      }
      if (isPin) {
        pinned.push(it);
        continue;
      }
      if (it.recencyMs >= todayStart) {
        today.push(it);
      } else if (it.recencyMs >= yesterdayStart) {
        yesterday.push(it);
      } else {
        earlier.push(it);
      }
    }

    return {
      filter,
      hasAnyAttention,
      totalCount: filtered.length,
      pending: sortByOrderThenRecency(pending, true),
      pinned: sortByOrderThenRecency(pinned, false),
      today: sortByOrderThenRecency(today, false),
      yesterday: sortByOrderThenRecency(yesterday, false),
      earlier: sortByOrderThenRecency(earlier, false)
    };
  }

  /* ============================================================================
   * 2. Trilingual Localization Dictionary (zh-TW / zh-CN / en)
   * ============================================================================ */

  const LOCALE_DICT = {
    'zh-TW': {
      quotaActive: '目前',
      quotaIdle: '未在使用',
      quotaClickRefresh: '點選開啟用量與分析並更新額度',
      quotaWeeklyExhausted: '週限額已用盡',
      quotaDisabledTip: '週限額已用盡，目前視窗暫停生效',
      navTitle: 'Antigravity Suite',
      pageTitle: 'Antigravity Suite',
      openFullSettings: '開啟 Antigravity Suite 功能設定',
      savedBadge: '已儲存',
      quotaSidebarLbl: '啟用側邊欄模型額度顯示',
      quotaSidebarDesc: '在「系統設定」上方顯示模型群組的 5h / 7d 剩餘額度；摺疊側邊欄時隱藏',
      activityView: '動態檢視',
      projectView: '專案檢視',
      toggleActivityView: '切換動態檢視',
      toggleProjectView: '切換專案檢視',
      activityPending: '待處理',
      activityPinned: '釘選',
      activityToday: '今天',
      activityYesterday: '昨天',
      activityEarlier: '更早',
      activityChipAll: '全部',
      activityChipPriority: '優先',
      activityChipPinned: '釘選',
      activityChipScheduled: '排程',
      activityChipUnread: '未讀',
      activityShowPreview: '顯示預覽',
      activityFoldPreview: '摺疊預覽',
      activityPreviewLoading: '載入預覽中…',
      activityUnpairedProject: '未配對專案',
      activityHint: '連按兩下標題可重新命名；拖曳卡片可調整順序。',
      activityToggleSettingDesc: '關閉後會隱藏第一格的切換按鈕，清出更多空間並減少誤觸。',
      activityEmpty: '目前沒有符合篩選條件的對話',
      activityStatusWaiting: '等待核准',
      activityStatusError: '執行失敗',
      activityStatusActive: '執行中',
      activityStatusUnread: '未讀回覆',
      activityActPin: '釘選對話',
      activityActUnpin: '取消釘選',
      activityActMarkRead: '標記為已讀',
      activityActMarkUnread: '標記為未讀',
      activityActArchive: '封存對話',
      activityActRename: '重新命名',
      activityTimeJustNow: '剛剛',
      activityTimeMinsSuffix: ' 分鐘前',
      activityTimeHoursSuffix: ' 小時前',
      activityTimeYesterday: '昨天',
      activityStepSingular: ' 步驟',
      activityStepPlural: ' 步驟',
    },
    'zh-CN': {
      quotaActive: '当前',
      quotaIdle: '未在使用',
      quotaClickRefresh: '点击打开用量与分析并更新额度',
      quotaWeeklyExhausted: '周限额已耗尽',
      quotaDisabledTip: '周限额已耗尽，当前窗口暂不生效',
      navTitle: 'Antigravity Suite',
      pageTitle: 'Antigravity Suite',
      openFullSettings: '打开 Antigravity Suite 功能设置',
      savedBadge: '已保存',
      quotaSidebarLbl: '启用侧边栏模型额度显示',
      quotaSidebarDesc: '在「系统设置」上方显示模型分组的 5h / 7d 剩余额度；收起侧边栏时隐藏',
      activityView: '活动视图',
      projectView: '项目视图',
      toggleActivityView: '切换活动视图',
      toggleProjectView: '切换项目视图',
      activityPending: '待处理',
      activityPinned: '已置顶',
      activityToday: '今天',
      activityYesterday: '昨天',
      activityEarlier: '更早',
      activityChipAll: '全部',
      activityChipPriority: '优先',
      activityChipPinned: '置顶',
      activityChipScheduled: '定时',
      activityChipUnread: '未读',
      activityShowPreview: '展开预览',
      activityFoldPreview: '收起预览',
      activityPreviewLoading: '加载预览中…',
      activityUnpairedProject: '未归属项目',
      activityHint: '双击标题可重命名；拖拽卡片可调整顺序。',
      activityToggleSettingDesc: '关闭后会隐藏第一格的切换按钮，清出更多空间并减少误触。',
      activityEmpty: '当前没有符合筛选条件的对话',
      activityStatusWaiting: '等待审批',
      activityStatusError: '运行失败',
      activityStatusActive: '运行中',
      activityStatusUnread: '未读回复',
      activityActPin: '置顶对话',
      activityActUnpin: '取消置顶',
      activityActMarkRead: '标记为已读',
      activityActMarkUnread: '标记为未读',
      activityActArchive: '归档对话',
      activityActRename: '重命名',
      activityTimeJustNow: '刚刚',
      activityTimeMinsSuffix: ' 分钟前',
      activityTimeHoursSuffix: ' 小时前',
      activityTimeYesterday: '昨天',
      activityStepSingular: ' 步骤',
      activityStepPlural: ' 步骤',
    },
    en: {
      quotaActive: 'Active',
      quotaIdle: 'Idle',
      quotaClickRefresh: 'Click to open Usage & Analytics and refresh quota',
      quotaWeeklyExhausted: 'Weekly exhausted',
      quotaDisabledTip: 'Paused while weekly limit is reached',
      navTitle: 'Antigravity Suite',
      pageTitle: 'Antigravity Suite',
      openFullSettings: 'Open Antigravity Suite Feature Settings',
      savedBadge: 'Saved',
      quotaSidebarLbl: 'Show Sidebar Model Quota',
      quotaSidebarDesc: 'Shows 5h / 7d remaining quota above Settings; hidden when the sidebar collapses',
      activityView: 'Activity View',
      projectView: 'Project View',
      toggleActivityView: 'Switch to Activity View',
      toggleProjectView: 'Switch to Project View',
      activityPending: 'Pending',
      activityPinned: 'Pinned',
      activityToday: 'Today',
      activityYesterday: 'Yesterday',
      activityEarlier: 'Earlier',
      activityChipAll: 'All',
      activityChipPriority: 'Priority',
      activityChipPinned: 'Pinned',
      activityChipScheduled: 'Scheduled',
      activityChipUnread: 'Unread',
      activityShowPreview: 'Show preview',
      activityFoldPreview: 'Fold preview',
      activityPreviewLoading: 'Loading preview…',
      activityUnpairedProject: 'Unpaired Project',
      activityHint: 'Double-click title to rename; drag cards to reorder.',
      activityToggleSettingDesc: 'Hides the first-slot toggle button to save space and reduce accidental clicks.',
      activityEmpty: 'No conversations match this filter',
      activityStatusWaiting: 'Awaiting approval',
      activityStatusError: 'Failed',
      activityStatusActive: 'Running',
      activityStatusUnread: 'Unread reply',
      activityActPin: 'Pin conversation',
      activityActUnpin: 'Unpin',
      activityActMarkRead: 'Mark as read',
      activityActMarkUnread: 'Mark as unread',
      activityActArchive: 'Archive conversation',
      activityActRename: 'Rename',
      activityTimeJustNow: 'Just now',
      activityTimeMinsSuffix: 'm ago',
      activityTimeHoursSuffix: 'h ago',
      activityTimeYesterday: 'Yesterday',
      activityStepSingular: ' step',
      activityStepPlural: ' steps',
    }
  };

  function resolveActiveLocale() {
    try {
      const ls = win.localStorage?.getItem?.(STORAGE_KEY_LOCALE);
      const nLs = normalizeLocaleCode(ls);
      if (nLs) return nLs;
    } catch {}
    try {
      const hostPref =
        win.__AGContextMeterSettings?.uiPreferences?.locale ||
        win.__AGContextMeterSettings?.uiPreferences?.panelLanguage ||
        win.__AGContextMeterSettings?.panelLanguage;
      const nHost = normalizeLocaleCode(hostPref);
      if (nHost) return nHost;
    } catch {}
    try {
      if (typeof win.__antigravityZhGetLang === 'function') {
        const nZh = normalizeLocaleCode(win.__antigravityZhGetLang());
        if (nZh) return nZh;
      }
    } catch {}
    try {
      const attrLoc = doc?.documentElement?.getAttribute?.('data-ag-suite-locale');
      const nAttr = normalizeLocaleCode(attrLoc);
      if (nAttr) return nAttr;
      const docLang = normalizeLocaleCode(doc?.documentElement?.lang);
      if (docLang) return docLang;
    } catch {}
    return 'zh-TW';
  }

  let activeLocale = resolveActiveLocale();

  function getStrings() {
    return LOCALE_DICT[activeLocale] || LOCALE_DICT['zh-TW'];
  }

  function formatActivityWorkspaceFallback(rawUri, projectLabel, titleText, loc) {
    const cleanTitle = String(titleText || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const s = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    const unpairedNames = new Set([
      'outside-of-project',
      'outside of project',
      'standalone',
      'ungrouped',
      'default',
      'pinned',
      '未配對專案',
      '未配对项目',
      '未归属项目',
      'unpaired project'
    ]);
    const isSameAsTitle = (candidate) => {
      const norm = String(candidate || '').replace(/\s+/g, ' ').trim().toLowerCase();
      return !norm || (cleanTitle && norm === cleanTitle);
    };

    let wsPath = String(rawUri || '').trim();
    if (wsPath) {
      try {
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(wsPath)) {
          const u = new URL(wsPath);
          wsPath = decodeURIComponent(u.pathname || '');
        }
      } catch {}
      wsPath = wsPath.replace(/^\/([a-zA-Z]:\/)/, '$1').replace(/[\\/]+$/, '');
      wsPath = wsPath.replace(/^\/(?:Users|home)\/[^\\/]+(?=[\\/])/, '~');
      const wsBase = extractWorkspaceBasename(rawUri);
      if (wsPath && !isSameAsTitle(wsPath) && (!wsBase || wsPath !== wsBase || !isSameAsTitle(wsBase))) {
        return wsPath;
      }
    }

    const proj = String(projectLabel || '').replace(/\s+/g, ' ').trim();
    if (
      proj &&
      proj !== s.activityUnpairedProject &&
      !unpairedNames.has(proj.toLowerCase()) &&
      !isSameAsTitle(proj)
    ) {
      return proj;
    }
    return '';
  }

  function formatActivityRelativeTime(tsMs, nowMs, localeOrIsZh) {
    const ts = parseActivityTimestampMs(tsMs);
    if (ts <= 0) return '';
    const loc = resolveLocaleHint(localeOrIsZh);
    const s = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (ts > now + 60000) {
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const da = String(d.getDate()).padStart(2, '0');
      return `${mo}/${da} ${hh}:${mm}`;
    }
    const diffMs = Math.max(0, now - ts);
    const todayStart = startOfLocalDayMs(now);
    const yesterdayStart = todayStart - 86400000;
    if (ts >= todayStart) {
      if (diffMs < 60000) return s.activityTimeJustNow;
      if (diffMs < 3600000) {
        const mins = Math.max(1, Math.floor(diffMs / 60000));
        return `${mins}${s.activityTimeMinsSuffix}`;
      }
      const hours = Math.max(1, Math.floor(diffMs / 3600000));
      return `${hours}${s.activityTimeHoursSuffix}`;
    }
    if (ts >= yesterdayStart) {
      return `${s.activityTimeYesterday} ${hh}:${mm}`;
    }
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${mo}/${da} ${hh}:${mm}`;
  }

  function buildActivityFallbackPreview(item, options = {}) {
    if (!item || typeof item !== 'object') return '';
    const loc = resolveLocaleHint(options.locale !== undefined ? options.locale : activeLocale);
    const s = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const ts = pickFirstActivityTimestampMs(
      item.recencyMs,
      item.timeKey,
      item.updatedAt,
      item.lastModifiedTime,
      item.lastUserInputTime,
      item.mtime,
      item.createdAt,
      item.createTime
    );
    const relTime = formatActivityRelativeTime(ts, nowMs, loc);
    const wsOrProj = formatActivityWorkspaceFallback(
      item.workspaceUri,
      item.projectName || item.projectLabel,
      item.title,
      loc
    );
    const primaryParts = [];
    if (relTime) primaryParts.push(relTime);
    if (wsOrProj) primaryParts.push(wsOrProj);
    if (primaryParts.length > 0) {
      return primaryParts.join(' · ');
    }

    const secondaryParts = [];
    const steps = Number(item.stepCount || 0);
    if (Number.isFinite(steps) && steps > 0) {
      const stepInt = Math.floor(steps);
      secondaryParts.push(`${stepInt}${stepInt === 1 ? s.activityStepSingular : s.activityStepPlural}`);
    }
    const attn = item.attentionState || classifyActivityAttention(item);
    const statusMap = {
      waiting: s.activityStatusWaiting,
      error: s.activityStatusError,
      active: s.activityStatusActive,
      unread: s.activityStatusUnread
    };
    const statusDesc = statusMap[attn] || String(item.statusText || item.statusLabel || '').replace(/\s+/g, ' ').trim();
    const cleanTitle = String(item.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (statusDesc && statusDesc.toLowerCase() !== cleanTitle) {
      secondaryParts.push(statusDesc);
    }
    return secondaryParts.join(' · ');
  }

  function cleanActivityPreviewText(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    let text = raw
      .replace(/<(additional_metadata|system_message|context_summary|user_settings_change)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(additional_metadata|system_message|context_summary|user_settings_change)\b[^>]*>[\s\S]*$/gi, ' ')
      .replace(/<\/?(?:user_request|additional_metadata|system_message|context_summary|user_settings_change)\b[^>]*>/gi, ' ')
      .replace(/^[ \t]*```[^\r\n]*$/gm, ' ')
      .replace(/```[a-zA-Z0-9_-]*/g, ' ')
      .replace(/`/g, '')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/\*\*|__/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return '';
    if (text.length > 160) {
      text = text.slice(0, 159).trimEnd() + '…';
    }
    return text;
  }

  function extractLatestMessagePreviewFromSteps(steps) {
    if (!Array.isArray(steps) || steps.length === 0) return '';
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i];
      if (!step || typeof step !== 'object') continue;
      const pr = step.plannerResponse;
      if (pr && typeof pr === 'object') {
        const candidates = [pr.modifiedResponse, pr.response, pr.text];
        for (let j = 0; j < candidates.length; j++) {
          const cleaned = cleanActivityPreviewText(candidates[j]);
          if (cleaned) return cleaned;
        }
      }
    }
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i];
      if (!step || typeof step !== 'object') continue;
      const ui = step.userInput;
      if (ui && typeof ui === 'object') {
        const itemText = Array.isArray(ui.items)
          ? ui.items
              .map((it) => (it && typeof it.text === 'string' ? it.text : ''))
              .filter(Boolean)
              .join(' ')
          : '';
        const candidates = [ui.userResponse, ui.text, itemText];
        for (let j = 0; j < candidates.length; j++) {
          const cleaned = cleanActivityPreviewText(candidates[j]);
          if (cleaned) return cleaned;
        }
      }
    }
    return '';
  }

  /* ============================================================================
   * 3. Scoped Stylesheets (Zero 需求 25 forbidden colors!)
   * ============================================================================ */

  const QUOTA_CSS = `
/* Ink Quota — Light & Dark */
#ag-quota {
  --ag-q-mut: var(--muted-foreground, #8b8b92);
  --ag-q-fg: var(--foreground, #18181b);
  --ag-q-fg-2: var(--secondary-foreground, #3c3c42);
  --ag-q-card: var(--card, #ffffff);
  --ag-q-tile: transparent;
  --ag-q-tile-other: transparent;
  --ag-q-line: rgba(15, 23, 42, 0.08);
  --ag-q-badge-bg: #18181b;
  --ag-q-badge-fg: #ffffff;
  --ag-q-wl-bg: rgba(0, 0, 0, 0.055);
  --ag-q-track: rgba(0, 0, 0, 0.085);
  --ag-q-fill: #2a2a2e;
  --ag-q-low: #c49a4f;
  --ag-q-low-text: #a8803a;
  --ag-q-crit: #c4513f;
  --ag-q-font: var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", system-ui, sans-serif);
}
:is(html[data-ag-theme-mode="dark"] body, html.dark body, body.dark, body.theme-dark, body[data-agy-theme].dark) #ag-quota {
  --ag-q-mut: var(--muted-foreground, #84848c);
  --ag-q-fg: var(--foreground, #ececef);
  --ag-q-fg-2: var(--secondary-foreground, #c4c4ca);
  --ag-q-card: var(--card, #202024);
  --ag-q-tile: transparent;
  --ag-q-tile-other: transparent;
  --ag-q-line: rgba(255, 255, 255, 0.08);
  --ag-q-badge-bg: #e6e6ea;
  --ag-q-badge-fg: #141417;
  --ag-q-wl-bg: rgba(255, 255, 255, 0.085);
  --ag-q-track: rgba(255, 255, 255, 0.1);
  --ag-q-fill: #e6e6ea;
  --ag-q-low: #c3a05e;
  --ag-q-low-text: #d2b273;
  --ag-q-crit: #d8735f;
}
#ag-quota * { box-sizing: border-box; }
#ag-quota [data-level] { --ag-q-c: var(--ag-q-fill); --ag-q-tc: var(--ag-q-fg); --ag-q-sc: var(--ag-q-mut); }
#ag-quota [data-level="low"] { --ag-q-c: var(--ag-q-low); --ag-q-tc: var(--ag-q-low-text); --ag-q-sc: var(--ag-q-low-text); }
#ag-quota [data-level="crit"] { --ag-q-c: var(--ag-q-crit); --ag-q-tc: var(--ag-q-crit); --ag-q-sc: var(--ag-q-crit); }
#ag-quota [data-level="disabled"] { --ag-q-c: var(--ag-q-mut); --ag-q-tc: var(--ag-q-mut); --ag-q-sc: var(--ag-q-mut); }
#ag-quota [data-disabled="true"] { opacity: 0.48; }
#ag-quota .ag-quota-wl {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 22px; height: 14px; padding: 0 3px; border-radius: 4px;
  background: var(--ag-q-wl-bg); color: var(--ag-q-fg-2);
  font-size: 9px; font-weight: 650; line-height: 1; letter-spacing: 0.02em; font-variant-numeric: tabular-nums;
}
#ag-quota .ag-quota-badge {
  flex: none; padding: 0 6px; border-radius: 5px;
  background: var(--ag-q-badge-bg); color: var(--ag-q-badge-fg);
  font-size: 10px; font-weight: 650; line-height: 16px; letter-spacing: 0.02em;
}
#ag-quota .ag-quota-hd-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ag-q-c); }
#ag-quota .ag-quota-cbar { position: relative; height: 3px; border-radius: 3px; background: var(--ag-q-track); overflow: hidden; }
#ag-quota .ag-quota-cbar-fill { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--ag-q-c); transition: width 220ms ease, background-color 150ms ease; }
#ag-quota .ag-quota-cbar.ag-quota-cbar-main { height: 4px; }
#ag-quota .ag-quota-cbar.ag-quota-mb { height: 2px; flex: 1; min-width: 14px; }
#ag-quota .ag-quota-bar { display: flex; gap: 3px; }
#ag-quota .ag-quota-seg { position: relative; flex: 1; height: 4px; border-radius: 2px; background: var(--ag-q-track); overflow: hidden; }
#ag-quota .ag-quota-seg-fill { position: absolute; inset: 0 auto 0 0; background: var(--ag-q-c); transition: width 220ms ease, background-color 150ms ease; }
#ag-quota .ag-quota-dots { display: grid; grid-template-columns: repeat(20, minmax(0, 1fr)); gap: 3px; }
#ag-quota .ag-quota-dot { aspect-ratio: 1; max-width: 6px; border-radius: 50%; background: var(--ag-q-track); }
#ag-quota .ag-quota-dot[data-state="full"] { background: var(--ag-q-c); }
#ag-quota .ag-quota-ring-svg { flex: none; display: block; }
#ag-quota .ag-quota-ring-svg circle { fill: none; stroke-width: 3.4; }
#ag-quota .ag-quota-ring-track { stroke: var(--ag-q-track); }
#ag-quota .ag-quota-ring-arc { stroke: var(--ag-q-c); stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%; }
#ag-quota .ag-quota-gauge-svg { display: block; }
#ag-quota .ag-quota-gauge-svg path { fill: none; stroke-width: 4; stroke-linecap: round; }
#ag-quota .ag-quota-gauge-track { stroke: var(--ag-q-track); }
#ag-quota .ag-quota-gauge-arc { stroke: var(--ag-q-c); }
#ag-quota .ag-quota-vticks, #ag-quota .ag-quota-mseg { display: flex; gap: 2px; }
#ag-quota .ag-quota-vtick { position: relative; flex: 1; height: 8px; border-radius: 1.5px; background: var(--ag-q-track); overflow: hidden; }
#ag-quota .ag-quota-vtick-fill, #ag-quota .ag-quota-ms > span { position: absolute; inset: 0 auto 0 0; background: var(--ag-q-c); }
#ag-quota .ag-quota-mseg { flex: 1; min-width: 24px; gap: 2px; }
#ag-quota .ag-quota-ms { position: relative; flex: 1; height: 5px; border-radius: 1px; background: var(--ag-q-track); overflow: hidden; }
#ag-quota {
  position: relative; display: block; margin: 4px 0 2px; padding: 5px 8px; border-radius: 10px;
  color: var(--ag-q-mut); font-family: var(--ag-q-font); font-size: 11px; line-height: 1.3;
  font-variant-numeric: tabular-nums; cursor: pointer; user-select: none;
}
#ag-quota em { font-style: normal !important; }
#ag-quota .ag-quota-hd { display: flex; align-items: center; gap: 5px; margin-bottom: 5px; font-size: 11.5px; line-height: 16px; min-width: 0; }
#ag-quota .ag-quota-hd-name { color: var(--ag-q-fg); font-weight: 600; white-space: nowrap; }
#ag-quota .ag-quota-hd-model { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ag-q-mut); font-size: 10.5px; }
#ag-quota .ag-quota-row + .ag-quota-row { margin-top: 5px; }
#ag-quota .ag-quota-head { display: flex; align-items: center; gap: 5px; margin-bottom: 3px; }
#ag-quota .ag-quota-pct { color: var(--ag-q-tc); font-size: 12px; font-weight: 650; }
#ag-quota .ag-quota-pct small { margin-left: 1px; color: var(--ag-q-mut); font-size: 9.5px; font-weight: 500; }
#ag-quota .ag-quota-time { margin-left: auto; font-size: 10px; color: var(--ag-q-sc); white-space: nowrap; }
#ag-quota .ag-quota-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
#ag-quota .ag-quota-tile { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 2px; border-radius: 6px; background: var(--ag-q-tile); border: none; }
#ag-quota .ag-quota-tile-tv { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; line-height: 1.2; }
#ag-quota .ag-quota-tile-top { display: inline-flex; align-items: center; gap: 4px; }
#ag-quota .ag-quota-tile b { color: var(--ag-q-tc); font-size: 12px; font-weight: 650; }
#ag-quota .ag-quota-tile em { font-style: normal; font-size: 9.5px; color: var(--ag-q-sc); white-space: nowrap; }
#ag-quota .ag-quota-gtile { flex-direction: column; gap: 3px; padding: 3px 2px 2px; text-align: center; }
#ag-quota .ag-quota-gauge-dial { position: relative; width: 48px; height: 25px; }
#ag-quota .ag-quota-gauge-pct { position: absolute; left: 0; right: 0; bottom: -1px; font-size: 11.5px; text-align: center; }
#ag-quota .ag-quota-gmeta { display: inline-flex; align-items: center; justify-content: center; gap: 4px; max-width: 100%; }
#ag-quota .ag-quota-crow { display: grid; grid-template-columns: 22px 1fr 30px 54px; align-items: center; gap: 6px; }
#ag-quota .ag-quota-crow + .ag-quota-crow { margin-top: 4px; }
#ag-quota .ag-quota-crow b { color: var(--ag-q-tc); font-size: 11px; font-weight: 650; text-align: right; }
#ag-quota .ag-quota-crow em { font-style: normal; font-size: 9.5px; color: var(--ag-q-sc); text-align: right; white-space: nowrap; }
#ag-quota .ag-quota-sep { height: 0; margin: 7px 0 0; background: transparent; }
#ag-quota .ag-quota-o + .ag-quota-o { margin-top: 5px; }
#ag-quota .ag-quota-o { font-size: 10.5px; }
#ag-quota .ag-quota-o-hd { display: flex; align-items: center; justify-content: space-between; margin-bottom: 3px; line-height: 14px; }
#ag-quota .ag-quota-o-hd em { font-style: normal; font-size: 10px; }
#ag-quota .ag-quota-o-name { color: var(--ag-q-fg-2); font-weight: 600; white-space: nowrap; }
#ag-quota .ag-quota-o-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#ag-quota .ag-quota-o-col { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 2px 0; border-radius: 6px; background: var(--ag-q-tile-other); border: none; }
#ag-quota .ag-quota-o-col .ag-quota-oi { width: 100%; }
#ag-quota .ag-quota-o-col .ag-quota-o-time { text-align: center; }
#ag-quota .ag-quota-o-tcol { display: flex; align-items: center; gap: 3px; min-width: 0; padding: 2px 0; border-radius: 6px; background: var(--ag-q-tile-other); border: none; }
#ag-quota .ag-quota-o-tcol .ag-quota-wl { width: 20px; }
#ag-quota .ag-quota-o-tcol b { flex: 1; text-align: center; color: var(--ag-q-tc); font-size: 10px; font-weight: 600; white-space: nowrap; }
#ag-quota .ag-quota-o-tcol .ag-quota-o-time { flex: none; font-size: 9px; }
#ag-quota .ag-quota-o[data-ostyle="lines"] .ag-quota-o-col .ag-quota-oi b,
#ag-quota .ag-quota-o[data-ostyle="segments"] .ag-quota-o-col .ag-quota-oi b { min-width: 24px; text-align: right; }
#ag-quota .ag-quota-o-rcol { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 2px 0; border-radius: 6px; background: var(--ag-q-tile-other); border: none; }
#ag-quota .ag-quota-o-ring { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 24px; height: 24px; }
#ag-quota .ag-quota-o-rtv { display: flex; flex-direction: column; gap: 2px; min-width: 0; line-height: 1.2; }
#ag-quota .ag-quota-o-time { font-style: normal; font-size: 9.5px; line-height: 1.2; color: var(--ag-q-sc); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#ag-quota .ag-quota-oi { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
#ag-quota .ag-quota-oi b { color: var(--ag-q-tc); font-weight: 600; font-size: 10.5px; }
#ag-quota .ag-quota-orow { display: grid; grid-template-columns: 22px 1fr 30px 54px; align-items: center; gap: 6px; margin-top: 3px; }
#ag-quota .ag-quota-orow b { color: var(--ag-q-tc); font-size: 10.5px; font-weight: 600; text-align: right; }
#ag-quota .ag-quota-orow em { font-style: normal; font-size: 9.5px; color: var(--ag-q-sc); text-align: right; white-space: nowrap; }
`;

  const ACTIVITY_CSS = `
/* Activity View — Sidebar Overlay (Purple Accent, Zero Forbidden Colors) */
html[data-ag-activity-open="true"] [data-testid="conversation-list-sidebar"] {
  visibility: hidden !important;
  pointer-events: none !important;
}
#ag-activity-toggle-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: var(--secondary-foreground, #52525b);
  cursor: pointer;
  flex-shrink: 0;
  outline: none;
  -webkit-app-region: no-drag;
  transition: background-color 140ms ease, color 140ms ease;
}
#ag-activity-toggle-btn:hover { background-color: rgba(167, 139, 250, 0.12); color: var(--foreground, #18181b); }
#ag-activity-toggle-btn[data-active="true"] {
  background-color: var(--ag-accent-bg, rgba(167, 139, 250, 0.16));
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa)) !important;
}
#ag-activity-toggle-btn .ag-av-toggle-dot {
  position: absolute; top: 4px; right: 4px; width: 6px; height: 6px; border-radius: 9999px;
  background-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  box-shadow: 0 0 0 1.5px var(--sidebar, #f9f9f9);
  pointer-events: none;
}
#ag-activity-view {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: none;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 8px 14px;
  background-color: var(--sidebar, #f9f9f9);
  color: var(--foreground, #18181b);
  font-family: var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, system-ui, sans-serif);
  font-size: 12px;
  outline: none;
}
html[data-ag-activity-open="true"] #ag-activity-view { display: flex; }
:is(html[data-ag-theme-mode="dark"], body.dark, body.theme-dark) #ag-activity-view {
  background-color: var(--sidebar, #1e1e22);
  color: var(--foreground, #ececef);
}
#ag-activity-view .ag-av-topbar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 2px 4px 6px; flex-shrink: 0;
}
#ag-activity-view .ag-av-title { font-size: 12px; font-weight: 600; color: var(--foreground, inherit); }
#ag-activity-view .ag-av-top-actions { display: inline-flex; align-items: center; gap: 4px; }
#ag-activity-view .ag-av-mini-btn {
  border: 1px solid rgba(128, 128, 140, 0.24);
  background: transparent;
  color: var(--muted-foreground, #71717a);
  font-size: 10.5px; line-height: 1; padding: 4px 7px; border-radius: 6px; cursor: pointer;
}
#ag-activity-view .ag-av-mini-btn:hover,
#ag-activity-view .ag-av-mini-btn[data-active="true"] {
  border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  background: var(--ag-accent-bg, rgba(167, 139, 250, 0.12));
}
#ag-activity-view .ag-av-chips {
  display: flex; flex-wrap: wrap; gap: 4px; padding: 0 2px 6px; flex-shrink: 0;
}
#ag-activity-view .ag-av-chip {
  border: 1px solid rgba(128, 128, 140, 0.2);
  background: transparent;
  color: var(--muted-foreground, #71717a);
  font-size: 11px; line-height: 1; padding: 4px 8px; border-radius: 999px; cursor: pointer;
}
#ag-activity-view .ag-av-chip[data-active="true"] {
  border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  background: var(--ag-accent-bg, rgba(167, 139, 250, 0.16));
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  font-weight: 600;
}
#ag-activity-view .ag-av-hint {
  font-size: 10px; line-height: 1.35; color: var(--muted-foreground, #8b8b92);
  padding: 0 4px 6px; flex-shrink: 0;
}
#ag-activity-view .ag-av-section { display: flex; flex-direction: column; min-width: 0; margin-top: 8px; }
#ag-activity-view .ag-av-section:first-child { margin-top: 2px; }
#ag-activity-view .ag-av-section-hdr {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 2px 6px 4px; font-size: 11px; font-weight: 600;
  color: var(--muted-foreground, #71717a); user-select: none;
}
#ag-activity-view .ag-av-card {
  position: relative; display: flex; flex-direction: column; gap: 3px;
  padding: 7px 9px; margin-bottom: 3px; border-radius: 9px;
  border: 1px solid transparent; background: transparent;
  cursor: pointer; user-select: none; transition: background-color 110ms ease, border-color 110ms ease;
}
#ag-activity-view .ag-av-card:hover { background: rgba(128, 128, 140, 0.1); }
#ag-activity-view .ag-av-card[data-selected="true"] {
  background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
  border-color: rgba(167, 139, 250, 0.32);
}
#ag-activity-view .ag-av-card[data-dragging="true"] { opacity: 0.45; }
#ag-activity-view .ag-av-card[data-drop-target="true"] {
  border-top: 2px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}
#ag-activity-view .ag-av-card-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
#ag-activity-view .ag-av-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: rgba(128, 128, 140, 0.4); }
#ag-activity-view .ag-av-dot[data-state="waiting"] { background: #d97706; }
#ag-activity-view .ag-av-dot[data-state="error"] { background: #dc2626; }
#ag-activity-view .ag-av-dot[data-state="active"] { background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa)); }
#ag-activity-view .ag-av-dot[data-state="unread"] { background: #8b5cf6; }
#ag-activity-view .ag-av-card-title {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; font-weight: 500;
}
#ag-activity-view .ag-av-rename-input {
  flex: 1; min-width: 0; padding: 1px 5px; font-size: 12px; border-radius: 5px;
  border: 1px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  background: var(--background, #ffffff); color: var(--foreground, #18181b); outline: none;
}
#ag-activity-view .ag-av-card-meta {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0;
  font-size: 10px; color: var(--muted-foreground, #8b8b92);
}
#ag-activity-view .ag-av-proj-badge {
  display: inline-flex; align-items: center; max-width: 65%; padding: 1px 6px; border-radius: 5px;
  background: rgba(128, 128, 140, 0.14); color: var(--secondary-foreground, inherit);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ag-activity-view .ag-av-status-tag {
  font-size: 10px; font-weight: 600; white-space: nowrap;
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}
#ag-activity-view .ag-av-status-tag[data-state="waiting"] { color: #d97706; }
#ag-activity-view .ag-av-status-tag[data-state="error"] { color: #dc2626; }
#ag-activity-view .ag-av-preview {
  font-size: 11px; line-height: 1.38; color: var(--muted-foreground, #71717a);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
#ag-activity-view .ag-av-preview[data-preview-kind="loading"] {
  opacity: 0.72; font-style: italic;
}
#ag-activity-view .ag-av-card-actions {
  display: none; position: absolute; top: 5px; right: 6px; gap: 3px;
  background: var(--sidebar, #f9f9f9); padding: 1px 2px; border-radius: 6px;
}
:is(html[data-ag-theme-mode="dark"], body.dark, body.theme-dark) #ag-activity-view .ag-av-card-actions {
  background: var(--sidebar, #1e1e22);
}
#ag-activity-view .ag-av-card:hover .ag-av-card-actions { display: inline-flex; }
#ag-activity-view .ag-av-act-btn {
  border: 0; background: rgba(128, 128, 140, 0.16); color: inherit;
  border-radius: 4px; padding: 2px 5px; font-size: 10px; cursor: pointer;
}
#ag-activity-view .ag-av-act-btn:hover {
  background: var(--ag-accent-bg, rgba(167, 139, 250, 0.22));
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}
#ag-activity-view .ag-av-empty {
  padding: 24px 10px; text-align: center; font-size: 11.5px; color: var(--muted-foreground, #8b8b92);
}
#ag-activity-ctx-menu {
  position: fixed; z-index: 99999; min-width: 148px; padding: 4px; border-radius: 8px;
  background: var(--popover, #ffffff); color: var(--foreground, #18181b);
  border: 1px solid rgba(128, 128, 140, 0.25);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  display: flex; flex-direction: column; gap: 2px;
}
:is(html[data-ag-theme-mode="dark"], body.dark, body.theme-dark) #ag-activity-ctx-menu {
  background: #222228; color: #ececef; border-color: rgba(255, 255, 255, 0.12);
}
#ag-activity-ctx-menu button {
  border: 0; background: transparent; color: inherit; text-align: left;
  padding: 6px 9px; border-radius: 6px; font-size: 12px; cursor: pointer;
}
#ag-activity-ctx-menu button:hover {
  background: var(--ag-accent-bg, rgba(167, 139, 250, 0.18));
  color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}
`;

  const CODEX_THEME_CSS = `
/* 00-base.css */
:root,
html,
body,
body[data-agy-theme],
body[data-agy-theme] :where(.font-sans),
body[data-agy-font],
body[data-agy-font="google-sans"],
body[data-agy-font="inter"],
body[data-agy-font] :where(.font-sans),
body[data-agy-theme] :where(.font-mono),
body[data-agy-font] :where(.font-mono) {
  --vscode-font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif !important;
  --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif !important;
  --default-font-family: var(--font-sans) !important;
  --font-mono: 'SF Mono', 'Fira Code', Menlo, Monaco, ui-monospace, SFMono-Regular, 'PingFang SC', Consolas, monospace !important;
  --editor-font-family: var(--font-mono) !important;
  --vscode-editor-font-family: var(--font-mono) !important;
  --default-mono-font-family: var(--font-mono) !important;
  --font-weight-light: 300 !important;
  --font-weight-normal: 400 !important;
  --font-weight-medium: 500 !important;
  --font-weight-semibold: 600 !important;
  --font-weight-bold: 700 !important;
  --font-weight-black: 900 !important;
  --agy-gsf-h1-wght: 600 !important;
  --agy-gsf-h3-wght: 600 !important;
  --agy-gsf-bold-wght: 600 !important;
  --agy-gsf-italic: italic !important;
  --agy-gsf-slnt: 0 !important;
}
:root { --ag-chat-font-size: 15px; }
body, body[data-agy-font], body[data-agy-font="google-sans"] {
  font-weight: 400 !important;
  font-variation-settings: normal !important;
  color: var(--foreground) !important;
}
body:not([data-has-browser-hole="true"]),
body[data-agy-font]:not([data-has-browser-hole="true"]),
body[data-agy-font="google-sans"]:not([data-has-browser-hole="true"]) {
  background-color: var(--background) !important;
}
.bg-sidebar:not([data-has-browser-hole="true"]) { background-color: var(--sidebar) !important; }
body[data-agy-font] :where(.font-sans, h1, h2, h3, h4, h5, h6, b, strong, i, em, .italic) {
  --agy-gsf-bold-wght: 600 !important;
  font-variation-settings: normal !important;
}
body[data-agy-font] :where(i, em, .italic):not(.codicon, .google-symbols) { font-style: italic !important; }
html, body, body[data-agy-font], button, select, nav, header, aside {
  font-family: var(--font-sans) !important;
  -webkit-font-smoothing: antialiased;
}
[data-markdown-root],
[data-testid="user-message-content"],
.agy-user-bubble,
.select-text,
.prose,
.markdown,
article,
div[contenteditable="true"],
textarea:not([role="dialog"] textarea),
[data-lexical-editor="true"],
[data-lexical-editor="true"] :is(p, span, div),
[data-lexical-editor="true"] ~ p.pointer-events-none,
#antigravity\\.agentSidePanelInputBox div:has(> [data-lexical-editor="true"]) > p.pointer-events-none,
:is([data-markdown-root], .select-text, .prose, .markdown, article) :is(p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th),
[data-markdown-root] :is(bdi, .context-scope-mention, .context-scope-mention button, .context-scope-mention span) {
  font-family: var(--ag-chat-font, var(--font-sans)) !important;
  letter-spacing: -0.01em !important;
}
:is([data-markdown-root], .select-text, .prose, .markdown) :is(p, li, blockquote) { line-height: 1.62; }
html[data-ag-custom-font-size="true"] :is([data-markdown-root], [data-testid="user-message-content"], [data-testid="user-message-content"] .select-text, .agy-user-bubble, .prose, .markdown, [class*="chat-message"]) {
  font-size: var(--ag-chat-font-size) !important;
}
code, pre, kbd, samp, .font-mono, .code-block, .code-block *, [class*="language-"], .monaco-editor, .cm-editor, .cm-content, .cm-line, .xterm, pre *,
.code-line, .code-line .line-content, .code-line .line-content *, [data-testid="code-gutter-diff"],
[class*="group/file-title"], [class*="group/file-title"] *, [class*="file-title"], [class*="file-path"],
[data-path], [data-file-path], :is([data-markdown-root], .select-text) :is(code, pre, kbd, samp, .font-mono) {
  font-family: var(--font-mono) !important;
}
#antigravity\\.agentSidePanelInputBox [data-lexical-editor="true"],
#antigravity\\.agentSidePanelInputBox [data-lexical-editor="true"] span[data-lexical-text="true"] {
  font-weight: 400 !important;
  letter-spacing: normal !important;
}
.surface-glass, .agy-fastpick.surface-glass, .quick-input-widget.surface-glass, .agy-user-bubble {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
.agy-inset-shell {
  --card-edge: var(--card-border, rgba(0, 0, 0, 0.08)) !important;
  --sash-line: var(--card-border, rgba(0, 0, 0, 0.08)) !important;
}
.agy-sheet[data-sheet-inset] [data-main-content-body]::after,
.agy-inset-shell [data-side-panel-body]::after {
  box-shadow: inset 0 0 0 1px var(--card-edge, rgba(0, 0, 0, 0.08)) !important;
}
:is(#antigravity\\.agentSidePanelInputBox, [id="antigravity.agentSidePanelInputBox"], .surface-composer, .surface-composer.bg-card-border) {
  --nux-composer-frame-radius: 21px;
  --nux-composer-radius: 20px;
  padding: 1px !important;
  background-color: var(--ag-composer-tray-bg, #F7F7F8) !important;
  border: 0 !important;
  border-radius: 21px !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 180ms ease, box-shadow 180ms ease !important;
}
.surface-composer > .surface-composer-card,
body[data-agy-theme] .surface-composer > .surface-composer-card,
body[data-agy-theme][data-newux-theme="onyx"] .surface-composer > .surface-composer-card,
.surface-composer-card.bg-card,
[id="antigravity.agentSidePanelInputBox"] .surface-composer-card,
[id="antigravity.agentSidePanelInputBox"] > div.bg-card {
  background-color: var(--ag-composer-card-bg, #FFFFFF) !important;
  border: 1px solid var(--ag-composer-card-border, rgba(0, 0, 0, 0.07)) !important;
  border-radius: 20px !important;
  box-shadow: var(--ag-composer-card-shadow, 0 2px 10px rgba(0, 0, 0, 0.035), 0 1px 2px rgba(0, 0, 0, 0.02)) !important;
  outline: none !important;
  transition: box-shadow 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms ease !important;
}
body[data-agy-theme] .surface-composer:focus-within > .surface-composer-card,
body[data-agy-theme][data-newux-theme="onyx"] .surface-composer:focus-within > .surface-composer-card,
.surface-composer:focus-within > .surface-composer-card,
.surface-composer-card:focus-within,
[id="antigravity.agentSidePanelInputBox"]:focus-within .surface-composer-card {
  border-color: var(--ag-composer-card-focus-border, rgba(0, 0, 0, 0.10)) !important;
  box-shadow: var(--ag-composer-card-focus-shadow, 0 4px 16px rgba(0, 0, 0, 0.05), 0 1px 3px rgba(0, 0, 0, 0.03)) !important;
}
[id="antigravity.agentSidePanelInputBox"] > div:first-child:not(.surface-composer-card) :is(button, span, svg) {
  color: var(--ag-composer-top-fg, #171717) !important;
}
[id="antigravity.agentSidePanelInputBox"] > div:first-child:not(.surface-composer-card) button:is(:hover, :focus-visible, [data-state="open"], [aria-expanded="true"]) {
  background-color: var(--ag-composer-top-hover-bg, rgba(0, 0, 0, 0.06)) !important;
  color: var(--ag-composer-top-hover-fg, #0D0D0D) !important;
}
#antigravity\\.agentSidePanelInputBox :is([class*="text-secondary-foreground"], button, span):not([data-lexical-editor="true"]):not([data-lexical-editor="true"] *) {
  font-weight: 400 !important;
  letter-spacing: -0.012em !important;
}
#antigravity\\.agentSidePanelInputBox :is([class*="text-secondary-foreground"]:not(#ag-live-metrics-pill *):not(.ag-live-metrics-pill *), button:not([data-testid="send-button"]):not(.agy-send-button):not([data-testid="voice-start-button"]):not([data-testid="input-cancel-button"]), span:not([data-testid="voice-live-pill"]):not([data-testid="voice-live-pill"] *):not(.agy-send-button):not(.agy-send-button *):not([data-testid="input-cancel-button"] *):not(#ag-live-metrics-pill):not(#ag-live-metrics-pill *):not(.ag-live-metrics-pill):not(.ag-live-metrics-pill *), svg:not([data-testid="voice-live-pill"] *):not([data-testid="send-button"] *):not(.agy-send-button *):not([data-testid="input-cancel-button"] *)):not([data-lexical-editor="true"]):not([data-lexical-editor="true"] *) {
  color: var(--ag-composer-ctrl-fg, #171717) !important;
  opacity: 1 !important;
}
#antigravity\\.agentSidePanelInputBox :is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button),
:is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button) {
  background-color: var(--ag-send-btn-bg, #2B7FFF) !important;
  color: #FFFFFF !important;
  border: 1px solid var(--ag-send-btn-border, #2B7FFF) !important;
  box-shadow: var(--ag-send-btn-shadow, 0 2px 6px rgba(43, 127, 255, 0.28)) !important;
}
#antigravity\\.agentSidePanelInputBox :is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button):hover,
:is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button):hover {
  background-color: var(--ag-send-btn-hover-bg, #1D6FEF) !important;
  opacity: 1 !important;
}
#antigravity\\.agentSidePanelInputBox :is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button) * {
  color: #FFFFFF !important;
  fill: #FFFFFF !important;
}
input[placeholder*="Search"],
input[data-ag-orig-placeholder*="Search"],
[data-testid="new-tab-search-input"],
input:not([type="checkbox"]):not([type="radio"]):not([type="range"])[class*="focus:border-primary"],
input:not([type="checkbox"]):not([type="radio"]):not([type="range"])[class*="focus:border-ring"] {
  --nux-focus-ring: transparent !important;
}
input[placeholder*="Search"]:is(:focus, :focus-visible),
input[data-ag-orig-placeholder*="Search"]:is(:focus, :focus-visible),
[data-testid="new-tab-search-input"]:is(:focus, :focus-visible),
input:not([type="checkbox"]):not([type="radio"]):not([type="range"])[class*="focus:border-primary"]:is(:focus, :focus-visible),
input:not([type="checkbox"]):not([type="radio"]):not([type="range"])[class*="focus:border-ring"]:is(:focus, :focus-visible) {
  outline: none !important;
  outline-offset: 0 !important;
  border-color: var(--primary, #2B7FFF) !important;
  box-shadow: none !important;
}
html[data-ag-preset] #antigravity\\.agentSidePanelInputBox [data-testid="voice-live-pill"] :is(.opacity-0, [class*="opacity-0"], [class*="opacity-0"] *),
[data-testid="voice-live-pill"] :is(.opacity-0, [class*="opacity-0"], [class*="opacity-0"] *) {
  opacity: 0 !important; visibility: hidden !important; display: none !important;
}
html[data-ag-preset] #antigravity\\.agentSidePanelInputBox [data-testid="voice-live-pill"] :is(.opacity-100, [class*="opacity-100"]),
[data-testid="voice-live-pill"] :is(.opacity-100, [class*="opacity-100"]) {
  opacity: 1 !important; visibility: visible !important; display: flex !important;
}
.bg-sidebar :is(a, button, [class*="truncate"], [class*="text-sm"], [class*="text-xs"]),
aside :is(a, button) {
  font-weight: 400 !important;
  letter-spacing: -0.012em !important;
  color: var(--ag-sidebar-fg, #171717) !important;
}
[data-testid="conversation-row-sidebar"]:not([data-selected="true"]) span.truncate,
.bg-sidebar [data-testid="conversation-row-sidebar"]:not([data-selected="true"]) [class*="truncate"],
.agy-sidebar-row:not([data-selected="true"]) span.truncate,
aside [data-testid="conversation-row-sidebar"]:not([data-selected="true"]) span {
  font-weight: 400 !important;
  letter-spacing: -0.005em !important;
  color: var(--ag-sidebar-row-fg, #262626) !important;
}
button[data-testid="project-header"],
button[data-project-card="true"],
[data-project-label],
[data-subtext] span[class*="text-muted"],
.bg-sidebar span:has(> svg) + span {
  font-weight: 400 !important;
  color: var(--ag-sidebar-header-fg, #404040) !important;
}
button[data-testid="project-header"] span,
button[data-project-card="true"] span {
  font-weight: 400 !important;
  letter-spacing: -0.01em !important;
  color: var(--ag-sidebar-header-title-fg, #171717) !important;
}
[data-testid="conversation-row-sidebar"][data-selected="true"],
[data-testid="conversation-row-sidebar"][data-selected="true"] span,
.bg-sidebar [data-testid="conversation-row-sidebar"][data-selected="true"] [class*="truncate"],
.bg-sidebar [data-active="true"],
.bg-sidebar [data-active="true"] span,
.bg-sidebar [aria-selected="true"] {
  font-weight: 500 !important;
  color: var(--ag-sidebar-selected-fg, #0D0D0D) !important;
}
.bg-sidebar :is([class*="text-muted"], [class*="text-[11px]"], [class*="uppercase"]) {
  font-weight: 400 !important;
  letter-spacing: -0.005em !important;
  color: var(--ag-sidebar-muted-fg, #676767) !important;
}
button, [role="button"], select { letter-spacing: -0.012em; }
[role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [data-select-popup],
[data-testid="title-menu-bar"], [data-testid="title-menu-bar-item"], [data-testid="title-menu-bar-option"],
.agy-overlay, .agy-overlay-item, [data-radix-menu-content], [data-radix-popper-content-wrapper],
[data-side="top"]:not(.code-line), [data-side="bottom"]:not(.code-line), [data-side="left"]:not(.code-line), [data-side="right"]:not(.code-line) {
  font-family: var(--font-sans) !important;
}
[role="option"]:not([data-disabled]),
[data-testid="title-menu-bar-option"] {
  font-weight: 400 !important; letter-spacing: -0.01em !important; color: var(--ag-menu-item-fg, #171717) !important;
}
[role="menu"] :is([role="menuitem"], .agy-overlay-item, [class*="truncate"], [class*="text-xs"], [class*="text-[13px]"], span),
.agy-overlay .agy-overlay-item {
  font-weight: 400 !important; letter-spacing: -0.01em !important; color: var(--ag-menu-item-fg, #171717) !important;
}
[role="menu"] :is([role="menuitem"], .agy-overlay-item) > span,
[role="menu"] :is([role="menuitem"], .agy-overlay-item) :is(span[class*="flex-1"], span.truncate),
.agy-overlay .agy-overlay-item > span,
.agy-overlay .agy-overlay-item :is(span[class*="flex-1"], span.truncate) {
  font-weight: 400 !important; letter-spacing: -0.01em !important; color: var(--ag-menu-item-fg, #171717) !important;
}
[role="menu"] :is(h2, h3, h4) {
  font-weight: 500 !important; letter-spacing: -0.01em !important; color: var(--ag-menu-header-fg, #171717) !important;
}
[role="menu"] :is([class*="font-medium"], [class*="text-muted-foreground"]),
.agy-overlay :is([class*="font-medium"], [class*="text-muted-foreground"]) {
  font-weight: 400 !important; letter-spacing: -0.01em !important; color: var(--ag-menu-header-fg, #171717) !important;
}
[data-testid="permissions-selector-trigger"],
[data-testid="permissions-selector-trigger"] span:not(.codicon, .google-symbols),
[data-testid^="permissions-preset-option-"],
[data-testid^="permissions-preset-option-"] :is(div, p, span):not(.codicon, .google-symbols) {
  font-weight: 400 !important;
}
[role="dialog"] { font-family: var(--font-sans) !important; }
[role="dialog"] :is(h2, h3) { font-weight: 500 !important; letter-spacing: -0.01em !important; color: var(--ag-dialog-title-fg, #0D0D0D) !important; }
[role="dialog"] :is(.agy-card, [class*="agy-card"], [class*="divide-border"]) span.text-sm {
  font-weight: 400 !important; letter-spacing: -0.01em !important; color: var(--ag-dialog-item-fg, #171717) !important;
}

/* 10-light-codex.css */
html:not([data-ag-theme-mode="dark"]):not(:has(> body.dark)),
html:not([data-ag-theme-mode="dark"]) body:not(.dark) {
  --primary: #2B7FFF !important;
  --primary-foreground: #FFFFFF !important;
  --editor-selection-background: rgba(43, 127, 255, 0.22) !important;
  --background: #FFFFFF !important;
  --content: #FFFFFF !important;
  --foreground: #0D0D0D !important;
  --secondary-foreground: #171717 !important;
  --muted-foreground: #676767 !important;
  --sidebar: #F9F9F9 !important;
  --shell: #F9F9F9 !important;
  --vscode-sideBar-background: #F9F9F9 !important;
  --sidebar-secondary: #EFEFEF !important;
  --sidebar-muted: #F4F4F4 !important;
  --sidebar-border: rgba(0, 0, 0, 0.06) !important;
  --border: rgba(0, 0, 0, 0.08) !important;
  --card: #FFFFFF !important;
  --card-border: rgba(0, 0, 0, 0.08) !important;
  --card-edge: rgba(0, 0, 0, 0.06) !important;
  --sash-line: rgba(0, 0, 0, 0.06) !important;
  --onyx-frame: #EFEFEF !important;
  --onyx-well: #F9F9F9 !important;
  --onyx-raised: #FFFFFF !important;
  --onyx-selected: #EFEFEF !important;
  --onyx-key: #FFFFFF !important;
  --glass: #FFFFFF !important;
  --glass-border: rgba(0, 0, 0, 0.08) !important;
  --glass-highlight: transparent !important;
  --home-glow: transparent !important;
  --ag-composer-tray-bg: #F7F7F8;
  --ag-composer-tray-border: transparent;
  --ag-composer-card-bg: #FFFFFF;
  --ag-composer-card-border: rgba(0, 0, 0, 0.07);
  --ag-composer-card-shadow: 0 2px 10px rgba(0, 0, 0, 0.035), 0 1px 2px rgba(0, 0, 0, 0.02);
  --ag-composer-card-focus-border: rgba(0, 0, 0, 0.10);
  --ag-composer-card-focus-shadow: 0 4px 16px rgba(0, 0, 0, 0.05), 0 1px 3px rgba(0, 0, 0, 0.03);
  --ag-composer-top-fg: #171717;
  --ag-composer-top-hover-bg: rgba(0, 0, 0, 0.06);
  --ag-composer-top-hover-fg: #0D0D0D;
  --ag-composer-ctrl-fg: #171717;
  --ag-send-btn-bg: #2B7FFF;
  --ag-send-btn-hover-bg: #1D6FEF;
  --ag-send-btn-border: #2B7FFF;
  --ag-send-btn-shadow: 0 2px 6px rgba(43, 127, 255, 0.28);
  --ag-sidebar-fg: #171717;
  --ag-sidebar-row-fg: #262626;
  --ag-sidebar-header-fg: #404040;
  --ag-sidebar-header-title-fg: #171717;
  --ag-sidebar-selected-fg: #0D0D0D;
  --ag-sidebar-muted-fg: #676767;
  --ag-menu-item-fg: #171717;
  --ag-menu-header-fg: #171717;
  --ag-dialog-title-fg: #0D0D0D;
  --ag-dialog-item-fg: #171717;
  --code-foreground: #171717 !important;
}
body[data-agy-theme]:not(.dark) .agy-sidebar-row[data-selected="true"],
body[data-agy-theme][data-newux-theme="onyx"]:not(.dark) .agy-sidebar-row[data-selected="true"],
body:not(.dark) [data-testid="conversation-row-sidebar"][data-selected="true"],
body:not(.dark) .agy-sidebar-row[data-selected="true"] {
  background-color: #EFEFEF !important;
  --row-bg: #EFEFEF !important;
  border-radius: 10px !important;
  box-shadow: none !important;
}
html[data-ag-page-type="plugin"]:not([data-ag-theme-mode="dark"]),
html[data-ag-page-type="plugin"]:not([data-ag-theme-mode="dark"]) body {
  --primary-foreground: #FFFFFF !important;
  --secondary: rgba(0, 0, 0, 0.05) !important;
  --muted: rgba(0, 0, 0, 0.04) !important;
  --placeholder: #8C8C8C !important;
  --error: #DC2626 !important;
}
html:not([data-ag-theme-mode="dark"]) body:not(.dark):not(.theme-dark) #antigravity\\.agentSidePanelInputBox button[data-testid="input-cancel-button"] {
  background-color: rgba(0, 0, 0, 0.07) !important;
  color: #171717 !important;
}
html:not([data-ag-theme-mode="dark"]) body:not(.dark):not(.theme-dark) #antigravity\\.agentSidePanelInputBox button[data-testid="input-cancel-button"]:hover {
  background-color: rgba(0, 0, 0, 0.12) !important;
  color: #0D0D0D !important;
}

/* 20-dark-codex.css */
html[data-ag-theme-mode="dark"],
html[data-ag-theme-mode="dark"] body,
html:has(> body.dark),
body.dark,
body.theme-dark,
body[data-agy-theme].dark,
html[data-ag-preset] body.dark,
html[data-ag-preset] body[data-agy-theme].dark {
  --background: #181818 !important;
  --content: #181818 !important;
  --foreground: #FFFFFF !important;
  --primary: #2C67C5 !important;
  --primary-foreground: #FFFFFF !important;
  --editor-selection-background: rgba(44, 103, 197, 0.38) !important;
  --editor-comment-selection-background: rgba(44, 103, 197, 0.24) !important;
  --shell: #232323 !important;
  --sidebar: #232323 !important;
  --vscode-sideBar-background: #232323 !important;
  --sidebar-secondary: #353535 !important;
  --sidebar-muted: rgba(255, 255, 255, 0.06) !important;
  --sidebar-border: rgba(255, 255, 255, 0.08) !important;
  --secondary: rgba(255, 255, 255, 0.08) !important;
  --secondary-foreground: #DEDEDE !important;
  --muted: rgba(255, 255, 255, 0.05) !important;
  --muted-foreground: #959595 !important;
  --placeholder: #787878 !important;
  --card: #232323 !important;
  --card-border: rgba(255, 255, 255, 0.09) !important;
  --card-edge: rgba(255, 255, 255, 0.08) !important;
  --sash-line: rgba(255, 255, 255, 0.09) !important;
  --border: rgba(255, 255, 255, 0.08) !important;
  --glass: #282828 !important;
  --glass-border: rgba(255, 255, 255, 0.09) !important;
  --glass-highlight: rgba(255, 255, 255, 0.06) !important;
  --scrim: rgba(0, 0, 0, 0.65) !important;
  --onyx-frame: #282828 !important;
  --onyx-well: #232323 !important;
  --onyx-raised: #363636 !important;
  --onyx-selected: #353535 !important;
  --onyx-key: #303030 !important;
  --home-glow: transparent !important;
  --error: #E55353 !important;
  --warning: #FBBF24 !important;
  --link: #60A5FA !important;
  --success: #2ec990 !important;
  --ag-composer-tray-bg: #262626;
  --ag-composer-tray-border: transparent;
  --ag-composer-card-bg: #363636;
  --ag-composer-card-border: rgba(255, 255, 255, 0.07);
  --ag-composer-card-shadow: 0 3px 12px rgba(0, 0, 0, 0.24), 0 1px 3px rgba(0, 0, 0, 0.18);
  --ag-composer-card-focus-border: rgba(255, 255, 255, 0.12);
  --ag-composer-card-focus-shadow: 0 5px 18px rgba(0, 0, 0, 0.34), 0 2px 5px rgba(0, 0, 0, 0.22);
  --ag-composer-top-fg: #D4D4D4;
  --ag-composer-top-hover-bg: rgba(255, 255, 255, 0.08);
  --ag-composer-top-hover-fg: #FFFFFF;
  --ag-composer-ctrl-fg: #DEDEDE;
  --ag-send-btn-bg: #2C67C5;
  --ag-send-btn-hover-bg: #3774D6;
  --ag-send-btn-border: rgba(255, 255, 255, 0.12);
  --ag-send-btn-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
  --ag-sidebar-fg: #DEDEDE;
  --ag-sidebar-row-fg: #CFCFCF;
  --ag-sidebar-header-fg: #B8B8B8;
  --ag-sidebar-header-title-fg: #EAEAEA;
  --ag-sidebar-selected-fg: #FFFFFF;
  --ag-sidebar-muted-fg: #8E8E8E;
  --ag-menu-item-fg: #E8E8E8;
  --ag-menu-header-fg: #959595;
  --ag-dialog-title-fg: #FFFFFF;
  --ag-dialog-item-fg: #E8E8E8;
  --code-foreground: #ECECEC !important;
}
body[data-agy-theme].dark .agy-sidebar-row[data-selected="true"],
body[data-agy-theme][data-newux-theme="onyx"].dark .agy-sidebar-row[data-selected="true"],
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is([data-testid="conversation-row-sidebar"][data-selected="true"], .agy-sidebar-row[data-selected="true"]) {
  background-color: #353535 !important;
  --row-bg: #353535 !important;
  border-radius: 10px !important;
  box-shadow: none !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is(#antigravity\\.agentSidePanelInputBox, [id="antigravity.agentSidePanelInputBox"], .surface-composer, .surface-composer.bg-card-border) {
  --nux-composer-frame-radius: 21px;
  --nux-composer-radius: 20px;
  padding: 1px !important;
  background-color: #262626 !important;
  border: 0 !important;
  border-radius: 21px !important;
  box-shadow: none !important;
}
body[data-agy-theme].dark .surface-composer > .surface-composer-card,
body[data-agy-theme][data-newux-theme="onyx"].dark .surface-composer > .surface-composer-card,
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is(
  .surface-composer > .surface-composer-card,
  .surface-composer-card.bg-card,
  [id="antigravity.agentSidePanelInputBox"] .surface-composer-card,
  [id="antigravity.agentSidePanelInputBox"] > div.bg-card
) {
  background-color: #363636 !important;
  border: 1px solid rgba(255, 255, 255, 0.07) !important;
  border-radius: 20px !important;
  box-shadow: var(--ag-composer-card-shadow) !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is(
  .surface-composer:focus-within > .surface-composer-card,
  .surface-composer-card:focus-within,
  [id="antigravity.agentSidePanelInputBox"]:focus-within .surface-composer-card
) {
  border-color: rgba(255, 255, 255, 0.12) !important;
  box-shadow: var(--ag-composer-card-focus-shadow) !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) #antigravity\\.agentSidePanelInputBox button[data-testid="input-cancel-button"] {
  background-color: rgba(255, 255, 255, 0.11) !important;
  color: #EAEAEA !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) #antigravity\\.agentSidePanelInputBox button[data-testid="input-cancel-button"]:hover {
  background-color: rgba(255, 255, 255, 0.18) !important;
  color: #FFFFFF !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) #antigravity\\.agentSidePanelInputBox button:not([data-testid="send-button"]):not([data-testid="voice-start-button"]):not([data-testid="input-cancel-button"]):hover,
:is(html[data-ag-theme-mode="dark"] body, body.dark) #antigravity\\.agentSidePanelInputBox button:not([data-testid="send-button"]):not([data-testid="voice-start-button"]):not([data-testid="input-cancel-button"]):hover :is(span, svg) {
  color: #FFFFFF !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is([data-testid="conversation-row-sidebar"], .agy-sidebar-row):not([data-selected="true"]):hover span.truncate {
  color: #FFFFFF !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) :is(.bg-sidebar a[class*="border"], .bg-sidebar button[class*="border"], a[class*="inline-flex items-center"][class*="border"]) {
  border-color: rgba(255, 255, 255, 0.10) !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark) .bg-border {
  background-color: rgba(255, 255, 255, 0.08) !important;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark, body.theme-dark) :is([data-markdown-root], [data-testid="user-message-content"], .prose, .markdown) {
  color: #ECECEC;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark, body.theme-dark) :is([data-markdown-root], [data-testid="user-message-content"], .select-text, .prose, .markdown) :is(h1, h2, h3, h4, h5, h6, strong, b) {
  color: #FFFFFF;
}
:is(html[data-ag-theme-mode="dark"] body, body.dark, body.theme-dark) :is([data-markdown-root], .select-text, .prose, .markdown) :not(pre) > code {
  background-color: rgba(255, 255, 255, 0.085);
  border: 1px solid rgba(255, 255, 255, 0.10);
  border-radius: 5px;
  padding: 0.12em 0.36em;
  color: #EAEAEA !important;
}
`;

  const SETTINGS_CSS = `
/* 45-settings-ui.css (scoped, zero forbidden colors) */
#ag-settings-nav-wrap,
#ag-settings-pane {
  --ag-s-bg: var(--background, #FFFFFF);
  --ag-s-sidebar: var(--sidebar, #FAFAFA);
  --ag-s-selected: var(--sidebar-secondary, var(--secondary, rgba(0, 0, 0, 0.06)));
  --ag-s-hover: var(--muted, rgba(0, 0, 0, 0.04));
  --ag-s-card: var(--card, var(--background, transparent));
  --ag-s-surface: var(--muted, rgba(0, 0, 0, 0.038));
  --ag-s-border: var(--card-border, var(--border, rgba(0, 0, 0, 0.08)));
  --ag-s-hairline: var(--border, rgba(0, 0, 0, 0.06));
  --ag-s-fg: var(--foreground, #0A0A0C);
  --ag-s-fg-2: var(--secondary-foreground, #3F3F46);
  --ag-s-fg-3: var(--muted-foreground, #71717A);
  --ag-s-primary: var(--primary, #2F75C3);
  --ag-s-focus: var(--primary, #2F75C3);
  --ag-s-switch-off: rgba(128, 128, 128, 0.30);
  --ag-s-ok: var(--success, #2ec990);
  --ag-s-warn: var(--warning, #D97706);
  --ag-s-err: var(--error, #DC2626);
  --ag-s-seg-bg: var(--secondary, rgba(0, 0, 0, 0.06));
  --ag-s-seg-active: var(--card, var(--background, #FFFFFF));
  --ag-s-seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  --ag-s-badge-bg: var(--secondary, rgba(0, 0, 0, 0.06));
  --ag-s-dropdown-shadow: 0 12px 32px -4px rgba(15, 23, 42, 0.14), 0 2px 8px -2px rgba(15, 23, 42, 0.06);
  --ag-s-font: var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", system-ui, sans-serif);
  --ag-s-mono: var(--font-mono, "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
}
:is(html.dark body, body.dark, body.theme-dark, body[data-agy-theme].dark) :is(#ag-settings-nav-wrap, #ag-settings-pane) {
  --ag-s-switch-off: rgba(255, 255, 255, 0.22);
  --ag-s-seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  --ag-s-dropdown-shadow: 0 20px 44px -6px rgba(0, 0, 0, 0.72), 0 4px 12px rgba(0, 0, 0, 0.42);
}
html[data-ag-preset]:not([data-ag-theme-mode="dark"]):not(:has(> body.dark)) :is(#ag-settings-nav-wrap, #ag-settings-pane) {
  --ag-s-bg: var(--background, #FFFFFF);
  --ag-s-sidebar: var(--sidebar, #F9F9F9);
  --ag-s-selected: var(--sidebar-secondary, #EFEFEF);
  --ag-s-hover: rgba(0, 0, 0, 0.045);
  --ag-s-card: var(--card, #FFFFFF);
  --ag-s-surface: #F6F7F9;
  --ag-s-border: rgba(0, 0, 0, 0.08);
  --ag-s-hairline: rgba(0, 0, 0, 0.06);
  --ag-s-fg: #0D0D0D;
  --ag-s-fg-2: #525252;
  --ag-s-fg-3: #858585;
  --ag-s-primary: #2B7FFF;
  --ag-s-focus: #2B7FFF;
  --ag-s-switch-off: #D1D5DB;
  --ag-s-ok: #2ec990;
  --ag-s-warn: #D97706;
  --ag-s-err: #DC2626;
  --ag-s-seg-bg: #F3F4F6;
  --ag-s-seg-active: #FFFFFF;
  --ag-s-seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  --ag-s-badge-bg: #F3F4F6;
}
:is(html[data-ag-preset][data-ag-theme-mode="dark"] body, html[data-ag-preset].dark body, html[data-ag-preset] body.dark, html[data-ag-preset] body.theme-dark, html[data-ag-preset] body[data-agy-theme].dark) :is(#ag-settings-nav-wrap, #ag-settings-pane) {
  --ag-s-bg: var(--background, #181818);
  --ag-s-sidebar: var(--sidebar, #232323);
  --ag-s-selected: var(--sidebar-secondary, #353535);
  --ag-s-hover: rgba(255, 255, 255, 0.06);
  --ag-s-card: var(--card, #212121);
  --ag-s-surface: #2B2B2B;
  --ag-s-border: rgba(255, 255, 255, 0.09);
  --ag-s-hairline: rgba(255, 255, 255, 0.07);
  --ag-s-fg: #F5F5F5;
  --ag-s-fg-2: #B8B8B8;
  --ag-s-fg-3: #8E8E8E;
  --ag-s-primary: #2C67C5;
  --ag-s-focus: #60A5FA;
  --ag-s-switch-off: #444444;
  --ag-s-ok: #2ec990;
  --ag-s-warn: #FBBF24;
  --ag-s-err: #F87171;
  --ag-s-seg-bg: #2A2A2A;
  --ag-s-seg-active: #3A3A3A;
  --ag-s-seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  --ag-s-badge-bg: #303030;
  --ag-s-dropdown-shadow: 0 20px 44px -6px rgba(0, 0, 0, 0.72), 0 4px 12px rgba(0, 0, 0, 0.42);
}
#ag-settings-nav-divider {
  margin: 8px 16px 6px 16px;
  border-top: 1px solid var(--sidebar-border, var(--border, rgba(0, 0, 0, 0.06)));
}
#ag-settings-nav-wrap { margin: 0 8px; }
#ag-settings-nav-btn {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; padding: 4px 8px; border: none; border-radius: 8px;
  background: transparent; color: var(--ag-s-fg) !important;
  font-family: var(--ag-s-font) !important; font-size: 14px !important; line-height: 20px !important; font-weight: 400;
  text-align: left; cursor: pointer; outline: none; user-select: none;
  transition: background-color 120ms ease, color 120ms ease;
}
#ag-settings-nav-btn:hover { background-color: var(--ag-s-hover) !important; color: var(--ag-s-fg) !important; }
#ag-settings-nav-btn:focus-visible { outline: 2px solid var(--ag-s-focus); outline-offset: -2px; }
#ag-settings-nav-btn .ag-s-nav-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-ag-codex-settings-open="1"] #ag-settings-nav-btn {
  background-color: var(--ag-s-selected) !important; color: var(--ag-s-fg) !important; font-weight: 500 !important;
}
[data-ag-codex-settings-open="1"] [data-testid="settings-sidebar"] button:not(#ag-settings-nav-btn):not(:hover) {
  background-color: transparent !important; font-weight: 400 !important;
}
[data-ag-codex-settings-open="1"] [data-ag-settings-right-pane="1"] > :not(#ag-settings-pane):not(button):not([data-testid*="close"]) {
  display: none !important;
}
#ag-settings-pane {
  display: none; box-sizing: border-box; width: 100%; height: 100%; overflow-y: auto;
  padding: 36px 24px 48px 24px; background-color: transparent; color: var(--ag-s-fg);
  font-family: var(--ag-s-font) !important; -webkit-font-smoothing: antialiased;
}
[data-ag-codex-settings-open="1"] #ag-settings-pane { display: block; }
#ag-settings-pane * { box-sizing: border-box; }
#ag-settings-pane .ag-s-header { width: 100%; max-width: 624px; margin: 0 auto 24px auto; padding-right: 0; }
@media (max-width: 900px) { #ag-settings-pane .ag-s-header { padding-right: 32px; } }
#ag-settings-pane .ag-s-title-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
#ag-settings-pane .ag-s-title-left { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
#ag-settings-pane .ag-s-title { margin: 0 !important; font-size: 18px !important; line-height: 26px !important; font-weight: 600 !important; letter-spacing: -0.015em !important; color: var(--ag-s-fg) !important; }
#ag-settings-pane .ag-s-hdr-link {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
  background-color: var(--ag-s-surface) !important; border: 1px solid var(--ag-s-border) !important;
  color: var(--ag-s-fg) !important; font-family: var(--ag-s-font) !important; font-size: 12px !important;
  line-height: 16px !important; font-weight: 500; cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
#ag-settings-pane .ag-s-hdr-link:hover { background-color: var(--ag-s-selected) !important; }
#ag-settings-pane .ag-s-hdr-link:focus-visible { outline: 2px solid var(--ag-s-focus); outline-offset: 2px; }
#ag-settings-pane .ag-s-hot-badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px;
  background-color: var(--ag-s-surface); border: 1px solid rgba(46, 201, 144, 0.35);
  color: var(--ag-s-ok) !important; font-family: var(--ag-s-mono) !important; font-variant-numeric: tabular-nums;
  font-size: 11px !important; line-height: 16px !important; transition: opacity 160ms ease;
}
#ag-settings-pane .ag-s-hot-badge[hidden] { display: none !important; }
#ag-settings-pane .ag-s-sections { display: flex; flex-direction: column; gap: 22px; width: 100%; max-width: 624px; margin: 0 auto; }
#ag-settings-pane .ag-s-card { border-radius: 12px; background-color: var(--ag-s-card); border: 1px solid var(--ag-s-border); overflow: visible; }
#ag-settings-pane .ag-s-row { padding: 12px 16px; }
#ag-settings-pane .ag-s-row-main { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
#ag-settings-pane .ag-s-row-info { min-width: 0; flex: 1 1 auto; }
#ag-settings-pane .ag-s-row-label { display: block; font-size: 13px !important; line-height: 19px !important; font-weight: 500 !important; color: var(--ag-s-fg) !important; cursor: pointer; }
#ag-settings-pane .ag-s-row-desc { margin-top: 2px; font-size: 12px !important; line-height: 17px !important; color: var(--ag-s-fg-3) !important; }
#ag-settings-pane input.ag-s-switch {
  -webkit-appearance: none; appearance: none; position: relative; display: inline-flex; align-items: center;
  width: 36px; height: 20px; margin: 0; padding: 0; border: none; border-radius: 999px;
  background-color: var(--ag-s-switch-off) !important; cursor: pointer; flex-shrink: 0;
  transition: background-color 160ms ease;
}
#ag-settings-pane input.ag-s-switch::before {
  content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 999px;
  background-color: #FFFFFF; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22); transform: translateX(0);
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
#ag-settings-pane input.ag-s-switch:checked { background-color: var(--ag-s-primary) !important; }
#ag-settings-pane input.ag-s-switch:checked::before { transform: translateX(16px); }
#ag-settings-pane input.ag-s-switch:focus-visible { outline: 2px solid var(--ag-s-focus); outline-offset: 3px; }
`;

  /* ============================================================================
   * 4. Config State, Persistence & Two-Way Sync
   * ============================================================================ */

  function readLocalCodexUi() {
    try {
      const raw = win.localStorage?.getItem?.(STORAGE_KEY_CODEX_UI);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return null;
  }

  function readHostCodexUi() {
    try {
      const cu = win.__AGContextMeterSettings?.uiPreferences?.codexUi;
      if (cu && typeof cu === 'object') return cu;
    } catch {}
    return null;
  }

  function readShowTopbarQuota() {
    try {
      const hostFlag = win.__AGContextMeterSettings?.uiPreferences?.featureFlags?.showTopbarQuota;
      if (typeof hostFlag === 'boolean') return hostFlag;
    } catch {}
    try {
      const raw = win.localStorage?.getItem?.(STORAGE_KEY_FEATURE_FLAGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.showTopbarQuota === 'boolean') return parsed.showTopbarQuota;
      }
    } catch {}
    return true;
  }

  let currentConfig = normalizeCodexConfig(
    Object.assign({}, DEFAULT_CODEX_UI, readLocalCodexUi() || {}, readHostCodexUi() || {})
  );
  let currentShowTopbarQuota = readShowTopbarQuota();

  function getConfig() {
    return Object.assign({}, currentConfig, {
      fonts: Object.assign({}, currentConfig.fonts)
    });
  }

  async function callHostBridge(route, payload, ipcMethod) {
    const fetchFn = typeof fetch === 'function' ? fetch : (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
    try {
      const live = win.__AGContextMeterLive;
      if (live && live.port && live.token && fetchFn) {
        const resp = await fetchFn(`http://127.0.0.1:${live.port}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-AG-Context-Token': live.token
          },
          body: JSON.stringify(payload || {})
        });
        if (resp && resp.ok) {
          const json = await resp.json().catch(() => null);
          if (json !== null) return json;
        }
      }
    } catch {}
    try {
      if (win.contextMeterAPI && typeof win.contextMeterAPI[ipcMethod] === 'function') {
        return await win.contextMeterAPI[ipcMethod](payload);
      }
    } catch {}
    return null;
  }

  function writeHostSettingsCache(partialUiPrefs) {
    try {
      const cur = win.__AGContextMeterSettings && typeof win.__AGContextMeterSettings === 'object' ? win.__AGContextMeterSettings : {};
      const nextUi = Object.assign({}, cur.uiPreferences || {}, partialUiPrefs || {});
      win.__AGContextMeterSettings = Object.assign({}, cur, {
        ok: cur.ok !== undefined ? cur.ok : true,
        uiPreferences: nextUi
      });
    } catch {}
  }

  async function hydrateConfigFromHost() {
    if (disposed) return;
    try {
      const res = await callHostBridge('/get-settings', {}, 'getSettings');
      if (disposed || !res || !res.ok) return;
      if (res.uiPreferences && typeof res.uiPreferences === 'object') {
        writeHostSettingsCache(res.uiPreferences);
        if (res.uiPreferences.codexUi && typeof res.uiPreferences.codexUi === 'object') {
          updateConfig(res.uiPreferences.codexUi, { persist: false, broadcast: false });
        }
        if (res.uiPreferences.featureFlags && typeof res.uiPreferences.featureFlags.showTopbarQuota === 'boolean') {
          currentShowTopbarQuota = res.uiPreferences.featureFlags.showTopbarQuota;
        }
        const hostLoc = normalizeLocaleCode(res.uiPreferences.locale || res.uiPreferences.panelLanguage);
        if (hostLoc && hostLoc !== activeLocale) {
          activeLocale = hostLoc;
        }
        renderPane();
        renderQuota();
      }
    } catch {}
  }

  function updateConfig(patch, opts = {}) {
    if (disposed) return getConfig();
    const { persist = true, broadcast = true } = opts || {};
    const src = patch && typeof patch === 'object' ? patch : {};
    const mergedFonts = src.fonts && typeof src.fonts === 'object'
      ? Object.assign({}, currentConfig.fonts, src.fonts)
      : Object.assign({}, currentConfig.fonts);
    const next = normalizeCodexConfig(Object.assign({}, currentConfig, src, { fonts: mergedFonts }));
    const prev = currentConfig;
    currentConfig = next;

    try {
      win.localStorage?.setItem?.(STORAGE_KEY_CODEX_UI, JSON.stringify(next));
    } catch {}
    writeHostSettingsCache({ codexUi: next });

    if (next.codexTheme !== prev.codexTheme) {
      syncCodexThemeModule();
    }
    if (JSON.stringify(next.fonts) !== JSON.stringify(prev.fonts)) {
      applyUserFonts(next.fonts);
    }
    if (!next.quotaSidebar) {
      cleanupQuotaDom();
    } else {
      if (!prev.quotaSidebar) {
        ensureQuotaStyleTag();
        void fetchQuota(false);
      }
      renderQuota();
    }
    if (next.activityViewToggle !== prev.activityViewToggle || next.activityPreviewExpanded !== prev.activityPreviewExpanded) {
      activityState.showPreviews = Boolean(next.activityPreviewExpanded);
      syncActivityToggleMount();
      if (activityState.open) renderActivityView();
    }
    renderPane();

    if (persist) {
      void callHostBridge('/save-settings', { uiPreferences: { codexUi: next } }, 'saveSettings');
    }
    if (broadcast && typeof win.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try {
        win.dispatchEvent(new CustomEvent('ag-codex-config-changed', { detail: { codexUi: getConfig() } }));
      } catch {}
    }
    return getConfig();
  }

  function onSuitePrefsChanged(ev) {
    if (disposed) return;
    const detail = ev && ev.detail && typeof ev.detail === 'object' ? ev.detail : {};
    let needsRender = false;
    const nextLoc = normalizeLocaleCode(detail.locale || detail.hansCode || detail.capsuleLang) || resolveActiveLocale();
    if (nextLoc && nextLoc !== activeLocale) {
      activeLocale = nextLoc;
      needsRender = true;
    }
    if (detail.featureFlags && typeof detail.featureFlags.showTopbarQuota === 'boolean') {
      if (currentShowTopbarQuota !== detail.featureFlags.showTopbarQuota) {
        currentShowTopbarQuota = detail.featureFlags.showTopbarQuota;
        needsRender = true;
      }
    }
    if (detail.codexUi && typeof detail.codexUi === 'object') {
      updateConfig(detail.codexUi, { persist: false, broadcast: false });
      needsRender = false;
    }
    if (needsRender) {
      renderQuota();
      renderPane();
      syncActivityToggleMount();
      if (activityState.open) renderActivityView();
    }
  }

  /* ============================================================================
   * 5. Style Tag Helper & OS Attribute Helper
   * ============================================================================ */

  function ensureStyleTag(id, cssText) {
    if (!doc) return null;
    const head = doc.head || doc.getElementsByTagName('head')[0] || doc.documentElement;
    if (!head) return null;
    let el = doc.getElementById(id);
    if (!el) {
      el = doc.createElement('style');
      el.id = id;
      head.appendChild(el);
    }
    if (el.textContent !== cssText) {
      el.textContent = cssText;
    }
    return el;
  }

  function removeElementById(id) {
    if (!doc) return;
    try {
      const el = doc.getElementById(id);
      if (el) el.remove();
    } catch {}
  }

  function detectOsName() {
    try {
      const nav = win.navigator || {};
      const plat = String(nav.platform || '');
      const ua = String(nav.userAgent || '');
      if (/Win/i.test(plat) || /Windows/i.test(ua)) return 'win32';
      if (/Mac/i.test(plat) || /Macintosh|Mac OS/i.test(ua)) return 'darwin';
      return 'linux';
    } catch {
      return 'darwin';
    }
  }

  const detectedOs = detectOsName();

  function ensureOsAttr() {
    if (!doc || !doc.documentElement) return;
    doc.documentElement.setAttribute('data-ag-os', detectedOs);
    if (IS_SWARM_PLUGIN_FRAME) {
      doc.documentElement.setAttribute('data-ag-page-type', 'plugin');
    }
  }

  function applyUserFonts(fontsCfg) {
    if (disposed || !doc) return;
    const css = buildUserFontsCss(fontsCfg);
    if (!css) {
      removeElementById('ag-user-fonts');
      return;
    }
    ensureOsAttr();
    ensureStyleTag('ag-user-fonts', css);
  }

  /* ============================================================================
   * 6. Codex Light & Dark Theme Module (Part 20)
   * ============================================================================ */

  const PRESETS = {
    CODEX_PURE_WHITE: 'codex-pure-white',
    CODEX_DARK: 'codex-dark'
  };
  const ALL_CUSTOM_PRESET_NAMES = new Set([PRESETS.CODEX_PURE_WHITE, PRESETS.CODEX_DARK, 'onyx-dark']);

  let themeObserver = null;
  let origGetItemFn = null;
  let origSetItemFn = null;
  let wrappedGetItemFn = null;
  let wrappedSetItemFn = null;
  let themeSyncTimer = null;

  function installLocalStoragePresetHook() {
    if (wrappedGetItemFn || !win.localStorage) return;
    try {
      const ls = win.localStorage;
      const origGet = ls.getItem;
      const origSet = ls.setItem;
      if (typeof origGet !== 'function' || typeof origSet !== 'function') return;
      origGetItemFn = origGet;
      origSetItemFn = origSet;

      wrappedGetItemFn = function (key) {
        const val = origGet.call(ls, key);
        if (key === 'theme-preset-light' && ALL_CUSTOM_PRESET_NAMES.has(val)) return 'Default Light';
        if (key === 'theme-preset-dark' && ALL_CUSTOM_PRESET_NAMES.has(val)) return 'Default Dark';
        return val;
      };
      wrappedSetItemFn = function (key, val) {
        let nextVal = val;
        if (key === 'theme-preset-light' && ALL_CUSTOM_PRESET_NAMES.has(val)) nextVal = 'Default Light';
        if (key === 'theme-preset-dark' && ALL_CUSTOM_PRESET_NAMES.has(val)) nextVal = 'Default Dark';
        origSet.call(ls, key, nextVal);
        if (
          key === 'theme-preset-light' ||
          key === 'theme-preset-dark' ||
          key === 'theme-mode' ||
          key === 'theme-color-flavor'
        ) {
          if (themeSyncTimer) clearTimeout(themeSyncTimer);
          themeSyncTimer = setTimeout(() => {
            themeSyncTimer = null;
            if (!disposed && currentConfig.codexTheme) syncThemePreset();
          }, 50);
        }
      };
      ls.getItem = wrappedGetItemFn;
      ls.setItem = wrappedSetItemFn;
    } catch {}
  }

  function restoreLocalStoragePresetHook() {
    if (themeSyncTimer) {
      clearTimeout(themeSyncTimer);
      themeSyncTimer = null;
    }
    try {
      const ls = win.localStorage;
      if (!ls) return;
      if (wrappedGetItemFn && ls.getItem === wrappedGetItemFn) {
        if (origGetItemFn && origGetItemFn !== Storage.prototype.getItem) {
          ls.getItem = origGetItemFn;
        } else {
          delete ls.getItem;
          if (ls.getItem === wrappedGetItemFn && origGetItemFn) {
            ls.getItem = origGetItemFn;
          }
        }
      }
      if (wrappedSetItemFn && ls.setItem === wrappedSetItemFn) {
        if (origSetItemFn && origSetItemFn !== Storage.prototype.setItem) {
          ls.setItem = origSetItemFn;
        } else {
          delete ls.setItem;
          if (ls.setItem === wrappedSetItemFn && origSetItemFn) {
            ls.setItem = origSetItemFn;
          }
        }
      }
    } catch {}
    origGetItemFn = null;
    origSetItemFn = null;
    wrappedGetItemFn = null;
    wrappedSetItemFn = null;
  }

  function syncThemePreset() {
    if (disposed || !doc || !doc.documentElement) return;
    if (!currentConfig.codexTheme) {
      doc.documentElement.removeAttribute('data-ag-preset');
      doc.documentElement.removeAttribute('data-ag-theme-mode');
      return;
    }
    try {
      const ls = win.localStorage;
      const rawGet = origGetItemFn ? (k) => origGetItemFn.call(ls, k) : (k) => Storage.prototype.getItem.call(ls, k);
      const rawSet = origSetItemFn ? (k, v) => origSetItemFn.call(ls, k, v) : (k, v) => Storage.prototype.setItem.call(ls, k, v);

      try {
        const storedLight = rawGet('theme-preset-light');
        if (ALL_CUSTOM_PRESET_NAMES.has(storedLight)) rawSet('theme-preset-light', 'Default Light');
        const storedDark = rawGet('theme-preset-dark');
        if (ALL_CUSTOM_PRESET_NAMES.has(storedDark)) rawSet('theme-preset-dark', 'Default Dark');
      } catch {}

      const bodyEl = doc.body;
      const bodyExplicitDark = Boolean(
        bodyEl &&
          (bodyEl.classList.contains('dark') ||
            bodyEl.classList.contains('theme-dark') ||
            bodyEl.classList.contains('dark-theme'))
      );
      const bodyExplicitLight = Boolean(
        bodyEl &&
          (bodyEl.classList.contains('theme-light') ||
            bodyEl.classList.contains('light-theme') ||
            bodyEl.classList.contains('light'))
      );
      let storedThemeMode = null;
      try {
        storedThemeMode = rawGet('theme-mode');
      } catch {}

      let isDark;
      if (IS_SWARM_PLUGIN_FRAME) {
        const docTheme = doc.documentElement.getAttribute('data-theme');
        isDark =
          docTheme === 'dark' ||
          bodyExplicitDark ||
          Boolean(win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches);
      } else {
        isDark = bodyExplicitDark
          ? true
          : bodyExplicitLight || storedThemeMode === 'light'
          ? false
          : storedThemeMode === 'dark'
          ? true
          : doc.documentElement.style.colorScheme === 'dark';
      }

      const targetMode = isDark ? 'dark' : 'light';
      const targetPreset = isDark ? PRESETS.CODEX_DARK : PRESETS.CODEX_PURE_WHITE;
      const prevPreset = doc.documentElement.getAttribute('data-ag-preset');
      const prevMode = doc.documentElement.getAttribute('data-ag-theme-mode');

      if (prevPreset !== targetPreset) {
        doc.documentElement.setAttribute('data-ag-preset', targetPreset);
      }
      if (prevMode !== targetMode || prevPreset !== targetPreset) {
        doc.documentElement.setAttribute('data-ag-theme-mode', targetMode);
        if (IS_SWARM_PLUGIN_FRAME) {
          doc.documentElement.style.colorScheme = targetMode;
        }
        try {
          const cs = win.getComputedStyle ? win.getComputedStyle(doc.body || doc.documentElement) : null;
          const sidebarBg = (cs && cs.getPropertyValue('--sidebar').trim()) || (isDark ? '#232323' : '#F9F9F9');
          const fgColor = (cs && cs.getPropertyValue('--foreground').trim()) || (isDark ? '#FFFFFF' : '#0D0D0D');
          win.electronNative?.setTitleBarOverlay?.({
            color: sidebarBg,
            symbolColor: fgColor
          });
        } catch {}
      }
    } catch {}
  }

  function disconnectThemeObserver() {
    if (themeObserver) {
      try { themeObserver.disconnect(); } catch {}
      themeObserver = null;
    }
  }

  function syncCodexThemeModule() {
    if (!doc) return;
    if (!currentConfig.codexTheme) {
      removeElementById('ag-codex-theme-style');
      if (doc.documentElement) {
        doc.documentElement.removeAttribute('data-ag-preset');
        doc.documentElement.removeAttribute('data-ag-theme-mode');
      }
      disconnectThemeObserver();
      restoreLocalStoragePresetHook();
      return;
    }
    ensureOsAttr();
    ensureStyleTag('ag-codex-theme-style', CODEX_THEME_CSS);
    installLocalStoragePresetHook();
    if (!themeObserver && typeof MutationObserver !== 'undefined') {
      try {
        themeObserver = new MutationObserver(() => {
          if (!disposed && currentConfig.codexTheme) syncThemePreset();
        });
        if (doc.body) themeObserver.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-agy-theme'] });
        if (doc.documentElement) themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
      } catch {}
    }
    syncThemePreset();
  }

  /* ============================================================================
   * 7. Guards: Deadlock Healer & Zoom Shortcuts (Part 10)
   * ============================================================================ */

  function onGuardSettingsClick(e) {
    if (disposed || !currentConfig.deadlockHealer || !doc) return;
    const btn = e.target && e.target.closest && e.target.closest('[data-testid="settings-button"]');
    if (!btn) return;
    const hasDialog = Boolean(doc.querySelector('[role="dialog"]'));
    const urlHasSettings = String(win.location?.search || '').includes('settingsOpen=true');
    if (!hasDialog && urlHasSettings) {
      try {
        const url = new URL(win.location.href);
        url.searchParams.delete('settingsOpen');
        url.searchParams.delete('settingsScreen');
        win.history.replaceState(win.history.state, '', url.toString());
      } catch {}
    }
  }

  function onGuardZoomKeydown(e) {
    if (disposed || !currentConfig.zoomShortcuts) return;
    if (e.isComposing) return;
    const isMac = detectedOs === 'darwin';
    const modKey = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!modKey || e.altKey) return;
    const native = win.electronNative;
    if (!native) return;

    if (!e.shiftKey && (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract')) {
      if (typeof native.zoomOut === 'function') {
        e.preventDefault();
        e.stopPropagation();
        native.zoomOut();
      }
    } else if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      if (typeof native.zoomIn === 'function') {
        e.preventDefault();
        e.stopPropagation();
        native.zoomIn();
      }
    } else if (!e.shiftKey && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
      const resetFn = typeof native.resetZoom === 'function' ? native.resetZoom : native.zoomReset;
      if (typeof resetFn === 'function') {
        e.preventDefault();
        e.stopPropagation();
        resetFn.call(native);
      }
    }
  }

  /* ============================================================================
   * 8. Sidebar Ink Quota Module (Part 55 + Dual Source + Pool Filter)
   * ============================================================================ */

  const FETCH_INTERVAL_MS = 60000;
  const TICK_INTERVAL_MS = 30000;
  const FORCE_COOLDOWN_MS = 30000;
  const FORCE_POLL_INTERVAL_MS = 180000;
  const WAKE_CACHE_COOLDOWN_MS = 10000;
  const CLICK_FORCE_COOLDOWN_MS = 5000;

  let cachedService = null;
  let tappedService = null;
  let tappedOriginal = null;
  let tappedWrapper = null;
  let tappedHadOwnProp = false;
  let internalFetchDepth = 0;
  let fetchInFlight = false;
  let pendingForceRefresh = false;
  let hasDoneInitialForceRefresh = false;
  let lastFetchAt = 0;
  let lastForceFetchAt = 0;
  let lastGroups = null;
  let lastModelLabel = '';
  let fetchTimer = null;
  let tickTimer = null;
  let obsTimer = null;
  let clickCheckTimer = null;
  let quotaObserver = null;

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensureQuotaStyleTag() {
    ensureStyleTag('ag-codex-quota-style', QUOTA_CSS);
  }

  function cleanupQuotaDom() {
    if (!doc) return;
    try {
      const el = doc.getElementById('ag-quota');
      if (el) el.remove();
    } catch {}
  }

  function untapCloudCodeService() {
    if (tappedService && tappedOriginal && tappedWrapper) {
      try {
        if (tappedService.retrieveUserQuotaSummary === tappedWrapper) {
          if (tappedHadOwnProp) {
            tappedService.retrieveUserQuotaSummary = tappedOriginal;
          } else {
            delete tappedService.retrieveUserQuotaSummary;
          }
        }
      } catch {}
    }
    tappedService = null;
    tappedOriginal = null;
    tappedWrapper = null;
    tappedHadOwnProp = false;
  }

  function tapCloudCodeService(svc) {
    if (!svc || typeof svc.retrieveUserQuotaSummary !== 'function') return;
    if (svc === tappedService && svc.retrieveUserQuotaSummary === tappedWrapper) return;
    untapCloudCodeService();
    const hadOwnProp = Object.prototype.hasOwnProperty.call(svc, 'retrieveUserQuotaSummary');
    const desc = hadOwnProp ? Object.getOwnPropertyDescriptor(svc, 'retrieveUserQuotaSummary') : null;
    if (desc && (!desc.writable || !desc.configurable)) return;
    if (!hadOwnProp && !Object.isExtensible(svc)) return;
    const orig = svc.retrieveUserQuotaSummary;
    const wrapper = function agCodexQuotaTappedRetrieve(forceRefresh) {
      const p = orig.apply(this, arguments);
      if (!disposed && internalFetchDepth === 0 && p && typeof p.then === 'function') {
        p.then(
          (res) => {
            if (disposed) return;
            const now = Date.now();
            if (forceRefresh === true) {
              lastForceFetchAt = now;
              hasDoneInitialForceRefresh = true;
            }
            applyQuotaResponse(res, now);
          },
          () => {}
        );
      }
      return p;
    };
    try {
      svc.retrieveUserQuotaSummary = wrapper;
      tappedService = svc;
      tappedOriginal = orig;
      tappedWrapper = wrapper;
      tappedHadOwnProp = hadOwnProp;
    } catch {}
  }

  function findCloudCodeService() {
    if (cachedService && typeof cachedService.retrieveUserQuotaSummary === 'function') {
      tapCloudCodeService(cachedService);
      return cachedService;
    }
    if (!doc) return null;
    try {
      const els = doc.querySelectorAll('body *');
      const limit = Math.min(els.length, 300);
      for (let n = 0; n < limit; n++) {
        const el = els[n];
        if (!el) continue;
        const fk = Object.keys(el).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
        );
        if (!fk) continue;
        let f = el[fk];
        for (let i = 0; f && i < 120; i++, f = f.return) {
          const v = f.memoizedProps && f.memoizedProps.value;
          const c = v && v.core;
          const svc = c && c.cloudCodeService;
          if (svc && typeof svc.retrieveUserQuotaSummary === 'function') {
            cachedService = svc;
            tapCloudCodeService(svc);
            return svc;
          }
        }
      }
    } catch {}
    return null;
  }

  function resolveLanguageServerCsrfToken() {
    try {
      const direct = String(win.__APP_CONFIG__?.csrfToken || '').trim();
      if (direct) return direct;
    } catch {}
    try {
      const winToken = String(win.agy_session_csrf_token || '').trim();
      if (winToken) return winToken;
    } catch {}
    try {
      const ls = String(win.localStorage?.getItem?.('agy_session_csrf_token') || '').trim();
      if (ls) return ls;
    } catch {}
    try {
      const scripts = doc?.querySelectorAll?.('script') || [];
      for (let i = 0; i < scripts.length; i++) {
        const txt = String(scripts[i]?.textContent || '');
        if (!txt.includes('__APP_CONFIG__')) continue;
        const m = txt.match(/__APP_CONFIG__\s*=\s*(\{[\s\S]*?\});/);
        if (m) {
          const parsed = JSON.parse(m[1]);
          if (parsed?.csrfToken) return String(parsed.csrfToken).trim();
        }
      }
    } catch {}
    try {
      const entries = win.performance?.getEntriesByType?.('resource') || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const name = String(entries[i]?.name || '');
        if (!name) continue;
        const m = name.match(/[?&](?:csrf|csrf_token|token)=([^&#]+)/i);
        if (m && m[1]) return decodeURIComponent(m[1]).trim();
      }
    } catch {}
    return '';
  }

  function getSelectedModelLabel(scopeEl) {
    if (!doc) return '';
    try {
      const el =
        (scopeEl && scopeEl.querySelector ? scopeEl.querySelector('[data-testid="model-selector-trigger"]') : null) ||
        doc.querySelector('[data-testid="model-selector-trigger"]');
      if (!el) return '';
      const fk = Object.keys(el).find(
        (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
      );
      if (fk && el[fk]) {
        let f = el[fk];
        for (let i = 0; i < 6 && f; i++, f = f.return) {
          const al = f.memoizedProps && f.memoizedProps['aria-label'];
          if (typeof al === 'string' && /^(?:Select model|Model(?:\s+selector)?)(?:,\s*current)?:/i.test(al)) {
            const cleaned = cleanModelLabel(al);
            if (cleaned) return cleaned;
          }
        }
      }
      const origAl = el.getAttribute('data-ag-orig-aria-label');
      if (origAl) {
        const cleaned = cleanModelLabel(origAl);
        if (cleaned) return cleaned;
      }
      const curAl = el.getAttribute('aria-label');
      if (curAl) {
        const cleaned = cleanModelLabel(curAl);
        if (cleaned) return cleaned;
      }
      return cleanModelLabel(el.innerText || '');
    } catch {
      return '';
    }
  }

  function isHorizontalFlexRow(el) {
    if (!el) return false;
    try {
      if (win && typeof win.getComputedStyle === 'function') {
        const cs = win.getComputedStyle(el);
        if (cs && cs.display) {
          if (cs.display === 'flex' || cs.display === 'inline-flex') {
            return cs.flexDirection !== 'column' && cs.flexDirection !== 'column-reverse';
          }
          return false;
        }
      }
    } catch {}
    const cls = typeof el.className === 'string' ? el.className : '';
    if (!cls) return false;
    const tokens = cls.trim().split(/\s+/);
    return (
      (tokens.includes('flex') || tokens.includes('inline-flex')) &&
      !tokens.includes('flex-col') &&
      !tokens.includes('flex-col-reverse')
    );
  }

  function resolveQuotaMountTarget(settingsBtn) {
    const directParent = settingsBtn && settingsBtn.parentElement;
    if (!settingsBtn || !directParent) return null;
    let anchor = settingsBtn;
    let parent = directParent;
    for (
      let depth = 0;
      depth < 3 &&
      parent &&
      parent.parentElement &&
      parent.parentElement !== doc?.body &&
      parent.parentElement !== doc?.documentElement &&
      isHorizontalFlexRow(parent);
      depth++
    ) {
      anchor = parent;
      parent = parent.parentElement;
    }
    if (parent !== directParent && !isHorizontalFlexRow(parent)) {
      return { parent, anchor };
    }
    return { parent: directParent, anchor: settingsBtn };
  }

  function onQuotaClick() {
    if (disposed) return;
    void fetchQuota(true, { manual: true });
    try {
      if (win && typeof win.__ag_open_usage_analytics === 'function') {
        win.__ag_open_usage_analytics('analytics');
      } else if (win && typeof win.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        win.dispatchEvent(new CustomEvent('ag-suite-open-settings-tab', { detail: { tab: 'analytics' } }));
      }
    } catch {}
  }

  function ensureQuotaMount() {
    if (!doc || !currentConfig.quotaSidebar) return null;
    const settingsBtn = doc.querySelector('[data-testid="settings-button"]');
    const target = resolveQuotaMountTarget(settingsBtn);
    if (!target) return null;
    const { parent, anchor } = target;

    ensureQuotaStyleTag();

    let el = doc.getElementById('ag-quota');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'ag-quota';
      el.className = 'ag-quota';
      el.setAttribute('data-ag-enhancer', 'codex');
      el.setAttribute('data-style', currentConfig.quotaStyle);
    } else if (el.getAttribute('data-ag-enhancer') !== 'codex') {
      el.setAttribute('data-ag-enhancer', 'codex');
    }
    if (!el.__agQuotaClickBound && typeof el.addEventListener === 'function') {
      el.__agQuotaClickBound = true;
      el.addEventListener('click', onQuotaClick);
    }
    if (el.parentElement !== parent || el.nextElementSibling !== anchor) {
      try {
        parent.insertBefore(el, anchor);
      } catch {
        return null;
      }
    }
    return el;
  }

  function wl(label) {
    return '<span class="ag-quota-wl">' + escHtml(label) + '</span>';
  }

  function buildFiveSegBarHtml(pct, level) {
    const segs = computeQuotaSegments(pct);
    let segsHtml = '';
    for (let i = 0; i < segs.length; i++) {
      segsHtml +=
        '<span class="ag-quota-seg"><span class="ag-quota-seg-fill" style="width:' + segs[i] + '%"></span></span>';
    }
    return '<div class="ag-quota-bar" data-level="' + level + '">' + segsHtml + '</div>';
  }

  function buildContinuousBarHtml(pct, level, extraClass = '') {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    return (
      '<div class="ag-quota-cbar' +
      (extraClass ? ' ' + extraClass : '') +
      '" data-level="' +
      level +
      '"><span class="ag-quota-cbar-fill" style="width:' +
      clamped +
      '%"></span></div>'
    );
  }

  function buildDotMatrixHtml(pct, level) {
    const dots = computeQuotaDotLevels(pct, 20);
    let html = '';
    for (let i = 0; i < dots.length; i++) {
      html += '<span class="ag-quota-dot" data-state="' + (dots[i] === 'empty' ? 'empty' : 'full') + '"></span>';
    }
    return '<div class="ag-quota-dots" data-level="' + level + '">' + html + '</div>';
  }

  function buildCompactTicksHtml(pct, level) {
    const segs = computeQuotaSegments(pct);
    let html = '';
    for (let i = 0; i < segs.length; i++) {
      html += '<span class="ag-quota-vtick"><span class="ag-quota-vtick-fill" style="width:' + segs[i] + '%"></span></span>';
    }
    return '<span class="ag-quota-vticks" data-level="' + level + '">' + html + '</span>';
  }

  function buildMiniSegHtml(pct, level) {
    const segs = computeQuotaSegments(pct);
    let html = '';
    for (let i = 0; i < segs.length; i++) {
      html += '<span class="ag-quota-ms"><span style="width:' + segs[i] + '%"></span></span>';
    }
    return '<span class="ag-quota-mseg" data-level="' + level + '">' + html + '</span>';
  }

  function buildRingSvgHtml(pct, level, size = 24) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    return (
      '<svg class="ag-quota-ring-svg" data-level="' +
      level +
      '" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 36 36" aria-hidden="true">' +
      '<circle class="ag-quota-ring-track" cx="18" cy="18" r="14.5"/>' +
      (clamped > 0
        ? '<circle class="ag-quota-ring-arc" cx="18" cy="18" r="14.5" pathLength="100" stroke-dasharray="' +
          clamped +
          ' 100"/>'
        : '') +
      '</svg>'
    );
  }

  function buildGaugeSvgHtml(pct, level) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    return (
      '<svg class="ag-quota-gauge-svg" data-level="' +
      level +
      '" width="48" height="25" viewBox="0 0 48 25" aria-hidden="true">' +
      '<path class="ag-quota-gauge-track" d="M4 23 A20 20 0 0 1 44 23"/>' +
      (clamped > 0
        ? '<path class="ag-quota-gauge-arc" pathLength="100" stroke-dasharray="' +
          clamped +
          ' 100" d="M4 23 A20 20 0 0 1 44 23"/>'
        : '') +
      '</svg>'
    );
  }

  function windowEntries(group) {
    const out = [];
    if (group.fiveHour) out.push({ label: '5h', b: group.fiveHour });
    if (group.weekly) out.push({ label: '7d', b: group.weekly });
    return out;
  }

  function bucketLevel(b) {
    if (b && (b.disabled || isWeeklyExhaustedBucket(b))) return 'disabled';
    return classifyQuotaLevel(b && b.pct);
  }

  function bucketDisabledAttr(b, loc) {
    if (!b) return '';
    const str = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    if (b.disabled) {
      const tip = loc === 'en' && b.disabledReason ? b.disabledReason : str.quotaDisabledTip;
      return ' data-disabled="true" title="' + escHtml(tip) + '"';
    }
    if (isWeeklyExhaustedBucket(b)) {
      return ' data-disabled="true" data-weekly-exhausted="true" title="' + escHtml(str.quotaWeeklyExhausted) + '"';
    }
    return '';
  }

  function buildActiveHeaderHtml(group, modelLabel, loc, showActiveBadge) {
    const entries = windowEntries(group);
    const activeEntries = entries.filter((e) => !e.b.disabled);
    const levelEntries = activeEntries.length > 0 ? activeEntries : entries;
    const minPct = levelEntries.reduce((m, e) => Math.min(m, e.b.pct), 100);
    const modelFull = showActiveBadge ? cleanModelLabel(modelLabel) : '';
    const modelShort = showActiveBadge ? formatQuotaModelShort(modelLabel) : '';
    const str = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    return (
      '<div class="ag-quota-hd" data-level="' +
      classifyQuotaLevel(minPct) +
      '">' +
      '<span class="ag-quota-hd-dot"></span>' +
      '<span class="ag-quota-hd-name">' +
      escHtml(group.shortLabel) +
      '</span>' +
      (showActiveBadge ? '<span class="ag-quota-badge">' + escHtml(str.quotaActive) + '</span>' : '') +
      (modelShort
        ? '<span class="ag-quota-hd-model"' +
          (modelFull ? ' title="' + escHtml(modelFull) + '"' : '') +
          '>' +
          escHtml(modelShort) +
          '</span>'
        : '') +
      '</div>'
    );
  }

  function buildActiveBodyHtml(group, style, loc, nowMs) {
    const entries = windowEntries(group);
    if (style === 'rings' || style === 'gauge') {
      const tiles = entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const t = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          if (style === 'rings') {
            return (
              '<div class="ag-quota-tile" data-level="' +
              lvl +
              '"' +
              disAttr +
              '>' +
              buildRingSvgHtml(e.b.pct, lvl, 24) +
              '<div class="ag-quota-tile-tv"><span class="ag-quota-tile-top">' +
              wl(e.label) +
              '<b>' +
              e.b.pct +
              '%</b></span><em>' +
              escHtml(t) +
              '</em></div></div>'
            );
          }
          return (
            '<div class="ag-quota-tile ag-quota-gtile" data-level="' +
            lvl +
            '"' +
            disAttr +
            '><div class="ag-quota-gauge-dial">' +
            buildGaugeSvgHtml(e.b.pct, lvl) +
            '<b class="ag-quota-gauge-pct">' +
            e.b.pct +
            '%</b></div><div class="ag-quota-gmeta">' +
            wl(e.label) +
            '<em>' +
            escHtml(t) +
            '</em></div></div>'
          );
        })
        .join('');
      return '<div class="ag-quota-tiles">' + tiles + '</div>';
    }
    if (style === 'compact') {
      return entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const shortT = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          return (
            '<div class="ag-quota-crow" data-level="' +
            lvl +
            '"' +
            disAttr +
            '>' +
            wl(e.label) +
            buildCompactTicksHtml(e.b.pct, lvl) +
            '<b>' +
            e.b.pct +
            '%</b><em>' +
            escHtml(shortT) +
            '</em></div>'
          );
        })
        .join('');
    }
    const viz =
      style === 'bar'
        ? (p, l) => buildContinuousBarHtml(p, l, 'ag-quota-cbar-main')
        : style === 'dots'
        ? buildDotMatrixHtml
        : buildFiveSegBarHtml;
    return entries
      .map((e) => {
        const lvl = bucketLevel(e.b);
        const disAttr = bucketDisabledAttr(e.b, loc);
        return (
          '<div class="ag-quota-row" data-level="' +
          lvl +
          '"' +
          disAttr +
          '><div class="ag-quota-head">' +
          wl(e.label) +
          '<b class="ag-quota-pct">' +
          e.b.pct +
          '<small>%</small></b>' +
          '<span class="ag-quota-time">' +
          escHtml(formatQuotaCountdownLabel(e.b, loc, nowMs, false)) +
          '</span></div>' +
          viz(e.b.pct, lvl) +
          '</div>'
        );
      })
      .join('');
  }

  function buildOtherPoolHtml(group, style, loc, nowMs) {
    const entries = windowEntries(group);
    const str = LOCALE_DICT[loc] || LOCALE_DICT['zh-TW'];
    const name = '<span class="ag-quota-o-name">' + escHtml(group.shortLabel) + '</span>';
    const idle = '<em>' + escHtml(str.quotaIdle) + '</em>';
    if (style === 'rings') {
      const items = entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const t = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          return (
            '<div class="ag-quota-o-rcol" data-level="' +
            lvl +
            '"' +
            disAttr +
            '><span class="ag-quota-o-ring">' +
            buildRingSvgHtml(e.b.pct, lvl, 18) +
            '</span><div class="ag-quota-o-rtv"><span class="ag-quota-oi">' +
            wl(e.label) +
            '<b>' +
            e.b.pct +
            '%</b></span><em class="ag-quota-o-time">' +
            escHtml(t) +
            '</em></div></div>'
          );
        })
        .join('');
      return (
        '<div class="ag-quota-o" data-ostyle="rings"><div class="ag-quota-o-hd">' +
        name +
        idle +
        '</div><div class="ag-quota-o-grid">' +
        items +
        '</div></div>'
      );
    }
    if (style === 'text') {
      const items = entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const tFull = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          const tInline =
            loc === 'zh-TW'
              ? tFull.replace(/\s*後重設$/, ' 後')
              : loc === 'zh-CN'
              ? tFull.replace(/\s*后重置$/, ' 后')
              : tFull.replace(/^resets\s+/, '');
          return (
            '<div class="ag-quota-o-tcol" data-level="' +
            lvl +
            '"' +
            disAttr +
            '>' +
            wl(e.label) +
            '<b>' +
            e.b.pct +
            '%</b><em class="ag-quota-o-time">' +
            escHtml(tInline) +
            '</em></div>'
          );
        })
        .join('');
      return (
        '<div class="ag-quota-o" data-ostyle="text"><div class="ag-quota-o-hd">' +
        name +
        idle +
        '</div><div class="ag-quota-o-grid">' +
        items +
        '</div></div>'
      );
    }
    if (style === 'segments') {
      const items = entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const g = buildMiniSegHtml(e.b.pct, lvl);
          const t = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          return (
            '<div class="ag-quota-o-col" data-level="' +
            lvl +
            '"' +
            disAttr +
            '><span class="ag-quota-oi">' +
            wl(e.label) +
            g +
            '<b>' +
            e.b.pct +
            '%</b></span><em class="ag-quota-o-time">' +
            escHtml(t) +
            '</em></div>'
          );
        })
        .join('');
      return (
        '<div class="ag-quota-o" data-ostyle="segments"><div class="ag-quota-o-hd">' +
        name +
        idle +
        '</div><div class="ag-quota-o-grid">' +
        items +
        '</div></div>'
      );
    }
    if (style === 'rows') {
      const rows = entries
        .map((e) => {
          const lvl = bucketLevel(e.b);
          const disAttr = bucketDisabledAttr(e.b, loc);
          const t = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
          return (
            '<div class="ag-quota-orow" data-level="' +
            lvl +
            '"' +
            disAttr +
            '>' +
            wl(e.label) +
            buildContinuousBarHtml(e.b.pct, lvl, 'ag-quota-mb') +
            '<b>' +
            e.b.pct +
            '%</b><em>' +
            escHtml(t) +
            '</em></div>'
          );
        })
        .join('');
      return '<div class="ag-quota-o" data-ostyle="rows"><div class="ag-quota-o-hd">' + name + idle + '</div>' + rows + '</div>';
    }
    const items = entries
      .map((e) => {
        const lvl = bucketLevel(e.b);
        const disAttr = bucketDisabledAttr(e.b, loc);
        const t = formatQuotaCountdownLabel(e.b, loc, nowMs, true);
        return (
          '<div class="ag-quota-o-col" data-level="' +
          lvl +
          '"' +
          disAttr +
          '><span class="ag-quota-oi">' +
          wl(e.label) +
          buildContinuousBarHtml(e.b.pct, lvl, 'ag-quota-mb') +
          '<b>' +
          e.b.pct +
          '%</b></span><em class="ag-quota-o-time">' +
          escHtml(t) +
          '</em></div>'
        );
      })
      .join('');
    return (
      '<div class="ag-quota-o" data-ostyle="lines"><div class="ag-quota-o-hd">' +
      name +
      idle +
      '</div><div class="ag-quota-o-grid">' +
      items +
      '</div></div>'
    );
  }

  function buildMainQuotaHtml(filtered, style, oStyle, modelLabel, loc, nowMs) {
    const { displayGroups, activeIdx, isPinned, isPinnedActive } = filtered;
    const activeGroup = displayGroups[activeIdx];
    if (!activeGroup) return '';
    let html = buildActiveHeaderHtml(activeGroup, modelLabel, loc, isPinnedActive);
    html += '<div class="ag-quota-body">' + buildActiveBodyHtml(activeGroup, style, loc, nowMs) + '</div>';
    if (!isPinned && oStyle !== 'hidden') {
      let others = '';
      for (let i = 0; i < displayGroups.length; i++) {
        if (i === activeIdx) continue;
        if (!displayGroups[i].fiveHour && !displayGroups[i].weekly) continue;
        others += buildOtherPoolHtml(displayGroups[i], oStyle, loc, nowMs);
      }
      if (others) html += '<div class="ag-quota-sep"></div>' + others;
    }
    return html;
  }

  function renderQuota() {
    if (disposed || !doc) return;
    if (!currentConfig.quotaSidebar) {
      cleanupQuotaDom();
      return;
    }
    if (!lastGroups || lastGroups.length === 0) {
      cleanupQuotaDom();
      return;
    }
    const nowMs = Date.now();
    const modelLabel = getSelectedModelLabel();
    lastModelLabel = modelLabel;
    const filtered = filterQuotaGroupsForDisplay(lastGroups, modelLabel, currentConfig.quotaPoolFilter);
    if (!filtered.displayGroups.length || filtered.activeIdx < 0) {
      cleanupQuotaDom();
      return;
    }
    const el = ensureQuotaMount();
    if (!el) return;
    const str = getStrings();
    const nextOtherStyle = filtered.isPinned ? 'hidden' : currentConfig.quotaOtherStyle;
    if (el.getAttribute('data-style') !== currentConfig.quotaStyle) {
      el.setAttribute('data-style', currentConfig.quotaStyle);
    }
    if (el.getAttribute('data-ostyle') !== nextOtherStyle) {
      el.setAttribute('data-ostyle', nextOtherStyle);
    }
    if (el.getAttribute('title') !== str.quotaClickRefresh) {
      el.setAttribute('title', str.quotaClickRefresh);
    }
    const nextHtml = buildMainQuotaHtml(
      filtered,
      currentConfig.quotaStyle,
      currentConfig.quotaOtherStyle,
      modelLabel,
      activeLocale,
      nowMs
    );
    if (el.__agLastQuotaHtml !== nextHtml || !el.innerHTML) {
      el.innerHTML = nextHtml;
      el.__agLastQuotaHtml = nextHtml;
    }
  }

  function applyQuotaResponse(res, nowMs = Date.now()) {
    if (disposed) return false;
    const groups = parseQuotaSummary(res);
    lastFetchAt = nowMs;
    if (groups.length > 0) {
      lastGroups = groups;
      renderQuota();
      return true;
    }
    return false;
  }

  async function fetchQuotaViaCsrfFallback() {
    const csrf = resolveLanguageServerCsrfToken();
    const fetchFn = typeof fetch === 'function' ? fetch : (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
    if (!csrf || !fetchFn) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const resp = await fetchFn('/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf
        },
        body: '{}',
        signal: controller ? controller.signal : undefined
      });
      if (!resp || !resp.ok) return null;
      return await resp.json().catch(() => null);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchQuota(force = false, opts = null) {
    if (disposed || (doc && doc.hidden)) return;
    const manual = Boolean(opts && opts.manual);
    const wantForce = Boolean(force);
    const nowBefore = Date.now();
    if (wantForce && !manual && lastForceFetchAt > 0 && nowBefore - lastForceFetchAt < FORCE_COOLDOWN_MS) {
      if (lastGroups && nowBefore - lastFetchAt < WAKE_CACHE_COOLDOWN_MS) return;
      return fetchQuota(false);
    }
    if (wantForce && manual && lastForceFetchAt > 0 && nowBefore - lastForceFetchAt < CLICK_FORCE_COOLDOWN_MS) {
      return;
    }
    if (fetchInFlight) {
      if (wantForce) pendingForceRefresh = true;
      return;
    }

    const svc = findCloudCodeService();
    fetchInFlight = true;
    let shouldFollowUpForce = false;
    let fetchOk = false;

    try {
      let res = null;
      if (svc) {
        internalFetchDepth++;
        let req;
        try {
          req = svc.retrieveUserQuotaSummary(wantForce);
        } finally {
          internalFetchDepth--;
        }
        res = await req;
      } else {
        res = await fetchQuotaViaCsrfFallback();
      }
      if (disposed) return;
      if (res) {
        fetchOk = true;
        const now = Date.now();
        if (wantForce) {
          lastForceFetchAt = now;
          hasDoneInitialForceRefresh = true;
        }
        applyQuotaResponse(res, now);
        if (svc && !wantForce && !hasDoneInitialForceRefresh) {
          hasDoneInitialForceRefresh = true;
          shouldFollowUpForce = true;
        }
      }
    } catch {
      if (svc) {
        cachedService = null;
        untapCloudCodeService();
      }
    } finally {
      fetchInFlight = false;
    }

    if (!disposed && !(doc && doc.hidden)) {
      if (pendingForceRefresh) {
        pendingForceRefresh = false;
        void fetchQuota(true);
      } else if (shouldFollowUpForce && fetchOk) {
        void fetchQuota(true);
      }
    }
  }

  function checkDomAndModel() {
    if (disposed || !doc || doc.hidden || !currentConfig.quotaSidebar) return;
    if (!lastGroups || lastGroups.length === 0) {
      if (!fetchInFlight && Date.now() - lastFetchAt >= 5000) {
        void fetchQuota(false);
      }
      return;
    }
    const settingsBtn = doc.querySelector('[data-testid="settings-button"]');
    const target = resolveQuotaMountTarget(settingsBtn);
    const el = doc.getElementById('ag-quota');
    const needsRemount = Boolean(
      target && (!el || el.parentElement !== target.parent || el.nextElementSibling !== target.anchor)
    );
    const curModel = getSelectedModelLabel();
    if (needsRemount || (curModel && curModel !== lastModelLabel)) {
      renderQuota();
    }
  }

  function scheduleQuotaObsCheck() {
    if (disposed || obsTimer) return;
    obsTimer = setTimeout(() => {
      obsTimer = null;
      checkDomAndModel();
    }, 250);
  }

  function onQuotaWake() {
    if (disposed || (doc && doc.hidden) || !currentConfig.quotaSidebar) return;
    const now = Date.now();
    if (!lastGroups || hasExpiredQuotaBucket(lastGroups, now)) {
      void fetchQuota(true);
    } else if (now - lastForceFetchAt >= FORCE_COOLDOWN_MS) {
      void fetchQuota(true);
    } else if (now - lastFetchAt >= WAKE_CACHE_COOLDOWN_MS) {
      void fetchQuota(false);
    } else {
      renderQuota();
    }
  }

  function onQuotaDocClick() {
    if (disposed) return;
    if (clickCheckTimer) clearTimeout(clickCheckTimer);
    clickCheckTimer = setTimeout(() => {
      clickCheckTimer = null;
      checkDomAndModel();
    }, 120);
  }

  /* ============================================================================
   * 8B. Sidebar Activity View Module (Project View <-> Activity View, Opt+Cmd+U)
   * ============================================================================ */

  const STORAGE_KEY_AV_TITLES = 'ag_suite_activity_titles_v1';
  const STORAGE_KEY_AV_ORDER = 'ag_suite_activity_order_v1';
  const STORAGE_KEY_AV_PINNED = 'ag_suite_activity_pinned_v1';
  const STORAGE_KEY_AV_UNREAD = 'ag_suite_activity_unread_v1';
  const STORAGE_KEY_AV_ARCHIVED = 'ag_suite_activity_archived_v1';

  function readActivityStorageJson(key, fallback) {
    try {
      const raw = win.localStorage?.getItem?.(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeActivityStorageJson(key, val) {
    try {
      win.localStorage?.setItem?.(key, JSON.stringify(val));
    } catch {}
  }

  const activityState = {
    open: false,
    filter: 'all',
    showPreviews: Boolean(currentConfig.activityPreviewExpanded),
    editingId: null,
    draggingId: null,
    rpcCache: { fetchedAt: 0, byId: new Map(), projectNameMap: {} },
    previewLoadingIds: new Set(),
    titles: readActivityStorageJson(STORAGE_KEY_AV_TITLES, {}),
    order: Array.isArray(readActivityStorageJson(STORAGE_KEY_AV_ORDER, [])) ? readActivityStorageJson(STORAGE_KEY_AV_ORDER, []) : [],
    pinnedMap: readActivityStorageJson(STORAGE_KEY_AV_PINNED, {}),
    unreadMap: readActivityStorageJson(STORAGE_KEY_AV_UNREAD, {}),
    archivedMap: readActivityStorageJson(STORAGE_KEY_AV_ARCHIVED, {})
  };

  let activityRenderTimer = null;
  let activityToggleTimer = null;
  let activityHydrateRenderTimer = null;

  const SELF_MANAGED_OVERLAY_IDS = new Set([
    'ag-activity-toggle-btn',
    'ag-activity-view',
    'ag-activity-ctx-menu',
    'ag-quota',
    'ag-settings-nav-divider',
    'ag-settings-nav-wrap',
    'ag-settings-pane',
    'ag-codex-quota-style',
    'ag-codex-activity-style',
    'ag-codex-theme-style',
    'ag-codex-settings-style',
    'ag-user-fonts'
  ]);

  function isNodeInsideSelfManagedOverlay(node) {
    let cur = node;
    let depth = 0;
    while (cur && depth++ < 25) {
      if (cur.id && SELF_MANAGED_OVERLAY_IDS.has(cur.id)) return true;
      if (typeof cur.getAttribute === 'function' && cur.getAttribute('data-ag-enhancer') === 'codex') {
        return true;
      }
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function isOnlySelfManagedMutations(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (!m) continue;
      if (isNodeInsideSelfManagedOverlay(m.target)) continue;
      const added = m.addedNodes ? Array.from(m.addedNodes) : [];
      const removed = m.removedNodes ? Array.from(m.removedNodes) : [];
      // Only ignore pure self-insertion mutations; if React removes our mounted node, allow debounced remount check
      if (added.length > 0 && removed.length === 0 && added.every((n) => isNodeInsideSelfManagedOverlay(n))) {
        continue;
      }
      return false;
    }
    return true;
  }

  function scheduleActivityObsSync() {
    if (disposed || activityToggleTimer) return;
    activityToggleTimer = setTimeout(() => {
      activityToggleTimer = null;
      if (disposed) return;
      syncActivityToggleMount();
      if (activityState.open) renderActivityView({ skipHydrate: true });
    }, 220);
  }

  function isFallbackShortIdTitle(title, cid) {
    const t = String(title || '').trim();
    if (!t) return true;
    const id = String(cid || '').trim();
    if (!id) return false;
    return t === id.slice(0, 8) || t === id;
  }

  function hasMissingMetadataForActivityCatalog() {
    if (activityState.rpcCache.byId.size === 0) return true;
    for (const [cid, entry] of activityState.rpcCache.byId.entries()) {
      if (!entry || !(Number(entry.recencyMs) > 0) || isFallbackShortIdTitle(entry.title, cid)) {
        return true;
      }
    }
    try {
      const cat = win && win.__AGEnhancer && typeof win.__AGEnhancer.getSidebarCatalog === 'function'
        ? win.__AGEnhancer.getSidebarCatalog()
        : null;
      if (cat && Array.isArray(cat.conversations) && cat.conversations.length > 0) {
        for (let i = 0; i < cat.conversations.length; i++) {
          const c = cat.conversations[i];
          if (!c || !c.id) continue;
          const rpc = activityState.rpcCache.byId.get(c.id);
          const ts = Math.max(
            pickFirstActivityTimestampMs(
              c.recencyMs,
              c.timeKey,
              c.updatedAt,
              c.updateTime,
              c.lastModifiedTime,
              c.lastUserInputTime,
              c.mtime,
              c.createdAt,
              c.createTime,
              c.conversation?.lastModifiedTime,
              c.conversation?.updatedAt,
              c.conversation?.state?.updateTime,
              c.conversation?.metadata?.createTime
            ),
            Number(rpc?.recencyMs) || 0
          );
          const hasTitle = !isFallbackShortIdTitle(c.title, c.id) || !isFallbackShortIdTitle(rpc?.title, c.id);
          if (ts <= 0 || !hasTitle) return true;
        }
        return false;
      }
    } catch {}
    if (doc && typeof doc.querySelectorAll === 'function') {
      try {
        const rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
        for (let i = 0; i < rows.length; i++) {
          const n = rows[i];
          const cid = String(
            n.getAttribute?.('data-cascade-id') ||
              n.getAttribute?.('data-conversation-id') ||
              n.getAttribute?.('data-id') ||
              ''
          ).trim();
          if (!cid) continue;
          const rpc = activityState.rpcCache.byId.get(cid);
          const domTs = pickFirstActivityTimestampMs(
            n.getAttribute?.('data-updated-at'),
            n.getAttribute?.('data-last-modified'),
            n.getAttribute?.('data-time-key'),
            n.querySelector?.('time')?.getAttribute?.('datetime')
          );
          const domTitle = String(n.getAttribute?.('data-title') || n.textContent || '').trim();
          const hasTitle = !isFallbackShortIdTitle(domTitle, cid) || !isFallbackShortIdTitle(rpc?.title, cid);
          if (Math.max(domTs, Number(rpc?.recencyMs) || 0) <= 0 || !hasTitle) return true;
        }
      } catch {}
    }
    return false;
  }

  async function refreshActivityListConversations(force = false) {
    if (disposed) return;
    const now = Date.now();
    if (!force && now - activityState.rpcCache.fetchedAt < 12000) return;
    const csrf = resolveLanguageServerCsrfToken();
    const fetchFn = typeof fetch === 'function' ? fetch : (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
    if (!csrf || !fetchFn) return;
    activityState.rpcCache.fetchedAt = now;
    try {
      let populated = 0;
      let anyRpcSummary = false;
      const resp = await fetchFn('/product.v1.ConversationService/ListConversations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf
        },
        body: JSON.stringify({ pageSize: 120 })
      }).catch(() => null);
      if (resp && resp.ok) {
        const data = await resp.json().catch(() => null);
        const rows = Array.isArray(data?.conversations) ? data.conversations : (Array.isArray(data?.items) ? data.items : []);
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const cid = String(r?.conversationId || r?.cascadeId || r?.id || '').trim();
          if (!cid) continue;
          const prev = activityState.rpcCache.byId.get(cid);
          const ws0 = Array.isArray(r?.workspaces)
            ? r.workspaces[0]
            : (Array.isArray(r?.metadata?.workspaces) ? r.metadata.workspaces[0] : null);
          const wsUri = String(
            r?.workspaceUri ||
            r?.workspaceUriStr ||
            ws0?.workspaceFolderAbsoluteUri ||
            ws0?.gitRootAbsoluteUri ||
            r?.metadata?.workspaceUri ||
            ''
          ).trim();
          const rawTitle = String(
            r?.annotations?.title ||
            r?.summary ||
            r?.title ||
            r?.state?.summary ||
            r?.metadata?.title ||
            r?.trajectoryMetadata?.summary ||
            ''
          ).trim();
          const prevTitle = String(prev?.title || '').trim();
          const nextTitle = !isFallbackShortIdTitle(rawTitle, cid)
            ? rawTitle
            : (!isFallbackShortIdTitle(prevTitle, cid) ? prevTitle : (rawTitle || prevTitle));
          const ts = pickFirstActivityTimestampMs(
            r?.updatedAt,
            r?.updateTime,
            r?.lastModifiedTime,
            r?.lastUserInputTime,
            r?.timeKey,
            r?.createdAt,
            r?.createTime,
            r?.state?.updateTime,
            r?.state?.lastModifiedTime,
            r?.state?.updatedAt,
            r?.conversation?.lastModifiedTime,
            r?.conversation?.updatedAt,
            r?.conversation?.state?.updateTime,
            r?.trajectoryMetadata?.lastModifiedTime,
            r?.trajectoryMetadata?.updatedAt,
            r?.metadata?.lastModifiedTime,
            r?.metadata?.updatedAt,
            r?.metadata?.updateTime,
            r?.metadata?.createTime
          );
          activityState.rpcCache.byId.set(cid, {
            projectId: String(r?.projectId || r?.metadata?.projectId || r?.trajectoryMetadata?.projectId || prev?.projectId || '').trim(),
            projectName: String(r?.projectName || r?.metadata?.projectName || prev?.projectName || extractWorkspaceBasename(wsUri) || '').trim(),
            workspaceUri: wsUri || String(prev?.workspaceUri || '').trim(),
            title: nextTitle,
            preview: String(
              r?.lastAssistantMessage ||
              r?.preview ||
              r?.subtitle ||
              r?.snippet ||
              r?.lastUserMessage ||
              r?.state?.lastAssistantMessage ||
              r?.state?.lastUserMessage ||
              prev?.preview ||
              ''
            ).replace(/\s+/g, ' ').trim(),
            stepCount: Number(r?.stepCount || r?.state?.stepCount || r?.metadata?.stepCount || r?.trajectoryMetadata?.stepCount || prev?.stepCount || 0) || 0,
            recencyMs: Math.max(prev?.recencyMs || 0, ts),
            isPinned: Boolean(r?.pinned || r?.isPinned || r?.annotations?.pinned || prev?.isPinned),
            isArchived: Boolean(r?.archived || r?.isArchived || r?.annotations?.archived || prev?.isArchived),
            isScheduled: Boolean(r?.scheduled || r?.isScheduled || r?.automationId || r?.metadata?.automationId || prev?.isScheduled),
            previewFetchedAt: prev?.previewFetchedAt || 0,
            previewRecencyKey: prev?.previewRecencyKey || 0,
            previewStepCountKey: prev?.previewStepCountKey || 0,
            previewEmpty: Boolean(prev?.previewEmpty)
          });
          populated += 1;
        }
      }

      // 備援：ListConversations 失敗、回傳 0 筆，或回傳／現有清單仍有對話缺少有效時間戳或真實標題時，補查 GetAllCascadeTrajectories
      if (!resp || !resp.ok || populated === 0 || hasMissingMetadataForActivityCatalog()) {
        const trajResp = await fetchFn('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': csrf
          },
          body: '{}'
        }).catch(() => null);
        if (trajResp && trajResp.ok) {
          const trajData = await trajResp.json().catch(() => null);
          const summaries = trajData?.trajectorySummaries || trajData?.trajectories;
          if (summaries && typeof summaries === 'object') {
            for (const [cid, meta] of Object.entries(summaries)) {
              if (!cid || !meta || typeof meta !== 'object') continue;
              anyRpcSummary = true;
              if (
                meta.trajectoryType === 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION' ||
                meta.trajectoryType === 22 ||
                meta.trajectoryType === 'CORTEX_TRAJECTORY_TYPE_COMMIT_MESSAGE_GENERATION' ||
                meta.trajectoryType === 23
              ) {
                continue;
              }
              const ws0 = Array.isArray(meta.workspaces) ? meta.workspaces[0] : null;
              const wsUri = String(
                ws0?.workspaceFolderAbsoluteUri ||
                ws0?.gitRootAbsoluteUri ||
                meta.workspaceUri ||
                meta.workspaceUriStr ||
                ''
              ).trim();
              const prev = activityState.rpcCache.byId.get(cid);
              const ts = pickFirstActivityTimestampMs(
                meta.lastModifiedTime,
                meta.updatedAt,
                meta.updateTime,
                meta.lastUserInputTime,
                meta.timeKey,
                meta.mtime,
                meta.createdAt,
                meta.createTime,
                meta.trajectoryMetadata?.lastModifiedTime,
                meta.trajectoryMetadata?.updatedAt,
                meta.trajectoryMetadata?.createdAt,
                meta.state?.updateTime,
                meta.state?.lastModifiedTime,
                meta.metadata?.lastModifiedTime,
                meta.metadata?.updateTime,
                meta.metadata?.createTime
              );
              const metaTitle = String(
                meta.annotations?.title ||
                meta.summary ||
                meta.title ||
                meta.state?.summary ||
                meta.trajectoryMetadata?.summary ||
                ''
              ).trim();
              const prevTitle = String(prev?.title || '').trim();
              const nextTitle = !isFallbackShortIdTitle(prevTitle, cid)
                ? prevTitle
                : (!isFallbackShortIdTitle(metaTitle, cid) ? metaTitle : (prevTitle || metaTitle));
              const metaSummaryText = String(meta.summary || '').replace(/\s+/g, ' ').trim();
              const metaSummaryDiff = metaSummaryText && metaSummaryText !== nextTitle ? metaSummaryText : '';
              const metaPreview = String(
                meta.lastAssistantMessage ||
                meta.lastUserMessage ||
                meta.preview ||
                meta.snippet ||
                meta.subtitle ||
                meta.state?.lastAssistantMessage ||
                meta.state?.lastUserMessage ||
                prev?.preview ||
                metaSummaryDiff ||
                ''
              ).replace(/\s+/g, ' ').trim();
              activityState.rpcCache.byId.set(cid, {
                projectId: String(prev?.projectId || meta.trajectoryMetadata?.projectId || meta.projectId || meta.metadata?.projectId || '').trim(),
                projectName: String(prev?.projectName || extractWorkspaceBasename(wsUri) || '').trim(),
                workspaceUri: String(prev?.workspaceUri || wsUri || '').trim(),
                title: nextTitle,
                preview: metaPreview,
                stepCount: Number(prev?.stepCount || meta.stepCount || meta.trajectoryMetadata?.stepCount || meta.metadata?.stepCount || 0) || 0,
                recencyMs: Math.max(prev?.recencyMs || 0, ts),
                isPinned: Boolean(prev?.isPinned || meta.annotations?.pinned),
                isArchived: Boolean(prev?.isArchived || meta.annotations?.archived),
                isScheduled: Boolean(prev?.isScheduled),
                previewFetchedAt: prev?.previewFetchedAt || 0,
                previewRecencyKey: prev?.previewRecencyKey || 0,
                previewStepCountKey: prev?.previewStepCountKey || 0,
                previewEmpty: Boolean(prev?.previewEmpty)
              });
            }
          }
        }
      }
      if (!disposed && activityState.open) renderActivityView({ skipHydrate: !(populated > 0 || anyRpcSummary) });
    } catch {}
  }

  function needsActivityPreviewFetch(item) {
    if (!item || !item.id) return false;
    const cid = String(item.id);
    if (activityState.previewLoadingIds.has(cid)) return false;
    const rpc = activityState.rpcCache.byId.get(cid);
    const curRecency = Number(item.recencyMs || 0) || 0;
    const curSteps = Number(item.stepCount || 0) || 0;
    const hasRealPreview = Boolean(String(item.preview || '').replace(/\s+/g, ' ').trim());
    if (rpc && rpc.previewFetchedAt > 0) {
      const recencyAdvanced = curRecency > 0 && curRecency > (Number(rpc.previewRecencyKey) || 0);
      const stepsAdvanced = curSteps > 0 && curSteps > (Number(rpc.previewStepCountKey) || 0);
      return recencyAdvanced || stepsAdvanced;
    }
    return !hasRealPreview;
  }

  function scheduleHydratedActivityRender() {
    if (disposed || !activityState.open || !activityState.showPreviews) return;
    if (activityHydrateRenderTimer) return;
    activityHydrateRenderTimer = setTimeout(() => {
      activityHydrateRenderTimer = null;
      if (!disposed && activityState.open) renderActivityView({ skipHydrate: true });
    }, 60);
  }

  async function hydrateActivityPreviews(items) {
    if (disposed || !activityState.open || !activityState.showPreviews) return;
    if (activityState.previewLoadingIds.size > 0) return;
    const csrf = resolveLanguageServerCsrfToken();
    const fetchFn = typeof fetch === 'function' ? fetch : (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
    if (!csrf || !fetchFn) return;

    const list = Array.isArray(items) ? items : [];
    const targets = [];
    const seen = new Set();
    for (let i = 0; i < list.length && targets.length < 24; i++) {
      const it = list[i];
      if (!it || !it.id) continue;
      const cid = String(it.id);
      if (seen.has(cid)) continue;
      seen.add(cid);
      if (needsActivityPreviewFetch(it)) targets.push(it);
    }
    if (targets.length === 0) return;

    for (let i = 0; i < targets.length; i++) {
      activityState.previewLoadingIds.add(String(targets[i].id));
    }

    const fetchStepsAt = async (cid, stepOffset) => {
      try {
        const resp = await fetchFn('/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': csrf
          },
          body: JSON.stringify({
            cascadeId: cid,
            stepOffset,
            trajectoryVerbosity: 3
          })
        }).catch(() => null);
        if (!resp || !resp.ok) return { ok: false, steps: [] };
        const data = await resp.json().catch(() => null);
        const steps = Array.isArray(data?.steps)
          ? data.steps
          : (Array.isArray(data?.trajectory?.steps) ? data.trajectory.steps : []);
        return { ok: true, steps };
      } catch {
        return { ok: false, steps: [] };
      }
    };

    let cursor = 0;
    const workerCount = Math.min(4, targets.length);
    const workers = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push((async () => {
        while (cursor < targets.length) {
          if (disposed || !activityState.open || !activityState.showPreviews) break;
          const item = targets[cursor++];
          const cid = String(item.id);
          try {
            const stepCount = Number(item.stepCount || 0) || 0;
            const initialOffset = Math.max(0, stepCount - 16);
            const firstRes = await fetchStepsAt(cid, initialOffset);
            if (disposed || !activityState.open || !activityState.showPreviews) break;
            let ok = firstRes.ok;
            let extracted = extractLatestMessagePreviewFromSteps(firstRes.steps);
            if (ok && !extracted && initialOffset > 0) {
              const fallbackRes = await fetchStepsAt(cid, 0);
              if (disposed || !activityState.open || !activityState.showPreviews) break;
              ok = fallbackRes.ok;
              if (ok) extracted = extractLatestMessagePreviewFromSteps(fallbackRes.steps);
            }
            const prev = activityState.rpcCache.byId.get(cid);
            const recencyKey = Number(item.recencyMs || prev?.recencyMs || 0) || 0;
            const stepCountKey = Math.max(stepCount, Number(prev?.stepCount || 0) || 0);
            activityState.rpcCache.byId.set(cid, {
              projectId: String(prev?.projectId || item.projectId || '').trim(),
              projectName: String(prev?.projectName || item.projectName || '').trim(),
              workspaceUri: String(prev?.workspaceUri || item.workspaceUri || '').trim(),
              title: String(prev?.title || item.title || '').trim(),
              preview: extracted || (ok ? '' : String(prev?.preview || '').trim()),
              stepCount: stepCountKey,
              recencyMs: recencyKey,
              isPinned: Boolean(prev?.isPinned || item.isPinned || item.pinned),
              isArchived: Boolean(prev?.isArchived || item.isArchived),
              isScheduled: Boolean(prev?.isScheduled || item.isScheduled),
              previewFetchedAt: Date.now(),
              previewRecencyKey: recencyKey,
              previewStepCountKey: stepCountKey,
              previewEmpty: Boolean(ok && !extracted)
            });
            scheduleHydratedActivityRender();
          } finally {
            activityState.previewLoadingIds.delete(cid);
          }
        }
      })());
    }

    await Promise.all(workers);
    for (let i = 0; i < targets.length; i++) {
      activityState.previewLoadingIds.delete(String(targets[i].id));
    }
    if (activityHydrateRenderTimer) {
      clearTimeout(activityHydrateRenderTimer);
      activityHydrateRenderTimer = null;
    }
    if (!disposed && activityState.open) {
      renderActivityView({ skipHydrate: true });
    }
  }

  function collectActivityItems() {
    const loc = activeLocale;
    let convProjectMap = null;
    const projectNameMap = Object.assign({}, activityState.rpcCache.projectNameMap);
    const byId = new Map();
    let dockState = null;

    try {
      if (win && win.__AGEnhancer && typeof win.__AGEnhancer.getSidebarCatalog === 'function') {
        const cat = win.__AGEnhancer.getSidebarCatalog();
        if (cat && typeof cat === 'object') {
          if (cat.convProjectMap instanceof Map) convProjectMap = cat.convProjectMap;
          if (Array.isArray(cat.projects)) {
            for (const p of cat.projects) {
              if (p && p.id && p.name) projectNameMap[p.id] = p.name;
            }
          }
          dockState = cat.dockState || null;
          if (Array.isArray(cat.conversations)) {
            for (const c of cat.conversations) {
              if (!c || !c.id) continue;
              const rawTitle = String(c.title || c.summary || c.annotations?.title || c.state?.summary || '').trim();
              byId.set(c.id, {
                id: c.id,
                title: isFallbackShortIdTitle(rawTitle, c.id) ? '' : rawTitle,
                projectId: String(c.projectId || ''),
                authoritativeProjectId: String(c.authoritativeProjectId || ''),
                projectName: String(c.projectName || ''),
                workspaceUri: String(c.workspaceUri || ''),
                active: Boolean(c.active),
                domBusy: Boolean(c.domBusy),
                domUnread: Boolean(c.domUnread),
                pinned: Boolean(c.pinned),
                recencyMs: pickFirstActivityTimestampMs(
                  c.recencyMs,
                  c.timeKey,
                  c.updatedAt,
                  c.updateTime,
                  c.lastModifiedTime,
                  c.lastUserInputTime,
                  c.mtime,
                  c.createdAt,
                  c.createTime,
                  c.conversation?.lastModifiedTime,
                  c.conversation?.updatedAt,
                  c.conversation?.state?.updateTime,
                  c.conversation?.metadata?.createTime
                ),
                preview: String(c.preview || c.subtitle || c.lastMessage || c.lastAssistantMessage || c.lastUserMessage || c.snippet || '').trim(),
                stepCount: Number(c.stepCount || c.conversation?.stepCount || c.trajectoryMetadata?.stepCount || 0) || 0,
                isScheduled: Boolean(c.isScheduled),
                hasWaiting: Boolean(c.hasWaiting),
                hasError: Boolean(c.hasError)
              });
            }
          }
        }
      }
    } catch {}

    // DOM fallback (supports standalone tests or early boot before __AGEnhancer attaches)
    if (byId.size === 0 && doc) {
      try {
        const nodes = doc.querySelectorAll('[data-testid="project-header"], [data-testid="conversation-row-sidebar"]');
        let curProjId = '';
        let curProjName = '';
        for (const n of nodes) {
          if (n.getAttribute && n.getAttribute('data-testid') === 'project-header') {
            curProjId = String(n.getAttribute('data-project-id') || '').trim();
            curProjName = String(n.getAttribute('data-project-label') || n.textContent || '').trim();
            if (curProjId && curProjName) projectNameMap[curProjId] = curProjName;
            continue;
          }
          const cid = String(
            n.getAttribute?.('data-cascade-id') ||
              n.getAttribute?.('data-conversation-id') ||
              n.getAttribute?.('data-id') ||
              ''
          ).trim();
          if (!cid || byId.has(cid)) continue;
          const rowProjId = String(n.getAttribute?.('data-project-id') || curProjId || '').trim();
          const rowProjName = String(n.getAttribute?.('data-project-name') || curProjName || '').trim();
          const rawDomTitle = String(n.getAttribute?.('data-title') || n.textContent || '').trim().slice(0, 80);
          byId.set(cid, {
            id: cid,
            title: isFallbackShortIdTitle(rawDomTitle, cid) ? '' : rawDomTitle,
            projectId: rowProjId,
            projectName: rowProjName,
            active: n.getAttribute?.('data-active') === 'true' || n.getAttribute?.('aria-current') === 'page',
            domBusy: n.getAttribute?.('data-busy') === 'true' || Boolean(n.querySelector?.('[data-testid="status-loading-spinner"]')),
            domUnread: n.getAttribute?.('data-unread') === 'true' || Boolean(n.querySelector?.('[data-testid="status-unread-dot"]')),
            hasWaiting: n.getAttribute?.('data-waiting') === 'true',
            hasError: n.getAttribute?.('data-error') === 'true',
            pinned: n.getAttribute?.('data-pinned') === 'true',
            isScheduled: n.getAttribute?.('data-scheduled') === 'true',
            preview: String(n.getAttribute?.('data-preview') || '').trim(),
            stepCount: Number(n.getAttribute?.('data-step-count') || 0) || 0,
            recencyMs: pickFirstActivityTimestampMs(
              n.getAttribute?.('data-updated-at'),
              n.getAttribute?.('data-last-modified'),
              n.getAttribute?.('data-time-key'),
              n.querySelector?.('time')?.getAttribute?.('datetime')
            )
          });
        }
      } catch {}
    }

    // Merge authoritative ConversationService/ListConversations cache + local overrides
    const unreadSet = new Set(Array.isArray(dockState?.unreadIds) ? dockState.unreadIds : []);
    for (const [cid, rpc] of activityState.rpcCache.byId.entries()) {
      const existing = byId.get(cid);
      const rpcTitle = String(rpc.title || '').trim();
      if (existing) {
        if (isFallbackShortIdTitle(existing.title, cid) && rpcTitle) {
          existing.title = rpcTitle;
        }
        if (!existing.projectId && rpc.projectId) existing.projectId = rpc.projectId;
        if (!existing.projectName && rpc.projectName) existing.projectName = rpc.projectName;
        if (!existing.workspaceUri && rpc.workspaceUri) existing.workspaceUri = rpc.workspaceUri;
        if (rpc.preview && (!existing.preview || rpc.previewFetchedAt > 0)) existing.preview = rpc.preview;
        if ((!existing.stepCount || existing.stepCount <= 0) && rpc.stepCount > 0) existing.stepCount = rpc.stepCount;
        if (rpc.recencyMs && (!existing.recencyMs || rpc.recencyMs > existing.recencyMs)) {
          existing.recencyMs = rpc.recencyMs;
        }
        if (rpc.isPinned) existing.pinned = true;
        if (rpc.isScheduled) existing.isScheduled = true;
        if (rpc.isArchived) existing.isArchived = true;
      } else {
        byId.set(cid, {
          id: cid,
          title: rpcTitle,
          projectId: rpc.projectId,
          projectName: rpc.projectName,
          workspaceUri: rpc.workspaceUri || '',
          preview: rpc.preview,
          stepCount: Number(rpc.stepCount || 0) || 0,
          recencyMs: rpc.recencyMs,
          pinned: rpc.isPinned,
          isArchived: rpc.isArchived,
          isScheduled: rpc.isScheduled
        });
      }
    }

    const out = [];
    for (const item of byId.values()) {
      const cid = item.id;
      const customTitle = typeof activityState.titles[cid] === 'string' ? activityState.titles[cid].trim() : '';
      const resolvedTitle = !isFallbackShortIdTitle(item.title, cid) ? String(item.title).trim() : cid.slice(0, 8);
      const isPinned = Object.prototype.hasOwnProperty.call(activityState.pinnedMap, cid)
        ? Boolean(activityState.pinnedMap[cid])
        : Boolean(item.pinned || item.isPinned);
      const isArchived = Object.prototype.hasOwnProperty.call(activityState.archivedMap, cid)
        ? Boolean(activityState.archivedMap[cid])
        : Boolean(item.isArchived);
      const isUnread = Object.prototype.hasOwnProperty.call(activityState.unreadMap, cid)
        ? Boolean(activityState.unreadMap[cid])
        : Boolean(item.domUnread || item.isUnread || unreadSet.has(cid));
      const effectiveRecencyMs = item.recencyMs > 0
        ? item.recencyMs
        : ((item.active || item.isActive || item.domBusy) ? Date.now() : 0);
      out.push(
        Object.assign({}, item, {
          title: customTitle || resolvedTitle,
          projectLabel: resolveActivityProjectLabel(item, convProjectMap, projectNameMap, loc),
          recencyMs: effectiveRecencyMs,
          isPinned,
          pinned: isPinned,
          isArchived,
          isUnread
        })
      );
    }
    return out;
  }

  function closeActivityContextMenu() {
    removeElementById('ag-activity-ctx-menu');
  }

  function commitActivityRename(cid, nextTitle) {
    const clean = String(nextTitle || '').trim().slice(0, 120);
    activityState.editingId = null;
    if (cid && clean) {
      activityState.titles[cid] = clean;
      writeActivityStorageJson(STORAGE_KEY_AV_TITLES, activityState.titles);
      void callHostBridge('/save-conversation-title', { conversationId: cid, title: clean });
    }
    renderActivityView();
  }

  function reorderActivityCards(dragId, targetId) {
    if (!dragId || !targetId || dragId === targetId) return;
    const items = collectActivityItems().filter((it) => !it.isArchived);
    const ids = items.map((it) => it.id);
    const merged = [];
    for (const oid of activityState.order) {
      if (ids.includes(oid) && !merged.includes(oid)) merged.push(oid);
    }
    for (const id of ids) {
      if (!merged.includes(id)) merged.push(id);
    }
    const fromIdx = merged.indexOf(dragId);
    const toIdx = merged.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    merged.splice(fromIdx, 1);
    merged.splice(toIdx, 0, dragId);
    activityState.order = merged;
    writeActivityStorageJson(STORAGE_KEY_AV_ORDER, merged);
    renderActivityView();
  }

  function toggleActivityPin(cid, curPinned) {
    if (!cid) return;
    activityState.pinnedMap[cid] = !curPinned;
    writeActivityStorageJson(STORAGE_KEY_AV_PINNED, activityState.pinnedMap);
    renderActivityView();
  }

  function toggleActivityUnread(cid, curUnread) {
    if (!cid) return;
    activityState.unreadMap[cid] = !curUnread;
    writeActivityStorageJson(STORAGE_KEY_AV_UNREAD, activityState.unreadMap);
    renderActivityView();
  }

  function archiveActivityConversation(cid) {
    if (!cid) return;
    activityState.archivedMap[cid] = true;
    writeActivityStorageJson(STORAGE_KEY_AV_ARCHIVED, activityState.archivedMap);
    renderActivityView();
  }

  function openActivityConversation(cid) {
    if (!cid) return;
    activityState.unreadMap[cid] = false;
    writeActivityStorageJson(STORAGE_KEY_AV_UNREAD, activityState.unreadMap);
    try {
      if (win && win.__AGEnhancer && typeof win.__AGEnhancer.switchToConversation === 'function') {
        void win.__AGEnhancer.switchToConversation(cid, { fastSwitch: true });
      } else if (doc) {
        const nativeRow = doc.querySelector(
          '[data-testid="conversation-row-sidebar"][data-cascade-id="' + cid + '"], [data-testid="conversation-row-sidebar"][data-conversation-id="' + cid + '"]'
        );
        if (nativeRow && typeof nativeRow.click === 'function') nativeRow.click();
      }
    } catch {}
    renderActivityView();
  }

  function openActivityContextMenu(card, ev) {
    if (!doc || !card) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeActivityContextMenu();
    const cid = card.getAttribute('data-cascade-id') || '';
    if (!cid) return;
    const isPinned = card.getAttribute('data-pinned') === 'true';
    const isUnread = card.getAttribute('data-unread') === 'true';
    const s = getStrings();

    const menu = doc.createElement('div');
    menu.id = 'ag-activity-ctx-menu';
    menu.setAttribute('data-ag-enhancer', 'codex');
    menu.style.left = Math.max(8, Number(ev.clientX || 12)) + 'px';
    menu.style.top = Math.max(8, Number(ev.clientY || 12)) + 'px';
    menu.innerHTML =
      '<button type="button" data-av-ctx="pin">' + escHtml(isPinned ? s.activityActUnpin : s.activityActPin) + '</button>' +
      '<button type="button" data-av-ctx="unread">' + escHtml(isUnread ? s.activityActMarkRead : s.activityActMarkUnread) + '</button>' +
      '<button type="button" data-av-ctx="rename">' + escHtml(s.activityActRename) + '</button>' +
      '<button type="button" data-av-ctx="archive">' + escHtml(s.activityActArchive) + '</button>';

    menu.addEventListener('click', (mev) => {
      const btn = mev.target?.closest?.('[data-av-ctx]');
      if (!btn) return;
      mev.preventDefault();
      mev.stopPropagation();
      const act = btn.getAttribute('data-av-ctx');
      closeActivityContextMenu();
      if (act === 'pin') toggleActivityPin(cid, isPinned);
      else if (act === 'unread') toggleActivityUnread(cid, isUnread);
      else if (act === 'archive') archiveActivityConversation(cid);
      else if (act === 'rename') {
        activityState.editingId = cid;
        renderActivityView();
      }
    });
    doc.body?.appendChild?.(menu);
  }

  function ensureActivityStyleTag() {
    ensureStyleTag('ag-codex-activity-style', ACTIVITY_CSS);
  }

  function syncActivityToggleMount() {
    if (disposed || !doc) return null;
    if (!currentConfig.activityViewToggle) {
      removeElementById('ag-activity-toggle-btn');
      return null;
    }
    const searchBtn = doc.querySelector('[data-testid="sidebar-search-button"]');
    const sidebarToggle = doc.querySelector('[data-testid="sidebar-toggle"]');
    const parent = (searchBtn && searchBtn.parentElement) || (sidebarToggle && sidebarToggle.parentElement);
    if (!parent) return null;

    ensureActivityStyleTag();

    let btn = doc.getElementById('ag-activity-toggle-btn');
    if (!btn) {
      btn = doc.createElement('button');
      btn.type = 'button';
      btn.id = 'ag-activity-toggle-btn';
      btn.setAttribute('data-testid', 'ag-activity-toggle-button');
      btn.setAttribute('data-ag-enhancer', 'codex');
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        setActivityViewOpen(!activityState.open);
      });
    }
    const s = getStrings();
    const shortcutLabel = detectedOs === 'darwin' ? '⌥⌘U' : 'Ctrl+Alt+U';
    const activeStr = activityState.open ? 'true' : 'false';
    const labelText = activityState.open ? s.toggleProjectView : s.toggleActivityView;
    const titleText = labelText + ' (' + shortcutLabel + ')';
    const hasAttn = collectActivityItems().some((it) => !it.isArchived && classifyActivityAttention(it) !== 'idle');
    const attnKey = hasAttn ? '1' : '0';

    if (btn.getAttribute('data-ag-enhancer') !== 'codex') btn.setAttribute('data-ag-enhancer', 'codex');
    if (btn.getAttribute('data-active') !== activeStr) btn.setAttribute('data-active', activeStr);
    if (btn.getAttribute('aria-pressed') !== activeStr) btn.setAttribute('aria-pressed', activeStr);
    if (btn.getAttribute('title') !== titleText) btn.setAttribute('title', titleText);
    if (btn.getAttribute('aria-label') !== labelText) btn.setAttribute('aria-label', labelText);
    if (btn.__agToggleAttnKey !== attnKey || !btn.innerHTML) {
      btn.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M3 12h4l3-7 4 14 3-7h4"></path></svg>' +
        (hasAttn ? '<span class="ag-av-toggle-dot"></span>' : '');
      btn.__agToggleAttnKey = attnKey;
    }

    if (searchBtn && searchBtn.parentElement === parent) {
      if (btn.parentElement !== parent || btn.nextElementSibling !== searchBtn) {
        try { parent.insertBefore(btn, searchBtn); } catch { return null; }
      }
    } else if (btn.parentElement !== parent) {
      try { parent.appendChild(btn); } catch { return null; }
    }
    return btn;
  }

  function ensureActivityPanelContainer() {
    if (disposed || !doc) return null;
    const listEl = doc.querySelector('[data-testid="conversation-list-sidebar"]');
    const parent = listEl && listEl.parentElement;
    if (!listEl || !parent) return null;

    ensureActivityStyleTag();

    let panel = doc.getElementById('ag-activity-view');
    if (!panel) {
      panel = doc.createElement('div');
      panel.id = 'ag-activity-view';
      panel.setAttribute('role', 'region');
      panel.setAttribute('data-ag-enhancer', 'codex');
      panel.setAttribute('aria-label', getStrings().activityView);

      panel.addEventListener('click', (ev) => {
        const chip = ev.target?.closest?.('[data-av-filter]');
        if (chip) {
          ev.preventDefault();
          ev.stopPropagation();
          activityState.filter = chip.getAttribute('data-av-filter') || 'all';
          renderActivityView();
          return;
        }
        const previewBtn = ev.target?.closest?.('#ag-av-preview-toggle');
        if (previewBtn) {
          ev.preventDefault();
          ev.stopPropagation();
          activityState.showPreviews = !activityState.showPreviews;
          updateConfig({ activityPreviewExpanded: activityState.showPreviews }, { persist: true, broadcast: true });
          renderActivityView();
          return;
        }
        const backBtn = ev.target?.closest?.('#ag-av-switch-project');
        if (backBtn) {
          ev.preventDefault();
          ev.stopPropagation();
          setActivityViewOpen(false);
          return;
        }
        const actBtn = ev.target?.closest?.('[data-av-act]');
        if (actBtn) {
          ev.preventDefault();
          ev.stopPropagation();
          const act = actBtn.getAttribute('data-av-act');
          const cid = actBtn.getAttribute('data-cascade-id');
          if (act === 'pin') toggleActivityPin(cid, actBtn.getAttribute('data-pinned') === 'true');
          else if (act === 'unread') toggleActivityUnread(cid, actBtn.getAttribute('data-unread') === 'true');
          else if (act === 'archive') archiveActivityConversation(cid);
          return;
        }
        if (ev.target?.closest?.('.ag-av-rename-input')) return;
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (card) {
          ev.preventDefault();
          ev.stopPropagation();
          openActivityConversation(card.getAttribute('data-cascade-id'));
        }
      });

      panel.addEventListener('dblclick', (ev) => {
        const titleEl = ev.target?.closest?.('.ag-av-card-title[data-cascade-id]');
        if (!titleEl) return;
        ev.preventDefault();
        ev.stopPropagation();
        activityState.editingId = titleEl.getAttribute('data-cascade-id');
        renderActivityView();
      });

      panel.addEventListener('keydown', (ev) => {
        const input = ev.target?.closest?.('.ag-av-rename-input[data-cascade-id]');
        if (!input) return;
        if (ev.key === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          commitActivityRename(input.getAttribute('data-cascade-id'), input.value);
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          activityState.editingId = null;
          renderActivityView();
        }
      });

      panel.addEventListener('contextmenu', (ev) => {
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (card) openActivityContextMenu(card, ev);
      });

      panel.addEventListener('dragstart', (ev) => {
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (!card) return;
        activityState.draggingId = card.getAttribute('data-cascade-id');
        card.setAttribute('data-dragging', 'true');
        try { ev.dataTransfer?.setData?.('text/plain', activityState.draggingId || ''); } catch {}
      });

      panel.addEventListener('dragover', (ev) => {
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (!card || !activityState.draggingId) return;
        ev.preventDefault();
        card.setAttribute('data-drop-target', 'true');
      });

      panel.addEventListener('dragleave', (ev) => {
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (card) card.removeAttribute('data-drop-target');
      });

      panel.addEventListener('drop', (ev) => {
        const card = ev.target?.closest?.('.ag-av-card[data-cascade-id]');
        if (!card) return;
        ev.preventDefault();
        card.removeAttribute('data-drop-target');
        const targetId = card.getAttribute('data-cascade-id');
        const dragId = activityState.draggingId || (ev.dataTransfer?.getData?.('text/plain') || '');
        activityState.draggingId = null;
        reorderActivityCards(dragId, targetId);
      });

      panel.addEventListener('dragend', () => {
        activityState.draggingId = null;
      });
    }

    if (panel.parentElement !== parent) {
      try {
        parent.appendChild(panel);
      } catch {
        return null;
      }
    }
    return panel;
  }

  function renderActivityCardHtml(it, s) {
    const statusLabelMap = {
      waiting: s.activityStatusWaiting,
      error: s.activityStatusError,
      active: s.activityStatusActive,
      unread: s.activityStatusUnread
    };
    const statusText = statusLabelMap[it.attentionState] || '';
    const isEditing = activityState.editingId === it.id;
    const titleHtml = isEditing
      ? '<input type="text" class="ag-av-rename-input" data-cascade-id="' + escHtml(it.id) + '" value="' + escHtml(it.title) + '" />'
      : '<span class="ag-av-card-title" data-cascade-id="' + escHtml(it.id) + '" title="' + escHtml(it.title) + '">' + escHtml(it.title) + '</span>';
    const realPreview = String(it.preview || '').replace(/\s+/g, ' ').trim();
    const isLoadingPreview = !realPreview && activityState.showPreviews && activityState.previewLoadingIds.has(it.id);
    const previewHtml = activityState.showPreviews
      ? (realPreview
          ? '<div class="ag-av-preview">' + escHtml(realPreview) + '</div>'
          : (isLoadingPreview
              ? '<div class="ag-av-preview" data-preview-kind="loading">' + escHtml(s.activityPreviewLoading) + '</div>'
              : ''))
      : '';
    return (
      '<div class="ag-av-card" draggable="true" data-cascade-id="' + escHtml(it.id) +
      '" data-selected="' + (it.active ? 'true' : 'false') +
      '" data-pinned="' + (it.isPinned ? 'true' : 'false') +
      '" data-unread="' + (it.isUnread ? 'true' : 'false') +
      '" data-attention="' + escHtml(it.attentionState) + '">' +
      '<div class="ag-av-card-top">' +
      '<span class="ag-av-dot" data-state="' + escHtml(it.attentionState) + '"></span>' +
      titleHtml +
      '</div>' +
      '<div class="ag-av-card-meta">' +
      '<span class="ag-av-proj-badge">' + escHtml(it.projectLabel || s.activityUnpairedProject) + '</span>' +
      (statusText ? '<span class="ag-av-status-tag" data-state="' + escHtml(it.attentionState) + '">' + escHtml(statusText) + '</span>' : '') +
      '</div>' +
      previewHtml +
      '<div class="ag-av-card-actions">' +
      '<button type="button" class="ag-av-act-btn" data-av-act="pin" data-cascade-id="' + escHtml(it.id) + '" data-pinned="' + (it.isPinned ? 'true' : 'false') + '">' + escHtml(it.isPinned ? s.activityActUnpin : s.activityActPin) + '</button>' +
      '<button type="button" class="ag-av-act-btn" data-av-act="unread" data-cascade-id="' + escHtml(it.id) + '" data-unread="' + (it.isUnread ? 'true' : 'false') + '">' + escHtml(it.isUnread ? s.activityActMarkRead : s.activityActMarkUnread) + '</button>' +
      '<button type="button" class="ag-av-act-btn" data-av-act="archive" data-cascade-id="' + escHtml(it.id) + '">' + escHtml(s.activityActArchive) + '</button>' +
      '</div>' +
      '</div>'
    );
  }

  function renderActivitySectionHtml(key, title, items, s) {
    if (!items || items.length === 0) return '';
    return (
      '<section class="ag-av-section" data-av-section="' + escHtml(key) + '">' +
      '<div class="ag-av-section-hdr"><span>' + escHtml(title) + ' (' + items.length + ')</span></div>' +
      items.map((it) => renderActivityCardHtml(it, s)).join('') +
      '</section>'
    );
  }

  function renderActivityView(options = {}) {
    if (disposed || !doc) return;
    syncActivityToggleMount();
    if (!activityState.open) return;
    const panel = ensureActivityPanelContainer();
    if (!panel) return;
    const s = getStrings();
    const items = collectActivityItems();
    const grouped = groupActivityItems(items, {
      filter: activityState.filter,
      customOrder: activityState.order
    });
    if (activityState.showPreviews && !options?.skipHydrate) {
      const orderedVisible = [
        ...grouped.pending,
        ...grouped.pinned,
        ...grouped.today,
        ...grouped.yesterday,
        ...grouped.earlier
      ];
      void hydrateActivityPreviews(orderedVisible);
    }

    const chips = [
      { id: 'all', label: s.activityChipAll },
      { id: 'priority', label: s.activityChipPriority },
      { id: 'pinned', label: s.activityChipPinned },
      { id: 'scheduled', label: s.activityChipScheduled },
      { id: 'unread', label: s.activityChipUnread }
    ];
    const chipsHtml = chips
      .map(
        (c) =>
          '<button type="button" class="ag-av-chip" data-av-filter="' + c.id +
          '" data-active="' + (activityState.filter === c.id ? 'true' : 'false') + '">' +
          escHtml(c.label) + '</button>'
      )
      .join('');

    const sectionsHtml =
      renderActivitySectionHtml('pending', s.activityPending, grouped.pending, s) +
      renderActivitySectionHtml('pinned', s.activityPinned, grouped.pinned, s) +
      renderActivitySectionHtml('today', s.activityToday, grouped.today, s) +
      renderActivitySectionHtml('yesterday', s.activityYesterday, grouped.yesterday, s) +
      renderActivitySectionHtml('earlier', s.activityEarlier, grouped.earlier, s);

    if (panel.getAttribute('aria-label') !== s.activityView) {
      panel.setAttribute('aria-label', s.activityView);
    }
    const nextHtml =
      '<div class="ag-av-topbar">' +
      '<span class="ag-av-title">' + escHtml(s.activityView) + '</span>' +
      '<div class="ag-av-top-actions">' +
      '<button type="button" id="ag-av-preview-toggle" class="ag-av-mini-btn" data-active="' + (activityState.showPreviews ? 'true' : 'false') + '">' +
      escHtml(activityState.showPreviews ? s.activityFoldPreview : s.activityShowPreview) +
      '</button>' +
      '<button type="button" id="ag-av-switch-project" class="ag-av-mini-btn">' + escHtml(s.projectView) + '</button>' +
      '</div></div>' +
      '<div class="ag-av-chips">' + chipsHtml + '</div>' +
      '<div class="ag-av-hint">' + escHtml(s.activityHint) + '</div>' +
      '<div class="ag-av-list">' +
      (sectionsHtml || '<div class="ag-av-empty">' + escHtml(s.activityEmpty) + '</div>') +
      '</div>';
    if (panel.__agLastRenderHtml !== nextHtml || !panel.innerHTML) {
      panel.innerHTML = nextHtml;
      panel.__agLastRenderHtml = nextHtml;
    }

    if (activityState.editingId) {
      const inp = panel.querySelector?.('.ag-av-rename-input');
      if (inp && typeof inp.focus === 'function') inp.focus();
    }
  }

  function setActivityViewOpen(nextOpen) {
    if (disposed || !doc) return false;
    const open = Boolean(nextOpen);
    activityState.open = open;
    if (doc.documentElement) {
      if (open) doc.documentElement.setAttribute('data-ag-activity-open', 'true');
      else doc.documentElement.removeAttribute('data-ag-activity-open');
    }
    closeActivityContextMenu();
    if (open) {
      ensureActivityPanelContainer();
      renderActivityView();
      void refreshActivityListConversations(false);
    } else {
      syncActivityToggleMount();
    }
    return activityState.open;
  }

  function onActivityKeydown(ev) {
    if (disposed) return;
    if (isToggleActivityShortcut(ev, detectedOs)) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      setActivityViewOpen(!activityState.open);
    }
  }

  function onActivityDocClick(ev) {
    if (disposed) return;
    if (!ev?.target?.closest?.('#ag-activity-ctx-menu')) {
      closeActivityContextMenu();
    }
  }

  function cleanupActivityViewDom() {
    activityState.open = false;
    activityState.editingId = null;
    if (activityRenderTimer) { clearTimeout(activityRenderTimer); activityRenderTimer = null; }
    if (activityToggleTimer) { clearTimeout(activityToggleTimer); activityToggleTimer = null; }
    if (activityHydrateRenderTimer) { clearTimeout(activityHydrateRenderTimer); activityHydrateRenderTimer = null; }
    activityState.previewLoadingIds.clear();
    closeActivityContextMenu();
    removeElementById('ag-activity-view');
    removeElementById('ag-activity-toggle-btn');
    removeElementById('ag-codex-activity-style');
    if (doc && doc.documentElement) {
      try { doc.documentElement.removeAttribute('data-ag-activity-open'); } catch {}
    }
  }

  /* ============================================================================
   * 9. Embedded Native Settings Tab (Part 75, adapted for Suite Codex UI)
   * ============================================================================ */

  let scanTimer = null;
  let saveBadgeTimer = null;
  let savedUntil = 0;
  let activeDlg = null;
  let activeSidebar = null;
  let boundSidebarClick = null;
  let settingsTabOpen = false;
  let settingsScrollTop = 0;
  let settingsObserver = null;

  let cachedDetectedFonts = null;
  let settingsFontsRequest = null;

  function detectAvailableFonts() {
    if (cachedDetectedFonts) return cachedDetectedFonts;
    const bundled = new Set();
    try {
      if (doc && doc.fonts && typeof doc.fonts[Symbol.iterator] === 'function') {
        for (const f of doc.fonts) {
          if (f && f.family) bundled.add(String(f.family).replace(/^["']|["']$/g, '').trim());
        }
      }
    } catch {}

    let hasFont = (name) => bundled.has(name);
    try {
      const canvas = doc?.createElement ? doc.createElement('canvas') : null;
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (ctx) {
        const sample = 'mmmmmmmmmmlli中文測試12345';
        const measure = (font) => {
          ctx.font = '72px ' + font;
          return ctx.measureText(sample).width;
        };
        const baseMono = measure('monospace');
        const baseSans = measure('sans-serif');
        const baseSerif = measure('serif');
        hasFont = (name) => {
          if (bundled.has(name)) return true;
          const q = JSON.stringify(name);
          return (
            measure(q + ',monospace') !== baseMono ||
            measure(q + ',sans-serif') !== baseSans ||
            measure(q + ',serif') !== baseSerif
          );
        };
      }
    } catch {}

    const sansCandidates = [
      'Inter',
      'Google Sans',
      'PingFang TC',
      'PingFang SC',
      'Hiragino Sans GB',
      'Microsoft JhengHei UI',
      'Microsoft YaHei UI',
      'Microsoft YaHei',
      'Segoe UI',
      'LXGW WenKai',
      'LXGW WenKai Screen',
      'HarmonyOS Sans TC',
      'HarmonyOS Sans SC',
      'Noto Sans TC',
      'Noto Sans SC',
      'Noto Sans CJK TC',
      'Noto Sans CJK SC',
      'Source Han Sans TC',
      'Source Han Sans SC',
      'Helvetica Neue',
      'Georgia'
    ];
    const monoCandidates = [
      'Google Sans Code',
      'SF Mono',
      'JetBrains Mono',
      'Fira Code',
      'Maple Mono',
      'Maple Mono NF CN',
      'Cascadia Code',
      'Cascadia Mono',
      'Iosevka',
      'SFMono-Regular',
      'Menlo',
      'Monaco',
      'Consolas',
      'Source Code Pro',
      'IBM Plex Mono',
      'Roboto Mono',
      'Hack',
      'MesloLGS NF',
      'DejaVu Sans Mono'
    ];

    const sans = sansCandidates.filter(hasFont);
    const mono = monoCandidates.filter(hasFont);
    for (const b of bundled) {
      if (/mono|code|consol/i.test(b)) {
        if (!mono.includes(b)) mono.push(b);
      } else if (!sans.includes(b)) {
        sans.push(b);
      }
    }
    cachedDetectedFonts = {
      sans: sans.length > 0 ? sans : ['Inter', 'Google Sans'],
      mono: mono.length > 0 ? mono : ['SF Mono', 'Menlo', 'Consolas']
    };
    return cachedDetectedFonts;
  }

  function listSettingsFonts() {
    if (!settingsFontsRequest) {
      const detected = detectAvailableFonts();
      const unique = (names) => Array.from(new Map(
        names.filter(Boolean).map((name) => [String(name).toLowerCase(), String(name)])
      ).values());
      settingsFontsRequest = callHostBridge('/list-fonts', {}, 'listFonts').then((installed) => ({
        sans: unique(detected.sans.concat(installed?.sans || installed?.fonts || [])),
        mono: unique(detected.mono.concat(installed?.mono || []))
      }));
      void settingsFontsRequest.then(() => {
        if (!win.__AGContextMeterLive && !win.contextMeterAPI) settingsFontsRequest = null;
      });
    }
    return settingsFontsRequest;
  }

  function flashSavedBadge() {
    savedUntil = Date.now() + 1800;
    const badge = doc?.getElementById?.('ag-s-hot-badge');
    if (badge) {
      badge.hidden = false;
      if (saveBadgeTimer) clearTimeout(saveBadgeTimer);
      saveBadgeTimer = setTimeout(() => {
        saveBadgeTimer = null;
        const b = doc?.getElementById?.('ag-s-hot-badge');
        if (b) b.hidden = true;
      }, 1800);
    }
  }

  function commitSettingsUpdate(patch) {
    const paneEl = doc?.getElementById?.('ag-settings-pane');
    if (paneEl) settingsScrollTop = paneEl.scrollTop;
    savedUntil = Date.now() + 1800;
    updateConfig(patch, { persist: true, broadcast: true });
    flashSavedBadge();
  }

  function openFullSuiteSettings() {
    try {
      const closeBtn =
        (activeDlg && activeDlg.querySelector('[data-testid="settings-close-button"], [aria-label="Close"], [aria-label="關閉"], [aria-label="关闭"]')) ||
        doc?.querySelector?.('[role="dialog"] [data-testid="settings-close-button"], [role="dialog"] [aria-label="Close"], [role="dialog"] [aria-label="關閉"], [role="dialog"] [aria-label="关闭"]');
      if (closeBtn && typeof closeBtn.click === 'function') {
        closeBtn.click();
      } else if (doc) {
        const escEv = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
        (activeDlg || doc).dispatchEvent(escEv);
      }
    } catch {}

    setTimeout(() => {
      try {
        if (typeof win.__AGContextMeter?.openSettings === 'function') {
          win.__AGContextMeter.openSettings('appearance');
          return;
        }
      } catch {}
      try {
        const host = doc?.getElementById?.('ag-context-meter');
        const btn = host?.shadowRoot?.getElementById?.('badge-settings');
        if (btn && typeof btn.click === 'function') btn.click();
      } catch {}
    }, 60);
  }

  function renderPane() {
    if (disposed || !doc) return;
    const s = getStrings();
    const navBtn = doc.getElementById('ag-settings-nav-btn');
    if (navBtn) {
      const lbl = navBtn.querySelector('.ag-s-nav-label');
      if (lbl) lbl.textContent = s.navTitle;
    }

    const pane = doc.getElementById('ag-settings-pane');
    if (!pane) return;

    const cfg = currentConfig;
    const quotaSidebarOn = cfg.quotaSidebar !== false;
    const savedActive = Boolean(savedUntil && Date.now() < savedUntil);
    const prevScroll = pane.scrollTop || settingsScrollTop || 0;

    pane.innerHTML =
      '<div class="ag-s-header">' +
      '<div class="ag-s-title-row">' +
      '<div class="ag-s-title-left">' +
      '<h2 class="ag-s-title">' +
      escHtml(s.pageTitle) +
      '</h2>' +
      '<span id="ag-s-hot-badge" class="ag-s-hot-badge"' +
      (savedActive ? '' : ' hidden') +
      '>' +
      escHtml(s.savedBadge) +
      '</span>' +
      '</div>' +
      '<button type="button" id="ag-s-open-suite" class="ag-s-hdr-link">' +
      '<span>' +
      escHtml(s.openFullSettings) +
      '</span>' +
      '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h7v7M13 3L6 10"/></svg>' +
      '</button>' +
      '</div>' +
      '</div>' +
      '<div class="ag-s-sections">' +
      '<div class="ag-s-card">' +
      '<div class="ag-s-row">' +
      '<div class="ag-s-row-main">' +
      '<div class="ag-s-row-info"><label class="ag-s-row-label" for="ag-s-sw-quota-sidebar">' +
      escHtml(s.quotaSidebarLbl) +
      '</label><div class="ag-s-row-desc">' +
      escHtml(s.quotaSidebarDesc) +
      '</div></div>' +
      '<input id="ag-s-sw-quota-sidebar" type="checkbox" switch role="switch" class="ag-s-switch" aria-label="' +
      escHtml(s.quotaSidebarLbl) +
      '" ' +
      (quotaSidebarOn ? 'checked' : '') +
      ' /></div></div></div></div>';

    if (prevScroll > 0) pane.scrollTop = prevScroll;

    if (savedActive) {
      if (saveBadgeTimer) clearTimeout(saveBadgeTimer);
      const remain = Math.max(100, savedUntil - Date.now());
      saveBadgeTimer = setTimeout(() => {
        saveBadgeTimer = null;
        const b = doc?.getElementById?.('ag-s-hot-badge');
        if (b) b.hidden = true;
      }, remain);
    }
  }

  function setCodexTabOpen(open) {
    settingsTabOpen = Boolean(open);
    if (activeDlg) {
      if (open) {
        activeDlg.setAttribute('data-ag-codex-settings-open', '1');
      } else {
        activeDlg.removeAttribute('data-ag-codex-settings-open');
      }
    }
    if (open) renderPane();
  }

  function bindPaneEvents(pane) {
    pane.addEventListener('change', (ev) => {
      const control = ev.target?.closest?.('#ag-s-sw-quota-sidebar');
      if (control) commitSettingsUpdate({ quotaSidebar: Boolean(control.checked) });
    });
    pane.addEventListener('click', (ev) => {
      if (!ev.target?.closest?.('#ag-s-open-suite')) return;
      ev.preventDefault();
      ev.stopPropagation();
      openFullSuiteSettings();
    });
  }

  function tryMountInSettingsModal() {
    if (disposed || !doc) return;
    const sidebar = doc.querySelector('[data-testid="settings-sidebar"]');
    const dlg = sidebar ? sidebar.closest('.settings-modal-container') || sidebar.closest('[role="dialog"]') : null;

    if (!dlg || !sidebar) {
      if (activeDlg) {
        activeDlg = null;
        if (activeSidebar && boundSidebarClick) {
          try { activeSidebar.removeEventListener('click', boundSidebarClick, true); } catch {}
        }
        activeSidebar = null;
        boundSidebarClick = null;
        settingsTabOpen = false;
        settingsScrollTop = 0;
      }
      return;
    }

    ensureStyleTag('ag-codex-settings-style', SETTINGS_CSS);

    const listRoot = sidebar.firstElementChild;
    const firstNavGroup =
      listRoot &&
      (Array.from(listRoot.children).find((el) => el.querySelector && el.querySelector('[data-testid^="settings-nav-item-"]')) ||
        listRoot.children[1]);
    const splitRow = sidebar.closest('.relative.flex.w-full.h-full') || dlg.querySelector('.relative.flex.w-full.h-full');
    const rightPane = splitRow && splitRow.children && splitRow.children[1];
    if (!firstNavGroup || !rightPane) return;

    let justMounted = activeDlg !== dlg;
    activeDlg = dlg;
    rightPane.setAttribute('data-ag-settings-right-pane', '1');

    if (activeSidebar !== sidebar) {
      if (activeSidebar && boundSidebarClick) {
        try { activeSidebar.removeEventListener('click', boundSidebarClick, true); } catch {}
      }
      activeSidebar = sidebar;
      boundSidebarClick = (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (btn && btn.id !== 'ag-settings-nav-btn' && settingsTabOpen) {
          setCodexTabOpen(false);
        }
      };
      sidebar.addEventListener('click', boundSidebarClick, true);
    }

    let divider = doc.getElementById('ag-settings-nav-divider');
    if (!divider) {
      divider = doc.createElement('div');
      divider.id = 'ag-settings-nav-divider';
      divider.setAttribute('data-ag-enhancer', 'codex');
    } else if (divider.getAttribute('data-ag-enhancer') !== 'codex') {
      divider.setAttribute('data-ag-enhancer', 'codex');
    }
    if (divider.parentElement !== firstNavGroup) {
      firstNavGroup.appendChild(divider);
      justMounted = true;
    }

    let navWrap = doc.getElementById('ag-settings-nav-wrap');
    if (!navWrap) {
      navWrap = doc.createElement('div');
      navWrap.id = 'ag-settings-nav-wrap';
      navWrap.className = 'relative group/nav-item';
      navWrap.setAttribute('data-ag-enhancer', 'codex');
      const btn = doc.createElement('button');
      btn.id = 'ag-settings-nav-btn';
      btn.type = 'button';
      btn.setAttribute('data-testid', 'settings-nav-item-CodexTheme');
      btn.innerHTML = '<span class="ag-s-nav-label"></span>';
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        setCodexTabOpen(true);
      });
      navWrap.appendChild(btn);
      justMounted = true;
    } else if (navWrap.getAttribute('data-ag-enhancer') !== 'codex') {
      navWrap.setAttribute('data-ag-enhancer', 'codex');
    }
    if (navWrap.parentElement !== firstNavGroup) {
      firstNavGroup.appendChild(navWrap);
      justMounted = true;
    }

    let pane = doc.getElementById('ag-settings-pane');
    if (!pane) {
      pane = doc.createElement('div');
      pane.id = 'ag-settings-pane';
      pane.setAttribute('data-ag-enhancer', 'codex');
      bindPaneEvents(pane);
      justMounted = true;
    } else if (pane.getAttribute('data-ag-enhancer') !== 'codex') {
      pane.setAttribute('data-ag-enhancer', 'codex');
    }
    if (pane.parentElement !== rightPane) {
      rightPane.appendChild(pane);
      justMounted = true;
    }

    if (justMounted) {
      renderPane();
      if (settingsTabOpen) {
        activeDlg.setAttribute('data-ag-codex-settings-open', '1');
      }
    }
  }

  function scheduleSettingsScan(delayMs) {
    if (disposed || scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      tryMountInSettingsModal();
    }, delayMs);
  }

  function onSettingsDocClick(ev) {
    if (disposed || !doc) return;
    if (ev.target && ev.target.closest && ev.target.closest('[data-testid="settings-button"]')) {
      scheduleSettingsScan(40);
      setTimeout(() => { if (!disposed) tryMountInSettingsModal(); }, 160);
    }
  }

  /* ============================================================================
   * 10. Lifecycle Boot & Dispose
   * ============================================================================ */

  function cleanupSettingsDom() {
    if (!doc) return;
    try {
      for (const id of [
        'ag-settings-nav-divider',
        'ag-settings-nav-wrap',
        'ag-settings-pane',
        'ag-codex-settings-style'
      ]) {
        const el = doc.getElementById(id);
        if (el) el.remove();
      }
      doc.querySelectorAll('[data-ag-codex-settings-open]').forEach((el) => {
        el.removeAttribute('data-ag-codex-settings-open');
      });
      doc.querySelectorAll('[data-ag-settings-right-pane]').forEach((el) => {
        el.removeAttribute('data-ag-settings-right-pane');
      });
    } catch {}
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    untapCloudCodeService();
    restoreLocalStoragePresetHook();
    disconnectThemeObserver();

    if (fetchTimer) { clearInterval(fetchTimer); fetchTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (obsTimer) { clearTimeout(obsTimer); obsTimer = null; }
    if (clickCheckTimer) { clearTimeout(clickCheckTimer); clickCheckTimer = null; }
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    if (saveBadgeTimer) { clearTimeout(saveBadgeTimer); saveBadgeTimer = null; }
    if (activityRenderTimer) { clearTimeout(activityRenderTimer); activityRenderTimer = null; }
    if (activityToggleTimer) { clearTimeout(activityToggleTimer); activityToggleTimer = null; }
    if (activityHydrateRenderTimer) { clearTimeout(activityHydrateRenderTimer); activityHydrateRenderTimer = null; }
    activityState.previewLoadingIds.clear();

    if (quotaObserver) {
      try { quotaObserver.disconnect(); } catch {}
      quotaObserver = null;
    }
    if (settingsObserver) {
      try { settingsObserver.disconnect(); } catch {}
      settingsObserver = null;
    }

    if (doc) {
      try { doc.removeEventListener('visibilitychange', onQuotaWake); } catch {}
      try { doc.removeEventListener('click', onQuotaDocClick, true); } catch {}
      try { doc.removeEventListener('click', onGuardSettingsClick, true); } catch {}
      try { doc.removeEventListener('click', onSettingsDocClick, true); } catch {}
      try { doc.removeEventListener('click', onActivityDocClick, true); } catch {}
    }
    if (win) {
      try { win.removeEventListener('focus', onQuotaWake); } catch {}
      try { win.removeEventListener('popstate', onQuotaDocClick); } catch {}
      try { win.removeEventListener('keydown', onGuardZoomKeydown, true); } catch {}
      try { win.removeEventListener('keydown', onActivityKeydown, true); } catch {}
      try { win.removeEventListener('ag-suite-prefs-changed', onSuitePrefsChanged); } catch {}
    }
    if (activeSidebar && boundSidebarClick) {
      try { activeSidebar.removeEventListener('click', boundSidebarClick, true); } catch {}
    }
    activeSidebar = null;
    boundSidebarClick = null;
    activeDlg = null;
    settingsTabOpen = false;

    cleanupQuotaDom();
    cleanupActivityViewDom();
    cleanupSettingsDom();
    removeElementById('ag-codex-quota-style');
    removeElementById('ag-codex-theme-style');
    removeElementById('ag-user-fonts');

    if (doc && doc.documentElement) {
      for (const attr of ['data-ag-preset', 'data-ag-theme-mode', 'data-ag-os', 'data-ag-page-type']) {
        try { doc.documentElement.removeAttribute(attr); } catch {}
      }
    }
  }

  // Boot DOM integrations if running in browser/DOM environment
  if (doc) {
    if (doc.body) {
      if (currentConfig.codexTheme) {
        syncCodexThemeModule();
      }
      applyUserFonts(currentConfig.fonts);

      doc.addEventListener('visibilitychange', onQuotaWake);
      doc.addEventListener('click', onQuotaDocClick, true);
      doc.addEventListener('click', onGuardSettingsClick, true);
      doc.addEventListener('click', onSettingsDocClick, true);
      doc.addEventListener('click', onActivityDocClick, true);

      if (win) {
        win.addEventListener('focus', onQuotaWake);
        win.addEventListener('popstate', onQuotaDocClick);
        win.addEventListener('keydown', onGuardZoomKeydown, true);
        win.addEventListener('keydown', onActivityKeydown, true);
        win.addEventListener('ag-suite-prefs-changed', onSuitePrefsChanged);
      }

      if (typeof MutationObserver !== 'undefined') {
        try {
          quotaObserver = new MutationObserver((mutations) => {
            if (disposed) return;
            if (isOnlySelfManagedMutations(mutations)) return;
            if (currentConfig.quotaSidebar) scheduleQuotaObsCheck();
            scheduleActivityObsSync();
          });
          quotaObserver.observe(doc.body, { childList: true, subtree: true });
        } catch {}

        try {
          settingsObserver = new MutationObserver((mutations) => {
            if (disposed) return;
            if (isOnlySelfManagedMutations(mutations)) return;
            if (activeDlg) {
              const navOk = doc.getElementById('ag-settings-nav-wrap');
              const paneOk = doc.getElementById('ag-settings-pane');
              if (!activeDlg.isConnected || !navOk || !navOk.isConnected || !paneOk || !paneOk.isConnected) {
                scheduleSettingsScan(50);
              }
              return;
            }
            if (
              String(win.location?.search || '').includes('settingsOpen=true') ||
              doc.querySelector('[data-testid="settings-sidebar"]')
            ) {
              scheduleSettingsScan(50);
            }
          });
          settingsObserver.observe(doc.body, { childList: true, subtree: true });
        } catch {}
      }

      fetchTimer = setInterval(() => {
        if (disposed || doc.hidden || !currentConfig.quotaSidebar) return;
        const now = Date.now();
        const needForce =
          !lastGroups ||
          hasExpiredQuotaBucket(lastGroups, now) ||
          now - lastForceFetchAt >= FORCE_POLL_INTERVAL_MS;
        void fetchQuota(needForce);
      }, FETCH_INTERVAL_MS);

      tickTimer = setInterval(() => {
        if (disposed || doc.hidden || !currentConfig.quotaSidebar || !lastGroups || lastGroups.length === 0) return;
        renderQuota();
        const now = Date.now();
        if (hasExpiredQuotaBucket(lastGroups, now) && now - lastForceFetchAt >= FORCE_COOLDOWN_MS) {
          void fetchQuota(true);
        }
      }, TICK_INTERVAL_MS);

      if (currentConfig.quotaSidebar) {
        ensureQuotaStyleTag();
        void fetchQuota(false);
      }
      syncActivityToggleMount();
      tryMountInSettingsModal();
    }
    void hydrateConfigFromHost();
  }

  const api = (globalThis.__AGCodexOverlay = {
    version: '1.1.0',
    isAlive: () => !disposed,
    dispose,
    getConfig,
    updateConfig,
    listSettingsFonts,
    refreshQuota: (force) => fetchQuota(Boolean(force), { manual: true }),
    getQuotaSnapshot: () => ({
      groups: lastGroups || [],
      fetchedAtMs: lastFetchAt,
      activeModel: lastModelLabel || getSelectedModelLabel()
    }),
    setActivityViewOpen,
    toggleActivityView: () => setActivityViewOpen(!activityState.open),
    getActivityViewState: () => ({
      open: activityState.open,
      filter: activityState.filter,
      showPreviews: activityState.showPreviews,
      order: [...activityState.order]
    }),
    commitActivityRename,
    reorderActivityCards,
    toggleActivityPin,
    toggleActivityUnread,
    archiveActivityConversation,
    helpers: {
      normalizeQuotaStyle,
      normalizeQuotaOtherStyle,
      normalizeQuotaPoolFilter,
      parseQuotaResetMs,
      parseQuotaBucket,
      parseQuotaSummary,
      formatShortPoolLabel,
      matchActiveQuotaGroupIndex,
      filterQuotaGroupsForDisplay,
      classifyQuotaLevel,
      bucketLevel,
      isWeeklyExhaustedBucket,
      isHorizontalFlexRow,
      resolveQuotaMountTarget,
      computeQuotaSegments,
      computeQuotaDotLevels,
      formatQuotaCountdown,
      formatQuotaResetDetail,
      formatQuotaCountdownLabel,
      formatQuotaModelShort,
      hasExpiredQuotaBucket,
      cleanModelLabel,
      buildUserFontsCss,
      isToggleActivityShortcut,
      parseActivityTimestampMs,
      pickFirstActivityTimestampMs,
      resolveActivityProjectLabel,
      classifyActivityAttention,
      groupActivityItems,
      collectActivityItems,
      refreshActivityListConversations,
      formatActivityRelativeTime,
      buildActivityFallbackPreview,
      cleanActivityPreviewText,
      extractLatestMessagePreviewFromSteps,
      hydrateActivityPreviews,
      seedActivityRpcCacheForTest: (entries) => {
        if (!Array.isArray(entries)) return;
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          if (e && e.id) activityState.rpcCache.byId.set(String(e.id), Object.assign({}, e));
        }
      }
    }
  });

  if (g !== globalThis) {
    g.__AGCodexOverlay = api;
  }
  if (win && win !== g && win !== globalThis) {
    win.__AGCodexOverlay = api;
  }
})();
