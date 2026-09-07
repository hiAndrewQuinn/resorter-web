// resorter-web -- drives the unmodified resorter.r inside webR.
//
// The script is an ordinary interactive stdin/stdout program. We don't change
// it; we just give it a better pair of hands. See shims.R for the three
// adaptations that make that possible, and why each one is needed.

const WEBR_VERSION = 'v0.6.0';   // pinned deliberately; bump only after testing
const IN_CSV = '/in.csv';
const OUT_CSV = '/out.csv';

const MAX_FILE_BYTES = 1 << 20;   // 1 MB; a list of names is a few KB at most
const MAX_LINES = 5000;           // n·log(n) questions gets silly long well before this
const DROP_HELP = 'Or drag a text file onto the box — it is read here in your browser and never uploaded.';

const $ = (id) => document.getElementById(id);
const views = ['input', 'compare', 'results', 'error'];
const show = (name) => views.forEach((v) => { $('view-' + v).hidden = v !== name; });

const EXAMPLE = ['Inky', 'Pinky', 'Blinky', 'Clyde'];

let con = null;          // webR Console
let webR = null;
let ready = false;
let running = false;     // a ranking is in progress
let pending = null;      // the comparison R is currently blocked on
let notify = null;       // resolver for whatever the driver is waiting on
let promptWaiters = [];  // resolvers waiting for the REPL to come back to '>'
let finished = false;
let lastCsv = '';

// ── plumbing ────────────────────────────────────────────────────────────────

function logR(text) {
  const el = $('rlog');
  el.textContent += text + '\n';
  el.scrollTop = el.scrollHeight;
}

function boot(msg, state) {
  $('bootmsg').textContent = msg;
  const dot = $('bootdot');
  dot.classList.toggle('busy', !state);
  dot.classList.toggle('ready', state === 'ready');
}

function fail(err) {
  console.error(err);
  $('errmsg').textContent = String((err && err.message) || err);
  show('error');
}

// R sends the current comparison out through readline()'s prompt argument.
// Fields are length-prefixed in characters, so item names can contain
// anything at all -- quotes, commas, emoji.
function parseQuestion(p) {
  const m = /^RSRTQ (\d+) (\d+) (\d+) (\d+) ([\s\S]*)$/.exec(p);
  if (!m) return null;
  const [, n1, n2, i, total] = m;
  const cps = Array.from(m[5]);
  return {
    a: cps.slice(0, +n1).join(''),
    b: cps.slice(+n1, +n1 + +n2).join(''),
    i: +i,
    total: +total,
  };
}

function onPrompt(p) {
  if (typeof p !== 'string') return;
  const q = parseQuestion(p);
  if (q) {
    pending = q;
    resolve('question');
  } else if (p.trim() === '>') {
    // Back at the REPL prompt. While a ranking is running that means the
    // sourced script has returned -- the script's closing cat() has no
    // trailing newline and never reaches stdout, so this is the only
    // reliable completion signal.
    if (running) { finished = true; resolve('done'); }
    const waiting = promptWaiters;
    promptWaiters = [];
    waiting.forEach((res) => res());
  }
}

function resolve(what) {
  if (!notify) return;
  const n = notify;
  notify = null;
  n(what);
}

function nextEvent(ms = 300000) {
  return new Promise((res, rej) => {
    if (pending) return res('question');
    if (finished) return res('done');
    notify = res;
    setTimeout(() => { if (notify === res) { notify = null; rej(new Error('R stopped responding.')); } }, ms);
  });
}

// Run one line of R and wait for the REPL prompt to come back.
function rEval(line, ms = 30000) {
  return new Promise((res, rej) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; res(); } };
    promptWaiters.push(done);
    con.stdin(line);
    setTimeout(() => {
      if (settled) return;
      settled = true;
      promptWaiters = promptWaiters.filter((w) => w !== done);
      rej(new Error('R did not respond to: ' + line));
    }, ms);
  });
}

// ── start webR immediately, in the background ───────────────────────────────

async function init() {
  try {
    if (!window.crossOriginIsolated) {
      throw new Error(
        'This page needs cross-origin isolation to run R. If you just opened it, ' +
        'reload once; the service worker that enables it installs on first visit.'
      );
    }
    const { Console } = await import(`https://webr.r-wasm.org/${WEBR_VERSION}/webr.mjs`);

    con = new Console({
      stdout: (line) => logR(line),
      stderr: (line) => logR(line),
      prompt: onPrompt,
    }, {
      // argparser reads commandArgs(trailingOnly=TRUE); webR's RArgs feeds it.
      RArgs: ['--quiet', '--args', '--input', IN_CSV, '--output', OUT_CSV],
    });
    con.run();
    webR = con.webR;

    boot('Starting R…');
    await webR.init();

    boot('Installing BradleyTerry2 (one-time, a few MB)…');
    await webR.installPackages(['BradleyTerry2', 'argparser']);

    boot('Loading resorter.r…');
    for (const [path, url] of [[ '/shims.R', 'shims.R' ], [ '/resorter.r', 'resorter.r' ]]) {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`could not load ${url} (${res.status})`);
      await webR.FS.writeFile(path, new Uint8Array(await res.arrayBuffer()));
    }
    await rEval('source("/shims.R")');

    ready = true;
    boot('Ready — R is running in this tab.', 'ready');
    $('start').disabled = itemsFromBox().length < 3;
  } catch (err) {
    boot('R could not start.', 'error');
    ready = false;
    fail(err);
  }
}

