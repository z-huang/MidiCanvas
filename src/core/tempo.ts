/** A tempo change. `bpm` is quarter notes per minute. */
export interface TempoEvent {
  tick: number;
  bpm: number;
  /** Computed: seconds at `tick`. */
  time: number;
}

/** A time signature change, e.g. 3/4 → `{ numerator: 3, denominator: 4 }`. */
export interface TimeSignatureEvent {
  tick: number;
  numerator: number;
  denominator: number;
}

/** A grid line produced by {@link TempoMap.gridLines}. */
export interface GridLine {
  time: number;
  tick: number;
  /** 0 = bar, 1 = beat, 2 = subdivision. */
  level: 0 | 1 | 2;
  /** 1-based bar number. */
  bar: number;
  /** 1-based beat within the bar (only meaningful when level ≤ 1). */
  beat: number;
}

/**
 * Converts between MIDI ticks, seconds and musical positions (bar/beat).
 * Built from a MIDI file, or a default (120 BPM, 4/4) for audio-only sessions.
 */
export class TempoMap {
  readonly ppq: number;
  readonly tempos: TempoEvent[];
  readonly timeSignatures: TimeSignatureEvent[];

  constructor(
    ppq = 480,
    tempos: { tick: number; bpm: number }[] = [],
    timeSignatures: TimeSignatureEvent[] = [],
  ) {
    this.ppq = ppq > 0 ? ppq : 480;
    const sorted = [...tempos].filter((t) => t.bpm > 0).sort((a, b) => a.tick - b.tick);
    if (!sorted.length || sorted[0].tick > 0) sorted.unshift({ tick: 0, bpm: sorted[0]?.bpm ?? 120 });
    // drop duplicates at the same tick (keep the last one)
    const dedup: { tick: number; bpm: number }[] = [];
    for (const t of sorted) {
      if (dedup.length && dedup[dedup.length - 1].tick === t.tick) dedup[dedup.length - 1] = t;
      else dedup.push(t);
    }
    let time = 0;
    this.tempos = dedup.map((t, i) => {
      if (i > 0) {
        const prev = dedup[i - 1];
        time += ((t.tick - prev.tick) / this.ppq) * (60 / prev.bpm);
      }
      return { tick: t.tick, bpm: t.bpm, time };
    });

    const ts = [...timeSignatures]
      .filter((t) => t.numerator > 0 && t.denominator > 0)
      .sort((a, b) => a.tick - b.tick);
    if (!ts.length || ts[0].tick > 0) ts.unshift({ tick: 0, numerator: ts[0]?.numerator ?? 4, denominator: ts[0]?.denominator ?? 4 });
    // Snap signature changes onto bar lines of the previous signature (MIDI files are sometimes sloppy).
    const snapped: TimeSignatureEvent[] = [ts[0]];
    for (let i = 1; i < ts.length; i++) {
      const prev = snapped[snapped.length - 1];
      const barTicks = this.barTicks(prev);
      const bars = Math.round((ts[i].tick - prev.tick) / barTicks);
      const tick = prev.tick + bars * barTicks;
      if (tick === prev.tick) snapped[snapped.length - 1] = { ...ts[i], tick };
      else snapped.push({ ...ts[i], tick });
    }
    this.timeSignatures = snapped;
  }

  private barTicks(ts: TimeSignatureEvent): number {
    return ts.numerator * this.ppq * (4 / ts.denominator);
  }

