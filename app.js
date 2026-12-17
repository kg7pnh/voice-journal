import { db, uid } from './db.js';
import { startRecording, makeTranscriber, canRecord, canTranscribe, isMobile, noSpeechReason, speechError } from './recorder.js';

// Speech-to-text availability; switched off for the session if the browser refuses it.
let txOK = canTranscribe;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDur = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const fmtTime = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtLong = t => new Date(t).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + ' · ' + fmtTime(t);

const MOODS = [
  { v: 1, label: 'Rough', c: 'var(--m1)' }, { v: 2, label: 'Low', c: 'var(--m2)' }, { v: 3, label: 'Okay', c: 'var(--m3)' },
  { v: 4, label: 'Good', c: 'var(--m4)' }, { v: 5, label: 'Great', c: 'var(--m5)' },
];
const PROMPTS = [
  "What's one thing from today you want to remember?", 'What took most of your energy today?',
  'Who did you enjoy talking to lately, and why?', 'What are you looking forward to this week?',
  "What's been on your mind that you haven't said out loud?", 'What went better than you expected?',
  'If tomorrow went perfectly, what would happen?', 'What did you learn today, big or small?',
];

const S = { entries: [], cur: null, q: '', day: null, month: new Date(), rec: null, recTarget: null };
S.month.setDate(1);

/* ---------- data ---------- */
const byNewest = (a, b) => b.createdAt - a.createdAt;
const find = id => S.entries.find(e => e.id === id);
const isBlank = e => !e.title.trim() && !e.body.trim() && !e.clips.length;
const haystack = e => [e.title, e.body, e.tags.join(' '), ...e.clips.map(c => c.transcript || '')].join(' ').toLowerCase();

/** The past day new entries should be dated, or null for now. Set by picking a past day on the calendar. */
const backDay = () => (S.day && S.day < dayKey(Date.now()) ? S.day : null);
const dayLabel = (k, opts = { weekday: 'long', month: 'long', day: 'numeric' }) => new Date(k + 'T12:00').toLocaleDateString([], opts);
/** A new entry, dated now or, for a past day, at the current time of day on that day. */
function newEntry(day = null) {
  const now = Date.now();
  let at = now;
  if (day) {
    const [y, m, d] = day.split('-').map(Number), t = new Date();
    at = Math.min(now, new Date(y, m - 1, d, t.getHours(), t.getMinutes()).getTime());
  }
  return { id: uid(), createdAt: at, updatedAt: now, title: '', body: '', mood: null, tags: [], clips: [] };
}
/** Show on the Record button which day new entries will be dated. */
function renderRecordTarget() {
  const day = backDay(), b = $('#btnRecordNew');
  b.classList.toggle('past', !!day);
  $('#recBigTitle').textContent = day ? `Record for ${dayLabel(day, { month: 'short', day: 'numeric' })}` : 'Record an entry';
  $('#recBigSub').textContent = day ? `Saved as ${dayLabel(day)}` : "Speak, and it's saved with a transcript";
  $('#btnWriteNew').setAttribute('aria-label', day ? `Write an entry for ${dayLabel(day)}` : 'Write an entry');
}
async function save(e) {
  e.updatedAt = Date.now();
  await db.putEntry(e);
  renderSide();
}

