import type { RhythmPattern, Song } from './types';

/**
 * 内置节奏型。
 * 一个循环 = 竹竿从合拢(宽度0)张开到最大再合拢(宽度0)。
 * closeBeat 为循环内碰击拍位，这里都取 0（每循环起点碰击）。
 */
export const PATTERNS: RhythmPattern[] = [
  {
    id: 'P1',
    name: '一拍一合',
    description: '每拍都碰击，最快最密，考验连续起跳',
    beatsPerCycle: 1,
    closeBeat: 0,
  },
  {
    id: 'P2',
    name: '两拍一合',
    description: '两拍一个开合循环，轻快紧凑',
    beatsPerCycle: 2,
    closeBeat: 0,
  },
  {
    id: 'P3',
    name: '三拍一合',
    description: '三拍一个循环，开合从容',
    beatsPerCycle: 3,
    closeBeat: 0,
  },
  {
    id: 'P4',
    name: '四拍一合',
    description: '四拍一个循环，宽进宽出，适合入门',
    beatsPerCycle: 4,
    closeBeat: 0,
  },
];

export function getPattern(id: string): RhythmPattern {
  const p = PATTERNS.find((x) => x.id === id);
  if (!p) throw new Error(`未知节奏型: ${id}`);
  return p;
}

/** 内置三首曲子（可在编排页调整） */
export const SONGS: Song[] = [
  {
    id: 'song-zhai-men',
    name: '寨门迎客',
    style: '慢速入门 · 四拍一合为主，相邻竹竿错开半程',
    startBpm: 80,
    endBpm: 92,
    bars: 16,
    beatsPerBar: 4,
    poleCount: 4,
    tracks: [
      { poleIndex: 0, patternId: 'P4', phaseOffsetBeats: 0 },
      { poleIndex: 1, patternId: 'P4', phaseOffsetBeats: 2 },
      { poleIndex: 2, patternId: 'P4', phaseOffsetBeats: 0 },
      { poleIndex: 3, patternId: 'P4', phaseOffsetBeats: 2 },
    ],
  },
  {
    id: 'song-shan-lan',
    name: '山栏欢鼓',
    style: '中速变速 · 三拍与两拍节奏型混用，错位更碎',
    startBpm: 92,
    endBpm: 116,
    bars: 24,
    beatsPerBar: 4,
    poleCount: 5,
    tracks: [
      { poleIndex: 0, patternId: 'P3', phaseOffsetBeats: 0 },
      { poleIndex: 1, patternId: 'P3', phaseOffsetBeats: 1.5 },
      { poleIndex: 2, patternId: 'P2', phaseOffsetBeats: 1 },
      { poleIndex: 3, patternId: 'P3', phaseOffsetBeats: 3 },
      { poleIndex: 4, patternId: 'P2', phaseOffsetBeats: 0 },
    ],
  },
  {
    id: 'song-san-yue-san',
    name: '三月三竞速',
    style: '高速冲刺 · 两拍一合夹一拍一合，越跳越快',
    startBpm: 110,
    endBpm: 144,
    bars: 32,
    beatsPerBar: 4,
    poleCount: 6,
    tracks: [
      { poleIndex: 0, patternId: 'P2', phaseOffsetBeats: 0 },
      { poleIndex: 1, patternId: 'P2', phaseOffsetBeats: 1 },
      { poleIndex: 2, patternId: 'P1', phaseOffsetBeats: 0.5 },
      { poleIndex: 3, patternId: 'P2', phaseOffsetBeats: 1.5 },
      { poleIndex: 4, patternId: 'P2', phaseOffsetBeats: 0 },
      { poleIndex: 5, patternId: 'P1', phaseOffsetBeats: 0.5 },
    ],
  },
];

export function getSong(id: string): Song {
  const s = SONGS.find((x) => x.id === id);
  if (!s) throw new Error(`未知曲子: ${id}`);
  return s;
}

/** 深拷贝一首曲子，供编排页编辑 */
export function cloneSong(song: Song): Song {
  return JSON.parse(JSON.stringify(song)) as Song;
}
