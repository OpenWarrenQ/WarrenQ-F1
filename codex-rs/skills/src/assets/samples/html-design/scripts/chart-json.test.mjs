import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { validate } from './validate.mjs';

const page = blocks => `<!doctype html><html><head><title>Test</title></head><body>
<div id="good"></div>${blocks}</body></html>`;

test('validator accepts strict chart JSON', () => {
  const spec = JSON.stringify({
    id: 'good',
    option: { series: [{ type: 'bar', data: [{ value: 2, itemStyle: { color: '#b42336' } }] }] }
  });
  const result = validate(page(
    `<script type="application/json" data-report-chart="good">${spec}</script>`
  ));
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.equal(result.chartsChecked, 1);
});

test('validator rejects JavaScript callbacks in chart blocks', () => {
  const result = validate(page(
    '<script type="application/json" data-report-chart="good">{"id":"good","option":{"series":[{"type":"bar","itemStyle":{"color":function(p){return p.value > 0 ? "red" : "green"}},"data":[2,-1]}]}}</script>'
  ));
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /invalid JSON/);
});

test('validator enforces chart marker, container and typed series contracts', () => {
  const result = validate(page(
    '<script data-report-chart="other">{"id":"missing","option":{"series":[{"data":[1]}]}}</script>'
  ));
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /expected type="application\/json"/);
  assert.match(result.errors.join('\n'), /missing chart container: missing/);
  assert.match(result.errors.join('\n'), /marker and configuration id differ/);
  assert.match(result.errors.join('\n'), /series must contain typed series objects/);
});

test('runtime isolates invalid JSON and initializes later charts', () => {
  const notices = [];
  const makeHost = id => ({
    id,
    style: {},
    isConnected: true,
    clientWidth: 600,
    clientHeight: 320,
    getClientRects() { return [{}]; },
    after(node) { notices.push(node); },
    setAttribute() {},
    addEventListener() {}
  });
  const goodHost = makeHost('good');
  const badHost = makeHost('bad');
  const nodes = [
    { textContent: '{"id":"bad","option":', getAttribute: () => 'bad', after(node) { notices.push(node); } },
    {
      textContent: '{"id":"good","option":{"xAxis":{"data":["A"]},"series":[{"name":"S","type":"bar","data":[1]}]}}',
      getAttribute: () => 'good',
      after(node) { notices.push(node); }
    }
  ];
  const document = {
    addEventListener() {},
    querySelectorAll: () => nodes,
    getElementById: id => id === 'good' ? goodHost : id === 'bad' ? badHost : null,
    createElement: () => ({
      style: {},
      setAttribute(name, value) { this[name] = value; },
      remove() {}
    })
  };
  const echarts = {
    format: { encodeHTML: String },
    init: () => ({
      setOption() {},
      getOption: () => ({}),
      on() {},
      dispatchAction() {},
      resize() {},
      dispose() {}
    })
  };
  class ResizeObserver {
    observe() {}
  }
  const window = {};
  vm.runInNewContext(
    readFileSync(new URL('../assets/report-charts.js', import.meta.url), 'utf8'),
    { window, document, echarts, ResizeObserver, getComputedStyle: () => ({ fontFamily: 'sans-serif' }), console: { error() {} }, addEventListener() {} }
  );

  assert.equal(window.ReportCharts.has('good'), true);
  assert.deepEqual(
    Array.from(window.ReportChartErrors, error => ({ id: error.id, message: error.message })),
    [{ id: 'bad', message: 'Unexpected end of JSON input' }]
  );
  assert.equal(notices.filter(node => node['data-chart-error'] === 'bad').length, 1);
});
