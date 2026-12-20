// Sound effects made from oscillators, so there are no audio files to load.
let audio = null;
export function initAudio() {
  if (audio) {
    audio.resume?.().catch(() => {});
    return;
  }
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.().catch(() => {});
  } catch (e) {
    audio = null;
  }
}
function tone(type, f0, f1, dur, vol, delay = 0) {
  if (!audio) return;
  const t = audio.currentTime + delay,
    o = audio.createOscillator(),
    g = audio.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function noise(dur, vol, cutoff) {
  if (!audio) return;
  const n = Math.floor(audio.sampleRate * dur),
    buf = audio.createBuffer(1, n, audio.sampleRate),
    d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = audio.createBufferSource(),
    g = audio.createGain(),
    f = audio.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = cutoff;
  g.gain.value = vol;
  s.buffer = buf;
  s.connect(f).connect(g).connect(audio.destination);
  s.start();
}
const buzz = (ms) => {
  try {
    navigator.vibrate?.(ms);
  } catch (e) {
    /* no haptics */
  }
};
export const sfx = {
  shot() {
    tone("square", 880, 140, 0.11, 0.09);
    noise(0.08, 0.12, 5000);
    buzz(15);
  },
  incoming() {
    tone("sawtooth", 520, 110, 0.14, 0.05);
  },
  hit() {
    tone("triangle", 1500, 1900, 0.05, 0.12);
  },
  kill() {
    tone("triangle", 900, 900, 0.07, 0.12);
    tone("triangle", 1350, 1350, 0.14, 0.12, 0.07);
  },
  hurt() {
    tone("sine", 150, 50, 0.22, 0.3);
    noise(0.12, 0.18, 900);
    buzz(120);
  },
  out() {
    tone("sawtooth", 300, 60, 0.5, 0.15);
    buzz([150, 60, 150]);
  },
  empty() {
    tone("square", 220, 200, 0.04, 0.05);
  },
  reload() {
    tone("square", 300, 280, 0.03, 0.06);
    tone("square", 520, 500, 0.04, 0.06, 0.9);
  },
  beep(high) {
    tone("sine", high ? 1200 : 700, high ? 1200 : 700, high ? 0.35 : 0.12, 0.12);
  },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, f, 0.22, 0.1, i * 0.12));
  },
  lose() {
    [392, 330, 262, 196].forEach((f, i) => tone("sawtooth", f, f * 0.97, 0.3, 0.06, i * 0.16));
  },
};
