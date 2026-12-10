/**
 * Level metering: an {@link AnalyserNode} per channel tapped off a node of the graph. The tap is a side branch
 * (analysers have no outputs to connect), so it never changes what is heard.
 */
export class LevelTap {
  private splitter: ChannelSplitterNode;
  private analysers: AnalyserNode[];
  private buf: Float32Array<ArrayBuffer>;

  /** Taps `source` (its post-node signal), measuring `channels` channels (mono sources are up-mixed by the splitter). */
  constructor(readonly source: AudioNode, channels = 2, size = 1024) {
    const ctx = source.context;
    this.splitter = ctx.createChannelSplitter(channels);
    this.analysers = Array.from({ length: channels }, (_, c) => {
      const a = ctx.createAnalyser();
      a.fftSize = size;
      this.splitter.connect(a, c);
      return a;
    });
    this.buf = new Float32Array(size);
    source.connect(this.splitter);
  }

  /** Sample peak (linear, 1 = 0 dBFS) of each channel over the last `size` samples (~21 ms at 48 kHz). */
  read(): number[] {
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(this.buf);
      let peak = 0;
      for (let i = 0; i < this.buf.length; i++) {
        const v = Math.abs(this.buf[i]);
        if (v > peak) peak = v;
      }
      return peak;
    });
  }

  disconnect(): void {
    try {
      this.source.disconnect(this.splitter);
    } catch {}
    this.splitter.disconnect();
  }
}
