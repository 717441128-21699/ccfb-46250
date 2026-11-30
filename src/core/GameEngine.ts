import {
  CPU_BASE_MARGIN,
  FOOT_WIDTH,
  FLIGHT_TIME,
  PERFECT_WINDOW_FRACTION,
  REPLAY_FPS,
  SCORE_PENALTY,
  SCORE_PER_CELL,
  STUN_TIME,
} from './constants';
import { PolePair } from './PolePair';
import { getPattern } from './rituals';
import { TempoMap } from './TempoMap';
import type {
  DancerState,
  JudgeRecord,
  LandingJudgement,
  ScoreReport,
  Song,
  StrikeEvent,
} from './types';

/** 电脑舞者性格（决定反应余量与节奏偏差） */
export interface CpuProfile {
  id: string;
  name: string;
  color: number;
  /** 安全余量：越大越保守，越不容易被夹 */
  margin: number;
  /** 决策周期（秒）：多久重新观察一次竹竿 */
  thinkInterval: number;
  /** 起跳时机的随机抖动范围（秒），让动作更像人 */
  jitter: number;
}

export const CPU_PROFILES: CpuProfile[] = [
  { id: 'cpu-a', name: '阿竹', color: 0x3aa0ff, margin: CPU_BASE_MARGIN + 0.05, thinkInterval: 0.06, jitter: 0.03 },
  { id: 'cpu-b', name: '阿鼓', color: 0xff8a3d, margin: CPU_BASE_MARGIN, thinkInterval: 0.05, jitter: 0.02 },
  { id: 'cpu-c', name: '阿锦', color: 0x9b6bff, margin: CPU_BASE_MARGIN + 0.09, thinkInterval: 0.08, jitter: 0.045 },
];

/** 一帧的录像数据（固定 60Hz 采样） */
export interface ReplayFrame {
  time: number;
  widths: number[];
  dancers: Array<{
    id: string;
    cell: number;
    fromCell: number;
    toCell: number;
    airborne: boolean;
    jumpProgress: number;
    stunned: boolean;
  }>;
}

export interface ReplayData {
  song: Song;
  frames: ReplayFrame[];
  judges: JudgeRecord[];
  report: ScoreReport;
}

interface InternalDancer extends DancerState {
  nextThinkAt: number;
  profile: CpuProfile | null;
  finished: boolean;
}

/** 可复现的伪随机数（回放一致） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EngineCallbacks {
  /** 竹竿碰击（音频与特效共用，事件已按时间排序去重） */
  onStrike?: (e: StrikeEvent) => void;
  /** 任意舞者落地判定 */
  onJudge?: (r: JudgeRecord) => void;
  /** 一曲结束 */
  onFinish?: (report: ScoreReport) => void;
}

export class GameEngine {
  readonly tempo: TempoMap;
  readonly poles: PolePair[];
  readonly strikes: StrikeEvent[];
  readonly dancers: InternalDancer[];
  readonly judges: JudgeRecord[] = [];

  private songTime = 0;
  private finished = false;
  private lastRecordAt = -Infinity;
  private readonly recordInterval = 1 / REPLAY_FPS;
  private readonly frames: ReplayFrame[] = [];
  private combo = 0;
  private maxCombo = 0;
  private perfects = 0;
  private safes = 0;
  private score = 0;
  private readonly rand: () => number;

  constructor(
    readonly song: Song,
    cpuCount: number,
    private readonly callbacks: EngineCallbacks = {},
    seed = 20240610,
  ) {
    this.tempo = new TempoMap(song.startBpm, song.endBpm, song.bars * song.beatsPerBar);
    this.poles = song.tracks.map(
      (track) => new PolePair(track, getPattern(track.patternId), this.tempo),
    );
    this.strikes = this.poles
      .flatMap((p) => p.allStrikes())
      .sort((a, b) => a.time - b.time);
    this.rand = mulberry32(seed);

    this.dancers = [
      {
        id: 'player',
        kind: 'player',
        cell: -1,
        fromCell: -1,
        toCell: -1,
        airborne: false,
        jumpStart: 0,
        jumpLand: 0,
        stunUntil: 0,
        hits: 0,
        crossed: 0,
        lastJudgement: null,
        nextThinkAt: 0,
        profile: null,
        finished: false,
      },
      ...CPU_PROFILES.slice(0, cpuCount).map((profile) => ({
        id: profile.id,
        kind: 'cpu' as const,
        cell: -1,
        fromCell: -1,
        toCell: -1,
        airborne: false,
        jumpStart: 0,
        jumpLand: 0,
        stunUntil: 0,
        hits: 0,
        crossed: 0,
        lastJudgement: null,
        nextThinkAt: this.rand() * profile.thinkInterval,
        profile,
        finished: false,
      })),
    ];
  }