// ── input ───────────────────────────────────────────────────────────────────

function itemsFromBox() {
  const seen = new Set();
  return $('items').value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

function refreshCount() {
  const items = itemsFromBox();
  const raw = $('items').value.split('\n').filter((s) => s.trim()).length;
  const dupes = raw - items.length;
  $('count').textContent =
    `${items.length} item${items.length === 1 ? '' : 's'}` +
    (dupes ? ` (${dupes} duplicate${dupes === 1 ? '' : 's'} will be ignored)` : '') +
    (items.length < 3 ? ' — you need at least 3.' : '');
  $('start').disabled = !ready || items.length < 3;
}

function toCsv(items) {
  return items.map((s) => '"' + s.replace(/"/g, '""') + '"').join('\n') + '\n';
}

// ── loading a list from a file ──────────────────────────────────────────────
//
// Everything here happens in the page: Blob.text() reads from the user's disk
// and the bytes go straight into the textarea. Nothing is uploaded anywhere.

// Filenames and file contents are attacker-controlled in the sense that
// matters here (someone drops a hostile .txt): only ever textContent.
function say(text, bad) {
  const el = $('dropmsg');
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

function offerUndo(previous) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'undo';
  btn.textContent = 'Undo';
  btn.onclick = () => {
    $('items').value = previous;
    refreshCount();
    say('Put your old list back.');
    $('items').focus();
  };
  $('dropmsg').appendChild(document.createTextNode(' '));
  $('dropmsg').appendChild(btn);
}

// Light validation only: enough to catch "you dropped a PDF" and "that file is
// enormous", not enough to get in the way of a legitimate list.
function loadText(text, name) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');

  // Blob.text() decodes binary into U+FFFD rather than throwing, so this --
  // plus the NUL check -- is what stands in for "is this actually text?".
  const junk = (text.match(/[\0�]/g) || []).length;
  if (junk > 2 || text.includes('\0')) {
    say(`${name} doesn’t look like a plain text file.`, true);
    return;
  }

  let lines = text.split('\n');
  let trimmed = false;
  if (lines.length > MAX_LINES) { lines = lines.slice(0, MAX_LINES); trimmed = true; }

  const kept = lines.filter((s) => s.trim().length > 0);
  if (kept.length === 0) {
    say(`${name} has no lines in it.`, true);
    return;
  }

  const previous = $('items').value;
  $('items').value = kept.join('\n');
  refreshCount();

  const n = itemsFromBox().length;
  say(`Loaded ${n} item${n === 1 ? '' : 's'} from ${name}.` +
      (trimmed ? ` Only the first ${MAX_LINES} lines were read.` : ''));
  if (previous.trim()) offerUndo(previous);
}

async function readFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    say(`${file.name} is ${Math.round(file.size / 1024)} KB — too big. ` +
        `Lists are expected to be under ${MAX_FILE_BYTES / 1024} KB.`, true);
    return;
  }
  try {
    // Deliberately loose about name and MIME type -- plenty of perfectly good
    // text files arrive as application/octet-stream or with no extension at
    // all. loadText() does the checking that actually matters.
    loadText(await file.text(), file.name);
  } catch {
    // Directories land here too: they read as a zero-byte File that throws.
    say(`Couldn’t read ${file.name}. Drop a single plain text file.`, true);
  }
}

// ── the ranking loop ────────────────────────────────────────────────────────

async function run() {
  const items = itemsFromBox();
  if (items.length < 3) return;

  try {
    $('start').disabled = true;
    $('rlog').textContent = '';
    pending = null; finished = false;

    await webR.FS.writeFile(IN_CSV, new TextEncoder().encode(toCsv(items)));
    await rEval('resorter_reset()');
    await rEval(`options(resorter.overrides = list(levels = ${Number($('levels').value)}))`);

    show('compare');
    setThinking(true);
    running = true;
    con.stdin('source("/resorter.r")');

    while (true) {
      const ev = await nextEvent();
      if (ev !== 'question') break;
      const answer = await ask(pending);
      pending = null;
      setThinking(true);
      con.stdin(answer);
      if (answer === 'q') break;
    }

    // 'q' breaks resorter.r's loop but it still writes the file afterwards;
    // wait for the REPL prompt that says the script has actually returned.
    $('progress').textContent = 'Working out the final ranking…';
    if (!finished) await nextEvent(60000).catch(() => {});
    running = false;

    lastCsv = new TextDecoder().decode(await webR.FS.readFile(OUT_CSV));
    window.__resorterCsv = lastCsv;
    renderResults(lastCsv);
    show('results');
  } catch (err) {
    running = false;
    fail(err);
  } finally {
    $('start').disabled = false;
  }
}

