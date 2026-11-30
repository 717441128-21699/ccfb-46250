/**
 * 节拍时间轴。
 * BPM 在“拍空间”里线性加快：bpm(b) = startBpm + k*b，
 * 再用积分把拍号映射成秒，保证节拍加快时每拍的真实时长平滑变短。
 */
export class TempoMap {
  readonly totalBeats: number;
  readonly startBpm: number;
  readonly endBpm: number;
  private readonly k: number;

  constructor(
    startBpm: number,
    endBpm: number,
    totalBeats: number,
  ) {
    // 兜底：编排页允许手输，防止 0/负数/NaN 造成除零
    this.startBpm = Math.max(1, Number.isFinite(startBpm) ? startBpm : 60);
    this.endBpm = Math.max(this.startBpm, Number.isFinite(endBpm) ? endBpm : this.startBpm);
    this.totalBeats = Math.max(1, totalBeats);
    this.k = (this.endBpm - this.startBpm) / this.totalBeats;
  }

  /** 全曲时长（秒） */
  get duration(): number {
    return this.beatToTime(this.totalBeats);
  }

  bpmAtBeat(beat: number): number {
    return this.startBpm + this.k * beat;
  }

  bpmAtTime(time: number): number {
    return this.bpmAtBeat(this.timeToBeat(time));
  }

  /** 拍号 -> 秒 */
  beatToTime(beat: number): number {
    if (Math.abs(this.k) < 1e-9) {
      return (60 * beat) / this.startBpm;
    }
    return (60 / this.k) * Math.log((this.startBpm + this.k * beat) / this.startBpm);
  }

  /** 秒 -> 拍号 */
  timeToBeat(time: number): number {
    if (Math.abs(this.k) < 1e-9) {
      return (this.startBpm * time) / 60;
    }
    return (this.startBpm * (Math.exp((this.k * time) / 60) - 1)) / this.k;
  }
}
