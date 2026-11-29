//! Keep-range computation for the CLI and tests. It mirrors `keepRanges` in
//! src/captions/timing.ts, which the app uses for preview, export and captions (single source of
//! truth in the UI): runs of consecutive kept tokens form one range (pauses between kept words stay),
//! padded by `padding` on both sides but never into a neighbouring deleted token; ranges merge.

use crate::model::{KeepRange, Word};

pub fn keep_ranges(words: &[Word], padding: f64, duration: f64) -> Vec<KeepRange> {
    let mut sorted: Vec<&Word> = words.iter().collect();
    sorted.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap());
    let dur = if duration > 0.0 { duration } else { f64::INFINITY };
    let pad = padding.max(0.0);
    let mut raw: Vec<KeepRange> = Vec::new();
    let mut i = 0;
    while i < sorted.len() {
        if sorted[i].deleted {
            i += 1;
            continue;
        }
        let mut j = i;
        let mut run_end = sorted[i].end;
        while j + 1 < sorted.len() && !sorted[j + 1].deleted {
            j += 1;
            run_end = run_end.max(sorted[j].end);
        }
        let first = sorted[i];
        let mut start = first.start - pad;
        if i > 0 {
            start = start.max(sorted[i - 1].end);
        }
        start = start.min(first.start).max(0.0);
        let mut end = run_end + pad;
        if j + 1 < sorted.len() {
            end = end.min(sorted[j + 1].start);
        }
        end = end.max(run_end).min(dur);
        if end - start > 1e-6 {
            raw.push(KeepRange { start, end });
        }
        i = j + 1;
    }
    let mut merged: Vec<KeepRange> = Vec::new();
    for r in raw {
        match merged.last_mut() {
            Some(last) if r.start <= last.end + 1e-6 => last.end = last.end.max(r.end),
            _ => merged.push(r),
        }
    }
    // edge tokens kept -> the cut reaches the very start / end of the media (as src/lib/timeline.ts)
    if let (Some(first), Some(last)) = (sorted.first(), sorted.last()) {
        if !merged.is_empty() {
            if !first.deleted {
                merged[0].start = 0.0;
            }
            let n = merged.len() - 1;
            if !last.deleted && dur.is_finite() {
                merged[n].end = merged[n].end.max(dur);
            }
        }
    }
    merged
}

pub fn total(ranges: &[KeepRange]) -> f64 {
    ranges.iter().map(|r| r.end - r.start).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::WordKind;

    fn w(id: &str, s: f64, e: f64, deleted: bool) -> Word {
        Word { id: id.into(), text: id.into(), start: s, end: e, confidence: None, deleted, kind: WordKind::Word, speaker: None }
    }

    #[test]
    fn cuts_deleted_run_and_keeps_pauses() {
        let words = vec![w("a", 0.0, 1.0, false), w("b", 1.2, 2.0, false), w("c", 2.0, 3.0, true), w("d", 3.0, 4.0, false)];
        let r = keep_ranges(&words, 0.05, 4.0);
        assert_eq!(r, vec![KeepRange { start: 0.0, end: 2.0 }, KeepRange { start: 3.0, end: 4.0 }]);
    }

    #[test]
    fn all_deleted_is_empty() {
        let words = vec![w("a", 0.0, 1.0, true)];
        assert!(keep_ranges(&words, 0.05, 1.0).is_empty());
    }
}
