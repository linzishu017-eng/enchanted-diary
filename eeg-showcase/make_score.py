"""Instrumental ambient score for the Part 1 showcase film (no voice, no words).

Pure numpy synthesis: additive pads, plucked bells, ticking clock, risers and impacts,
placed on the same timeline as the visuals, then a synthetic convolution reverb.
Usage: python3 make_score.py out.wav
"""
import sys
import wave
import numpy as np

SR = 44100
DUR = 68.0
N = int(SR * DUR)
T = np.arange(N) / SR
rng = np.random.default_rng(7)


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def env_window(a, b, att, rel):
    """0..1 window: rises over `att` after a, falls over `rel` before b."""
    return smooth(T, a, a + att) * (1 - smooth(T, b - rel, b))


dry = np.zeros((2, N))   # stereo dry bus
send = np.zeros((2, N))  # reverb send


def add(sig, pan=0.0, rev=0.3, start=0):
    """Add mono `sig` beginning at sample `start`."""
    end = min(N, start + len(sig))
    if end <= start:
        return
    s = sig[: end - start]
    l = np.cos((pan + 1) * np.pi / 4)
    r = np.sin((pan + 1) * np.pi / 4)
    dry[0, start:end] += s * l
    dry[1, start:end] += s * r
    send[0, start:end] += s * l * rev
    send[1, start:end] += s * r * rev


def pad_note(m, a, b, att=2.0, rel=2.0, amp=0.05, bright=1.3, detune=0.0035, pan=0.0, rev=0.5):
    f = mtof(m)
    i0, i1 = int(a * SR), int(min(b, DUR) * SR)
    t = np.arange(i1 - i0) / SR
    out = np.zeros(i1 - i0)
    for h in range(1, 9):
        a_h = 1.0 / h ** bright
        for d in (-detune, detune):
            ph = rng.uniform(0, 2 * np.pi)
            vib = 1 + 0.0009 * np.sin(2 * np.pi * (0.18 + 0.03 * h) * t + ph)
            out += a_h * np.sin(2 * np.pi * f * h * (1 + d) * t * vib + ph)
    e = np.clip(t / att, 0, 1) ** 2 * np.clip((b - a - t) / rel, 0, 1) ** 2
    add(out * e * amp, pan, rev, i0)


def pluck(m, at, amp=0.08, dec=1.6, pan=0.0, rev=0.6, bell=0.0):
    f = mtof(m)
    i0 = int(at * SR)
    L = int(min(DUR - at, dec * 4) * SR)
    if L <= 0:
        return
    t = np.arange(L) / SR
    out = np.zeros(L)
    parts = [(1, 1.0), (2, 0.5), (3, 0.28), (4.01, 0.16), (5.4 if bell else 5, 0.08 + 0.12 * bell), (7.1 if bell else 6, 0.05 + 0.08 * bell)]
    for k, (r, a) in enumerate(parts):
        out += a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / (dec / (1 + 0.55 * k)))
    out *= np.clip(t / 0.004, 0, 1)
    add(out * amp, pan, rev, i0)


def click(at, amp=0.05, freq=2400, pan=0.0, rev=0.1):
    i0 = int(at * SR)
    L = int(0.05 * SR)
    t = np.arange(L) / SR
    sig = (np.sin(2 * np.pi * freq * t) * 0.6 + rng.normal(0, 0.4, L)) * np.exp(-t / 0.006)
    add(sig * amp, pan, rev, i0)


def noise_sweep(a, b, f0, f1, amp=0.04, pan=0.0, rev=0.5, shape='rise', parts=60):
    """Shimmering riser/whoosh: many sines whose frequency glides f0 -> f1 (log)."""
    i0, i1 = int(a * SR), int(min(b, DUR) * SR)
    t = np.arange(i1 - i0) / SR
    u = t / (b - a)
    out = np.zeros(i1 - i0)
    for k in range(parts):
        spread = rng.uniform(0.8, 1.25)
        f = f0 * spread * (f1 / f0) ** u
        ph = rng.uniform(0, 2 * np.pi)
        am = 0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(3, 11) * t + ph)
        out += np.sin(2 * np.pi * np.cumsum(f) / SR + ph) * am
    out /= np.sqrt(parts)
    e = u ** 2 if shape == 'rise' else (1 - u) ** 2 if shape == 'fall' else np.sin(np.pi * u)
    add(out * e * amp, pan, rev, i0)


def impact(at, amp=0.25, f=48, dec=1.4, rev=0.7, shimmer=0.0):
    i0 = int(at * SR)
    L = int(min(DUR - at, dec * 4) * SR)
    t = np.arange(L) / SR
    sig = np.sin(2 * np.pi * (f * (1 + 2.5 * np.exp(-t / 0.06))) * t) * np.exp(-t / dec)
    sig += 0.25 * rng.normal(0, 1, L) * np.exp(-t / 0.05)
    if shimmer:
        sig += shimmer * np.sin(2 * np.pi * 1760 * t) * np.exp(-t / 0.8)
    add(sig * amp, 0.0, rev, i0)


