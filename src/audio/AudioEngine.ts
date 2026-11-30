import type { Song, StrikeEvent } from '../core/types';
import type { TempoMap } from '../core/TempoMap';

/**
 * Web Audio 实时合成：
 * - 竹竿互相碰击：短噪声爆点 + 高频竹筒共振（“噼”）
 * - 竹竿敲垫木：低频木质短音（“啪”），与碰击同时刻叠加
 * - 节拍衬底：轻 kick + 每拍高一声的沙锤，BPM 跟随加速
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private schedulerId: number | null = null;
  private strikes: StrikeEvent[] = [];
  private strikeCursor = 0;
  private beatCursor = 0;
  private tempo: TempoMap | null = null;
  private startCtxTime = 0;
  private muted = false;
  private readonly lookahead = 0.12;
  private readonly interval = 0.03;

  /** 必须在用户手势里调用 */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** 开始为整曲调度；songTime 0 对应调用时刻 */
  start(song: Song, tempo: TempoMap, strikes: StrikeEvent[]): void {
    if (!this.ctx || !this.master) throw new Error('音频尚未解锁');
    this.stop();
    void song;
    this.strikes = [...strikes].sort((a, b) => a.time - b.time);
    this.tempo = tempo;
    this.strikeCursor = 0;
    this.beatCursor = 0;
    this.startCtxTime = this.ctx.currentTime + 0.06;
    this.schedulerId = window.setInterval(() => this.schedule(), this.interval * 1000);
    this.schedule();
  }

  stop(): void {
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  get running(): boolean {
    return this.schedulerId !== null;
  }

  /** 乐曲时间 -> AudioContext 时间 */
  private ctxTimeAt(songTime: number): number {
    return this.startCtxTime + songTime;
  }

  private schedule(): void {
    if (!this.ctx || !this.tempo) return;
    const horizon = this.ctx.currentTime - this.startCtxTime + this.lookahead;

    while (this.strikeCursor < this.strikes.length) {
      const ev = this.strikes[this.strikeCursor];
      if (ev.time > horizon) break;
      this.playStrike(this.ctxTimeAt(ev.time), ev.intensity, ev.poleIndex);
      this.strikeCursor += 1;
    }

    const totalBeats = this.tempo.totalBeats;
    while (this.beatCursor <= totalBeats) {
      const beatTime = this.tempo.beatToTime(this.beatCursor);
      if (beatTime > horizon) break;
      const strong = this.beatCursor % 4 === 0;
      this.playDrumBed(this.ctxTimeAt(beatTime), strong);
      this.beatCursor += 1;
    }
  }

  /** 一次竹竿碰击的合成声 */
  private playStrike(when: number, intensity: number, poleIndex: number): void {
    const ctx = this.ctx!;
    const detune = (poleIndex % 3) * 7; // 不同位置的竹竿音色略有差别

    // 1) 噪声爆点（两竿相撞的“噼”）
    const dur = 0.09 + intensity * 0.05;
    const noiseBuf = this.getNoiseBuffer();
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800 + intensity * 1400;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, when);
    noiseGain.gain.exponentialRampToValueAtTime(0.5 * intensity + 0.12, when + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    noise.connect(hp).connect(noiseGain).connect(this.master!);
    noise.start(when);
    noise.stop(when + dur + 0.02);

    // 2) 竹筒共振（带通扫频短音）
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1500 + detune, when);
    osc.frequency.exponentialRampToValueAtTime(820 + detune, when + 0.08);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1200 + detune;
    bp.Q.value = 4;
    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, when);
    oscGain.gain.exponentialRampToValueAtTime(0.28 * intensity + 0.08, when + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
    osc.connect(bp).connect(oscGain).connect(this.master!);
    osc.start(when);
    osc.stop(when + 0.14);

    // 3) 垫木低频“哒”
    const wood = ctx.createOscillator();
    wood.type = 'sine';
    wood.frequency.setValueAtTime(240, when);
    wood.frequency.exponentialRampToValueAtTime(120, when + 0.07);
    const woodGain = ctx.createGain();
    woodGain.gain.setValueAtTime(0.0001, when);
    woodGain.gain.exponentialRampToValueAtTime(0.22 * intensity + 0.06, when + 0.004);
    woodGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.1);
    wood.connect(woodGain).connect(this.master!);
    wood.start(when);
    wood.stop(when + 0.12);
  }

  /** 节拍衬底：强拍轻 kick，弱拍沙锤 */
  private playDrumBed(when: number, strong: boolean): void {
    const ctx = this.ctx!;
    if (strong) {
      const kick = ctx.createOscillator();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(110, when);
      kick.frequency.exponentialRampToValueAtTime(48, when + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.16, when + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
      kick.connect(g).connect(this.master!);
      kick.start(when);
      kick.stop(when + 0.2);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer();
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.value = strong ? 6500 : 8000;
    lp.Q.value = 1.2;
    const g = ctx.createGain();
    const level = strong ? 0.05 : 0.03;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(level, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    noise.connect(lp).connect(g).connect(this.master!);
    noise.start(when);
    noise.stop(when + 0.07);
  }

  private noiseBuffer: AudioBuffer | null = null;
  private getNoiseBuffer(): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < data.length; i++) {
      // 白噪声（固定种子，避免每次声音不同）
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  /** 编排页预览：立即敲一声 */
  previewStrike(intensity = 0.7): void {
    if (!this.ctx || !this.master) return;
    this.playStrike(this.ctx.currentTime + 0.01, intensity, 0);
  }
}
