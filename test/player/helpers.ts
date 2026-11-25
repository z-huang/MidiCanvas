// Shared setup for the Player tests (see test/support/fake-audio.ts for the fakes).
import { Player, type PlayerEvents, type PlayerOptions } from "../../src/core/player";
import { createTestEngine, type TestEngine, type TestEngineOptions } from "../support/fake-audio";
import type { NoteTrackInput } from "../../src/core/notes";

export interface PlayerEnv extends TestEngine {
  player: Player;
}

/** A Player on a fresh test engine (media session off unless asked). */
export function setup(o: { engine?: TestEngineOptions; player?: Omit<PlayerOptions, "engine"> } = {}): PlayerEnv {
  const env = createTestEngine(o.engine);
  const player = new Player({ mediaSession: false, ...o.player, engine: env.engine });
  return { ...env, player };
}

/** Another Player on the same engine. */
export function samePlayer(env: TestEngine, o: Omit<PlayerOptions, "engine"> = {}): Player {
  return new Player({ mediaSession: false, ...o, engine: env.engine });
}

export type Recorded = { event: keyof PlayerEvents; payload: unknown; playing: boolean };

/** Record events (with `player.playing` at the moment each was emitted). */
export function record(player: Player, ...events: (keyof PlayerEvents)[]): Recorded[] {
  const out: Recorded[] = [];
  for (const event of events) player.on(event, (payload) => out.push({ event, payload, playing: player.playing }));
  return out;
}

/** One lane of evenly spaced quarter notes at 120 BPM (0.5 s apart, 0.25 s long) on `channel`. */
export function lane(count: number, extra: Partial<NoteTrackInput> = {}, pitch = 60): NoteTrackInput {
  return { notes: Array.from({ length: count }, (_, i) => ({ pitch, start: i * 0.5, duration: 0.25 })), ...extra };
}
