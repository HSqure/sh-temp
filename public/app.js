'use strict';

const $ = id => document.getElementById(id);
const offset = 8 * 3600;
const fmt = value => Number.isFinite(value) ? value.toFixed(1) : '—';
const localTime = time => new Date((time + offset) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const coverageFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const names = { '1H': '1小时', '2H': '2小时', '4H': '4小时', D: '日线', W: '周线', M: '月线', Y: '年线' };
const recent = { '1H': 168, '2H': 168, '4H': 180, D: 90, W: 52, M: 12, Y: 5 };
const dateLength = { D: 10, W: 10, M: 7, Y: 4 };
const maColors = { 5: '--gold', 10: '--purple', 20: '--blue', 60: '--orange' };
const maPeriods = [5, 10, 20, 60];
const bollLines = ['upper', 'mid', 'lower'];
const maInput = n => document.querySelector('[data-ma="' + n + '"]');
const themeKey = 'sh-temp.theme';

let data, chart, candle;
const lines = {};
let period = 'D', shown = [], stats = new Map(), lookup = new Map(), range = 'year', lastSelected = null;

function applyTheme() {
    const hour = new Date().getHours();
    const automatic = hour >= 6 && hour < 18 ? 'day' : 'night';
    const control = $('theme');
    const theme = control.value === 'auto' ? automatic : control.value;
    const autoLabel = automatic === 'day' ? '自动 · 白天' : '自动 · 黑夜';
    if (control.options[0].textContent !== autoLabel) control.options[0].textContent = autoLabel;
    if (document.documentElement.dataset.theme === theme) return;
    document.documentElement.dataset.theme = theme;
    if (chart) applyChartTheme();
}

function initTheme() {
    const control = $('theme');
    try {
        const saved = localStorage.getItem(themeKey);
        if (saved === 'day' || saved === 'night') control.value = saved;
    } catch {
        // Theme controls still work when browser storage is unavailable.
    }
    control.addEventListener('change', () => {
        try {
            localStorage.setItem(themeKey, control.value);
        } catch {
            // Keep the choice for the current page.
        }
        applyTheme();
    });
    document.addEventListener('visibilitychange', applyTheme);
    window.addEventListener('focus', applyTheme);
    setInterval(applyTheme, 30_000);
    applyTheme();
}

function applyChartTheme() {
    const style = getComputedStyle(document.documentElement);
    const color = name => style.getPropertyValue(name).trim();
    const border = color('--line');
    const up = color('--red');
    const down = color('--green');

    chart.applyOptions({
        layout: {
            background: { type: LightweightCharts.ColorType.Solid, color: color('--panel') },
            textColor: color('--muted'),
        },
        grid: { vertLines: { color: border }, horzLines: { color: border } },
        rightPriceScale: { borderColor: border },
        timeScale: { borderColor: border },
    });
    candle.applyOptions({
        upColor: up, borderUpColor: up, wickUpColor: up,
        downColor: down, borderDownColor: down, wickDownColor: down,
    });
    for (const n of maPeriods) lines[n].applyOptions({ color: color(maColors[n]) });
    for (const key of bollLines) lines[key].applyOptions({ color: color('--boll') });
}

function makeChart() {
    const charts = window.LightweightCharts;
    if (!charts) throw Error('图表库未安装，请运行 ./run.sh');
    chart = charts.createChart($('chart'), {
        autoSize: true,
        layout: { attributionLogo: true },
        rightPriceScale: { scaleMargins: { top: .1, bottom: .1 } },
        timeScale: { secondsVisible: false, rightOffset: 4 },
        crosshair: { mode: charts.CrosshairMode.Normal },
        localization: {
            locale: 'zh-CN',
            timeFormatter: time => localTime(time - offset),
            priceFormatter: value => value.toFixed(1) + '°',
        },
    });
    candle = chart.addSeries(charts.CandlestickSeries, {
        priceFormat: { type: 'price', precision: 1, minMove: .1 },
    });
    const lineOptions = {
        lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
    };
    for (const n of maPeriods) lines[n] = chart.addSeries(charts.LineSeries, lineOptions);
    for (const key of bollLines) {
        lines[key] = chart.addSeries(charts.LineSeries, {
            ...lineOptions,
            lineStyle: key === 'mid' ? charts.LineStyle.Dotted : charts.LineStyle.Dashed,
        });
    }
    applyChartTheme();
    chart.subscribeCrosshairMove(parameter => legend(lookup.get(parameter.time) ?? lastSelected));
    chart.timeScale().subscribeVisibleLogicalRangeChange(updateViewportExtrema);
}

function rolling(rows, n) {
    const out = new Map();
    let samples = [], sum = 0, squares = 0;
    for (const row of rows) {
        if (!Number.isFinite(row.close)) {
            samples = [];
            sum = 0;
            squares = 0;
            continue;
        }
        const value = row.close;
        samples.push(value);
        sum += value;
        squares += value * value;
        if (samples.length > n) {
            const old = samples.shift();
            sum -= old;
            squares -= old * old;
        }
        if (samples.length === n) {
            const mean = sum / n;
            const sd = Math.sqrt(Math.max(0, squares / n - mean * mean));
            out.set(row.time, { mean, sd });
        }
    }
    return out;
}

function clampedInput(id, fallback, min, max) {
    const input = $(id).valueAsNumber;
    return Number.isFinite(input) ? Math.max(min, Math.min(max, input)) : fallback;
}

function legend(row) {
    if (!row) {
        $('legend').textContent = '—';
        $('indicators').textContent = '—';
        return;
    }
    const values = stats.get(row.time) ?? {};
    const field = (label, value, className = '') =>
        '<span class="' + className + '">' + label + ' <b>' + fmt(value) + '</b></span>';
    const label = localTime(row.time).slice(0, dateLength[period] ?? 16);
    const date = '<span>' + label + (row.partial ? ' · 周期未覆盖完整' : '') + '</span>';
    const detail = row.n
        ? field('开', row.open) + field('高', row.high) + field('低', row.low) + field('收', row.close)
            + '<span>观测 ' + row.n + ' 次 · 小时覆盖 ' + coverageFormat.format(row.coverage) + '</span>'
        : '<span>缺测 · 无 K 线</span>';
    $('legend').innerHTML = date + detail;
    const averages = maPeriods.filter(n => maInput(n).checked)
        .map(n => field('MA' + n, values[n], 'ma' + n)).join('');
    const boll = $('boll').checked
        ? field('BOLL U', values.upper, 'boll') + field('MID', values.mid, 'boll') + field('L', values.lower, 'boll')
        : '';
    $('indicators').innerHTML = averages + boll;
}

function yearStart(year) {
    return Date.UTC(year, 0, 1) / 1000 - offset;
}

function inYear(row, start) {
    return row.time >= start || (period === 'W' && row.time + 604800 > start);
}

function updateViewportExtrema(logical) {
    let high = -Infinity;
    let low = Infinity;
    if (logical) {
        // Include the edge candles whose slots overlap the viewport.
        const first = Math.max(0, Math.ceil(logical.from - .5));
        const last = Math.min(shown.length - 1, Math.floor(logical.to + .5));
        for (let index = first; index <= last; index++) {
            const row = shown[index];
            if (!row.n) continue;
            high = Math.max(high, row.high);
            low = Math.min(low, row.low);
        }
    }
    const label = Number.isFinite(high) ? fmt(high) + '° / ' + fmt(low) + '°' : '—';
    const display = $('viewport-extrema');
    if (display.textContent !== label) display.textContent = label;
}

function loadSeries(reset = true) {
    const rows = data.periods[period];
    const year = data.meta.targetYear;
    const start = yearStart(year);
    const end = yearStart(year + 1);
    shown = $('warmup').checked ? rows : rows.filter(row => row.time < end && inYear(row, start));
    lookup = new Map(shown.map(row => [row.time + offset, row]));
    stats = new Map();

    const n = Math.round(clampedInput('bn', 20, 2, 120));
    const sigma = clampedInput('sigma', 2, .5, 5);
    const warmupStart = Math.max(0, rows.indexOf(shown[0]) - Math.max(60, n) + 1);
    const history = warmupStart ? rows.slice(warmupStart) : rows;
    const averages = Object.fromEntries(maPeriods.map(key => [key, rolling(history, key)]));
    const boll = rolling(history, n);
    for (const row of shown) {
        const z = boll.get(row.time);
        const values = Object.fromEntries(maPeriods.map(key => [key, averages[key].get(row.time)?.mean]));
        if (z) {
            values.upper = z.mean + sigma * z.sd;
            values.mid = z.mean;
            values.lower = z.mean - sigma * z.sd;
        }
        stats.set(row.time, values);
    }

    candle.setData(shown.map(row => {
        const time = row.time + offset;
        if (!row.n) return { time };
        return { time, open: row.open, high: row.high, low: row.low, close: row.close };
    }));
    for (const [key, line] of Object.entries(lines)) {
        const visible = bollLines.includes(key) ? $('boll').checked : maInput(key).checked;
        line.setData(shown.map(row => {
            const time = row.time + offset;
            const value = stats.get(row.time)[key];
            return Number.isFinite(value) ? { time, value } : { time };
        }));
        line.applyOptions({ visible });
    }

    chart.timeScale().applyOptions({ timeVisible: period.endsWith('H') });
    const candles = shown.filter(row => row.n);
    lastSelected = candles.at(-1);
    legend(lastSelected);
    $('coverage').textContent = lastSelected ? coverageFormat.format(lastSelected.coverage) : '—';
    $('partial').textContent = lastSelected?.partial ? '周期未覆盖完整' : '周期已结束';
    const missing = shown.length - candles.length;
    const low = candles.filter(row => !row.partial && row.coverage < .9).length;
    $('status').textContent = names[period] + ' · ' + candles.length.toLocaleString() + ' 根有效 K 线 · '
        + missing + ' 根缺测 · ' + low + ' 根已结束周期的小时覆盖率低于 90%'
        + (period === 'W' ? ' · 年首跨年周从上年周一开始' : '');
    if (reset) setRange(range);
    updateViewportExtrema(chart.timeScale().getVisibleLogicalRange());
}

function setActive(button, active) {
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
}

function setRange(value) {
    range = value;
    document.querySelectorAll('[data-range]').forEach(button => setActive(button, button.dataset.range === range));
    if (!shown.length) return;
    const scale = chart.timeScale();
    if (range === 'all') {
        if (!$('warmup').checked) {
            $('warmup').checked = true;
            loadSeries(false);
        }
        scale.setVisibleLogicalRange({ from: -.8, to: shown.length + 1.2 });
        return;
    }
    const start = yearStart(data.meta.targetYear);
    const first = range === 'recent'
        ? Math.max(0, shown.length - recent[period])
        : Math.max(0, shown.findIndex(row => inYear(row, start)));
    scale.setVisibleLogicalRange({ from: first - .8, to: shown.length + 1.2 });
}

function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCSV() {
    const header = 'time,open,high,low,close,observations,hour_coverage,partial,ma5,ma10,ma20,ma60,boll_upper,boll_mid,boll_lower';
    const rows = shown.map(row => {
        const values = stats.get(row.time) ?? {};
        return [
            localTime(row.time), row.open, row.high, row.low, row.close, row.n, row.coverage, row.partial,
            values[5], values[10], values[20], values[60], values.upper, values.mid, values.lower,
        ].join(',');
    });
    download(new Blob([header + '\n' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'SH-TEMP-' + period + '.csv');
}

async function init() {
    try {
        const response = await fetch('data/market.json', { cache: 'no-store' });
        if (!response.ok) throw Error('找不到数据，请先运行 python3 fetch.py');
        data = await response.json();

        const meta = data.meta;
        const start = yearStart(meta.targetYear);
        const end = yearStart(meta.targetYear + 1);
        const hourly = data.periods['1H'].filter(row => row.n && row.time >= start && row.time < end);
        if (!hourly.length) throw Error('目标年无有效观测');
        const years = [...new Set([meta.first.slice(0, 4), meta.last.slice(0, 4)])].join('–');
        $('source').textContent = meta.station + ' · ' + meta.source + ' · ' + years + ' 实测';
        $('quote').textContent = fmt(hourly.at(-1).close) + '°C';
        $('last').textContent = '截至 ' + meta.last.slice(0, 16).replace('T', ' ');
        $('extrema').textContent = fmt(Math.max(...hourly.map(row => row.high))) + '° / '
            + fmt(Math.min(...hourly.map(row => row.low))) + '°';
        const count = hourly.reduce((sum, row) => sum + row.n, 0);
        $('count').textContent = meta.targetYear + ' 年 · ' + count.toLocaleString() + ' 次观测';

        makeChart();
        for (const [key, name] of Object.entries(names)) {
            if (!data.periods[key]) continue;
            const button = document.createElement('button');
            button.textContent = name;
            button.dataset.period = key;
            setActive(button, key === period);
            button.onclick = () => {
                period = key;
                document.querySelectorAll('[data-period]').forEach(item => setActive(item, item === button));
                if (key === 'Y') {
                    range = 'all';
                    $('warmup').checked = true;
                }
                if (key.endsWith('H') && range === 'year') range = 'recent';
                if (key === 'M' && range === 'recent') range = 'year';
                loadSeries();
            };
            $('periods').appendChild(button);
        }
        document.querySelectorAll('[data-range]').forEach(button => button.onclick = () => setRange(button.dataset.range));
        document.querySelectorAll('[data-ma],#boll,#bn,#sigma').forEach(control =>
            control.addEventListener('change', () => loadSeries(false)));
        $('warmup').onchange = () => {
            if (!$('warmup').checked && range === 'all') range = 'year';
            loadSeries();
        };
        $('reset').onclick = () => setRange(range);
        $('png').onclick = () => chart.takeScreenshot().toBlob(blob => {
            if (blob) download(blob, 'SH-TEMP-' + period + '.png');
        });
        $('csv').onclick = exportCSV;
        loadSeries();
    } catch (error) {
        $('status').textContent = error.message;
        console.error(error);
    }
}

initTheme();
init();
