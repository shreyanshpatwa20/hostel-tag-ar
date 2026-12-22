"""Generates the game's sound effects from scratch (no recorded samples, so
no licensing questions). Run: python3 scripts/make-sounds.py
Writes 22.05 kHz mono 16-bit WAV files into assets/sfx/."""
import os, wave
import numpy as np

SR = 22050
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sfx')
rng = np.random.default_rng(7)


def t(sec):
    return np.arange(int(SR * sec)) / SR


def lowpass(x, cutoff):
    # one-pole low-pass filter
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc = (1 - a) * v + a * acc
        y[i] = acc
    return y


def highpass(x, cutoff):
    return x - lowpass(x, cutoff)


def noise(sec):
    return rng.uniform(-1, 1, int(SR * sec))


def env(sec, attack, decay):
    tt = t(sec)
    e = np.exp(-tt / decay)
    a = np.minimum(1, tt / max(attack, 1e-4))
    return a * e


def pad(x, sec):
    n = int(SR * sec)
    return np.pad(x, (0, max(0, n - len(x))))[:n]


def place(buf, x, at):
    i = int(SR * at)
    end = min(len(buf), i + len(x))
    buf[i:end] += x[: end - i]


def save(name, x, peak=0.9):
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    # 4 ms fade in/out so nothing pops
    f = int(SR * 0.004)
    x[:f] *= np.linspace(0, 1, f)
    x[-f:] *= np.linspace(1, 0, f)
    data = (x * 32767).astype('<i2').tobytes()
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data)


def gunshot(sec, crack_decay, body_cut, body_decay, thump_hz, thump_decay, tail_decay, tail_gain):
    crack = highpass(noise(sec), 2500) * env(sec, 0.0005, crack_decay)
    body = lowpass(noise(sec), body_cut) * env(sec, 0.001, body_decay) * 2.2
    tt = t(sec)
    thump = np.sin(2 * np.pi * thump_hz * tt * (1 - 0.35 * tt / sec)) * env(sec, 0.002, thump_decay) * 1.4
    tail = lowpass(noise(sec), 700) * env(sec, 0.02, tail_decay) * tail_gain
    x = crack + body + thump + tail
    return np.tanh(x * 1.6)


def click(sec, hz, decay, cut=4000):
    tt = t(sec)
    tone = np.sin(2 * np.pi * hz * tt) * env(sec, 0.0003, decay)
    n = lowpass(noise(sec), cut) * env(sec, 0.0002, decay * 0.6)
    return tone + n


def clunk(sec):
    tt = t(sec)
    return (np.sin(2 * np.pi * 180 * tt) * env(sec, 0.001, 0.03) + lowpass(noise(sec), 1500) * env(sec, 0.0005, 0.02)) * 1.2


def slide(sec):
    s = highpass(lowpass(noise(sec), 5000), 1200)
    e = np.sin(np.pi * t(sec) / sec) ** 2
    return s * e * 0.35


def reload(total):
    buf = np.zeros(int(SR * total))
    place(buf, click(0.06, 1900, 0.012), 0.08)              # mag release
    place(buf, slide(0.18), 0.12)                           # mag out
    place(buf, slide(0.16), total * 0.45)                   # mag in
    place(buf, clunk(0.08), total * 0.45 + 0.16)            # seated
    place(buf, click(0.05, 2400, 0.010), total * 0.78)      # bolt back
    place(buf, slide(0.07), total * 0.78 + 0.03)
    place(buf, click(0.07, 1600, 0.016, 6000) * 1.3, total * 0.78 + 0.11)  # bolt forward
    return buf


os.makedirs(OUT, exist_ok=True)
save('shot-rifle', gunshot(0.35, 0.008, 1800, 0.035, 95, 0.05, 0.12, 0.8))
save('shot-scatter', gunshot(0.6, 0.010, 1100, 0.06, 65, 0.09, 0.22, 1.2))
save('shot-marksman', gunshot(0.9, 0.006, 2600, 0.03, 80, 0.07, 0.35, 1.0))
save('reload-rifle', reload(1.8), 0.7)
save('reload-scatter', reload(2.2), 0.7)
save('reload-marksman', reload(2.6), 0.7)
save('empty', click(0.08, 2100, 0.012), 0.5)
tt = t(0.09)
save('hit', np.sin(2 * np.pi * 1800 * tt) * env(0.09, 0.001, 0.025) + np.sin(2 * np.pi * 2700 * tt) * env(0.09, 0.001, 0.018), 0.55)
print('ok')
