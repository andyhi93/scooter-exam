/* 機車筆試紙本模擬考產生器
 * 純前端：讀取 data/questions.json，用可重現的亂數種子抽題，產生可列印試卷。
 *
 * 試卷代碼格式：<模式><題數><選項>-<種子>-<份次>
 *   模式：F = 仿正式考試；A/B/C = 單一分類（依 CATEGORIES 順序）
 *   選項：N = 不打亂選項；S = 打亂選項
 *   例：F35N-7KQ2MX-1  → 仿正式、35 題、不打亂、種子 7KQ2MX、第 1 份
 * 同一組種子產生的多份試卷彼此不重複；重現第 k 份時會依序重算第 1～k 份，結果與當初完全相同。
 */
(() => {
  'use strict';

  // 官方分類（順序固定，代碼字母 A～C 依此順序）與正式考試題數。
  // 正式考試 50 題：正確觀念與態度 12、主動停讓文化 12、安全駕駛能力 11、危險感知能力 15。
  // 危險感知能力題需看影片／圖片，本來就是上機作答，紙本不收錄，改在網頁提供官方練習連結。
  const CATEGORIES = [
    { key: 'A', name: '正確觀念與態度', ratio: 12 / 35 },
    { key: 'B', name: '主動停讓文化',   ratio: 12 / 35 },
    { key: 'C', name: '安全駕駛能力',   ratio: 11 / 35 },
  ];
  const OFFICIAL_PAPER_COUNT = 35; // 正式考試中紙本可練習的題數（50 − 危險感知 15）
  const SEED_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 去掉易混淆的 0/O/1/I/L
  const CODE_RE = /^([FABC])(\d{1,3})([NS])-([2-9A-HJKMNP-Z]{6})-(\d{1,2})$/;
  const MAX_COUNT = 200;
  const MAX_COPIES = 20;

  const $ = (sel) => document.querySelector(sel);
  const state = { bank: null, byCategory: new Map(), lastPapers: [] };

  // ---------- 可重現亂數 ----------
  function hashString(str) { // cyrb128 → 4 個 32-bit 種子
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0; i < str.length; i++) {
      const k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
  }
  function makeRng(seedStr) { // sfc32
    let [a, b, c, d] = hashString(seedStr);
    const next = () => {
      a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
      let t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      t = (t + d) | 0;
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
    for (let i = 0; i < 15; i++) next();
    return next;
  }
  const randInt = (rng, n) => Math.floor(rng() * n);
  function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = randInt(rng, i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  function sample(arr, k, rng) { // 不放回抽 k 個（不改動原陣列）
    const copy = arr.slice();
    const n = Math.min(k, copy.length);
    for (let i = 0; i < n; i++) {
      const j = i + randInt(rng, copy.length - i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, n);
  }
  function newSeed() {
    const buf = new Uint32Array(6);
    crypto.getRandomValues(buf);
    return Array.from(buf, (x) => SEED_ALPHABET[x % SEED_ALPHABET.length]).join('');
  }

  // ---------- 代碼 ----------
  function encodeCode(cfg, index) {
    return `${cfg.mode}${cfg.count}${cfg.shuffle ? 'S' : 'N'}-${cfg.seed}-${index}`;
  }
  function decodeCode(code) {
    const m = CODE_RE.exec(code.trim().toUpperCase());
    if (!m) return null;
    const count = Number(m[2]);
    const index = Number(m[5]);
    if (count < 1 || count > MAX_COUNT || index < 1 || index > MAX_COPIES) return null;
    return { mode: m[1], count, shuffle: m[3] === 'S', seed: m[4], index };
  }

  // ---------- 抽題 ----------
  // 依比例分配題數（最大餘數法），保證加總 = total
  function apportion(total, cats) {
    const raw = cats.map((c) => total * c.ratio);
    const base = raw.map(Math.floor);
    let left = total - base.reduce((s, x) => s + x, 0);
    const order = raw.map((x, i) => [x - Math.floor(x), i]).sort((p, q) => q[0] - p[0] || p[1] - q[1]);
    for (let k = 0; left > 0; k = (k + 1) % order.length, left--) base[order[k][1]]++;
    return base;
  }

  // 從 pool 抽 k 題：優先用還沒出過的題目，不夠才回頭用已出過的
  function drawFrom(pool, k, used, rng) {
    const fresh = pool.filter((q) => !used.has(q.id));
    const picked = sample(fresh, k, rng);
    let reused = 0;
    if (picked.length < k) {
      const stale = pool.filter((q) => used.has(q.id));
      const extra = sample(stale, k - picked.length, rng);
      reused = extra.length;
      picked.push(...extra);
    }
    return { picked, reused };
  }

  function drawPaper(cfg, used, rng) {
    let chosen = [];
    let reused = 0;
    const notes = [];

    if (cfg.mode === 'F') {
      const quotas = apportion(cfg.count, CATEGORIES);
      let shortfall = 0;
      CATEGORIES.forEach((cat, i) => {
        const pool = state.byCategory.get(cat.name) || [];
        const r = drawFrom(pool, quotas[i], used, rng);
        chosen.push(...r.picked);
        reused += r.reused;
        const miss = quotas[i] - r.picked.length;
        if (miss > 0) {
          shortfall += miss;
          notes.push(`「${cat.name}」可用題目不足 ${miss} 題，改由其他分類補足`);
        }
      });
      if (shortfall > 0) {
        const have = new Set(chosen.map((q) => q.id));
        const rest = state.bank.filter((q) => !have.has(q.id));
        const r = drawFrom(rest, shortfall, used, rng);
        chosen.push(...r.picked);
        reused += r.reused;
      }
      shuffleInPlace(chosen, rng); // 各分類打散，比較像正式考試
    } else {
      const cat = CATEGORIES.find((c) => c.key === cfg.mode);
      const pool = state.byCategory.get(cat.name) || [];
      const r = drawFrom(pool, cfg.count, used, rng);
      chosen = r.picked;
      reused = r.reused;
      shuffleInPlace(chosen, rng);
    }

    const items = chosen.map((q) => {
      const order = q.options.map((_, i) => i);
      if (cfg.shuffle) shuffleInPlace(order, rng);
      return {
        q,
        options: order.map((i) => q.options[i]),
        answer: order.indexOf(q.answer - 1) + 1, // 1-based，對應打亂後的順序
      };
    });
    chosen.forEach((q) => used.add(q.id));
    if (reused > 0) notes.push(`題庫不足以完全不重複，有 ${reused} 題與前面的試卷重複`);
    return { items, notes };
  }

  function generate(cfg, from, to) {
    const rng = makeRng(`${cfg.mode}|${cfg.count}|${cfg.shuffle ? 1 : 0}|${cfg.seed}`);
    const used = new Set();
    const papers = [];
    for (let i = 1; i <= to; i++) {
      const p = drawPaper(cfg, used, rng);
      if (i >= from) papers.push({ ...p, index: i, code: encodeCode(cfg, i) });
    }
    return papers;
  }

  // ---------- 版面 ----------
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  };
  const CIRCLED = ['(1)', '(2)', '(3)', '(4)', '(5)', '(6)'];

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  }
  function modeLabel(cfg) {
    if (cfg.mode === 'F') return '仿正式考試';
    return `分類練習：${CATEGORIES.find((c) => c.key === cfg.mode).name}`;
  }

  function renderPaper(paper, cfg, total) {
    const n = paper.items.length;
    const pts = 100 / n;
    const ptsText = Number.isInteger(pts) ? `，每題 ${pts} 分` : '';

    const head = el('header', { class: 'paper-head' },
      el('div', { class: 'paper-title-row' },
        el('h2', { class: 'paper-title', text: '機車駕照筆試模擬試卷' }),
        el('span', { class: 'paper-code', text: `代碼 ${paper.code}` })),
      el('div', { class: 'paper-meta' },
        el('span', { text: `第 ${paper.index} 份${total > 1 ? `／共 ${total} 份` : ''}` }),
        el('span', { text: `日期 ${todayStr()}` }),
        el('span', {}, '姓名 ', el('span', { class: 'blank' })),
        el('span', {}, '分數 ', el('span', { class: 'blank short' }))),
      el('div', { class: 'paper-note',
        text: `${modeLabel(cfg)}｜單選題 ${n} 題${ptsText}。請將答案代號填入題號前的括號內。`
          + (cfg.mode === 'F' && n === OFFICIAL_PAPER_COUNT ? '正式考試另有危險感知能力 15 題（上機作答），合計 50 題、85 分及格。' : '') }));

    const list = el('ol', { class: 'questions' });
    paper.items.forEach((it, i) => {
      const longOpts = it.options.some((o) => o.length > 16) || it.options.join('').length > 40;
      const opts = el('ol', { class: `q-options${longOpts ? ' stacked' : ''}` },
        ...it.options.map((o, k) => el('li', { text: `${CIRCLED[k]} ${o}` })));
      const fig = it.q.image
        ? el('figure', { class: 'q-figure' },
            el('img', { src: `data/${it.q.image}`, alt: `第 ${i + 1} 題附圖`, loading: 'eager' }))
        : null;
      list.append(el('li', { class: 'q' },
        el('div', { class: 'q-stem' },
          el('span', { class: 'q-bracket', text: '(　　)' }),
          el('span', { class: 'q-num', text: `${i + 1}.` }),
          // 標誌題的題目就是附圖，官方檔案沒有文字題幹
          it.q.question
            ? el('span', { class: 'q-text', text: it.q.question })
            : el('span', { class: 'q-text see-figure', text: '（請看圖作答）' })),
        el('div', { class: 'q-body' }, opts, fig)));
    });

    const foot = el('footer', { class: 'paper-foot',
      text: '題目來源：交通部公路局公告機車筆試題庫，僅供練習。危險感知能力題請至監理服務網「駕照線上模擬測驗」練習：www.mvdis.gov.tw/m3-simulator-drv/index' });

    return el('article', { class: 'sheet paper' }, head, list, foot);
  }

  function renderAnswers(paper) {
    const COLS = 10;
    const table = el('table', { class: 'answer-table' });
    const items = paper.items;
    for (let start = 0; start < items.length; start += COLS) {
      const slice = items.slice(start, start + COLS);
      const hr = el('tr', {}, ...slice.map((_, k) => el('th', { text: String(start + k + 1) })));
      const ar = el('tr', {}, ...slice.map((it) =>
        el('td', { class: 'ans' }, String(it.answer), el('span', { class: 'orig', text: `#${it.q.id}` }))));
      for (let k = slice.length; k < COLS; k++) { hr.append(el('th')); ar.append(el('td')); }
      table.append(hr, ar);
    }

    // 各分類題數統計
    const counts = new Map();
    items.forEach((it) => counts.set(it.q.category, (counts.get(it.q.category) || 0) + 1));
    const sum = el('table', {},
      el('tr', {}, el('th', { text: '分類' }), el('th', { text: '題數' })),
      ...CATEGORIES.filter((c) => counts.has(c.name))
        .map((c) => el('tr', {}, el('td', { text: c.name }), el('td', { text: String(counts.get(c.name)) }))));

    return el('article', { class: 'sheet answers' },
      el('header', { class: 'paper-head' },
        el('div', { class: 'paper-title-row' },
          el('h2', { class: 'paper-title', text: `答案卷（第 ${paper.index} 份）` }),
          el('span', { class: 'paper-code', text: `代碼 ${paper.code}` })),
        el('div', { class: 'paper-note', text: '上排為試卷題號，下排為正確答案代號；小字 # 為官方題庫題號，可回原題庫查詢。' })),
      table,
      el('div', { class: 'answer-summary' }, '本份試卷分類題數：', sum),
      paper.notes.length ? el('p', { class: 'paper-note', text: `備註：${paper.notes.join('；')}` }) : null);
  }

  function render(papers, cfg, total, withAnswers) {
    const out = $('#output');
    out.replaceChildren();
    for (const p of papers) {
      out.append(renderPaper(p, cfg, total));
      if (withAnswers) out.append(renderAnswers(p));
    }
    state.lastPapers = papers;
    $('#print-btn').disabled = papers.length === 0;
  }

  // ---------- 互動 ----------
  function setStatus(msg, isError = false) {
    const s = $('#status');
    s.textContent = msg;
    s.classList.toggle('error', isError);
  }

  function readForm() {
    const mode = document.querySelector('input[name=mode]:checked').value;
    const clamp = (v, lo, hi, d) => {
      const n = Math.floor(Number(v));
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
    };
    return {
      mode: mode === 'F' ? 'F' : $('#category').value,
      count: clamp($('#count').value, 1, MAX_COUNT, OFFICIAL_PAPER_COUNT),
      copies: clamp($('#copies').value, 1, MAX_COPIES, 1),
      shuffle: $('#shuffle').checked,
      withAnswers: $('#with-answers').checked,
    };
  }

  function poolSize(mode) {
    if (mode === 'F') return state.bank.length;
    const cat = CATEGORIES.find((c) => c.key === mode);
    return (state.byCategory.get(cat.name) || []).length;
  }

  function onGenerate(ev) {
    ev.preventDefault();
    if (!state.bank) return;
    const f = readForm();
    $('#count').value = f.count;
    $('#copies').value = f.copies;
    const size = poolSize(f.mode);
    if (f.count > size) {
      setStatus(`這個範圍只有 ${size} 題可用，請把題數調低。`, true);
      return;
    }
    const cfg = { mode: f.mode, count: f.count, shuffle: f.shuffle, seed: newSeed() };
    const papers = generate(cfg, 1, f.copies);
    render(papers, cfg, f.copies, f.withAnswers);
    const warn = papers.flatMap((p) => p.notes);
    setStatus(`已產生 ${papers.length} 份試卷（代碼 ${papers.map((p) => p.code).join('、')}）。${warn.length ? '注意：' + [...new Set(warn)].join('；') : ''}`);
    history.replaceState(null, '', `?code=${encodeURIComponent(papers[0].code)}`);
    $('#output').scrollIntoView({ behavior: 'smooth' });
  }

  function reproduce(code) {
    const c = decodeCode(code);
    if (!c) {
      setStatus('代碼格式不正確，應類似「F35N-7KQ2MX-1」。', true);
      return false;
    }
    if (c.count > poolSize(c.mode)) {
      setStatus('這個代碼的題數超過目前題庫可用題數，無法重現。', true);
      return false;
    }
    const cfg = { mode: c.mode, count: c.count, shuffle: c.shuffle, seed: c.seed };
    const papers = generate(cfg, c.index, c.index);
    render(papers, cfg, 1, $('#with-answers').checked);
    // 同步設定區，方便使用者看出代碼代表的設定
    document.querySelector(`input[name=mode][value=${c.mode === 'F' ? 'F' : 'C'}]`).checked = true;
    if (c.mode !== 'F') $('#category').value = c.mode;
    $('#category-field').hidden = c.mode === 'F';
    $('#count').value = c.count;
    $('#shuffle').checked = c.shuffle;
    setStatus(`已依代碼 ${papers[0].code} 重現試卷。`);
    history.replaceState(null, '', `?code=${encodeURIComponent(papers[0].code)}`);
    return true;
  }

  function waitForImages() {
    const imgs = Array.from(document.querySelectorAll('#output img'));
    return Promise.all(imgs.map((img) => (img.complete ? null
      : new Promise((res) => { img.onload = img.onerror = res; }))));
  }

  async function init() {
    const sel = $('#category');
    CATEGORIES.forEach((c) => sel.append(el('option', { value: c.key, text: c.name })));
    document.querySelectorAll('input[name=mode]').forEach((r) =>
      r.addEventListener('change', () => { $('#category-field').hidden = r.value === 'F' && r.checked; }));
    $('#settings').addEventListener('submit', onGenerate);
    $('#code-form').addEventListener('submit', (ev) => { ev.preventDefault(); reproduce($('#code-input').value); });
    $('#print-btn').addEventListener('click', async () => { await waitForImages(); window.print(); });

    setStatus('載入題庫中…');
    try {
      const res = await fetch('data/questions.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // 只收紙本分類；影片題（萬一題庫有）也排除
      const names = new Set(CATEGORIES.map((c) => c.name));
      state.bank = data.questions.filter((q) => !q.video && names.has(q.category));
      for (const c of CATEGORIES) state.byCategory.set(c.name, []);
      for (const q of state.bank) state.byCategory.get(q.category).push(q);
      Array.from(sel.options).forEach((o) => {
        const c = CATEGORIES.find((x) => x.key === o.value);
        o.textContent = `${c.name}（${state.byCategory.get(c.name).length} 題）`;
      });
      const skipped = data.questions.length - state.bank.length;
      setStatus(`題庫已載入：可抽 ${state.bank.length} 題${skipped ? `（另有 ${skipped} 題不適合紙本，已排除）` : ''}。`);
    } catch (err) {
      setStatus(`題庫載入失敗（${err.message}）。若是直接開啟本機檔案，請改用本機伺服器，例如 python3 -m http.server。`, true);
      return;
    }

    const code = new URLSearchParams(location.search).get('code');
    if (code) {
      $('#code-input').value = code;
      reproduce(code);
    }
  }

  // 供測試用
  window.__exam = { generate, decodeCode, encodeCode, apportion, state };
  init();
})();