/* ---------- sidebar ---------- */
function filtered() {
  const q = S.q.trim().toLowerCase();
  return S.entries.filter(e => (!S.day || dayKey(e.createdAt) === S.day) && (!q || haystack(e).includes(q))).sort(byNewest);
}
function hl(text) {
  const q = S.q.trim();
  const safe = esc(text);
  if (!q) return safe;
  const re = new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return safe.replace(re, m => `<mark>${m}</mark>`);
}
function snippet(e) {
  const t = (e.body || e.clips.map(c => c.transcript).filter(Boolean).join(' ') || '').replace(/\s+/g, ' ').trim();
  const q = S.q.trim().toLowerCase();
  if (q) { const i = t.toLowerCase().indexOf(q); if (i > 60) return '…' + t.slice(i - 40, i + 120); }
  return t.slice(0, 160) || (e.clips.length ? 'Voice note' : 'Empty entry');
}
function groupLabel(t) {
  const k = dayKey(t), today = dayKey(Date.now()), yest = dayKey(Date.now() - 864e5);
  if (k === today) return 'Today';
  if (k === yest) return 'Yesterday';
  const d = new Date(t), sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
function renderList() {
  const items = filtered();
  let html = '', last = '';
  for (const e of items) {
    const g = groupLabel(e.createdAt);
    if (g !== last) { html += `<li class="grp">${esc(g)}</li>`; last = g; }
    const mood = MOODS.find(m => m.v === e.mood);
    const dur = e.clips.reduce((s, c) => s + (c.duration || 0), 0);
    html += `<li><button class="item${e.id === S.cur ? ' on' : ''}" data-id="${esc(e.id)}">
      <span class="md" style="${mood ? `background:${mood.c}` : ''}"></span>
      <span><b>${hl(e.title.trim() || (e.clips.length ? 'Voice entry' : 'Untitled'))}</b><p>${hl(snippet(e))}</p></span>
      <span style="text-align:right"><time>${fmtTime(e.createdAt)}</time>${e.clips.length ? `<br><span class="vn"><svg><use href="#i-mic"/></svg>${fmtDur(dur)}</span>` : ''}</span>
    </button></li>`;
  }
  if (!items.length) {
    const day = S.day && !S.q.trim() ? S.day : null;
    html = `<li class="list-empty">${day
      ? (day > dayKey(Date.now()) ? `${esc(dayLabel(day))} hasn't happened yet.`
        : `Nothing on ${esc(dayLabel(day))} yet. <button data-new="rec">Record</button> or <button data-new="write">write</button> an entry for that day.`)
      : S.entries.length ? 'No entries match.' : 'No entries yet. Record or write your first one.'}</li>`;
  }
  $('#list').innerHTML = html;
  const chip = $('#filterChip');
  chip.hidden = !S.day;
  if (S.day) chip.innerHTML = `<span>Showing ${esc(dayLabel(S.day, { month: 'long', day: 'numeric' }))}</span><button id="clearDay">Show all</button>`;
  renderRecordTarget();
}
function renderCal() {
  const m = S.month, y = m.getFullYear(), mo = m.getMonth();
  $('#calTitle').textContent = m.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const byDay = {};
  for (const e of S.entries) { const k = dayKey(e.createdAt); (byDay[k] ||= []).push(e); }
  const first = new Date(y, mo, 1), startDow = first.getDay(), days = new Date(y, mo + 1, 0).getDate();
  const today = dayKey(Date.now());
  const dows = [...Array(7)].map((_, i) => new Date(2023, 0, 1 + i).toLocaleDateString([], { weekday: 'narrow' }));
  let html = dows.map(d => `<span class="dow">${esc(d)}</span>`).join('');
  for (let i = 0; i < startDow; i++) html += '<span class="day out"></span>';
  for (let d = 1; d <= days; d++) {
    const k = `${y}-${pad(mo + 1)}-${pad(d)}`, list = byDay[k];
    const moods = (list || []).map(e => e.mood).filter(Boolean);
    const avg = moods.length ? Math.round(moods.reduce((a, b) => a + b, 0) / moods.length) : 0;
    const c = avg ? MOODS[avg - 1].c : 'var(--red)';
    const cls = ['day', list ? 'has' : '', k === today ? 'today' : '', k > today ? 'future' : '', k === S.day ? 'sel' : ''].join(' ');
    html += `<button class="${cls}"${k > today ? ' disabled' : ''} data-day="${k}" style="--c:${c}" aria-label="${k}${list ? `, ${list.length} entr${list.length > 1 ? 'ies' : 'y'}` : ''}">${d}</button>`;
  }
  $('#calGrid').innerHTML = html;
  // streak: consecutive days with an entry, ending today or yesterday
  let streak = 0, t = Date.now();
  if (!byDay[dayKey(t)]) t -= 864e5;
  while (byDay[dayKey(t)]) { streak++; t -= 864e5; }
  const monthCount = Object.keys(byDay).filter(k => k.startsWith(`${y}-${pad(mo + 1)}`)).length;
  $('#streak').textContent = S.entries.length
    ? `${monthCount} day${monthCount === 1 ? '' : 's'} journaled this month${streak > 1 ? ` · ${streak}-day streak` : ''}`
    : 'Days you journal fill in here, coloured by mood.';
}
function renderSide() { renderList(); renderCal(); }

/* ---------- editor ---------- */
let saveTimer;
function openEntry(id, { push = true } = {}) {
  const prev = S.cur && find(S.cur);
  if (prev && prev.id !== id && isBlank(prev)) removeEntry(prev.id, { quiet: true });
  stopDictation();
  stopPlayback();
  S.cur = id;
  const e = find(id);
  $('#empty').hidden = !!e;
  $('#editor').hidden = !e;
  $('#app').classList.toggle('open', !!e);
  if (e) {
    $('#edDate').textContent = fmtLong(e.createdAt);
    $('#edDate').hidden = false; $('#edWhen').hidden = true;
    $('#edTitle').value = e.title;
    $('#edBody').value = e.body;
    $('#saved').textContent = '';
    renderMood(e); renderTags(e); renderClips(e);
    if (push && location.hash !== '#e-' + id) location.hash = 'e-' + id;
  }
  renderList();
}
function closeEntry() {
  const e = S.cur && find(S.cur);
  if (e && isBlank(e)) removeEntry(e.id, { quiet: true });
  stopDictation(); stopPlayback();
  S.cur = null;
  $('#app').classList.remove('open');
  $('#editor').hidden = true; $('#empty').hidden = false;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  renderList();
}
function edited() {
  const e = find(S.cur); if (!e) return;
  e.title = $('#edTitle').value;
  e.body = $('#edBody').value;
  $('#saved').textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { await save(e); $('#saved').textContent = 'Saved'; }, 400);
}
function renderMood(e) {
  $('#mood').innerHTML = MOODS.map(m =>
    `<button role="radio" aria-checked="${e.mood === m.v}" data-mood="${m.v}" style="--c:${m.c}"><i></i>${m.label}</button>`).join('');
}
function renderTags(e) {
  $('#tagList').innerHTML = e.tags.map((t, i) =>
    `<span class="tag">#${esc(t)}<button data-untag="${i}" aria-label="Remove tag ${esc(t)}"><svg><use href="#i-x"/></svg></button></span>`).join('');
}

