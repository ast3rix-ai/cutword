"""Compare word start times of two cutword transcripts (matched by text).

    python scripts/demo/compare_words.py REFERENCE.json OTHER.json [--list]
"""
import json, re, sys, difflib
import numpy as np


def words(p):
    return [w for w in json.load(open(p, encoding='utf-8'))['words'] if w['kind'] != 'silence']


def norm(s):
    return re.sub(r"[^a-z0-9']", '', s.lower())


a, b = words(sys.argv[1]), words(sys.argv[2])
sm = difflib.SequenceMatcher(a=[norm(w['text']) for w in a], b=[norm(w['text']) for w in b], autojunk=False)
rows = []
for i, j, n in sm.get_matching_blocks():
    for k in range(n):
        rows.append((a[i + k]['text'], a[i + k]['start'], b[j + k]['start']))
d = np.array([abs(r[2] - r[1]) for r in rows])
print(f'{len(rows)} matched words (ref {len(a)}, other {len(b)}): '
      f'median {np.median(d)*1000:.0f} ms, mean {d.mean()*1000:.0f} ms, p90 {np.percentile(d, 90)*1000:.0f} ms, '
      f'max {d.max()*1000:.0f} ms ("{rows[int(d.argmax())][0]}" at {rows[int(d.argmax())][1]:.2f}s)')
if '--list' in sys.argv:
    for t, s1, s2 in rows:
        flag = '  <--' if abs(s2 - s1) > 0.12 else ''
        print(f'{t:>12} {s1:6.2f} {s2:6.2f} {1000*(s2-s1):+5.0f}{flag}')