def glitch_burst(a, dur, amp=0.05, pan=0.0):
    i0 = int(a * SR)
    L = int(dur * SR)
    sig = np.zeros(L)
    step = 0
    while step < L:
        seg = int(rng.uniform(0.004, 0.02) * SR)
        val = rng.normal(0, 1) if rng.random() < 0.7 else 0.0
        sig[step: step + seg] = val * (rng.random() < 0.8)
        step += seg
    sig *= np.hanning(L)
    add(sig * amp, pan, 0.1, i0)


# ------------------------------------------------------------------ timeline
# 0-8  brain: slow swell, Dm9
for m, d in [(38, 0), (45, 0.5), (50, 1.0), (53, 1.5), (57, 2.0), (64, 2.5)]:
    pad_note(m, 0.3 + d * 0.4, 9.0, att=3.0, rel=2.0, amp=0.060 if m < 52 else 0.035, pan=(m % 7 - 3) / 6)
for k, (m, a) in enumerate([(81, 3.0), (76, 4.6), (74, 6.2)]):
    pluck(m, a, amp=0.025, dec=2.5, pan=-0.4 + 0.4 * k, bell=1.0)

# 7.5-19 office / time-lapse: ticking clock accelerating, Bbmaj7#11 -> Gm9
for m in (34, 46, 53, 57, 62, 66):
    pad_note(m, 7.4, 14.2, att=1.5, rel=1.6, amp=0.050 if m < 50 else 0.03, pan=(m % 5 - 2) / 5)
for m in (31, 43, 50, 58, 65, 69):
    pad_note(m, 13.6, 19.8, att=1.4, rel=2.0, amp=0.050 if m < 50 else 0.03, pan=(m % 5 - 2) / 5)
tt, rate_ticks = 8.5, []
while tt < 18.2:
    rate_ticks.append(tt)
    u = (tt - 8.5) / 9.7
    tt += 1.0 / (1.3 + 5.5 * u * u)
for i, tk in enumerate(rate_ticks):
    click(tk, amp=0.035 + 0.03 * ((tk - 8.5) / 9.7), freq=2200 + 40 * (i % 5), pan=0.3 * (-1) ** i)
noise_sweep(16.8, 18.2, 300, 3500, amp=0.05, rev=0.6, shape='rise')

