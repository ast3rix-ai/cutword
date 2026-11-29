"""Time-align a replacement voice to a lip-synced video's own voice (demo tooling, not part of the app).

    python scripts/demo/align_voice.py VIDEO.mp4 VIDEO.transcript.json VOICE.mp3 VOICE.transcript.json OUT.wav         [VOICE_T:VIDEO_T ...]

Optional VOICE_T:VIDEO_T pairs pin a voice moment to a video moment where the automatic match is
wrong (for the Cutword demo: 27.24:27.36, the onset of "That's it" after the laugh, read off the
spectrograms; the DTW matched it to the laugh's exhale instead).

Both transcripts come from `cutword-cli transcribe`. The two takes say the same words but with
different pauses and pace. The script:

1. matches the two word sequences (difflib) to get a coarse time map from word starts;
2. refines it with DTW over MFCCs inside a +-0.6 s band around that coarse map (acoustic match,
   10 ms resolution);
3. fits a smooth, monotone output-time -> voice-time map with bounded least squares: inside
   speech the voice is stretched by 0.85-1.15 only, pauses absorb the rest (they may shrink to
   nothing or grow);
4. renders the voice along that map with a time-varying WSOLA (pitch kept, no splices, so no
   clicks at joins) and writes a 16-bit stereo WAV the length of the video.

Requires Python 3 with numpy, scipy, librosa, soundfile and numba (dev machine only).
"""
import json, re, sys, difflib
import numpy as np
import librosa, soundfile as sf
from numba import njit
from scipy.optimize import lsq_linear

FPS = 100  # feature frames per second (10 ms)
SR_F = 16000
STRETCH = (0.85, 1.15)


def words(path):
    return [w for w in json.load(open(path, encoding='utf-8'))['words'] if w['kind'] != 'silence']


def norm(s):
    return re.sub(r"[^a-z0-9']", '', s.lower())


def features(y):
    m = librosa.feature.mfcc(y=y, sr=SR_F, n_mfcc=20, n_fft=512, hop_length=SR_F // FPS, n_mels=40)[1:]
    d = librosa.feature.delta(m)
    f = np.vstack([m, d]).T
    f = (f - f.mean(0)) / (f.std(0) + 1e-6)
    f /= np.linalg.norm(f, axis=1, keepdims=True) + 1e-9
    return f


def level_db(y):
    r = librosa.feature.rms(y=y, frame_length=400, hop_length=SR_F // FPS)[0]
    return 20 * np.log10(r + 1e-9)


def speech_runs(db, min_gap=0.12, min_len=0.05):
    thr = np.percentile(db, 95) - 35
    sp = db > thr
    runs, i = [], 0
    while i < len(sp):
        if sp[i]:
            j = i
            while j < len(sp) and sp[j]:
                j += 1
            runs.append([i / FPS, j / FPS])
            i = j
        else:
            i += 1
    merged = []
    for s, e in runs:
        if merged and s - merged[-1][1] < min_gap:
            merged[-1][1] = e
        else:
            merged.append([s, e])
    return [r for r in merged if r[1] - r[0] >= min_len], sp


@njit(cache=True)
def dtw_band(cost, lo, hi):
    # cost[i, j]: i = voice frame, j = video frame; only j in [lo[i], hi[i]) is allowed.
    n, m = cost.shape
    inf = 1e18
    acc = np.full((n, m), inf)
    step = np.zeros((n, m), np.int8)
    for i in range(n):
        for j in range(lo[i], hi[i]):
            c = cost[i, j]
            if i == 0 and j == 0:
                acc[i, j] = c
                continue
            best, s = inf, 0
            if i > 0 and j > 0 and acc[i - 1, j - 1] < best:
                best, s = acc[i - 1, j - 1], 1
            if i > 0 and acc[i - 1, j] + 0.3 * c < best:  # mild penalty on non-diagonal steps
                best, s = acc[i - 1, j] + 0.3 * c, 2
            if j > 0 and acc[i, j - 1] + 0.3 * c < best:
                best, s = acc[i, j - 1] + 0.3 * c, 3
            acc[i, j] = best + c
            step[i, j] = s
    path = []
    i, j = n - 1, m - 1
    while i > 0 or j > 0:
        path.append((i, j))
        s = step[i, j]
        if s == 1:
            i -= 1
            j -= 1
        elif s == 2:
            i -= 1
        elif s == 3:
            j -= 1
        else:
            break
    path.append((0, 0))
    return path[::-1]


@njit(cache=True)
def wsola(x, starts, N, Hs, tol):
    # starts[k]: nominal input sample where output frame k (at k*Hs) should be read from.
    win = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N) / N)  # periodic Hann, sums to 1 at hop N/2
    pad = N + tol + 2
    xp = np.zeros(len(x) + 2 * pad)
    xp[pad:pad + len(x)] = x
    K = len(starts)
    y = np.zeros(K * Hs + N)
    prev = -1
    for k in range(K):
        p = starts[k] + pad
        if prev < 0:
            best = p
        else:
            nat = prev + Hs
            best, bestc = p, -1e18
            for d in range(-tol, tol + 1):
                q = p + d
                if q < 0 or q + N > len(xp):
                    continue
                c = 0.0
                for t in range(0, N, 2):
                    c += xp[q + t] * xp[nat + t]
                if c > bestc:
                    bestc, best = c, q
        for t in range(N):
            y[k * Hs + t] += win[t] * xp[best + t]
        prev = best
    return y