// R takes a moment to refit the model between questions. Make that visible
// rather than leaving the previous question on screen with dead buttons.
function setThinking(on) {
  $('choice-a').disabled = on;
  $('choice-b').disabled = on;
  $('tied').disabled = on;
  $('skip').disabled = on;
  if (on) {
    $('a-text').textContent = '';
    $('b-text').textContent = '';
    $('progress').textContent = 'Thinking…';
  }
}

// Render one comparison and resolve with the keystroke resorter.r expects.
function ask(q) {
  setThinking(false);
  $('a-text').textContent = q.a;
  $('b-text').textContent = q.b;
  const pct = q.total ? Math.round(((q.i - 1) / q.total) * 100) : 0;
  $('bar').style.width = pct + '%';
  $('progress').textContent = `Question ${q.i} of ${q.total}`;

  return new Promise((res) => {
    const finish = (answer) => {
      $('choice-a').onclick = $('choice-b').onclick = null;
      $('tied').onclick = $('skip').onclick = $('finish').onclick = null;
      document.removeEventListener('keydown', onKey);
      res(answer);
    };
    function onKey(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const map = { '1': '1', '2': '2', '3': '3', ArrowLeft: '1', ArrowRight: '3', ArrowUp: '2' };
      if (map[e.key]) { e.preventDefault(); finish(map[e.key]); }
    }
    $('choice-a').onclick = () => finish('1');
    $('choice-b').onclick = () => finish('3');
    $('tied').onclick = () => finish('2');
    $('skip').onclick = () => finish('s');
    $('finish').onclick = () => finish('q');
    document.addEventListener('keydown', onKey);
    $('choice-a').focus();
  });
}

// ── results ─────────────────────────────────────────────────────────────────

// resorter.r writes a plain two-column CSV via write.csv().
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

function renderResults(csv) {
  const rows = parseCsv(csv).slice(1);   // drop the header
  const max = Math.max(1, ...rows.map((r) => Number(r[1]) || 0));
  const tbody = $('results');
  tbody.textContent = '';
  rows.forEach((r, idx) => {
    const n = Number(r[1]) || 0;
    const tr = document.createElement('tr');
    const rank = document.createElement('td');
    rank.className = 'rank'; rank.textContent = String(idx + 1);
    const item = document.createElement('td');
    item.textContent = r[0];                       // never innerHTML
    const stars = document.createElement('td');
    stars.className = 'stars';
    stars.textContent = '★'.repeat(n) + '☆'.repeat(Math.max(0, max - n));
    stars.title = `${n} of ${max}`;
    tr.append(rank, item, stars);
    tbody.appendChild(tr);
  });
}

// ── wiring ──────────────────────────────────────────────────────────────────

$('items').addEventListener('input', refreshCount);
$('example').addEventListener('click', () => {
  $('items').value = EXAMPLE.join('\n');
  refreshCount();
  say(DROP_HELP);
});
$('start').addEventListener('click', run);
$('again').addEventListener('click', () => { show('input'); refreshCount(); say(DROP_HELP); $('items').focus(); });

// ── drag and drop ───────────────────────────────────────────────────────────

// Without this, a file dropped anywhere the page isn't listening makes the
// browser navigate away to it -- losing whatever was typed. Prevent the
// default everywhere and let the drop zone opt back in.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

const zone = $('dropzone');
let depth = 0;   // dragenter/dragleave also fire for children; count, don't toggle

function overOff() { depth = 0; zone.classList.remove('over'); }

zone.addEventListener('dragenter', (e) => {
  if (running || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  depth++;
  zone.classList.add('over');
});
zone.addEventListener('dragover', (e) => {
  if (running || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
zone.addEventListener('dragleave', () => { if (--depth <= 0) overOff(); });
zone.addEventListener('drop', (e) => {
  overOff();
  if (running) return;
  const files = e.dataTransfer.files;
  if (!files || !files.length) return;   // dropped text: let the browser insert it
  e.preventDefault();
  const extra = files.length - 1;
  readFile(files[0]).then(() => {
    if (extra > 0) {
      $('dropmsg').prepend(`${extra} other file${extra === 1 ? ' was' : 's were'} ignored. `);
    }
  });
});

$('pickfile').addEventListener('click', () => $('fileinput').click());
$('fileinput').addEventListener('change', (e) => {
  readFile(e.target.files[0]);
  e.target.value = '';            // so picking the same file again still fires
});

// Pasting a file (rather than its contents) is how a lot of people move things
// around, and costs three lines to support.
document.addEventListener('paste', (e) => {
  const file = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
  if (!running && file) { e.preventDefault(); readFile(file); }
});
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(lastCsv); $('copy').textContent = 'Copied'; }
  catch { $('copy').textContent = 'Copy failed'; }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500);
});
$('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([lastCsv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'ranking.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

show('input');
refreshCount();
init();