  get time(): number {
    return this.songTime;
  }

  get duration(): number {
    return this.tempo.duration;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  /** 当前 BPM（HUD 显示用） */
  get currentBpm(): number {
    return this.tempo.bpmAtTime(this.songTime);
  }

  get player(): InternalDancer {
    return this.dancers[0];
  }

  /** 当前连击数（HUD 用） */
  get currentCombo(): number {
    return this.combo;
  }

  /**
   * 玩家请求向前跳一格。返回 false 表示当前不能起跳
   * （空中、硬直中、已跳完）。
   */
  requestPlayerJump(): boolean {
    return this.requestJump(this.player);
  }

  private requestJump(d: InternalDancer): boolean {
    if (this.finished || d.airborne || d.finished) return false;
    if (this.songTime < d.stunUntil) return false;
    const target = d.cell + 1;
    if (target >= this.poles.length) return false;
    d.airborne = true;
    d.fromCell = d.cell;
    d.toCell = target;
    d.jumpStart = this.songTime;
    d.jumpLand = this.songTime + FLIGHT_TIME;
    return true;
  }

  /** 推进模拟；dtSec 为帧间隔秒数 */
  update(dtSec: number): void {
    if (this.finished) return;
    this.songTime = Math.min(this.tempo.duration, this.songTime + dtSec);

    for (const d of this.dancers) {
      if (d.airborne && this.songTime >= d.jumpLand) this.resolveLanding(d);
    }
    for (const d of this.dancers) {
      if (d.kind === 'cpu') this.updateCpu(d);
    }

    this.recordFrame();

    const allDone =
      this.dancers.every((d) => d.finished) || this.songTime >= this.tempo.duration;
    if (allDone) this.finish();
  }

  /** 落地判定：宽度放不下一只脚 => 夹脚，停在原格并记一次失误 */
  private resolveLanding(d: InternalDancer): void {
    const target = d.toCell;
    const origin = d.fromCell;
    const landTime = d.jumpLand;
    const pole = this.poles[target];
    const width = pole.widthAt(landTime);
    d.airborne = false;

    let judgement: LandingJudgement;
    if (width < FOOT_WIDTH) {
      // 夹脚：留在起跳格，硬直，失误 +1
      judgement = 'hit';
      d.hits += 1;
      d.stunUntil = landTime + STUN_TIME;
      d.cell = origin;
      d.toCell = origin;
      if (d.kind === 'player') {
        this.combo = 0;
        this.score = Math.max(0, this.score - SCORE_PENALTY);
      }
    } else {
      judgement = this.judgeQuality(width);
      d.cell = target;
      d.fromCell = target;
      d.toCell = target;
      d.crossed += 1;
      if (target === this.poles.length - 1) d.finished = true;
      if (d.kind === 'player') {
        this.combo += 1;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        const qualityBonus = judgement === 'perfect' ? 0.5 : 0;
        const comboBonus = Math.min(this.combo - 1, 10) * 5;
        this.score += Math.round(SCORE_PER_CELL * (1 + qualityBonus)) + comboBonus;
        if (judgement === 'perfect') this.perfects += 1;
        else this.safes += 1;
      }
    }
    d.lastJudgement = judgement;
    const record: JudgeRecord = {
      time: landTime,
      dancerId: d.id,
      fromCell: origin,
      toCell: target,
      widthAtLand: width,
      judgement,
    };
    this.judges.push(record);
    this.callbacks.onJudge?.(record);
  }

  /** 落脚位置在安全窗口里的精度：宽度越接近全开（窗口中部）越好 */
  private judgeQuality(width: number): LandingJudgement {
    const mid = (width - FOOT_WIDTH) / Math.max(1e-3, 1 - FOOT_WIDTH);
    return mid >= 1 - PERFECT_WINDOW_FRACTION ? 'perfect' : 'safe';
  }

  /**
   * 电脑舞者：观察目标格的竹竿节奏，只在“跳得进且跳得出”时起跳。
   * 不会在竹竿正在合拢且来不及跳出时起跳进格。
   */
  private updateCpu(d: InternalDancer): void {
    if (d.airborne || d.finished || this.songTime < d.stunUntil) return;
    if (this.songTime < d.nextThinkAt) return;
    const profile = d.profile!;
    d.nextThinkAt = this.songTime + profile.thinkInterval;

    const target = d.cell + 1;
    if (target >= this.poles.length) {
      d.finished = true;
      return;
    }
    const pole = this.poles[target];
    const isFinal = target === this.poles.length - 1;
    const safeAt = pole.nextSafeJumpTime(this.songTime, FLIGHT_TIME, profile.margin, isFinal);
    if (safeAt === null) return;

    // 加入性格化抖动，且抖动后仍必须满足安全条件
    const jitter = (this.rand() - 0.5) * 2 * profile.jitter;
    const desired = safeAt + jitter;
    if (desired <= this.songTime + profile.thinkInterval + 1e-6) {
      const check = pole.previewLanding(Math.max(this.songTime, desired), FLIGHT_TIME);
      const canEscape =
        isFinal ||
        !Number.isFinite(pole.nextCloseTime(check.landTime)) ||
        pole.nextCloseTime(check.landTime) - check.landTime >= FLIGHT_TIME + profile.margin;
      if (check.safe && canEscape) this.requestJump(d);
    }
  }

  private recordFrame(): void {
    if (this.songTime - this.lastRecordAt < this.recordInterval - 1e-9) return;
    this.lastRecordAt = this.songTime;
    this.frames.push({
      time: this.songTime,
      widths: this.poles.map((p) => p.widthAt(this.songTime)),
      dancers: this.dancers.map((d) => ({
        id: d.id,
        cell: d.cell,
        fromCell: d.fromCell,
        toCell: d.toCell,
        airborne: d.airborne,
        jumpProgress: d.airborne
          ? Math.min(1, (this.songTime - d.jumpStart) / FLIGHT_TIME)
          : 1,
        stunned: this.songTime < d.stunUntil,
      })),
    });
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.callbacks.onFinish?.(this.buildReport());
  }

  buildReport(): ScoreReport {
    const p = this.player;
    const total = this.poles.length;
    const accuracy = total > 0 ? p.crossed / total : 0;
    let rank: string;
    if (p.hits === 0 && accuracy >= 0.999) rank = 'S';
    else if (accuracy >= 0.8 && p.hits <= 1) rank = 'A';
    else if (accuracy >= 0.6) rank = 'B';
    else rank = 'C';
    return {
      songId: this.song.id,
      songName: this.song.name,
      crossed: p.crossed,
      hits: p.hits,
      perfects: this.perfects,
      safes: this.safes,
      maxCombo: this.maxCombo,
      score: this.score,
      rank,
      durationSec: this.tempo.duration,
      avgBpm: (this.song.startBpm + this.song.endBpm) / 2,
    };
  }

  buildReplay(): ReplayData {
    return {
      song: this.song,
      frames: this.frames,
      judges: this.judges,
      report: this.buildReport(),
    };
  }

  /** 取出 t 时刻之后还没广播过的碰击事件（渲染特效用，音频走预调度） */
  private strikeCursor = 0;
  pollStrikes(t: number): StrikeEvent[] {
    const out: StrikeEvent[] = [];
    while (this.strikeCursor < this.strikes.length && this.strikes[this.strikeCursor].time <= t) {
      out.push(this.strikes[this.strikeCursor]);
      this.strikeCursor += 1;
    }
    return out;
  }
}