def main(video, vjson, voice, ejson, out_wav, anchors_manual=()):
    yv, _ = librosa.load(video, sr=SR_F, mono=True)
    ye, _ = librosa.load(voice, sr=SR_F, mono=True)
    dur_v = len(yv) / SR_F
    wv, we = words(vjson), words(ejson)

    # 1. word matching -> coarse anchors (voice start, video start)
    sm = difflib.SequenceMatcher(a=[norm(w['text']) for w in wv], b=[norm(w['text']) for w in we], autojunk=False)
    anchors = [(0.0, 0.0)]
    for a, b, n in sm.get_matching_blocks():
        for k in range(n):
            anchors.append((we[b + k]['start'], wv[a + k]['start']))
    anchors.append((len(ye) / SR_F, dur_v))
    anchors = np.array(sorted(anchors))
    print(f'matched {len(anchors) - 2} words (video {len(wv)}, voice {len(we)})')

    # 2. DTW in a band around the coarse map
    fv, fe = features(yv), features(ye)
    cost = 1.0 - fe @ fv.T
    dbv, dbe = level_db(yv), level_db(ye)
    _, spv = speech_runs(dbv)
    _, spe = speech_runs(dbe)
    n_e, n_v = cost.shape
    spv = spv[:n_v]
    spe = spe[:n_e]
    cost += 0.6 * (spe[:, None] != spv[None, :])  # speech must meet speech
    coarse = np.interp(np.arange(n_e) / FPS, anchors[:, 0], anchors[:, 1]) * FPS
    band = int(0.6 * FPS)
    lo = np.clip(coarse - band, 0, n_v - 1).astype(np.int64)
    hi = np.clip(coarse + band + 1, 1, n_v).astype(np.int64)
    lo[0], hi[-1] = 0, n_v
    path = np.array(dtw_band(np.ascontiguousarray(cost), lo, hi), dtype=float) / FPS
    # voice time -> video time (average video time per voice frame)
    e_t = np.unique(path[:, 0])
    v_t = np.array([path[path[:, 0] == t, 1].mean() for t in e_t])

    # 3. smooth constrained map. Knots every 40 ms inside voice speech runs plus every run edge;
    #    each pause between runs is a single free interval.
    runs, _ = speech_runs(dbe, min_gap=0.03, min_len=0.02)
    t_end = len(ye) / SR_F
    knots = {0.0, round(t_end, 3)}
    for s, e in runs:
        knots.update(np.round(np.arange(s, e, 0.04), 3).tolist())
        knots.add(round(e, 3))
    E = np.array(sorted(knots))
    mid = (E[:-1] + E[1:]) / 2
    in_speech = np.array([any(s <= m < e for s, e in runs) for m in mid])
    target = np.interp(E, e_t, v_t)
    n = len(E)
    dE = np.diff(E)
    # x = [M0, d1..d_{n-1}], M_k = M0 + sum(d_1..d_k)
    A_fit = np.tril(np.ones((n, n)))
    lb = np.r_[0.0, np.where(in_speech, STRETCH[0] * dE, np.minimum(dE, 0.04))]
    ub = np.r_[1e-6, np.where(in_speech, STRETCH[1] * dE, np.inf)]
    # smoothness: neighbouring speech intervals should have similar stretch
    rows = []
    for k in range(1, n - 1):
        if in_speech[k - 1] and in_speech[k]:
            r = np.zeros(n)
            r[k] = -1.0 / dE[k - 1]
            r[k + 1] = 1.0 / dE[k]
            rows.append(r * 0.15)
    # Trust the DTW target more on voiced speech than on breaths and laughs (noise-like, high
    # spectral flatness), where MFCC matching between two different voices is unreliable.
    flat = librosa.feature.spectral_flatness(y=ye, n_fft=512, hop_length=SR_F // FPS)[0]
    fl = np.interp(E * FPS, np.arange(len(flat)), flat)
    w = np.where(fl > 0.08, 0.25, 1.0)
    # Manual anchors (voice_t:video_t), checked by eye on spectrograms, override the DTW nearby.
    for ve, vv in anchors_manual:
        k = int(np.abs(E - ve).argmin())
        w[np.abs(E - ve) < 0.3] = 0.05
        w[k] = 30.0
        target[k] = vv
    A = np.vstack([A_fit * w[:, None]] + ([np.array(rows)] if rows else []))
    b = np.r_[target * w, np.zeros(len(rows))]
    sol = lsq_linear(A, b, bounds=(lb, ub), method='bvls', max_iter=5000)
    M = np.cumsum(sol.x)
    M *= dur_v / M[-1] if M[-1] > dur_v else 1.0
    err = M - target
    ratio = np.diff(M) / dE
    print(f'map fit: |err| median {np.median(np.abs(err))*1000:.0f} ms, max {np.abs(err).max()*1000:.0f} ms '
          f'at voice {E[np.abs(err).argmax()]:.2f}s; speech stretch {ratio[in_speech].min():.3f}-{ratio[in_speech].max():.3f}; '
          f'{len(runs)} speech runs')

    # 4. playback map (video time -> voice time). Speech follows the fit; a pause is never
    #    time-stretched: it plays at 1x and is shortened by cutting its middle, or lengthened by
    #    a muted hold in its middle (the voice track is near digital silence there anyway).
    mp, ep, holds = [M[0]], [E[0]], []
    for k in range(n - 1):
        Ma, Mb, Ea, Eb = M[k], M[k + 1], E[k], E[k + 1]
        if in_speech[k]:
            mp.append(Mb); ep.append(Eb)
            continue
        pin, pout = Eb - Ea, Mb - Ma
        if pout >= pin:
            h = pin / 2
            mp += [Ma + h, Mb - h, Mb]; ep += [Ea + h, Ea + h + 1e-6, Eb]
            if pout - pin > 0.02:
                holds.append((Ma + h, Mb - h))
        else:
            h = pout / 2
            mp += [Ma + h, Ma + h + 1e-4, Mb]; ep += [Ea + h, Eb - h, Eb]
    mp, ep = np.array(mp), np.array(ep)
    mp = np.maximum.accumulate(mp + np.arange(len(mp)) * 1e-9)

    x, sr = librosa.load(voice, sr=None, mono=True)
    N = int(round(0.040 * sr)) // 2 * 2   # 40 ms frames
    Hs = N // 2
    tol = int(0.010 * sr)                 # +-10 ms search
    K = int(np.ceil(dur_v * sr / Hs))
    centres = (np.arange(K) * Hs + N / 2) / sr
    src = np.interp(centres, mp, ep)
    starts = np.round(src * sr - N / 2).astype(np.int64)
    y = wsola(x.astype(np.float64), starts, N, Hs, tol)[: int(round(dur_v * sr))]
    t = np.arange(len(y)) / sr
    gain = np.ones(len(y))
    ramp = 0.010
    for a, b2 in holds:
        g = np.clip(1 - np.minimum(np.clip((t - a) / ramp, 0, 1), np.clip((b2 - t) / ramp, 0, 1)), 0, 1)
        gain *= g
    y *= gain
    peak = np.abs(y).max()
    print(f'rendered {len(y)/sr:.3f} s @ {sr} Hz, peak {20*np.log10(peak+1e-12):.2f} dBFS')
    if peak > 0.98:
        y *= 0.98 / peak
    sf.write(out_wav, np.stack([y, y], 1).astype(np.float32), sr, subtype='PCM_16')
    json.dump({'voice_t': E.tolist(), 'video_t': M.tolist(), 'target': target.tolist(),
               'in_speech': in_speech.tolist(), 'holds': holds}, open(out_wav + '.map.json', 'w'))


if __name__ == '__main__':
    extra = [tuple(map(float, a.split(':'))) for a in sys.argv[6:]]
    main(*sys.argv[1:6], anchors_manual=extra)
