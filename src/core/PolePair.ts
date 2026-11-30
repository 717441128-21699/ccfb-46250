import { FOOT_WIDTH } from './constants';
import type { CellSnapshot, PoleTrack, RhythmPattern, StrikeEvent } from './types';
import type { TempoMap } from './TempoMap';

/**
 * 一对竹竿的开合模型。
 *
 * 拍空间里每 beatsPerCycle 拍一个完整循环：
 *   frac = 0      两竿完全合拢（碰击，宽度 0）
 *   frac = 0..0.5 张开段，宽度增大，frac=0.5 开到最大（宽度 1）
 *   frac = 0.5..1 合拢段，宽度减小，frac=1 再次碰击
 * 宽度曲线 w(frac) = sin(pi * frac)，张开/合拢各占半个循环。
 * 循环时长随 BPM 加快而变短，因此“开到最大”和“合拢”的真实耗时一起缩短。
 */
export class PolePair {
  readonly cycleBeats: number;
  private readonly safeFrac: number;

  constructor(
    readonly track: PoleTrack,
    readonly pattern: RhythmPattern,
    private readonly tempo: TempoMap,
  ) {
    this.cycleBeats = pattern.beatsPerCycle;
    this.safeFrac = Math.asin(FOOT_WIDTH) / Math.PI;
  }

  /** 给定乐曲时间，返回循环内相位 0..1 */
  phaseAt(time: number): number {
    const beat = this.tempo.timeToBeat(time) - this.track.phaseOffsetBeats;
    const cycles = beat / this.cycleBeats;
    return cycles - Math.floor(cycles);
  }

  /** 该时刻格子的可落脚宽度 0..1 */
  widthAt(time: number): number {
    return Math.sin(Math.PI * this.phaseAt(time));
  }

  /** 该时刻是否处于合拢段（宽度正在减小） */
  isClosingAt(time: number): boolean {
    return this.phaseAt(time) >= 0.5;
  }

  /** 最近一次合拢碰击的时刻（秒） */
  prevCloseTime(time: number): number {
    const beat = this.tempo.timeToBeat(time) - this.track.phaseOffsetBeats;
    const n = Math.floor(beat / this.cycleBeats);
    const closeBeat = this.track.phaseOffsetBeats + n * this.cycleBeats;
    return this.tempo.beatToTime(Math.max(0, closeBeat));
  }

  /** 下一次合拢碰击的时刻（秒）；若已到曲尾返回 Infinity */
  nextCloseTime(time: number): number {
    const beat = this.tempo.timeToBeat(time) - this.track.phaseOffsetBeats;
    const n = Math.ceil(beat / this.cycleBeats);
    const closeBeat = this.track.phaseOffsetBeats + n * this.cycleBeats;
    if (closeBeat > this.tempo.totalBeats) return Infinity;
    return this.tempo.beatToTime(closeBeat);
  }

  /** 该时刻落脚是否安全（宽度放得下一只脚） */
  isSafeAt(time: number): boolean {
    return this.widthAt(time) >= FOOT_WIDTH;
  }

  snapshot(time: number): CellSnapshot {
    const next = this.nextCloseTime(time);
    const prev = this.prevCloseTime(time);
    return {
      poleIndex: this.track.poleIndex,
      width: this.widthAt(time),
      secondsToClose: Number.isFinite(next) ? next - time : Infinity,
      secondsSinceClose: time - prev,
      closing: this.isClosingAt(time),
    };
  }

  /**
   * 预计算整曲所有碰击时刻。
   * 每次两竿碰在一起只产生一个事件，正好响一声。
   */
  allStrikes(): StrikeEvent[] {
    const events: StrikeEvent[] = [];
    const firstN = Math.ceil(-this.track.phaseOffsetBeats / this.cycleBeats);
    const lastN = Math.floor(
      (this.tempo.totalBeats - this.track.phaseOffsetBeats) / this.cycleBeats,
    );
    for (let n = firstN; n <= lastN; n++) {
      const beat = this.track.phaseOffsetBeats + n * this.cycleBeats;
      if (beat < -1e-9) continue;
      const clampedBeat = Math.max(0, beat);
      const time = this.tempo.beatToTime(clampedBeat);
      const bpm = this.tempo.bpmAtBeat(clampedBeat);
      const intensity = 0.45 + 0.55 * (bpm - this.tempo.startBpm) / Math.max(1, this.tempo.endBpm - this.tempo.startBpm);
      events.push({
        time,
        poleIndex: this.track.poleIndex,
        intensity: Math.min(1, Math.max(0.4, intensity)),
      });
    }
    return events;
  }

  /**
   * 找 fromTime 之后、目标在本格落地的第一个安全起跳时刻。
   * 安全条件：
   *   1) 落地瞬间宽度 >= 一只脚（isSafeAt）；
   *   2) 若身后还有格子要继续走，落地后距下一次合拢必须够再跳一次（来得及跳出）；
   *   3) 起跳方向上本格正在合拢且余量不足时，不允许跳进（由条件 2 覆盖）。
   * 返回 null 表示曲终前没有可行窗口。
   */
  nextSafeJumpTime(
    fromTime: number,
    flightTime: number,
    margin: number,
    isFinalCell: boolean,
  ): number | null {
    const limit = this.tempo.duration - flightTime;
    let jumpT = Math.max(0, fromTime);
    for (let guard = 0; guard < 64 && jumpT <= limit; guard++) {
      const landT = jumpT + flightTime;
      if (this.isSafeAt(landT)) {
        if (isFinalCell) return jumpT;
        const closeT = this.nextCloseTime(landT);
        const canExit =
          Number.isFinite(closeT) === false ||
          closeT - landT >= flightTime + margin;
        if (canExit) return jumpT;
      }
      // 跳到下一个安全窗口的起点再试。
      const nextWindow = this.nextWindowStart(jumpT);
      if (nextWindow === null || nextWindow <= jumpT + 1e-6) {
        jumpT += 0.02;
      } else {
        jumpT = nextWindow;
      }
    }
    return null;
  }

  /**
   * 返回时间 t 之后本格宽度首次达到 FOOT_WIDTH 的时刻（安全窗口起点，秒）。
   */
  nextWindowStart(t: number): number | null {
    const beatNow = this.tempo.timeToBeat(t) - this.track.phaseOffsetBeats;
    const cycleNow = Math.floor(beatNow / this.cycleBeats);
    for (let i = 0; i < 4; i++) {
      const cycleStartBeat = this.track.phaseOffsetBeats + (cycleNow + i) * this.cycleBeats;
      const windowBeat = cycleStartBeat + this.safeFrac * this.cycleBeats;
      const windowTime = this.tempo.beatToTime(windowBeat);
      if (windowTime >= t - 1e-9) return Math.max(0, windowTime);
    }
    return null;
  }

  /** 起跳预览：若在 jumpTime 起跳，落地瞬间是否安全（渲染脚印用） */
  previewLanding(jumpTime: number, flightTime: number): { landTime: number; safe: boolean; width: number } {
    const landTime = jumpTime + flightTime;
    const width = this.widthAt(landTime);
    return { landTime, width, safe: width >= FOOT_WIDTH };
  }
}
