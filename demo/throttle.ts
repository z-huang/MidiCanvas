// Demo helper: simulates a slow connection for some URLs by wrapping window.fetch. Matching responses are
// fetched for real (instantly, from the dev server) and then handed out at `kbps`, shared by all open
// requests like one network link. Each request is reported to `onRequest` / `onDone` for the request log.

export interface ThrottledRequest {
  id: number;
  url: string;
  /** Requested byte range, or null for a plain GET. */
  range: [number, number] | null;
  bytes: number;
  received: number;
  done: boolean;
  aborted: boolean;
}

export interface Throttle {
  /** Bandwidth in kbit/s; 0 = unthrottled. */
  kbps: number;
  /** Round-trip latency added to every request, in ms. */
  latency: number;
  onRequest?: (r: ThrottledRequest) => void;
  onProgress?: (r: ThrottledRequest) => void;
  onDone?: (r: ThrottledRequest) => void;
}

interface Active {
  req: ThrottledRequest;
  data: Uint8Array;
  ctrl: ReadableStreamDefaultController<Uint8Array>;
}

export function installThrottle(match: (url: string) => boolean, init: Partial<Throttle> = {}): Throttle {
  const t: Throttle = { kbps: 2000, latency: 60, ...init };
  const active = new Set<Active>();
  let id = 0;
  let timer = 0;
  const TICK = 50;

  const pump = () => {
    if (!active.size) {
      clearInterval(timer);
      timer = 0;
      return;
    }
    // share this tick's budget equally between the open responses
    let budget = t.kbps ? (t.kbps * 1000 / 8) * (TICK / 1000) : Infinity;
    let open = [...active];
    while (budget > 0 && open.length) {
      const share = Math.max(1, Math.floor(budget / open.length));
      for (const a of open) {
        const n = Math.min(share, a.data.length - a.req.received, budget);
        if (n <= 0) continue;
        a.ctrl.enqueue(a.data.slice(a.req.received, a.req.received + n));
        a.req.received += n;
        budget -= n;
        t.onProgress?.(a.req);
        if (a.req.received >= a.data.length) {
          a.ctrl.close();
          a.req.done = true;
          active.delete(a);
          t.onDone?.(a.req);
        }
      }
      open = open.filter((a) => active.has(a));
      if (!Number.isFinite(budget)) break;
    }
  };

  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, opts?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!match(url) || (opts?.method ?? "GET") !== "GET") return orig(input, opts);
    const signal = opts?.signal ?? undefined;
    const rangeHeader = new Headers(opts?.headers).get("Range");
    const m = rangeHeader && /bytes=(\d+)-(\d+)?/.exec(rangeHeader);
    const req: ThrottledRequest = { id: ++id, url, range: m ? [Number(m[1]), m[2] ? Number(m[2]) + 1 : Infinity] : null, bytes: 0, received: 0, done: false, aborted: false };
    t.onRequest?.(req);
    const res = await orig(input, opts);
    const data = new Uint8Array(await res.arrayBuffer());
    req.bytes = data.length;
    if (t.latency) await new Promise((r) => setTimeout(r, t.latency));
    let entry: Active | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        entry = { req, data, ctrl };
        if (!data.length) {
          ctrl.close();
          req.done = true;
          t.onDone?.(req);
          return;
        }
        active.add(entry);
        if (!timer) timer = window.setInterval(pump, TICK);
      },
      cancel() {
        if (entry) active.delete(entry);
      },
    });
    signal?.addEventListener("abort", () => {
      if (!entry || req.done) return;
      active.delete(entry);
      req.aborted = true;
      try {
        entry.ctrl.error(new DOMException("Aborted", "AbortError"));
      } catch {}
      t.onDone?.(req);
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  return t;
}