# 18-27.5 EEG wall: dense, rising arpeggio of a minor pentatonic, tempo accelerating
scale = [62, 65, 69, 72, 74, 77, 81]
t_a, idx = 18.4, 0
while t_a < 27.0:
    u = (t_a - 18.4) / 8.6
    m = scale[(idx * 3 + idx // 7) % len(scale)] + (12 if u > 0.6 and idx % 2 else 0) - (12 if u < 0.25 else 0)
    pluck(m, t_a, amp=0.014 + 0.022 * u, dec=0.5 + 0.3 * (1 - u), pan=np.sin(idx) * 0.6, rev=0.45)
    t_a += 0.34 - 0.2 * u * u
    idx += 1
for m in (38, 50, 53, 57, 62):
    pad_note(m, 18.0, 28.2, att=1.5, rel=1.8, amp=0.05 if m < 55 else 0.03, pan=(m % 5 - 2) / 5)
noise_sweep(24.2, 27.1, 200, 6000, amp=0.07, rev=0.5, shape='rise')
impact(27.1, amp=0.22, f=46, dec=1.8, shimmer=0.03)

# 26.6-38 sparse data: space, a few plucks; overfit tension; the miss
pad_note(26, 27.0, 38.5, att=2.0, rel=2.2, amp=0.09, bright=1.8)
pad_note(33, 27.5, 38.5, att=2.5, rel=2.2, amp=0.04, bright=1.8)
for k, (m, a) in enumerate([(74, 28.0), (69, 28.9), (65, 29.5), (72, 30.2), (62, 30.8), (67, 31.5), (70, 32.0), (60, 32.6)]):
    pluck(m, a, amp=0.05, dec=2.2, pan=((-1) ** k) * 0.5, rev=0.7, bell=0.6)
# overfit: tremolo dissonance
for m in (62, 63, 68):
    f_tr = 5.5
    pad_note(m, 31.8, 36.4, att=1.2, rel=0.6, amp=0.03, bright=1.0)
for tk in np.arange(32.6, 35.0, 0.12):
    click(tk, amp=0.012 + 0.01 * (tk - 32.6), freq=3800, pan=rng.uniform(-0.7, 0.7))
impact(35.0, amp=0.28, f=40, dec=1.2)
glitch_burst(35.78, 0.35, amp=0.07)
impact(35.8, amp=0.18, f=110, dec=0.6)

# 37-48.5 leakage: glitch transition, slice zap, eerie tritone, shatter
glitch_burst(36.85, 0.9, amp=0.06)
for m in (38, 44, 56, 62, 68):
    pad_note(m, 37.2, 48.6, att=1.6, rel=2.0, amp=0.055 if m < 50 else 0.03, bright=1.0, detune=0.009, pan=(m % 4 - 1.5) / 3)
noise_sweep(38.0, 39.2, 400, 5200, amp=0.06, rev=0.5, shape='rise')
for k in range(6):
    pluck(74 + (k % 2) * 6, 40.0 + k * 0.28, amp=0.03, dec=1.0, pan=-0.6 + 0.24 * k, rev=0.5, bell=0.9)
rate_t = 41.5
while rate_t < 45.3:
    click(rate_t, amp=0.03, freq=1500, rev=0.2)
    rate_t += 0.35 - 0.2 * (rate_t - 41.5) / 3.8
noise_sweep(41.6, 45.3, 500, 7000, amp=0.05, rev=0.4, shape='rise')
noise_sweep(45.4, 46.2, 3000, 120, amp=0.09, rev=0.5, shape='fall')
glitch_burst(45.4, 0.5, amp=0.09)
impact(45.95, amp=0.34, f=44, dec=2.2, shimmer=0.02)
glitch_burst(45.95, 0.4, amp=0.1)

# 47.5-60 solution: resolve to D Lydian, arpeggio on each fold
noise_sweep(46.6, 48.0, 250, 5200, amp=0.05, rev=0.6, shape='rise')
for k, m in enumerate([38, 45, 50, 54, 57, 64, 69, 78]):
    pad_note(m, 47.9, 60.6, att=2.2, rel=2.4, amp=0.07 if m < 52 else 0.04, bright=1.35, pan=(m % 5 - 2) / 4)
pluck(86, 48.05, amp=0.05, dec=2.8, bell=1.0, rev=0.8)
arp = [62, 66, 69, 73, 76]
fold_t = [51.3 + 1.25 * i for i in range(5)]
for i, ft in enumerate(fold_t):
    pluck(arp[i], ft, amp=0.075, dec=1.8, pan=-0.5 + 0.25 * i, rev=0.7, bell=0.5)
    pluck(arp[i] - 12, ft, amp=0.04, dec=1.2, pan=0.5 - 0.25 * i, rev=0.6)
for k, tk in enumerate(np.arange(49.8, 51.2, 0.14)):
    pluck(74 + [0, 2, 4, 7, 9][k % 5], tk, amp=0.018, dec=0.5, pan=np.sin(k) * 0.6, rev=0.5)
pluck(86, 57.6, amp=0.07, dec=3.5, bell=1.0, rev=0.9)
pluck(78, 57.6, amp=0.05, dec=3.5, bell=0.5, rev=0.9)

# 59-68 finale: warm sustained D major add9, slow release
noise_sweep(58.3, 59.5, 300, 4000, amp=0.04, rev=0.6, shape='rise')
for m in (26, 38, 45, 50, 54, 57, 64, 69, 73):
    pad_note(m, 59.2, 69.0, att=1.8, rel=3.0, amp=0.08 if m < 52 else 0.045, bright=1.25, pan=(m % 5 - 2) / 4)
for k, (m, a) in enumerate([(81, 61.0), (78, 62.4), (76, 63.9), (74, 65.2)]):
    pluck(m, a, amp=0.035, dec=3.0, bell=0.8, pan=0.5 - 0.3 * k, rev=0.9)

# ------------------------------------------------------------------ reverb + master
def make_ir(seed):
    r = np.random.default_rng(seed)
    L = int(SR * 3.2)
    t = np.arange(L) / SR
    ir = r.normal(0, 1, L) * np.exp(-t / 0.55)
    # darken the tail progressively
    k = np.exp(-t / 0.9)
    lp = np.copy(ir)
    for i in range(1, L):
        a = 0.15 + 0.8 * k[i]
        lp[i] = lp[i - 1] + a * (ir[i] - lp[i - 1])
    lp[: int(0.012 * SR)] *= np.linspace(0, 1, int(0.012 * SR))
    return lp / np.sqrt(np.sum(lp ** 2)) * 0.9


def convolve(x, ir):
    n = len(x) + len(ir)
    nfft = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)[: len(x)]


wetL = convolve(send[0], make_ir(1))
wetR = convolve(send[1], make_ir(2))
mix = np.stack([dry[0] + wetL * 1.2, dry[1] + wetR * 1.2])
# global fade in / out
fade = smooth(T, 0.0, 1.6) * (1 - smooth(T, DUR - 2.2, DUR))
mix *= fade
# gentle low-cut and soft saturation
mix = np.tanh(mix * 1.3) / 1.3
peak = np.max(np.abs(mix))
mix = mix / peak * 0.80
pcm = (mix.T * 32767).astype(np.int16)
out = sys.argv[1] if len(sys.argv) > 1 else 'score.wav'
with wave.open(out, 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print('wrote', out, f'{DUR:.1f}s peak={peak:.2f}')
