  function shouldShowApiRefCost() {
    return typeof host !== 'undefined' && host?.getAttribute
      ? host.getAttribute('data-hide-api-cost') !== 'true'
      : true;
  }

  function positionHeatPopover(anchorX, anchorY) {
    if (!heatPop) return;
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
    const popRect = typeof heatPop.getBoundingClientRect === 'function' ? heatPop.getBoundingClientRect() : null;
    const popW = (popRect && popRect.width > 0) ? popRect.width : 190;
    const popH = (popRect && popRect.height > 0) ? popRect.height : 74;
    const margin = 10;
    const halfW = popW / 2;
    const clampedX = Math.max(halfW + margin, Math.min(vw - halfW - margin, Number(anchorX) || 0));
    const minY = popH + margin + 6;
    const clampedY = Math.max(minY, Math.min(vh - margin, Number(anchorY) || 0));
    heatPop.style.left = `${Math.round(clampedX)}px`;
    heatPop.style.top = `${Math.round(clampedY)}px`;
    heatPop.style.opacity = '1';
  }

  function toggleElementClass(node, className, enabled) {
    if (!node || !className) return;
    if (node.classList) {
      if (enabled) node.classList.add(className);
      else node.classList.remove(className);
    } else {
      const cls = String(node.className || '').split(/\s+/).filter(c => c && c !== className);
      if (enabled) cls.push(className);
      node.className = cls.join(' ');
    }
  }

  function syncDailySelectionAndSummary(list, todayKey) {
    const validSelected = Boolean(selectedHeatDateKey && list.some(x => x.key === selectedHeatDateKey));
    if (!validSelected) selectedHeatDateKey = null;

    for (const entry of currentDailyHeatItems) {
      const isSelected = Boolean(selectedHeatDateKey && entry.key === selectedHeatDateKey);
      toggleElementClass(entry.cell, 'is-selected', isSelected);
      if (isSelected) entry.cell?.setAttribute?.('aria-pressed', 'true');
      else entry.cell?.removeAttribute?.('aria-pressed');
    }

    if (selectedHeatDateKey) {
      updateSummaryBar('daily', [selectedHeatDateKey], {
        scopeLabel: selectedHeatDateKey,
        isCustomSelection: true
      });
      return;
    }

    const todayIdx = list.findIndex(x => x.key === todayKey);
    const defaultKeys = todayIdx >= 0
      ? list.slice(Math.max(0, todayIdx - 6), todayIdx + 1).map(x => x.key)
      : list.slice(-7).map(x => x.key);
    updateSummaryBar('daily', defaultKeys, {
      scopeLabel: todayIdx >= 0 ? '近 7 天' : '窗口末 7 天',
      isCustomSelection: false
    });
  }

  function syncWeeklySelectionAndSummary(weeksData, todayKey) {
    const selectedWeek = selectedHeatWeekStartKey
      ? (weeksData.find(w => w.startKey === selectedHeatWeekStartKey) || null)
      : null;
    if (!selectedWeek) selectedHeatWeekStartKey = null;

    for (const entry of currentWeeklyHeatItems) {
      const isSelected = Boolean(selectedHeatWeekStartKey && entry.startKey === selectedHeatWeekStartKey);
      toggleElementClass(entry.col, 'is-selected', isSelected);
      if (isSelected) entry.col?.setAttribute?.('aria-pressed', 'true');
      else entry.col?.removeAttribute?.('aria-pressed');
    }

    if (selectedWeek) {
      updateSummaryBar('weekly', selectedWeek.dates, {
        scopeLabel: selectedWeek.rangeLabel,
        isCustomSelection: true
      });
      return;
    }

    const todayWeek = weeksData.find(w => w.dates.includes(todayKey)) || null;
    const defaultWeek = todayWeek || weeksData[weeksData.length - 1];
    updateSummaryBar('weekly', defaultWeek ? defaultWeek.dates : [], {
      scopeLabel: todayWeek ? '本周' : '窗口末周',
      isCustomSelection: false
    });
  }

  function resetHeatSummarySelection() {
    selectedHeatDateKey = null;
    selectedHeatWeekStartKey = null;
    hidePopover();
    if (activeHeatView === 'daily' || activeHeatView === 'weekly') {
      renderActiveHeatView(true);
    } else {
      updateSummaryBar(activeHeatView, []);
    }
  }

  function renderHeatmapGrid(forceRebuild = false) {
    const colsBox = el('h-grid-cols');
    const monthsBox = el('h-months');
    if (!colsBox || !monthsBox) return;
    const win = computeTimelineWindow();
    const todayKey = formatLocalYmd(win.today);
    const list = [];
    for (let i = 0; i < win.totalDays; i++) {
      const d = addDays(win.winStart, i);
      const key = formatLocalYmd(d);
      const isFuture = d.getTime() > win.today.getTime();
      const rec = ANTIGRAVITY_TOKEN_DATA.dailyMap[key];
      list.push({ date: d, key, tokens: rec ? rec.total : 0, rec, isFuture, isToday: key === todayKey });
    }

    const sig = `${win.firstStr}:${formatLocalYmd(win.winStart)}:${activeTokenSource}:${Object.keys(ANTIGRAVITY_TOKEN_DATA.dailyMap).length}`;
    if (!forceRebuild && colsBox.children.length > 0 && colsBox.getAttribute('data-sig') === sig) {
      syncDailySelectionAndSummary(list, todayKey);
      return;
    }

    colsBox.replaceChildren();
    monthsBox.replaceChildren();
    colsBox.setAttribute('data-sig', sig);
    currentDailyHeatItems = [];

    const monthMarkers = [];
    let lastM = -1;
    let lastCol = -10;

    for (let c = 0; c < 52; c++) {
      const col = document.createElement('div');
      col.className = 'heat-week-col';
      const slice = list.slice(c * 7, (c + 1) * 7);
      const mNum = slice[0].date.getMonth() + 1;
      if (mNum !== lastM) {
        if (c - lastCol >= 3 && 52 - c >= 2) {
          monthMarkers.push({ month: mNum, colIdx: c });
          lastCol = c;
        }
        lastM = mNum;
      }

      slice.forEach(item => {
        const cell = document.createElement('div');
        const lvl = getLvl(item.tokens);
        cell.className = `heat-cell lvl-${lvl}${item.isFuture ? ' is-future' : ''}${item.isToday ? ' is-today' : ''}`;
        cell.setAttribute('data-date', item.key);
        cell.setAttribute('data-tokens', String(item.tokens));

        const showPop = () => {
          const d = item.date;
          heatPopDate.textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日${item.isToday ? '（今日）' : (item.key === win.firstStr ? '（首次使用）' : '')}`;
          let costStr = '';
          if (shouldShowApiRefCost()) {
            const costInfo = getDailyModelCost(item.rec, item.key, activeCostModel, { mode: activeCostMode });
            costStr = costInfo.costUSD > 0 ? ` · ${formatIdentifiedCost(costInfo, 0)}` : (costInfo.unpricedTokens || costInfo.missingPricing ? ' · 未计价' : '');
          }
          heatPopVal.textContent = item.tokens > 0 ? `${fmtYi(item.tokens)} Tokens${costStr}` : (item.isFuture ? '未来日期（待产生记录）' : '0 Tokens');
          if (item.rec) {
            heatPopDet.innerHTML = `
              <div class="pop-det-col"><span class="pop-det-val">Prompt: ${fmtYi(item.rec.input)}</span><span class="pop-det-trans">提示词</span></div>
              <div class="pop-det-col"><span class="pop-det-val">Output: ${fmtYi(item.rec.output)}</span><span class="pop-det-trans">输出</span></div>
              <div class="pop-det-col"><span class="pop-det-val">Cache: ${fmtYi(item.rec.cache)}</span><span class="pop-det-trans">缓存</span></div>
            `.trim();
            heatPopDet.style.display = 'flex';
          } else {
            heatPopDet.style.display = 'none';
          }
          const r = cell.getBoundingClientRect();
          positionHeatPopover(r.left + r.width / 2, r.top - 6);
        };

        cell.addEventListener('mouseenter', showPop);
        cell.addEventListener('mouseleave', hidePopover);
        cell.addEventListener('click', () => {
          showPop();
          selectedHeatDateKey = (selectedHeatDateKey === item.key) ? null : item.key;
          syncDailySelectionAndSummary(list, todayKey);
        });

        currentDailyHeatItems.push({ key: item.key, cell });
        col.appendChild(cell);
      });
      colsBox.appendChild(col);
    }

    monthMarkers.forEach(mm => {
      const lbl = document.createElement('span');
      lbl.className = 'heat-month-item';
      lbl.style.left = `${mm.colIdx * 13}px`;
      lbl.textContent = `${mm.month}月`;
      monthsBox.appendChild(lbl);
    });

    syncDailySelectionAndSummary(list, todayKey);
  }

  function renderHeatmap7x24() {
    const box = el('h-hourly-box');
    if (!box) return;
    const calls = Array.isArray(ANTIGRAVITY_TOKEN_DATA.analyticsCalls) ? ANTIGRAVITY_TOKEN_DATA.analyticsCalls : [];
    const coreApi = (typeof window !== 'undefined' && window.__AGContextMeterCore) || (typeof globalThis !== 'undefined' && globalThis.__AGContextMeterCore) || null;
    const report = coreApi && typeof coreApi.computeUsageAnalytics === 'function'
      ? coreApi.computeUsageAnalytics(calls, { range: '90d' })
      : null;
    const matrix = report?.hourlyMatrix7x24 || Array.from({ length: 7 }, (_, d) =>
      Array.from({ length: 24 }, (_, h) => ({ dayIndex: d, hour: h, calls: 0, tokens: 0, level: 0, avgTtftSec: null, avgTps: null }))
    );
    const dayLabels = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
    let html = '<div class="analytics-heatmap-7x24"><div class="an-h7x24-row"><span class="an-h7x24-lbl"></span>';
    for (let h = 0; h < 24; h++) {
      html += `<span class="an-h7x24-hdr">${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>`;
    }
    html += '</div>';
    for (let r = 0; r < 7; r++) {
      html += `<div class="an-h7x24-row"><span class="an-h7x24-lbl">${dayLabels[r]}</span>`;
      for (let h = 0; h < 24; h++) {
        const cell = matrix[r][h];
        const tip = `${dayLabels[r]} ${String(h).padStart(2, '0')}:00 · ${cell.calls} 次請求 · ${fmtYi(cell.tokens)} Tokens${cell.avgTtftSec != null ? ` · TTFT ${cell.avgTtftSec}s` : ''}${cell.avgTps != null ? ` · ${cell.avgTps} tok/s` : ''}`;
        html += `<span class="an-h7x24-cell" data-lvl="${cell.level}" title="${tip.replace(/"/g, '&quot;')}"></span>`;
      }
      html += '</div>';
    }
    html += '</div>';
    box.innerHTML = html;
  }

  function renderHeatmap26Weeks() {
    const box = el('h-weeks26-box');
    if (!box) return;
    const win = computeTimelineWindow();
    const today = win.today || new Date();
    const totalDays = 26 * 7;
    const start = addDays(today, -(totalDays - 1));
    const keys = [];
    let html = '<div class="analytics-heatmap-26w">';
    for (let c = 0; c < 26; c++) {
      html += '<div class="an-h26w-col">';
      for (let r = 0; r < 7; r++) {
        const d = addDays(start, c * 7 + r);
        const key = formatLocalYmd(d);
        keys.push(key);
        const rec = ANTIGRAVITY_TOKEN_DATA.dailyMap[key];
        const tok = rec ? Number(rec.total || 0) : 0;
        const lvl = getLvl(tok);
        html += `<span class="an-h26w-cell" data-date="${key}" data-lvl="${lvl}" title="${key} · ${fmtYi(tok)} Tokens"></span>`;
      }
      html += '</div>';
    }
    html += '</div>';
    box.innerHTML = html;
    updateSummaryBar('daily', keys);
  }

  function renderHeatmapWeekly() {
    const box = el('h-weekly-box');
    if (!box) return;
    box.replaceChildren();
    currentWeeklyHeatItems = [];

    const scale = getEffectiveHeatmapScale();
    const [cEmpty, c1, c2, c3, c4] = scale;
    const win = computeTimelineWindow();
    const todayKey = formatLocalYmd(win.today);
    const totalWeeks = 52;
    const weeksData = [];
    let max = 1;

    for (let c = 0; c < totalWeeks; c++) {
      let sum = 0;
      let sDate = null, eDate = null;
      const dates = [];
      for (let r = 0; r < 7; r++) {
        const d = addDays(win.winStart, c * 7 + r);
        const k = formatLocalYmd(d);
        dates.push(k);
        if (!sDate) sDate = d;
        eDate = d;
        const rec = ANTIGRAVITY_TOKEN_DATA.dailyMap[k];
        if (rec) sum += rec.total;
      }
      if (sum > max) max = sum;
      const startKey = formatLocalYmd(sDate);
      const rangeLabel = sDate.getFullYear() === eDate.getFullYear()
        ? `${formatDotYmd(sDate)}–${formatDotYmd(eDate).slice(5)}`
        : `${formatDotYmd(sDate)}–${formatDotYmd(eDate)}`;
      weeksData.push({ sum, sDate, eDate, startKey, rangeLabel, dates });
    }

    weeksData.forEach(w => {
      const col = document.createElement('div');
      col.className = 'w-bar-col';
      col.setAttribute('data-week-start', w.startKey);
      const fill = document.createElement('div');
      fill.className = 'w-bar-fill';
      const pct = Math.max(3, (w.sum / max) * 100);
      fill.style.height = `${pct}%`;
      const lvl = getLvlForRange(w.sum, 'week', max);
      fill.style.backgroundColor = w.sum === 0 ? cEmpty : (scale[lvl] || c4);
      col.appendChild(fill);

      const showPop = () => {
        const showCost = shouldShowApiRefCost();
        let costStr = '';
        let detHtml = '<span>周累计</span>';
        if (showCost) {
          const costAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, w.dates, activeCostModel, {
            mode: activeCostMode,
            todayStr: todayKey
          });
          costStr = costAgg.totalCostUSD > 0 ? ` · ${formatIdentifiedCost(costAgg, costAgg.totalTokens)}` : (costAgg.totalTokens ? ' · 未计价' : '');
          detHtml = `<span>每周总量 (折合日均 $${costAgg.totalTokens && !costAgg.pricedCount ? '--' : costAgg.dailyAverageUSD.toFixed(2)})</span>`;
        }
        heatPopDate.textContent = `${w.sDate.getFullYear()}.${w.sDate.getMonth() + 1}.${w.sDate.getDate()} - ${w.eDate.getMonth() + 1}.${w.eDate.getDate()}`;
        heatPopVal.textContent = w.sum > 0 ? `${fmtYi(w.sum)} Tokens${costStr}` : '0 Tokens';
        heatPopDet.innerHTML = detHtml;
        heatPopDet.style.display = 'block';
        const r = col.getBoundingClientRect();
        positionHeatPopover(r.left + r.width / 2, r.top - 6);
      };

      col.addEventListener('mouseenter', showPop);
      col.addEventListener('mouseleave', hidePopover);
      col.addEventListener('click', () => {
        showPop();
        selectedHeatWeekStartKey = (selectedHeatWeekStartKey === w.startKey) ? null : w.startKey;
        syncWeeklySelectionAndSummary(weeksData, todayKey);
      });

      currentWeeklyHeatItems.push({ startKey: w.startKey, col });
      box.appendChild(col);
    });

    syncWeeklySelectionAndSummary(weeksData, todayKey);
  }

  function renderHeatmapCum() {
    const cvs = el('h-cum-canvas');
    if (!cvs || !cvs.getContext) return;
    const ctx = cvs.getContext('2d');
    const rect = cvs.getBoundingClientRect ? cvs.getBoundingClientRect() : { width: 670 };
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const width = (rect.width || 670);
    const height = 100;
    cvs.width = width * dpr;
    cvs.height = height * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);

    const win = computeTimelineWindow();
    const map = ANTIGRAVITY_TOKEN_DATA.dailyMap || {};
    const winStartKey = formatLocalYmd(win.winStart);
    // 计算窗口起点之前的历史滚存基数（支持跨年翻页时累计曲线连续）
    let running = 0;
    for (const [k, rec] of Object.entries(map)) {
      if (k < winStartKey && rec?.total > 0) running += rec.total;
    }

    const activeEnd = win.winEnd.getTime() > win.today.getTime() ? win.today : win.winEnd;
    const plotDays = Math.max(1, Math.floor((activeEnd.getTime() - win.winStart.getTime()) / 86400000) + 1);
    const points = [];

    for (let i = 0; i < plotDays; i++) {
      const d = addDays(win.winStart, i);
      const k = formatLocalYmd(d);
      const rec = map[k];
      if (rec) running += rec.total;
      points.push({ date: d, key: k, val: running });
    }

    const max = running || 1;
    const denom = Math.max(1, points.length - 1);
    const step = points.length === 1 ? width : (width / denom);

    const scale = getEffectiveHeatmapScale();
    const strokeColor = customColors.tokenAccent || scale[4];
    const strokeRgb = hexToRgb(normalizeHex(strokeColor)) || { r: 192, g: 132, b: 252 };
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, `rgba(${strokeRgb.r}, ${strokeRgb.g}, ${strokeRgb.b}, 0.36)`);
    grad.addColorStop(1, `rgba(${strokeRgb.r}, ${strokeRgb.g}, ${strokeRgb.b}, 0.02)`);

    ctx.beginPath();
    ctx.moveTo(0, height);
    points.forEach((pt, idx) => {
      const x = points.length === 1 ? width / 2 : idx * step;
      const y = height - (pt.val / max) * (height - 12);
      ctx.lineTo(x, y);
    });
    if (points.length === 1) {
      const y = height - (points[0].val / max) * (height - 12);
      ctx.lineTo(width, y);
    }
    ctx.lineTo(width, height);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    points.forEach((pt, idx) => {
      const x = points.length === 1 ? 0 : idx * step;
      const y = height - (pt.val / max) * (height - 12);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (points.length === 1) {
      const y = height - (points[0].val / max) * (height - 12);
      ctx.lineTo(width, y);
    }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    cvs.onmousemove = e => {
      const r = cvs.getBoundingClientRect();
      const mouseX = e.clientX - r.left;
      const idx = points.length === 1 ? 0 : Math.min(points.length - 1, Math.max(0, Math.round(mouseX / step)));
      const pt = points[idx];
      const showCost = shouldShowApiRefCost();
      let costStr = '';
      let detHtml = '<span>截至当日累计</span>';
      if (showCost) {
        const cumDates = [];
        for (const k of Object.keys(map)) {
          if (k <= pt.key) cumDates.push(k);
        }
        const costAgg = calculateIntervalCost(map, cumDates, activeCostModel, {
          mode: activeCostMode,
          todayStr: formatLocalYmd(win.today)
        });
        costStr = costAgg.totalCostUSD > 0 ? ` · ${formatIdentifiedCost(costAgg, costAgg.totalTokens)}` : (costAgg.totalTokens ? ' · 未计价' : '');
        detHtml = `<span>截至当日累计 (折合日均 $${costAgg.totalTokens && !costAgg.pricedCount ? '--' : costAgg.dailyAverageUSD.toFixed(2)})</span>`;
      }
      heatPopDate.textContent = `${pt.date.getFullYear()}年${pt.date.getMonth() + 1}月${pt.date.getDate()}日 (截至当日累计)`;
      heatPopVal.textContent = `${fmtYi(pt.val)} Tokens${costStr}`;
      heatPopDet.innerHTML = detHtml;
      heatPopDet.style.display = 'block';
      positionHeatPopover(e.clientX, r.top + (height - (pt.val / max) * (height - 12)) - 6);
    };
    cvs.onmouseleave = hidePopover;

    const allWinDates = [];
    for (let i = 0; i < win.totalDays; i++) allWinDates.push(formatLocalYmd(addDays(win.winStart, i)));
    updateSummaryBar('cum', allWinDates);
  }

  function updateSummaryBar(viewType, dateKeys = [], options = {}) {
    const sumTokensEl = el('h-sum-tokens');
    const sumCostEl = el('h-sum-cost');
    const sumDailyAvgEl = el('h-sum-daily-avg');
    const sumActiveAvgEl = el('h-sum-active-avg');
    const subRatioWrapEl = el('h-sum-sub-ratio-wrap');
    const subRatioEl = el('h-sum-sub-ratio');
    const sumScopeEl = el('h-sum-scope');
    const sumResetBtn = el('h-sum-reset');
    if (!sumTokensEl || !sumCostEl) return;

    const win = computeTimelineWindow();
    const todayStr = formatLocalYmd(win.today);
    const costAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, dateKeys, activeCostModel, {
      mode: activeCostMode,
      todayStr
    });

    const scopeLabel = typeof options?.scopeLabel === 'string' ? options.scopeLabel.trim() : '';
    const isCustomSelection = Boolean(options?.isCustomSelection);
    if (sumScopeEl) {
      if (scopeLabel) {
        sumScopeEl.textContent = scopeLabel;
        sumScopeEl.style.display = 'inline-flex';
        toggleElementClass(sumScopeEl, 'is-custom', isCustomSelection);
      } else {
        sumScopeEl.textContent = '';
        sumScopeEl.style.display = 'none';
        toggleElementClass(sumScopeEl, 'is-custom', false);
      }
    }
    if (sumResetBtn) {
      sumResetBtn.style.display = isCustomSelection ? 'inline-flex' : 'none';
    }

    sumTokensEl.textContent = `${fmtYi(costAgg.totalTokens)} Tokens`;
    const sumCostTitle = formatIdentifiedCostTitle(costAgg, costAgg.totalTokens, { includeDailyAvg: true });
    sumCostEl.title = sumCostTitle;
    if (typeof sumCostEl.setAttribute === 'function') {
      if (sumCostTitle) sumCostEl.setAttribute('title', sumCostTitle);
      else sumCostEl.removeAttribute?.('title');
    }
    sumCostEl.textContent = formatIdentifiedCost(costAgg, costAgg.totalTokens);
    sumDailyAvgEl.textContent = costAgg.totalTokens && !costAgg.pricedCount ? '--' : `$${costAgg.dailyAverageUSD.toFixed(2)}`;
    sumActiveAvgEl.textContent = costAgg.totalTokens && !costAgg.pricedCount ? '--' : `$${costAgg.activeDailyAverageUSD.toFixed(2)} (${costAgg.activeDays}天)`;

    if ((viewType === 'monthly' || viewType === 'yearly') && subRatioWrapEl && subRatioEl) {
      const plan = resolveEffectivePlanStatus(ANTIGRAVITY_TOKEN_DATA.planStatus, ANTIGRAVITY_TOKEN_DATA.customPlanSettings);
      const rawPaidVal = plan.actualPricePaid ?? plan.pricePaid ?? plan.officialPriceMonthly ?? null;
      const isAnnualPlan = String(plan.billingCycle || '').includes('年');
      const paidVal = (rawPaidVal !== null && isAnnualPlan) ? (rawPaidVal / 12) : rawPaidVal;
      const isZeroCost = plan.isZeroExtraCost || paidVal === 0;
      if (!isZeroCost && paidVal > 0 && costAgg.totalCostUSD > 0 && !costAgg.unpricedTokens && !costAgg.unpricedCount && !costAgg.missingPricing) {
        const subMonthlyUSD = plan.currency === 'USD' ? paidVal : (plan.actualPricePaidCNY ? (isAnnualPlan ? plan.actualPricePaidCNY / 12 : plan.actualPricePaidCNY) / 6.72 : paidVal);
        if (subMonthlyUSD > 0) {
          const ratio = (costAgg.totalCostUSD / (viewType === 'yearly' ? subMonthlyUSD * 12 : subMonthlyUSD)).toFixed(1);
          subRatioEl.textContent = `${ratio}x 回本`;
          subRatioWrapEl.style.display = 'inline-flex';
        } else {
          subRatioWrapEl.style.display = 'none';
        }
      } else {
        subRatioWrapEl.style.display = 'none';
      }
    } else if (subRatioWrapEl) {
      subRatioWrapEl.style.display = 'none';
    }
  }

  function renderHeatmapMonthly() {
    const box = el('h-monthly-box');
    if (!box) return;
    box.replaceChildren();

    const scrollBox = el('h-scroll-box') || box.parentElement;
    const rect = scrollBox && typeof scrollBox.getBoundingClientRect === 'function' ? scrollBox.getBoundingClientRect() : null;
    const W = (rect && rect.width > 200) ? Math.floor(rect.width - 16) : 670;
    const H = 95;

    const scale = getEffectiveHeatmapScale();
    const win = computeTimelineWindow();
    const today = win.today;
    const todayKey = formatLocalYmd(today);

    // 计算当前所选月 (按 heatMonthOffset 自然月偏移)
    const targetDate = new Date(today.getFullYear(), today.getMonth() + heatMonthOffset, 1);
    const targetYear = targetDate.getFullYear();
    const targetMonth = targetDate.getMonth();
    const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();

    const gap = 5;
    let bestR = 1, bestC = daysInMonth, bestS = 0;
    for (let r = 1; r <= 7; r++) {
      const c = Math.ceil(daysInMonth / r);
      const s = Math.min((W - (c - 1) * gap) / c, (H - (r - 1) * gap) / r);
      if (s > bestS) {
        bestS = s;
        bestR = r;
        bestC = c;
      }
    }
    bestS = Math.floor(bestS);
    const showDayNum = bestS >= 22;

    const grid = document.createElement('div');
    grid.className = 'heat-month-grid';
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = `repeat(${bestC}, ${bestS}px)`;
    grid.style.gridAutoRows = `${bestS}px`;
    grid.style.gap = `${gap}px`;
    grid.style.justifyContent = 'center';
    grid.style.alignContent = 'center';
    grid.style.height = `${H}px`;

    const dateKeys = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(targetYear, targetMonth, day);
      const k = formatLocalYmd(d);
      dateKeys.push(k);
      const isFuture = d.getTime() > today.getTime();
      const isToday = k === todayKey;
      const rec = ANTIGRAVITY_TOKEN_DATA.dailyMap[k];
      const tokens = rec ? rec.total : 0;
      const lvl = getLvl(tokens);

      const cell = document.createElement('div');
      cell.className = `heat-month-cell heat-cell lvl-${lvl}${isFuture ? ' is-future' : ''}${isToday ? ' is-today' : ''}`;
      cell.style.width = `${bestS}px`;
      cell.style.height = `${bestS}px`;
      cell.style.backgroundColor = scale[lvl];
      cell.setAttribute('data-date', k);
      cell.setAttribute('data-tokens', String(tokens));

      if (showDayNum) {
        const numSpan = document.createElement('span');
        numSpan.className = 'heat-month-cell-num';
        numSpan.textContent = String(day);
        cell.appendChild(numSpan);
      }

      const showPop = () => {
        let costStr = '';
        if (shouldShowApiRefCost()) {
          const costInfo = getDailyModelCost(rec, k, activeCostModel, { mode: activeCostMode });
          costStr = costInfo.costUSD > 0 ? ` · ${formatIdentifiedCost(costInfo, 0)}` : (costInfo.unpricedTokens || costInfo.missingPricing ? ' · 未计价' : '');
        }
        heatPopDate.textContent = `${targetYear}年${targetMonth + 1}月${day}日${isToday ? '（今日）' : ''}`;
        heatPopVal.textContent = tokens > 0 ? `${fmtYi(tokens)} Tokens${costStr}` : (isFuture ? '未来日期（待产生记录）' : '0 Tokens');
        if (rec) {
          heatPopDet.innerHTML = `
            <div class="pop-det-col"><span class="pop-det-val">Prompt: ${fmtYi(rec.input)}</span><span class="pop-det-trans">提示词</span></div>
            <div class="pop-det-col"><span class="pop-det-val">Output: ${fmtYi(rec.output)}</span><span class="pop-det-trans">输出</span></div>
            <div class="pop-det-col"><span class="pop-det-val">Cache: ${fmtYi(rec.cache)}</span><span class="pop-det-trans">缓存</span></div>
          `.trim();
          heatPopDet.style.display = 'flex';
        } else {
          heatPopDet.style.display = 'none';
        }
        const r = cell.getBoundingClientRect();
        positionHeatPopover(r.left + r.width / 2, r.top - 6);
      };

      cell.addEventListener('mouseenter', showPop);
      cell.addEventListener('mouseleave', hidePopover);
      cell.addEventListener('click', showPop);

      grid.appendChild(cell);
    }

    box.appendChild(grid);
    updateSummaryBar('monthly', dateKeys);
  }

  function renderHeatmapYearly() {
    const box = el('h-yearly-box');
    if (!box) return;
    box.replaceChildren();

    const scrollBox = el('h-scroll-box') || box.parentElement;
    const rect = scrollBox && typeof scrollBox.getBoundingClientRect === 'function' ? scrollBox.getBoundingClientRect() : null;
    const W = (rect && rect.width > 200) ? Math.floor(rect.width - 16) : 670;
    const H = 95;

    const scale = getEffectiveHeatmapScale();
    const win = computeTimelineWindow();
    const today = win.today;
    const thisYear = today.getFullYear();
    const thisMonth = today.getMonth();
    const targetYear = thisYear + heatYearOffset;

    const monthsData = [];
    const allYearDates = [];
    let maxMonthTokens = 1;

    for (let m = 0; m < 12; m++) {
      const daysCount = new Date(targetYear, m + 1, 0).getDate();
      let mTokens = 0;
      const mDates = [];
      for (let d = 1; d <= daysCount; d++) {
        const dateObj = new Date(targetYear, m, d);
        const k = formatLocalYmd(dateObj);
        mDates.push(k);
        allYearDates.push(k);
        const rec = ANTIGRAVITY_TOKEN_DATA.dailyMap[k];
        if (rec) mTokens += rec.total;
      }
      const isCurrent = (targetYear === thisYear && m === thisMonth);
      const isFuture = (targetYear > thisYear || (targetYear === thisYear && m > thisMonth));
      if (!isFuture && mTokens > maxMonthTokens) {
        maxMonthTokens = mTokens;
      }
      monthsData.push({
        monthIndex: m,
        monthName: `${m + 1}月`,
        tokens: mTokens,
        dates: mDates,
        isCurrent,
        isFuture
      });
    }

    const createSvgNode = tag => {
      if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
        return document.createElementNS('http://www.w3.org/2000/svg', tag);
      }
      return document.createElement(tag);
    };

    const svg = createSvgNode('svg');
    svg.setAttribute('class', 'heat-yearly-svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));

    const Rmin = 6;
    const Rmax = 24;
    const colW = W / 12;
    const cy = 42;

    let peakMonthIndex = -1;
    let peakTokens = 0;
    monthsData.forEach(item => {
      if (!item.isFuture && item.tokens > peakTokens) {
        peakTokens = item.tokens;
        peakMonthIndex = item.monthIndex;
      }
    });

    monthsData.forEach((item, idx) => {
      const cx = colW * idx + colW / 2;
      const g = createSvgNode('g');
      g.setAttribute('class', 'heat-yearly-bubble-group');
      g.style.animationDelay = `${idx * 20}ms`;

      let radius = Rmin;
      if (!item.isFuture && item.tokens > 0) {
        const ratio = Math.sqrt(item.tokens / maxMonthTokens);
        radius = Rmin + ratio * (Rmax - Rmin);
      }

      const lvl = item.isFuture ? 0 : getLvlForRange(item.tokens, 'month', maxMonthTokens);
      const fillCol = item.isFuture ? 'transparent' : (scale[lvl] || scale[0]);

      const circle = createSvgNode('circle');
      circle.setAttribute('class', 'bubble-main');
      circle.setAttribute('cx', String(cx));
      circle.setAttribute('cy', String(cy));
      circle.setAttribute('r', String(radius));
      circle.setAttribute('fill', fillCol);
      circle.setAttribute('stroke', item.isFuture ? 'var(--ag-btn-border)' : (item.monthIndex === peakMonthIndex ? 'var(--ag-text-primary)' : 'var(--ag-border-subtle)'));
      circle.setAttribute('stroke-width', item.monthIndex === peakMonthIndex ? '2' : '1');

      if (item.isFuture) {
        circle.setAttribute('stroke-dasharray', '2,2');
      }

      g.appendChild(circle);

      if (item.isCurrent) {
        const activeRing = createSvgNode('circle');
        activeRing.setAttribute('cx', String(cx));
        activeRing.setAttribute('cy', String(cy));
        activeRing.setAttribute('r', String(radius + 4));
        activeRing.setAttribute('fill', 'none');
        activeRing.setAttribute('stroke', 'var(--ag-custom-token-accent,var(--ag-token-accent-default,#a78bfa))');
        activeRing.setAttribute('stroke-width', '1.5');
        activeRing.setAttribute('stroke-dasharray', '3,3');
        g.appendChild(activeRing);
      }

      if (item.monthIndex === peakMonthIndex && item.tokens > 0) {
        const peakBadge = createSvgNode('text');
        peakBadge.setAttribute('x', String(cx));
        peakBadge.setAttribute('y', String(cy - radius - 5));
        peakBadge.setAttribute('text-anchor', 'middle');
        peakBadge.setAttribute('font-size', '10.5');
        peakBadge.setAttribute('font-weight', '600');
        peakBadge.setAttribute('fill', 'var(--ag-custom-token-accent,var(--ag-token-accent-default,#a78bfa))');
        peakBadge.textContent = '峰值';
        g.appendChild(peakBadge);
      }

      const text = createSvgNode('text');
      text.setAttribute('x', String(cx));
      text.setAttribute('y', String(H - 12));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('font-size', '11');
      text.setAttribute('fill', item.isCurrent ? 'var(--ag-text-primary)' : 'var(--ag-text-muted)');
      text.setAttribute('font-weight', item.isCurrent ? '600' : '400');
      text.textContent = item.monthName;
      g.appendChild(text);

      const showPop = () => {
        const showCost = shouldShowApiRefCost();
        const activeDays = item.dates.reduce((cnt, dk) => cnt + (ANTIGRAVITY_TOKEN_DATA.dailyMap[dk]?.total > 0 ? 1 : 0), 0);
        let costStr = '';
        let detHtml = `<span>月累计 (活跃 ${activeDays} 天)</span>`;
        if (showCost) {
          const costAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, item.dates, activeCostModel, {
            mode: activeCostMode,
            todayStr: formatLocalYmd(win.today)
          });
          costStr = costAgg.totalCostUSD > 0 ? ` · ${formatIdentifiedCost(costAgg, costAgg.totalTokens)}` : (costAgg.totalTokens ? ' · 未计价' : '');
          detHtml = `<span>月累计 · 折合日均 $${costAgg.totalTokens && !costAgg.pricedCount ? '--' : costAgg.dailyAverageUSD.toFixed(2)} (活跃 ${costAgg.activeDays} 天)</span>`;
        }
        heatPopDate.textContent = `${targetYear}年${item.monthName}${item.isCurrent ? '（进行中）' : (item.monthIndex === peakMonthIndex ? '（年度峰值）' : '')}`;
        heatPopVal.textContent = item.tokens > 0 ? `${fmtYi(item.tokens)} Tokens${costStr}` : (item.isFuture ? '未来月份（尚未产生用量）' : '0 Tokens');
        heatPopDet.innerHTML = detHtml;
        heatPopDet.style.display = 'block';

        const r = g.getBoundingClientRect ? g.getBoundingClientRect() : { left: cx, top: cy, width: radius * 2 };
        positionHeatPopover(r.left + (r.width || 0) / 2, r.top - 6);
      };

      g.addEventListener('mouseenter', showPop);
      g.addEventListener('mouseleave', hidePopover);
      g.addEventListener('click', showPop);

      svg.appendChild(g);
    });

    box.appendChild(svg);
    updateSummaryBar('yearly', allYearDates);
  }

  // 初始化首次使用日与时间轴显示并触发后台完整历史同步
  computeTimelineWindow();
  void syncTokenHistoryFromHost();

  // 统一生成徽章、悬浮提示与速览卡片的状态数据
  function resolveDisplayStatus(d, session) {
    const ec = d?.errorClassification;
    let kind = ec?.kind || (d?.exceeded ? 'context_overflow' : d?.network ? 'network_error' : d?.error ? 'unknown' : 'none');

    // 如果没有显示分类但存在明确标志
    if (d?.exceeded) kind = 'context_overflow';

    if (kind === 'context_overflow' || d?.exceeded) {
      const sLimit = d?.serviceLimit || ec?.serviceLimit;
      return {
        kind: 'context_overflow',
        badgeText: '超限',
        amountText: '服务端超限',
        keyBadgeText: '已超限',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 100% 已溢出',
        tipTitle: '上下文窗口（超限告警）：',
        tipPct: '100% 已用（已超出上限）',
        tipDetail: sLimit ? `已超上限，共 ${fmtBubbleToken(sLimit)} token` : '服务端已拒绝输入（超出容量上限）',
        statusText: `服务端已拒绝：输入超限${sLimit ? `（上限 ${short(sLimit)} tokens）` : ''}。本地估算不可靠，需精简或新建会话。`,
        keyTakeaway: `✖ 已超出服务端最大限制${sLimit ? `（${fmt(sLimit)} tokens）` : ''}，当前对话已被拒绝。需精简或新建会话。`,
        isError: true,
        isOverflow: true
      };
    }

    if (kind === 'quota_exhausted') {
      const pool = ec?.modelOrPool || d?.model || '当前模型';
      const resetStr = ec?.resetTimeZh ? `，预计将于 ${ec.resetTimeZh} 重置` : '';
      return {
        kind: 'quota_exhausted',
        badgeText: '额度耗尽',
        amountText: '额度耗尽',
        keyBadgeText: '额度耗尽',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 模型额度用尽，可切换模型',
        tipTitle: '模型额度（额度耗尽）：',
        tipPct: '当前模型配额已用尽',
        tipDetail: `${pool}额度已耗尽${resetStr}。可手动切换至其他可用模型`,
        statusText: `模型额度耗尽：${pool}额度已用尽${resetStr}。可手动切换至其他可用模型。`,
        keyTakeaway: `✖ ${pool}额度已耗尽${resetStr}。可手动切换至 Gemini 3.8 Flash 或其他可用模型继续对话。`,
        isError: true,
        isOverflow: false
      };
    }

    if (kind === 'rate_limited') {
      const retryStr = ec?.retryAfterSec ? `（建议等待 ${ec.retryAfterSec} 秒）` : '';
      return {
        kind: 'rate_limited',
        badgeText: '限流',
        amountText: '请求限流',
        keyBadgeText: '请求限流',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 触发频率限制，请稍候',
        tipTitle: '请求限制（请求过频）：',
        tipPct: '触发服务端频率限制（429）',
        tipDetail: `请求过于频繁${retryStr}，请稍候重试`,
        statusText: `请求频率限制：请求过于频繁，触发服务端限制（429）${retryStr}。稍候重试即可恢复。`,
        keyTakeaway: `⚠ 触发服务端请求频率限制（HTTP 429）${retryStr}，短时间内发送请求过多，稍候重试即可恢复。`,
        isError: true,
        isOverflow: false
      };
    }

    if (kind === 'network_error' || d?.network) {
      const cleanDiag = ec?.diagnostic || '连接中断或超时';
      return {
        kind: 'network_error',
        badgeText: '网络',
        amountText: '网络故障',
        keyBadgeText: '网络故障',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 连接异常，请检查网络',
        tipTitle: '网络连接（连接故障）：',
        tipPct: '网络连接失败或超时',
        tipDetail: `连接异常（${cleanDiag}）。请检查本地网络代理与连接`,
        statusText: `网络连接异常：${cleanDiag}。请检查本地网络代理与网络链路设置。`,
        keyTakeaway: `✖ 网络连接出现异常（${cleanDiag}）。请检查本地网络代理与链路状态。`,
        isError: true,
        isOverflow: false
      };
    }

    if (kind === 'auth_error') {
      return {
        kind: 'auth_error',
        badgeText: '认证',
        amountText: '认证失败',
        keyBadgeText: '认证异常',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 权限不足或登录异常',
        tipTitle: '账号权限（身份异常）：',
        tipPct: '身份认证失败或缺少权限',
        tipDetail: '身份认证失败或无权限访问，请检查账号登录状态',
        statusText: '身份认证失败或无访问权限，请检查账号登录状态或订阅权限。',
        keyTakeaway: '✖ 身份认证失败或无访问权限（401/403）。请检查账号登录状态或订阅权限。',
        isError: true,
        isOverflow: false
      };
    }

    if (kind === 'service_unavailable') {
      return {
        kind: 'service_unavailable',
        badgeText: '服务异常',
        amountText: '服务受限',
        keyBadgeText: '服务受限',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 服务端繁忙，请稍候',
        tipTitle: '服务端状态（服务受限）：',
        tipPct: '模型服务暂不可用或过载',
        tipDetail: '服务端暂时过载或维护中，请稍后重试',
        statusText: '模型服务暂不可用或处于高负载（503/Overloaded），请稍后重试。',
        keyTakeaway: '⚠ 服务端暂时不可用或处于高负载（503/Overloaded），请稍后重试。',
        isError: true,
        isOverflow: false
      };
    }

    if (kind === 'canceled') {
      return {
        kind: 'canceled',
        badgeText: '已取消',
        amountText: '请求取消',
        keyBadgeText: '已取消',
        pillClass: 'key-pill pill-muted',
        hoverExtra: ' · 用户中断请求',
        tipTitle: '请求状态（已取消）：',
        tipPct: '请求已被主动取消',
        tipDetail: '本次生成请求已由用户或系统主动取消',
        statusText: '本次生成请求已由用户或系统主动取消。',
        keyTakeaway: 'ℹ 本次生成请求已由用户或系统主动取消。',
        isError: false,
        isOverflow: false
      };
    }

    if (d?.error) {
      const diag = ec?.diagnostic || d.error;
      return {
        kind: 'unknown',
        badgeText: '待确认',
        amountText: '请求异常',
        keyBadgeText: '原因待确认',
        pillClass: 'key-pill pill-danger',
        hoverExtra: ' · 失败原因待确认',
        tipTitle: '请求状态（原因待确认）：',
        tipPct: '最近请求失败（原因未知）',
        tipDetail: `当前无法确认具体原因（${diag}）`,
        statusText: `最近请求遇到错误，当前无法独立确认具体原因（${diag}）。`,
        keyTakeaway: `✖ 最近请求遇到错误，当前无法独立确认具体原因（${diag}）。`,
        isError: true,
        isOverflow: false
      };
    }

    return {
      kind: 'none',
      badgeText: '',
      amountText: '',
      keyBadgeText: '',
      pillClass: 'key-pill pill-good',
      hoverExtra: '',
      tipTitle: '',
      tipPct: '',
      tipDetail: '',
      statusText: '',
      keyTakeaway: '',
      isError: false,
      isOverflow: false
    };
  }

