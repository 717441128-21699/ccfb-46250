/** 节奏型：一对竹竿在一个小节内的开合一共有几拍、在哪一拍合拢碰击 */
export interface RhythmPattern {
  /** 节奏型编号，例如 'P2' 表示两拍一开合 */
  id: string;
  /** 展示名 */
  name: string;
  /** 说明 */
  description: string;
  /** 一个完整开合循环占用的拍数（整数） */
  beatsPerCycle: number;
  /**
   * 循环内“合拢碰击”发生的拍位置（0 = 循环起点）。
   * 竹竿在该拍瞬间完全合拢（宽度 0）并发出敲击声。
   */
  closeBeat: number;
}

/** 曲目里某一对竹竿的编排 */
export interface PoleTrack {
  /** 竹竿对序号，从 0 开始 */
  poleIndex: number;
  /** 使用的节奏型 */
  patternId: string;
  /** 相对曲首的相位偏移（拍），用于让相邻竹竿开合错开 */
  phaseOffsetBeats: number;
}

/** 一首曲子的完整编排 */
export interface Song {
  id: string;
  name: string;
  /** 风格说明 */
  style: string;
  /** 起始 BPM（每分钟拍数） */
  startBpm: number;
  /** 结束 BPM（节拍随曲子加快，线性变化） */
  endBpm: number;
  /** 总小节数 */
  bars: number;
  /** 每小节拍数 */
  beatsPerBar: number;
  /** 竹竿对数（= 格子数） */
  poleCount: number;
  /** 每对竹竿的编排 */
  tracks: PoleTrack[];
}

/** 某一刻某一格的状态快照 */
export interface CellSnapshot {
  poleIndex: number;
  /** 当前可落脚宽度，0..1（1 = 开到最大） */
  width: number;
  /** 距下一次完全合拢的秒数（>0） */
  secondsToClose: number;
  /** 距上一次完全合拢的秒数（>0） */
  secondsSinceClose: number;
  /** 当前是否处于合拢段（宽度正在减小） */
  closing: boolean;
}

/** 舞者身份 */
export type DancerKind = 'player' | 'cpu';

/** 舞者的实时状态 */
export interface DancerState {
  id: string;
  kind: DancerKind;
  /** 当前所在格编号；起跳过程中保持为起跳格，落地时更新 */
  cell: number;
  /** 起跳格（空中有效，否则等于 cell） */
  fromCell: number;
  /** 目标格（空中有效，否则等于 cell） */
  toCell: number;
  /** 是否在空中 */
  airborne: boolean;
  /** 本次起跳的时刻（秒，乐曲时间） */
  jumpStart: number;
  /** 本次落地的时刻 */
  jumpLand: number;
  /** 夹脚后的硬直到期时刻 */
  stunUntil: number;
  /** 累计夹脚次数 */
  hits: number;
  /** 累计成功穿过的格数 */
  crossed: number;
  /** 上一次落地判定 */
  lastJudgement: LandingJudgement | null;
}

/** 落地判定结果 */
export type LandingJudgement = 'perfect' | 'safe' | 'hit';

/** 敲击事件（送给音频引擎与渲染特效） */
export interface StrikeEvent {
  /** 乐曲时间（秒） */
  time: number;
  poleIndex: number;
  /** 0..1，速度越快声音越脆 */
  intensity: number;
}

/** 一次落地的判定记录，用于回放 */
export interface JudgeRecord {
  time: number;
  dancerId: string;
  fromCell: number;
  toCell: number;
  widthAtLand: number;
  judgement: LandingJudgement;
}

/** 一曲结束后的成绩单 */
export interface ScoreReport {
  songId: string;
  songName: string;
  crossed: number;
  hits: number;
  perfects: number;
  safes: number;
  maxCombo: number;
  score: number;
  /** 评级 S/A/B/C */
  rank: string;
  durationSec: number;
  avgBpm: number;
}