  private tempoAtTick(tick: number): TempoEvent {
    const t = this.tempos;
    let lo = 0, hi = t.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (t[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    return t[lo];
  }

  private tempoAtTime(time: number): TempoEvent {
    const t = this.tempos;
    let lo = 0, hi = t.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (t[mid].time <= time) lo = mid;
      else hi = mid - 1;
    }
    return t[lo];
  }

  /** MIDI tick → seconds. */
  tickToTime(tick: number): number {
    const t = this.tempoAtTick(tick);
    return t.time + ((tick - t.tick) / this.ppq) * (60 / t.bpm);
  }

  /** Seconds → MIDI tick (fractional). */
  timeToTick(time: number): number {
    const t = this.tempoAtTime(time);
    return t.tick + ((time - t.time) * t.bpm * this.ppq) / 60;
  }

  /** Tempo (BPM) at a given time in seconds. */
  bpmAt(time: number): number {
    return this.tempoAtTime(time).bpm;
  }

  /** Time signature in effect at a given tick. */
  timeSignatureAtTick(tick: number): TimeSignatureEvent {
    let cur = this.timeSignatures[0];
    for (const ts of this.timeSignatures) {
      if (ts.tick <= tick) cur = ts;
      else break;
    }
    return cur;
  }

  /** Musical position for a time in seconds. Bars and beats are 1-based; `tickInBeat` is 0-based. */
  positionAt(time: number): { bar: number; beat: number; tickInBeat: number; beatsPerBar: number } {
    const tick = this.timeToTick(Math.max(0, time));
    let bar = 1;
    const sigs = this.timeSignatures;
    for (let i = 0; i < sigs.length; i++) {
      const ts = sigs[i];
      const next = sigs[i + 1];
      const barTicks = this.barTicks(ts);
      if (next && tick >= next.tick) {
        bar += Math.round((next.tick - ts.tick) / barTicks);
        continue;
      }
      const rel = tick - ts.tick;
      const barIdx = Math.floor(rel / barTicks);
      const beatTicks = this.ppq * (4 / ts.denominator);
      const inBar = rel - barIdx * barTicks;
      const beatIdx = Math.floor(inBar / beatTicks);
      return {
        bar: bar + barIdx,
        beat: beatIdx + 1,
        tickInBeat: Math.floor(inBar - beatIdx * beatTicks),
        beatsPerBar: ts.numerator,
      };
    }
    return { bar: 1, beat: 1, tickInBeat: 0, beatsPerBar: 4 };
  }

  /** Time (seconds) where a 1-based bar starts. */
  barToTime(bar: number): number {
    let curBar = 1;
    const sigs = this.timeSignatures;
    for (let i = 0; i < sigs.length; i++) {
      const ts = sigs[i];
      const barTicks = this.barTicks(ts);
      const next = sigs[i + 1];
      const barsInSeg = next ? Math.round((next.tick - ts.tick) / barTicks) : Infinity;
      if (bar < curBar + barsInSeg) return this.tickToTime(ts.tick + (bar - curBar) * barTicks);
      curBar += barsInSeg;
    }
    return 0;
  }

  /**
   * Grid lines (bars, beats, subdivisions) between t0 and t1 seconds.
   * @param subdivision Lines per beat at level 2 (e.g. 4 = sixteenths in x/4). 0/1 disables.
   * @param barStep Only emit every n-th bar at level 0 (and skip beats) — useful when zoomed out.
   */
  gridLines(t0: number, t1: number, subdivision = 4, barStep = 1, includeBeats = true): GridLine[] {
    const out: GridLine[] = [];
    const tick0 = this.timeToTick(Math.max(0, t0));
    const tick1 = this.timeToTick(Math.max(0, t1));
    let barNo = 1;
    const sigs = this.timeSignatures;
    for (let i = 0; i < sigs.length; i++) {
      const ts = sigs[i];
      const next = sigs[i + 1];
      const segEnd = next ? next.tick : Infinity;
      const barTicks = this.barTicks(ts);
      const beatTicks = this.ppq * (4 / ts.denominator);
      if (segEnd <= tick0) {
        barNo += Math.round((segEnd - ts.tick) / barTicks);
        continue;
      }
      let b = Math.max(0, Math.floor((tick0 - ts.tick) / barTicks));
      for (; ; b++) {
        const barTick = ts.tick + b * barTicks;
        if (barTick >= segEnd || barTick > tick1) break;
        const bar = barNo + b;
        const barVisible = (bar - 1) % barStep === 0;
        if (barVisible) out.push({ time: this.tickToTime(barTick), tick: barTick, level: 0, bar, beat: 1 });
        if (barStep > 1 || !includeBeats) continue;
        for (let beat = 0; beat < ts.numerator; beat++) {
          const beatTick = barTick + beat * beatTicks;
          if (beatTick > tick1) break;
          if (beat > 0 && beatTick >= tick0 - beatTicks)
            out.push({ time: this.tickToTime(beatTick), tick: beatTick, level: 1, bar, beat: beat + 1 });
          if (subdivision > 1) {
            const subTicks = beatTicks / subdivision;
            for (let s = 1; s < subdivision; s++) {
              const st = beatTick + s * subTicks;
              if (st < tick0 - beatTicks || st > tick1) continue;
              out.push({ time: this.tickToTime(st), tick: st, level: 2, bar, beat: beat + 1 });
            }
          }
        }
      }
      if (next && next.tick > tick1) break;
      barNo += next ? Math.round((segEnd - ts.tick) / barTicks) : 0;
    }
    return out;
  }

  /** Average seconds per bar near a time (used to pick grid density). */
  secondsPerBarAt(time: number): number {
    const ts = this.timeSignatureAtTick(this.timeToTick(time));
    return (ts.numerator * (4 / ts.denominator) * 60) / this.bpmAt(time);
  }
}
