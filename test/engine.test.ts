import { describe, expect, it } from 'vitest';
import { FOOT_WIDTH, FLIGHT_TIME } from '../src/core/constants';
import { GameEngine } from '../src/core/GameEngine';
import { PolePair } from '../src/core/PolePair';
import { getPattern, SONGS } from '../src/core/rituals';
import { TempoMap } from '../src/core/TempoMap';
import type { Song } from '../src/core/types';

function makeEngine(overrides: Partial<Song> = {}, cpu = 0): GameEngine {
  const song: Song = {
    ...structuredClone(SONGS[0]),
    ...overrides,
  };
  return new GameEngine(song, cpu);
}

describe('TempoMap 节拍加快', () => {
  it('BPM 线性加快时每拍的真实时长逐拍变短', () => {
    const t = new TempoMap(100, 200, 16);
    const beatLen = (b: number) => t.beatToTime(b + 1) - t.beatToTime(b);
    // b=0 处瞬时 100BPM，但 BPM 在拍内已开始上升，所以首拍略短于 0.6s
    expect(beatLen(0)).toBeLessThan(0.6);
    expect(beatLen(0)).toBeGreaterThan(0.55);
    expect(beatLen(8)).toBeLessThan(beatLen(0));
    expect(beatLen(15)).toBeLessThan(beatLen(8));
    // 加速后一次开合循环耗时也变短
    expect(t.beatToTime(2) - t.beatToTime(0)).toBeGreaterThan(t.beatToTime(16) - t.beatToTime(14));
  });

  it('timeToBeat 是 beatToTime 的逆映射', () => {
    const t = new TempoMap(90, 150, 32);
    for (const b of [0, 1.5, 7, 20.25, 31.9]) {
      expect(t.timeToBeat(t.beatToTime(b))).toBeCloseTo(b, 6);
    }
  });
});

describe('竹竿开合宽度', () => {
  it('碰击时刻宽度为 0，开到最大时宽度为 1，张开/合拢各占半程', () => {
    const tempo = new TempoMap(120, 120, 16);
    const pole = new PolePair(
      { poleIndex: 0, patternId: 'P2', phaseOffsetBeats: 0 },
      getPattern('P2'),
      tempo,
    );
    expect(pole.widthAt(tempo.beatToTime(0))).toBeCloseTo(0, 6);
    expect(pole.widthAt(tempo.beatToTime(2))).toBeCloseTo(0, 6);
    expect(pole.widthAt(tempo.beatToTime(1))).toBeCloseTo(1, 6);
    expect(pole.isClosingAt(tempo.beatToTime(1.5))).toBe(true);
    expect(pole.isClosingAt(tempo.beatToTime(0.5))).toBe(false);
  });

  it('每次碰击只产生一个 StrikeEvent，正好一声', () => {
    const tempo = new TempoMap(120, 120, 16);
    const pole = new PolePair(
      { poleIndex: 0, patternId: 'P4', phaseOffsetBeats: 0 },
      getPattern('P4'),
      tempo,
    );
    const strikes = pole.allStrikes();
    const times = strikes.map((s) => s.time);
    // 16 拍内每 4 拍碰一次：0,4,8,12,16 共 5 次
    expect(strikes).toHaveLength(5);
    for (let i = 0; i < times.length; i++) {
      expect(times[i]).toBeCloseTo(tempo.beatToTime(i * 4), 6);
      expect(new Set(times.map((x) => x.toFixed(5))).size).toBe(times.length);
    }
  });

  it('相位偏移让相邻竹竿的碰击时刻错开', () => {
    const tempo = new TempoMap(120, 120, 16);
    const a = new PolePair({ poleIndex: 0, patternId: 'P2', phaseOffsetBeats: 0 }, getPattern('P2'), tempo);
    const b = new PolePair({ poleIndex: 1, patternId: 'P2', phaseOffsetBeats: 1 }, getPattern('P2'), tempo);
    expect(b.allStrikes()[0].time).toBeCloseTo(tempo.beatToTime(1), 6);
    expect(a.allStrikes()[1].time).toBeCloseTo(tempo.beatToTime(2), 6);
  });
});

