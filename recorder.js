// Audio capture (MediaRecorder), a live level meter, and speech-to-text (Web Speech API).

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// Brave exposes the speech API but blocks the service behind it, so it always fails there.
export const isBrave = !!navigator.brave;
export const canTranscribe = !!SR && !isBrave;

const USE_OTHER = 'Use Chrome, Edge or Safari for transcripts.';
/** Why speech-to-text isn't offered at all in this browser. */
export const noSpeechReason = () => isBrave
  ? `Brave blocks speech-to-text, so transcripts are off. Recording still works. ${USE_OTHER}`
  : `This browser has no speech-to-text, so transcripts are off. Recording still works. ${USE_OTHER}`;
/** Turn a SpeechRecognition error code into { msg, fatal }. Fatal means: stop offering it this session. */
export function speechError(code) {
  switch (code) {
    case 'network': return { fatal: true, msg: `The speech-to-text service couldn't be reached. Some browsers block it. ${USE_OTHER}` };
    case 'service-not-allowed': return { fatal: true, msg: `This browser has speech-to-text turned off. ${USE_OTHER}` };
    case 'not-allowed': return { fatal: true, msg: 'Microphone access for speech-to-text was blocked. Allow it in your browser settings, then reload.' };
    case 'language-not-supported': return { fatal: true, msg: `Speech-to-text doesn't support your language (${navigator.language}) in this browser.` };
    case 'audio-capture': return { fatal: false, msg: 'No microphone was available for speech-to-text. It may be in use by another app.' };
    default: return { fatal: false, msg: `Speech-to-text stopped (${code}).` };
  }
}
export const canRecord = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// Pick a container every platform can play back. Safari/iOS records mp4/aac; Chromium and Firefox webm/opus.
function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  return opts.find(t => MediaRecorder.isTypeSupported?.(t)) || '';
}

// Phones often can't run speech recognition and a recording on the mic at the same time.
export const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Continuous speech recognition that restarts itself after pauses until stopped. */
export function makeTranscriber({ onFinal, onPartial, onError }) {
  if (!SR) return null;
  let rec, wanted = false;
  const start = () => {
    rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = ev => {
      let partial = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) onFinal(r[0].transcript.trim());
        else partial += r[0].transcript;
      }
      onPartial(partial.trim());
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      wanted = false;
      onError?.(e.error);
    };
    rec.onend = () => { if (wanted) { try { start(); } catch { /* ignore */ } } else onPartial(''); };
    rec.start();
  };
  return {
    start() { wanted = true; start(); },
    stop() { wanted = false; try { rec?.stop(); } catch { /* ignore */ } },
    get active() { return wanted; },
  };
}

/** One recording session. */
export async function startRecording({ canvas, onTick }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const mime = pickMime();
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };

  // level meter
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  const src = ac.createMediaStreamSource(stream);
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  const levels = []; // one value per ~60ms, used for the meter and saved as the clip's waveform
  let elapsed = 0, last = performance.now(), paused = false, raf, lastLevelAt = 0;

  const color = getComputedStyle(canvas).color || '#e5484d';
  const draw = () => {
    const now = performance.now();
    if (!paused) elapsed += now - last;
    last = now;
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    const rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
    if (!paused && now - lastLevelAt > 60) { levels.push(rms); lastLevelAt = now; }

    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const bw = 4, gap = 3, n = Math.floor(W / (bw + gap));
    const tail = levels.slice(-n);
    g.fillStyle = color;
    tail.forEach((lv, i) => {
      const h = Math.max(4, lv * (H - 6));
      const x = W - (tail.length - i) * (bw + gap);
      g.globalAlpha = paused ? 0.35 : 0.35 + 0.65 * (i / tail.length);
      g.beginPath();
      g.roundRect ? g.roundRect(x, (H - h) / 2, bw, h, 2) : g.rect(x, (H - h) / 2, bw, h);
      g.fill();
    });
    onTick?.(elapsed);
    raf = requestAnimationFrame(draw);
  };

  mr.start(1000);
  raf = requestAnimationFrame(draw);

  const cleanup = () => {
    cancelAnimationFrame(raf);
    stream.getTracks().forEach(t => t.stop());
    ac.close().catch(() => {});
  };

  return {
    get paused() { return paused; },
    pause() { if (mr.state === 'recording') { mr.pause(); paused = true; ac.suspend?.(); } },
    resume() { if (mr.state === 'paused') { mr.resume(); paused = false; ac.resume?.(); } },
    stop() {
      return new Promise(resolve => {
        mr.onstop = () => {
          cleanup();
          const type = mr.mimeType || mime || chunks[0]?.type || 'audio/webm';
          resolve({ blob: new Blob(chunks, { type }), duration: elapsed / 1000, peaks: downsample(levels, 64) });
        };
        if (mr.state !== 'inactive') mr.stop(); else mr.onstop();
      });
    },
    cancel() { try { mr.stop(); } catch { /* ignore */ } cleanup(); },
  };
}

export function downsample(arr, n) {
  if (!arr.length) return Array(n).fill(0.05);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * arr.length / n), b = Math.max(a + 1, Math.floor((i + 1) * arr.length / n));
    let m = 0;
    for (let j = a; j < b && j < arr.length; j++) m = Math.max(m, arr[j]);
    out.push(Math.round(Math.max(0.05, m) * 100) / 100);
  }
  return out;
}
