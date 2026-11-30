(function () {
  'use strict';
  const charts = new Map();
  const claimedIds = new Set();
  window.ReportCharts = charts;
  const failures = [];
  window.ReportChartErrors = failures;
  const refreshers = [];
  let queued = false;
  function scheduleRefresh() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refreshers.forEach(refresh => refresh());
    });
  }
  window.ReportChartsResize = scheduleRefresh;
  addEventListener('resize', scheduleRefresh);
  addEventListener('pageshow', scheduleRefresh);
  addEventListener('beforeprint', () => refreshers.forEach(refresh => refresh()));
  addEventListener('afterprint', scheduleRefresh);
  document.addEventListener('toggle', scheduleRefresh, true);
  const asArray = value => Array.isArray(value) ? value : value ? [value] : [];
  document.querySelectorAll('script[data-report-chart]').forEach((node, index) => {
    let instance, readout, host, observer;
    let failed = false, fallbackHeight = false;
    const marker = node.getAttribute('data-report-chart');
    let chartId = marker || 'chart-' + (index + 1);
    function fail(error) {
      if (failed) return;
      failed = true;
      if (observer) observer.disconnect();
      if (instance) { try { instance.dispose(); } catch {} }
      if (charts.get(chartId) === instance) charts.delete(chartId);
      if (readout) {
        readout.remove();
        if (host.getAttribute('aria-describedby') === readout.id) host.removeAttribute('aria-describedby');
      }
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ id: chartId, message });
      const notice = document.createElement('p');
      notice.setAttribute('role', 'alert');
      notice.setAttribute('data-chart-error', chartId);
      notice.style.cssText = 'padding:12px;color:#a33445;background:#f8e4e7;border-left:3px solid #a33445;overflow-wrap:anywhere';
      notice.textContent = '图表暂不可用（' + chartId + '），请查看相邻数值明细。';
      const target = host || (marker && document.getElementById(marker));
      if (target) target.after(notice); else node.after(notice);
      console.error('Report chart failed:', chartId, message);
    }
    try {
    const spec = JSON.parse(node.textContent);
    if (!spec || typeof spec !== 'object' || Array.isArray(spec) || typeof spec.id !== 'string' || !spec.id.trim()) throw new Error('Expected chart object with a nonempty id');
    chartId = spec.id;
    if (marker && marker !== spec.id) throw new Error('Chart marker and configuration id differ');
    if (claimedIds.has(spec.id)) throw new Error('Duplicate chart configuration: ' + spec.id);
    host = document.getElementById(spec.id);
    if (!host) throw new Error('Missing chart host: ' + spec.id);
    const raw = spec.option;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Chart option must be an object');
    const series = asArray(raw.series);
    if (!series.length || series.some(s => !s || typeof s !== 'object' || Array.isArray(s) || typeof s.type !== 'string' || !s.type.trim())) throw new Error('Chart requires typed series objects');
    claimedIds.add(spec.id);
    const axis = series.every(s => ['line', 'bar'].includes(s.type));
    const length = Math.max(0, ...series.map(s => (s.data || []).length));
    host.style.minWidth = '0';
    function initialize() {
    const chartFont = getComputedStyle(host).fontFamily || 'sans-serif';
    host.tabIndex = 0;
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', spec.label || spec.id);
    readout = document.createElement('p');
    readout.id = spec.id + '-readout';
    readout.setAttribute('aria-live', 'polite');
    readout.style.cssText = 'min-height:1.7em;font-size:13px;color:#43505c;margin:4px 0 12px;overflow-wrap:anywhere';
    host.after(readout);
    host.setAttribute('aria-describedby', readout.id);
    instance = echarts.init(host, null, { renderer: 'canvas' });
    const escape = value => echarts.format.encodeHTML(String(value));
    const xAxis = asArray(raw.xAxis)[0] || {};
    const yAxis = asArray(raw.yAxis)[0] || {};
    function describe(p) {
      const type = series[p.seriesIndex]?.type;
      if (type === 'heatmap' && Array.isArray(p.value)) {
        return [xAxis.data?.[p.value[0]] ?? p.value[0], yAxis.data?.[p.value[1]] ?? p.value[1], p.value[2] + (spec.unit || '')].join(' · ');
      }
      const value = Array.isArray(p.value) ? p.value.join(', ') : p.value == null ? '—' : p.value;
      return [p.name || '', p.seriesName || '', value + (spec.unit || '')].filter(Boolean).join(' · ');
    }
    const option = {
      color: ['#245EC7', '#0F766E', '#875B13', '#873B59'],
      grid: { left: 12, right: 24, top: series.length > 1 ? 50 : 36, bottom: length > 30 ? 66 : 24, containLabel: true },
      ...raw,
      textStyle: { fontFamily: chartFont, fontSize: 13, ...raw.textStyle },
      animation: false,
      aria: { enabled: true },
      tooltip: {
        ...raw.tooltip, show: true, trigger: axis ? 'axis' : 'item', triggerOn: 'mousemove|click',
        renderMode: 'html', confine: true, axisPointer: { type: 'cross' },
        formatter: params => {
          const rows = asArray(params).map(describe);
          readout.textContent = rows.join(' / ');
          return rows.map(escape).join('<br>');
        }
      }
    };
    if (series.length > 1) option.legend = { top: 0, type: 'scroll', ...raw.legend, selectedMode: true };
    if (!raw.dataZoom && axis && length > 30) option.dataZoom = [{ type: 'inside', zoomOnMouseWheel: false }, { type: 'slider', bottom: 4, height: 20 }];
    instance.setOption(option);
    let cursor = Math.max(0, (series[0]?.data?.length || 1) - 1);
    function keyboardValue(show = true) {
      const selected = instance.getOption().legend?.[0]?.selected || {};
      const active = series.findIndex(s => selected[s.name] !== false);
      if (active < 0) { readout.textContent = '—'; return; }
      const item = series[active]?.data?.[cursor];
      const value = item && typeof item === 'object' && !Array.isArray(item) ? item.value : item;
      const name = xAxis.data?.[cursor] ?? (item && typeof item === 'object' ? item.name : '') ?? '';
      readout.textContent = describe({ seriesIndex: active, name, seriesName: series[active]?.name, value });
      if (show) instance.dispatchAction({ type: 'showTip', seriesIndex: active, dataIndex: cursor });
    }
    keyboardValue(false);
    instance.on('legendselectchanged', () => { instance.dispatchAction({ type: 'hideTip' }); keyboardValue(false); });
    host.addEventListener('keydown', event => {
      if (event.key === 'Escape') { instance.dispatchAction({ type: 'hideTip' }); return; }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const count = series[0]?.data?.length || 0;
      if (!count) return;
      cursor = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, cursor + (event.key === 'ArrowRight' ? 1 : -1)));
      keyboardValue();
    });
    charts.set(spec.id, instance);
    }
    function refresh() {
      if (failed || !host.isConnected) return;
      try {
        // Closed details may still expose layout dimensions in some engines.
        for (let parent = host.parentElement; parent; parent = parent.parentElement) {
          if (parent.tagName === 'DETAILS' && !parent.open) {
            const summary = Array.from(parent.children).find(child => child.tagName === 'SUMMARY');
            if (!summary || !summary.contains(host)) return;
          }
        }
        // Re-evaluate CSS before retaining a legacy default, so responsive CSS wins.
        if (fallbackHeight && host.style.height === '320px') host.style.height = '';
        fallbackHeight = false;
        if (host.clientWidth <= 0 || host.getClientRects().length === 0) return;
        if (host.clientHeight <= 0) {
          // Preserve an explicit inline collapse; legacy unsized hosts retain their default.
          if (host.style.height && parseFloat(host.style.height) === 0) return;
          host.style.height = '320px';
          fallbackHeight = true;
        }
        if (host.clientHeight <= 0) return;
        if (!instance) initialize();
        else if (instance.getWidth() !== host.clientWidth || instance.getHeight() !== host.clientHeight) instance.resize();
      } catch (error) { fail(error); }
    }
    refreshers.push(refresh);
    if ('ResizeObserver' in window) {
      observer = new ResizeObserver(scheduleRefresh);
      observer.observe(host);
    }
    refresh();
    } catch (error) {
      fail(error);
    }
  });
})();