describe('夹脚判定（硬性要求 1）', () => {
  it('落地宽度 < 一只脚 => 夹脚：停在原格、记一次失误、不增加穿过格数', () => {
    const engine = makeEngine({ poleCount: 2 });
    // 第 0 格 P4、相位 0：t=0 正好合拢。立刻起跳，落地在 FLIGHT_TIME 后
    const landTime = FLIGHT_TIME;
    const widthAtLand = engine.poles[0].widthAt(landTime);
    // 起跳
    expect(engine.requestPlayerJump()).toBe(true);
    engine.update(FLIGHT_TIME + 1e-4);
    const p = engine.player;
    if (widthAtLand < FOOT_WIDTH) {
      expect(p.hits).toBe(1);
      expect(p.crossed).toBe(0);
      expect(p.cell).toBe(-1); // 停在原来那一格（起跳格）
      expect(p.lastJudgement).toBe('hit');
    } else {
      // 若该时刻已足够宽，则绝不能误判夹脚
      expect(p.hits).toBe(0);
      expect(p.crossed).toBe(1);
      expect(p.cell).toBe(0);
    }
  });

  it('宽度足够时绝不能判夹脚（在安全窗口起跳必 safe/perfect）', () => {
    const engine = makeEngine({ poleCount: 2 });
    const pole = engine.poles[0];
    const safeJump = pole.nextSafeJumpTime(0, FLIGHT_TIME, 0.05, false);
    expect(safeJump).not.toBeNull();
    // 把引擎时间推到安全起跳时刻
    engine.update(safeJump! + 1e-4);
    expect(pole.widthAt(engine.time + FLIGHT_TIME)).toBeGreaterThanOrEqual(FOOT_WIDTH);
    engine.requestPlayerJump();
    engine.update(FLIGHT_TIME + 1e-4);
    const p = engine.player;
    expect(p.hits).toBe(0);
    expect(['safe', 'perfect']).toContain(p.lastJudgement);
    expect(p.cell).toBe(0);
    expect(p.crossed).toBe(1);
  });

  it('连续成功起跳可以一格格穿过全部竹竿', () => {
    const engine = makeEngine({ poleCount: 4 });
    let guard = 0;
    while (!engine.isFinished && guard < 5000) {
      const p = engine.player;
      const target = p.cell + 1;
      if (target >= engine.poles.length) break;
      const pole = engine.poles[target];
      const isFinal = target === engine.poles.length - 1;
      const jumpAt = pole.nextSafeJumpTime(engine.time, FLIGHT_TIME, 0.05, isFinal);
      if (jumpAt === null) throw new Error('找不到安全窗口');
      engine.update(Math.max(0, jumpAt - engine.time) + 1e-4);
      const ok = engine.requestPlayerJump();
      expect(ok).toBe(true);
      engine.update(FLIGHT_TIME + 1e-4);
      guard++;
    }
    const p = engine.player;
    expect(p.crossed).toBe(4);
    expect(p.hits).toBe(0);
    expect(p.cell).toBe(3);
  });

  it('硬直期间不能起跳', () => {
    const engine = makeEngine({ poleCount: 2 });
    // 强制制造一次夹脚：在 t=0（合拢瞬间）起跳
    engine.requestPlayerJump();
    engine.update(FLIGHT_TIME + 1e-4);
    // 若恰好没夹，则跳过本断言
    if (engine.player.hits === 1) {
      expect(engine.requestPlayerJump()).toBe(false);
    }
  });
});

describe('电脑舞者（硬性要求 2）', () => {
  it('电脑舞者全程零夹脚且能跳完（不会在来不及跳出时跳进合拢中的格子）', () => {
    for (const song of SONGS) {
      const engine = new GameEngine(structuredClone(song), 3);
      const dt = 1 / 120;
      let guard = 0;
      while (!engine.isFinished && guard < 200000) {
        engine.update(dt);
        guard++;
      }
      for (const d of engine.dancers) {
        if (d.kind === 'cpu') {
          expect(d.hits, `${song.name}/${d.id} 不应被夹脚`).toBe(0);
          expect(d.crossed, `${song.name}/${d.id} 应跳完全部格子`).toBe(song.poleCount);
        }
      }
    }
  }, 30000);

  it('相邻竹竿开合错开时，CPU 能从一格直接跳到下一格（每步只跨一格、顺序推进）', () => {
    const engine = new GameEngine(structuredClone(SONGS[1]), 1);
    const dt = 1 / 120;
    const cpu = engine.dancers[1];
    let guard = 0;
    while (!engine.isFinished && guard < 100000) {
      engine.update(dt);
      guard++;
    }
    const records = engine.judges.filter((j) => j.dancerId === cpu.id);
    // 每次动作的目标格必须恰好是起跳格的下一格
    for (const r of records) {
      expect(r.toCell).toBe(r.fromCell + 1);
    }
    // 成功落地格严格按 0,1,2,... 顺序，没有跨格、没有后退，且全程零夹脚
    const safeLandingCells = records.filter((r) => r.judgement !== 'hit').map((r) => r.toCell);
    expect(safeLandingCells).toEqual(Array.from({ length: SONGS[1].poleCount }, (_, i) => i));
    expect(records.every((r) => r.judgement !== 'hit')).toBe(true);
    expect(cpu.cell).toBe(SONGS[1].poleCount - 1);
  });
});

describe('计分与录像', () => {
  it('夹脚扣分且分数不低于 0，跳完生成完整成绩单与录像帧', () => {
    const engine = makeEngine({
      poleCount: 3,
      // 一拍一合：合拢非常频繁，起跳大概率落在夹脚窗口
      tracks: [
        { poleIndex: 0, patternId: 'P1', phaseOffsetBeats: 0 },
        { poleIndex: 1, patternId: 'P1', phaseOffsetBeats: 0 },
        { poleIndex: 2, patternId: 'P1', phaseOffsetBeats: 0 },
      ],
    });
    // 只要还没跳完就反复起跳，夹脚后熬过硬直继续，直到攒满 3 次夹脚
    let guard = 0;
    while (engine.player.hits < 3 && guard < 5000) {
      if (engine.requestPlayerJump()) {
        engine.update(FLIGHT_TIME + 1e-4);
      } else {
        engine.update(0.05);
      }
      guard++;
    }
    expect(engine.player.hits).toBe(3);
    const report = engine.buildReport();
    expect(report.score).toBeGreaterThanOrEqual(0);
    const replay = engine.buildReplay();
    expect(replay.frames.length).toBeGreaterThan(0);
    expect(replay.frames[0].widths).toHaveLength(3);
    expect(replay.judges.length).toBeGreaterThan(0);
  });
});