/* ---------- clips & playback ---------- */
const player = new Audio();
player.preload = 'auto';
const urlCache = new Map();
let playing = null; // clip id

async function clipUrl(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const rec = await db.getAudio(id);
  if (!rec) throw new Error('missing audio');
  const url = URL.createObjectURL(new Blob([rec.buf], { type: rec.mime }));
  urlCache.set(id, url);
  return url;
}
function renderClips(e) {
  $('#clips').innerHTML = e.clips.map(c => `
    <div class="clip" data-clip="${esc(c.id)}">
      <button class="play" aria-label="Play voice note"><svg><use href="#i-play"/></svg></button>
      <div class="bars" aria-hidden="true">${(c.peaks || []).map(p => `<i style="height:${Math.round(p * 100)}%"></i>`).join('')}</div>
      <span class="len">${fmtDur(c.duration)}</span>
      <span class="more">
        <button class="icon-btn" data-dl aria-label="Save audio file"><svg><use href="#i-down"/></svg></button>
        <button class="icon-btn" data-rm aria-label="Delete voice note"><svg><use href="#i-trash"/></svg></button>
      </span>
      ${c.transcript ? `<p class="tx">${esc(c.transcript)}</p>` : ''}
    </div>`).join('');
}
function paintProgress() {
  if (!playing) return;
  const el = document.querySelector(`[data-clip="${CSS.escape(playing)}"]`);
  if (!el) return;
  const bars = el.querySelectorAll('.bars i');
  // Chrome's webm recordings report duration=Infinity, so fall back to the length saved at record time.
  const saved = find(S.cur)?.clips.find(c => c.id === playing)?.duration || 0;
  const d = player.duration && isFinite(player.duration) ? player.duration : saved;
  const f = d ? Math.min(1, player.currentTime / d) : 0;
  bars.forEach((b, i) => b.classList.toggle('p', i / bars.length < f));
  el.querySelector('.len').textContent = fmtDur(player.currentTime || 0);
}
function setPlayIcon(id, on) {
  const el = document.querySelector(`[data-clip="${CSS.escape(id)}"] .play use`);
  if (el) el.setAttribute('href', on ? '#i-pause' : '#i-play');
}
async function togglePlay(id, seekFrac) {
  try {
    if (playing !== id) {
      stopPlayback();
      player.src = await clipUrl(id);
      playing = id;
    }
    if (seekFrac != null) {
      const clip = find(S.cur)?.clips.find(c => c.id === id);
      const d = isFinite(player.duration) && player.duration ? player.duration : clip?.duration || 0;
      player.currentTime = seekFrac * d;
      if (!player.paused) return;
    }
    if (player.paused) { await player.play(); setPlayIcon(id, true); } else { player.pause(); setPlayIcon(id, false); }
  } catch (err) {
    toast(err.message === 'missing audio' ? 'This recording could not be found.' : 'Could not play this recording.');
  }
}
function stopPlayback() {
  if (playing) { player.pause(); setPlayIcon(playing, false); }
  playing = null;
}
player.addEventListener('timeupdate', paintProgress);
player.addEventListener('ended', () => {
  const id = playing; setPlayIcon(id, false);
  const e = find(S.cur), c = e?.clips.find(x => x.id === id);
  const el = id && document.querySelector(`[data-clip="${CSS.escape(id)}"]`);
  if (el) { el.querySelectorAll('.bars i').forEach(b => b.classList.remove('p')); el.querySelector('.len').textContent = fmtDur(c?.duration || 0); }
  playing = null;
});

const extFor = mime => (mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm');
async function downloadClip(e, c) {
  const rec = await db.getAudio(c.id);
  if (!rec) return toast('This recording could not be found.');
  const d = new Date(c.createdAt || e.createdAt);
  const name = `journal-${dayKey(d)}-${pad(d.getHours())}${pad(d.getMinutes())}.${extFor(rec.mime)}`;
  saveFile(new Blob([rec.buf], { type: rec.mime }), name);
}
async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (isMobile && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- delete with undo ---------- */
async function removeEntry(id, { quiet = false } = {}) {
  const e = find(id); if (!e) return;
  const audio = quiet ? [] : await Promise.all(e.clips.map(c => db.getAudio(c.id)));
  S.entries = S.entries.filter(x => x.id !== id);
  await db.deleteEntry(id);
  await Promise.all(e.clips.map(c => db.deleteAudio(c.id)));
  if (S.cur === id) { S.cur = null; if (!quiet) closeEntry(); }
  renderSide();
  if (!quiet) toast('Entry deleted', async () => {
    S.entries.push(e);
    await db.putEntry(e);
    await Promise.all(audio.filter(Boolean).map(a => db.putAudio(a.id, a.buf, a.mime)));
    renderSide(); openEntry(e.id);
  });
}
async function removeClip(e, clipId) {
  const audio = await db.getAudio(clipId);
  const idx = e.clips.findIndex(c => c.id === clipId), clip = e.clips[idx];
  if (playing === clipId) stopPlayback();
  e.clips.splice(idx, 1);
  await db.deleteAudio(clipId); await save(e); renderClips(e);
  toast('Voice note deleted', async () => {
    e.clips.splice(idx, 0, clip);
    if (audio) await db.putAudio(audio.id, audio.buf, audio.mime);
    await save(e); if (S.cur === e.id) renderClips(e);
  });
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, undo) {
  $('#toastMsg').textContent = msg;
  const act = $('#toastAct');
  act.hidden = !undo;
  act.onclick = undo ? () => { $('#toast').hidden = true; undo(); } : null;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, undo ? 6000 : 3500);
}

/* ---------- recording ---------- */
let recTx = null, recFinal = '', recPartial = '';
function paintTranscript() {
  $('#recTranscript').innerHTML = esc(recFinal) + (recPartial ? ` <i>${esc(recPartial)}</i>` : '');
  $('#recTranscript').scrollTop = 1e6;
}
async function openRecorder(targetId) {
  if (!canRecord) return toast("This browser can't record audio. Try Chrome, Edge, Safari or Firefox.");
  stopPlayback(); stopDictation();
  S.recTarget = targetId || null;
  S.recDay = targetId ? null : backDay();
  $('#recTitle').textContent = S.recDay ? `Recording for ${dayLabel(S.recDay, { weekday: 'short', month: 'short', day: 'numeric' })}` : 'Recording';
  recFinal = ''; recPartial = ''; paintTranscript();
  $('#recTime').textContent = '0:00';
  $('#recNote').textContent = txOK ? '' : noSpeechReason();
  $('#recTxLabel').hidden = !txOK;
  if (txOK && localStorage.getItem('vj.tx') == null) $('#recTx').checked = !isMobile;
  $('#recWrap').hidden = false;
  $('.rec').classList.remove('paused');
  $('#recPause').querySelector('span').textContent = 'Pause';
  $('#recPause').querySelector('use').setAttribute('href', '#i-pause');
  try {
    S.rec = await startRecording({ canvas: $('#recWave'), onTick: ms => { $('#recTime').textContent = fmtDur(ms / 1000); } });
  } catch (err) {
    $('#recWrap').hidden = true;
    S.rec = null;
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    return toast(denied ? 'Microphone access was blocked. Allow it in your browser or system settings.' : 'No microphone was found.');
  }
  $('#recTranscript').hidden = !(txOK && $('#recTx').checked);
  if (txOK && $('#recTx').checked) startRecTx();
  $('#recStop').focus();
}
function startRecTx() {
  recTx = makeTranscriber({
    onFinal: t => { recFinal = (recFinal + ' ' + t).trim(); paintTranscript(); },
    onPartial: t => { recPartial = t; paintTranscript(); },
    onError: code => {
      const { msg, fatal } = speechError(code);
      recTx = null; recPartial = ''; paintTranscript();
      if (fatal) disableSpeech();
      $('#recNote').textContent = `${msg} Your audio is still recording.`;
    },
  });
  try { recTx.start(); } catch { recTx = null; }
}
async function finishRecording(keep) {
  const r = S.rec; if (!r) return;
  S.rec = null;
  recTx?.stop(); recTx = null;
  $('#recWrap').hidden = true;
  if (!keep) { r.cancel(); return; }
  const { blob, duration, peaks } = await r.stop();
  if (duration < 0.5 || !blob.size) return toast('Recording was too short to save.');
  const transcript = (recFinal + (recPartial ? ' ' + recPartial : '')).trim();
  const clipId = uid();
  await db.putAudio(clipId, await blob.arrayBuffer(), blob.type);
  let e = S.recTarget && find(S.recTarget);
  if (!e) { e = newEntry(S.recDay); S.entries.push(e); }
  e.clips.push({ id: clipId, createdAt: Date.now(), duration, peaks, transcript, mime: blob.type });
  if (transcript && !e.body.trim()) e.body = transcript;
  await save(e);
  openEntry(e.id);
  toast(transcript ? 'Voice note saved with transcript' : 'Voice note saved');
}

/* ---------- dictation into the body ---------- */
let dict = null;
function toggleDictation() {
  if (dict?.active) return stopDictation();
  const ta = $('#edBody');
  let partialStart = null;
  dict = makeTranscriber({
    onFinal: t => {
      const v = ta.value, sep = v && !/\s$/.test(v) ? ' ' : '';
      ta.value = (partialStart != null ? v.slice(0, partialStart) : v + sep) + t + ' ';
      partialStart = null; edited();
    },
    onPartial: t => {
      if (!t) return;
      if (partialStart == null) { const v = ta.value; partialStart = v.length + (v && !/\s$/.test(v) ? 1 : 0); ta.value = v + (v && !/\s$/.test(v) ? ' ' : ''); }
      ta.value = ta.value.slice(0, partialStart) + t;
    },
    onError: code => {
      stopDictation();
      const { msg, fatal } = speechError(code);
      if (fatal) disableSpeech();
      toast(msg);
    },
  });
  try { dict.start(); } catch { dict = null; return; }
  const b = $('#btnDictate'); b.classList.add('live'); b.querySelector('span').textContent = 'Stop dictating';
  b.querySelector('use').setAttribute('href', '#i-mic');
}
/** The browser refused speech-to-text: stop offering it until the page reloads. */
function disableSpeech() {
  txOK = false;
  $('#btnDictate').hidden = true;
  $('#recTxLabel').hidden = true;
  if (!recFinal) $('#recTranscript').hidden = true;
}
function stopDictation() {
  dict?.stop(); dict = null;
  const b = $('#btnDictate'); b.classList.remove('live'); b.querySelector('span').textContent = 'Dictate';
  b.querySelector('use').setAttribute('href', '#i-text');
}

/* ---------- settings, backup ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installEvt = ev; $('#btnInstall').hidden = false; });
window.addEventListener('appinstalled', () => { $('#installRow').hidden = true; });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;

async function openSettings() {
  $('#setWrap').hidden = false;
  $('#installRow').hidden = !!standalone();
  if (!installEvt) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const safariMac = /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent);
    $('#installHelp').textContent = ios ? 'In Safari, tap Share, then Add to Home Screen.'
      : safariMac ? 'In Safari, choose File, then Add to Dock.'
      : 'Use your browser\'s menu: Install app, or Add to Home screen.';
  }
  const info = $('#storageInfo');
  try {
    const persisted = await navigator.storage?.persisted?.();
    const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) || {};
    const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
    const clips = S.entries.reduce((s, e) => s + e.clips.length, 0);
    info.textContent = `${S.entries.length} entr${S.entries.length === 1 ? 'y' : 'ies'}, ${clips} voice note${clips === 1 ? '' : 's'}, ${mb(usage)} used of ${quota ? mb(quota) : 'unknown'}. ` +
      (persisted ? 'Protected from automatic clearing.' : 'Installing the app helps protect it from being cleared. Back up regularly.');
  } catch { info.textContent = 'Storage details are not available in this browser.'; }
}
const toB64 = buf => new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(new Blob([buf])); });
const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;

async function exportAll() {
  toast('Preparing backup…');
  const audio = [];
  for (const e of S.entries) for (const c of e.clips) {
    const a = await db.getAudio(c.id);
    if (a) audio.push({ id: a.id, mime: a.mime, data: await toB64(a.buf) });
  }
  const out = { app: 'voice-journal', version: 1, exportedAt: new Date().toISOString(), entries: S.entries, audio };
  await saveFile(new Blob([JSON.stringify(out)], { type: 'application/json' }), `journal-backup-${dayKey(Date.now())}.json`);
}
async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'voice-journal' || !Array.isArray(data.entries)) throw new Error('bad');
    const have = new Set(S.entries.map(e => e.id));
    const audio = new Map((data.audio || []).map(a => [a.id, a]));
    let added = 0;
    for (const raw of data.entries) {
      if (!raw || typeof raw.id !== 'string' || have.has(raw.id)) continue;
      const e = { ...newEntry(), ...raw, tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [], clips: Array.isArray(raw.clips) ? raw.clips : [] };
      for (const c of e.clips) { const a = audio.get(c.id); if (a) await db.putAudio(a.id, fromB64(a.data), String(a.mime)); }
      await db.putEntry(e); S.entries.push(e); added++;
    }
    renderSide();
    toast(added ? `Restored ${added} entr${added === 1 ? 'y' : 'ies'}` : 'Nothing new in that backup.');
  } catch { toast("That file isn't a journal backup."); }
}

/* ---------- events ---------- */
function bind() {
  $('#btnRecordNew').onclick = () => openRecorder(null);
  $('#btnRecordEmpty').onclick = () => openRecorder(null);
  $('#btnRecordInto').onclick = () => openRecorder(S.cur);
  const write = async () => { const e = newEntry(backDay()); S.entries.push(e); await db.putEntry(e); renderSide(); openEntry(e.id); $('#edTitle').focus(); };
  $('#btnWriteNew').onclick = write; $('#btnWriteEmpty').onclick = write;

  $('#list').onclick = ev => {
    const n = ev.target.closest('[data-new]');
    if (n) return n.dataset.new === 'rec' ? openRecorder(null) : write();
    const b = ev.target.closest('.item'); if (b) openEntry(b.dataset.id);
  };
  // Change an entry's date and time (never into the future).
  const localInput = t => { const d = new Date(t); return `${dayKey(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  $('#edDate').onclick = () => {
    const e = find(S.cur); if (!e) return;
    const w = $('#edWhen');
    w.max = localInput(Date.now()); w.value = localInput(e.createdAt);
    $('#edDate').hidden = true; w.hidden = false; w.focus();
    try { w.showPicker?.(); } catch { /* needs a user gesture on some browsers */ }
  };
  const applyWhen = async () => {
    const e = find(S.cur), w = $('#edWhen');
    if (!e || w.hidden) return;
    const t = w.value ? new Date(w.value).getTime() : NaN; // "YYYY-MM-DDTHH:MM" parses as local time
    w.hidden = true; $('#edDate').hidden = false;
    if (!isFinite(t) || t === e.createdAt) return;
    if (t > Date.now()) return toast("An entry can't be dated in the future.");
    e.createdAt = t;
    $('#edDate').textContent = fmtLong(t);
    if (S.day && S.day !== dayKey(t)) S.day = dayKey(t);
    S.month = new Date(new Date(t).getFullYear(), new Date(t).getMonth(), 1);
    await save(e);
    toast(`Moved to ${dayLabel(dayKey(t))}`);
  };
  $('#edWhen').onblur = applyWhen;
  $('#edWhen').onkeydown = ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); applyWhen(); }
    if (ev.key === 'Escape') { ev.stopPropagation(); $('#edWhen').hidden = true; $('#edDate').hidden = false; }
  };
  $('#filterChip').onclick = ev => { if (ev.target.id === 'clearDay') { S.day = null; renderSide(); } };
  $('#calGrid').onclick = ev => {
    const b = ev.target.closest('.day[data-day]'); if (!b) return;
    S.day = S.day === b.dataset.day ? null : b.dataset.day; renderSide();
  };
  $('#calPrev').onclick = () => { S.month.setMonth(S.month.getMonth() - 1); renderCal(); };
  $('#calNext').onclick = () => { S.month.setMonth(S.month.getMonth() + 1); renderCal(); };
  $('#q').oninput = ev => { S.q = ev.target.value; renderList(); };

  $('#edTitle').oninput = edited;
  $('#edBody').oninput = edited;
  $('#btnBack').onclick = () => closeEntry();
  $('#btnDelete').onclick = () => S.cur && removeEntry(S.cur);
  $('#mood').onclick = async ev => {
    const b = ev.target.closest('[data-mood]'); const e = find(S.cur); if (!b || !e) return;
    const v = +b.dataset.mood; e.mood = e.mood === v ? null : v; renderMood(e); await save(e);
  };
  $('#tagInput').onkeydown = async ev => {
    if (ev.key !== 'Enter' && ev.key !== ',') return;
    ev.preventDefault();
    const e = find(S.cur), t = ev.target.value.replace(/^#/, '').trim().toLowerCase();
    if (!e || !t) return;
    if (!e.tags.includes(t)) e.tags.push(t);
    ev.target.value = ''; renderTags(e); await save(e);
  };
  $('#tagList').onclick = async ev => {
    const b = ev.target.closest('[data-untag]'); const e = find(S.cur); if (!b || !e) return;
    e.tags.splice(+b.dataset.untag, 1); renderTags(e); await save(e);
  };
  $('#clips').onclick = ev => {
    const el = ev.target.closest('.clip'); const e = find(S.cur); if (!el || !e) return;
    const id = el.dataset.clip, c = e.clips.find(x => x.id === id);
    if (ev.target.closest('.play')) togglePlay(id);
    else if (ev.target.closest('[data-dl]')) downloadClip(e, c);
    else if (ev.target.closest('[data-rm]')) removeClip(e, id);
    else if (ev.target.closest('.bars')) {
      const r = el.querySelector('.bars').getBoundingClientRect();
      togglePlay(id, Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)));
    }
  };
  if (txOK) { $('#btnDictate').hidden = false; $('#btnDictate').onclick = toggleDictation; }

  $('#recStop').onclick = () => finishRecording(true);
  $('#recCancel').onclick = () => finishRecording(false);
  $('#recPause').onclick = () => {
    const r = S.rec; if (!r) return;
    const b = $('#recPause');
    if (r.paused) { r.resume(); if ($('#recTx').checked && txOK) startRecTx(); }
    else { r.pause(); recTx?.stop(); recTx = null; }
    $('.rec').classList.toggle('paused', r.paused);
    b.querySelector('span').textContent = r.paused ? 'Resume' : 'Pause';
    b.querySelector('use').setAttribute('href', r.paused ? '#i-mic' : '#i-pause');
  };
  $('#recTx').onchange = ev => {
    try { localStorage.setItem('vj.tx', ev.target.checked ? '1' : '0'); } catch { /* ignore */ }
    $('#recTranscript').hidden = !ev.target.checked;
    if (!S.rec || S.rec.paused) return;
    if (ev.target.checked) startRecTx(); else { recTx?.stop(); recTx = null; }
  };
  try { const v = localStorage.getItem('vj.tx'); if (v != null) $('#recTx').checked = v === '1'; } catch { /* ignore */ }

  $('#btnSettings').onclick = openSettings;
  $('#setClose').onclick = () => { $('#setWrap').hidden = true; };
  $('#setWrap').onclick = ev => { if (ev.target.id === 'setWrap') $('#setWrap').hidden = true; };
  $('#btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btnInstall').hidden = true; };
  $('#btnExport').onclick = exportAll;
  $('#importFile').onchange = ev => { const f = ev.target.files[0]; if (f) importFile(f); ev.target.value = ''; };

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      if (!$('#setWrap').hidden) $('#setWrap').hidden = true;
      else if (S.rec) finishRecording(false);
    }
    if (S.rec && ev.key === ' ' && document.activeElement?.tagName !== 'INPUT') { ev.preventDefault(); $('#recPause').click(); }
  });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { const e = find(S.cur); if (e) { clearTimeout(saveTimer); save(e); } } });
}
function route() {
  const m = location.hash.match(/^#e-(.+)$/);
  if (m && find(m[1])) { if (S.cur !== m[1]) openEntry(m[1], { push: false }); }
  else if (S.cur) closeEntry();
}

/* ---------- boot ---------- */
async function boot() {
  bind();
  const now = new Date();
  $('#prompt').textContent = PROMPTS[(now.getFullYear() * 400 + now.getMonth() * 31 + now.getDate()) % PROMPTS.length];
  try { S.entries = await db.allEntries(); } catch { toast('Storage is unavailable in this browser mode (private browsing?).'); }
  renderSide();
  route();
  if (!S.cur && matchMedia('(min-width: 761px)').matches) $('#empty').hidden = false;
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
