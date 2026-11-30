import { Application } from 'pixi.js';
import { AudioEngine } from '../audio/AudioEngine';
import { cloneSong, getPattern, PATTERNS, SONGS } from '../core/rituals';
import { GameEngine } from '../core/GameEngine';
import type { Song } from '../core/types';
import { GameStage } from '../render/GameStage';

export interface ArrangementHooks {
  onStart: (song: Song, cpuCount: number) => void;
}

/** 节奏型编排页：选曲、改每对竹竿的节奏型/相位、调 BPM 与规模，并实时预览 */
export class ArrangementScreen {
  readonly view = document.createElement('div');
  private song: Song;
  private app: Application | null = null;
  private stage: GameStage | null = null;
  private previewEngine: GameEngine | null = null;
  private raf = 0;
  private previewing = false;
  private cpuCount = 3;

  constructor(private readonly audio: AudioEngine, private readonly hooks: ArrangementHooks) {
    this.song = cloneSong(SONGS[0]);
    this.view.className = 'screen arrange-screen';
    this.render();
  }

  private render(): void {
    this.view.innerHTML = `
      <header class="page-header">
        <h1>竹竿舞 · 节奏型编排</h1>
        <p class="sub">每对竹竿按自己的节奏型一开一合；相邻竹竿用相位偏移错开开合。</p>
      </header>
      <div class="arrange-grid">
        <section class="panel">
          <h2>曲目</h2>
          <div class="song-list" id="song-list"></div>
          <h2>全局参数</h2>
          <label class="field">起始 BPM <input type="number" id="bpm-start" min="60" max="180" step="1" value="${this.song.startBpm}"></label>
          <label class="field">结束 BPM <input type="number" id="bpm-end" min="60" max="200" step="1" value="${this.song.endBpm}"></label>
          <label class="field">小节数 <input type="number" id="bars" min="4" max="48" step="1" value="${this.song.bars}"></label>
          <label class="field">竹竿对数（格子数）<input type="number" id="poles" min="2" max="8" step="1" value="${this.song.poleCount}"></label>
          <label class="field">电脑舞者人数
            <select id="cpu-count">
              <option value="0">0</option><option value="1">1</option>
              <option value="2">2</option><option value="3" selected>3</option>
            </select>
          </label>
          <div class="btn-row">
            <button class="btn" id="btn-preview">预览竹竿</button>
            <button class="btn btn-ghost" id="btn-stop">停止预览</button>
            <button class="btn btn-ghost" id="btn-sound">试听敲一声</button>
          </div>
        </section>
        <section class="panel panel-wide">
          <h2>逐对竹竿编排</h2>
          <div class="track-table" id="track-table"></div>
          <div class="legend">
            <span><i class="dot dot-green"></i>宽度 ≥ 一只脚：可落脚</span>
            <span><i class="dot dot-red"></i>宽度 &lt; 一只脚：夹脚</span>
            <span>相位单位为拍，0.5 = 错开半拍</span>
          </div>
          <div class="preview-box" id="preview-box"></div>
        </section>
      </div>
      <div class="footer-bar">
        <button class="btn btn-primary btn-big" id="btn-start">开始跳舞 →</button>
      </div>
    `;
    this.fillSongList();
    this.fillTrackTable();
    this.bindEvents();
  }

  private fillSongList(): void {
    const host = this.view.querySelector('#song-list')!;
    host.innerHTML = '';
    for (const s of SONGS) {
      const btn = document.createElement('button');
      btn.className = 'song-card' + (s.id === this.song.id ? ' active' : '');
      btn.innerHTML = `<strong>${s.name}</strong><span>${s.style}</span><small>${s.startBpm}→${s.endBpm} BPM · ${s.poleCount} 对竹竿</small>`;
      btn.addEventListener('click', () => {
        this.song = cloneSong(s);
        this.render();
      });
      host.appendChild(btn);
    }
  }

  private fillTrackTable(): void {
    const host = this.view.querySelector('#track-table')!;
    host.innerHTML = '';
    this.song.tracks.forEach((track, i) => {
      const row = document.createElement('div');
      row.className = 'track-row';
      const patternOptions = PATTERNS.map(
        (p) => `<option value="${p.id}" ${p.id === track.patternId ? 'selected' : ''}>${p.name}（${p.beatsPerCycle}拍/开合）</option>`,
      ).join('');
      row.innerHTML = `
        <div class="track-index">第 ${i + 1} 格</div>
        <label>节奏型
          <select data-i="${i}" data-k="pattern">${patternOptions}</select>
        </label>
        <label>相位偏移（拍）
          <input type="number" data-i="${i}" data-k="phase" min="0" max="8" step="0.5" value="${track.phaseOffsetBeats}">
        </label>
        <div class="track-desc">${getPattern(track.patternId).description}</div>
      `;
      host.appendChild(row);
    });
    host.querySelectorAll<HTMLSelectElement | HTMLInputElement>('select[data-k], input[data-k]').forEach((el) => {
      el.addEventListener('change', () => {
        const i = Number((el as HTMLElement).dataset.i);
        const k = (el as HTMLElement).dataset.k!;
        if (k === 'pattern') this.song.tracks[i].patternId = (el as HTMLSelectElement).value;
        if (k === 'phase') this.song.tracks[i].phaseOffsetBeats = Number((el as HTMLInputElement).value);
        this.fillTrackTable();
      });
    });
  }

  private bindEvents(): void {
    this.view.querySelector<HTMLInputElement>('#bpm-start')!.addEventListener('change', (e) => {
      this.song.startBpm = Number((e.target as HTMLInputElement).value);
    });
    this.view.querySelector<HTMLInputElement>('#bpm-end')!.addEventListener('change', (e) => {
      this.song.endBpm = Number((e.target as HTMLInputElement).value);
    });
    this.view.querySelector<HTMLInputElement>('#bars')!.addEventListener('change', (e) => {
      this.song.bars = Number((e.target as HTMLInputElement).value);
    });
    this.view.querySelector<HTMLInputElement>('#poles')!.addEventListener('change', (e) => {
      this.resizeTracks(Number((e.target as HTMLInputElement).value));
    });
    this.view.querySelector<HTMLSelectElement>('#cpu-count')!.addEventListener('change', (e) => {
      this.cpuCount = Number((e.target as HTMLSelectElement).value);
    });
    this.view.querySelector('#btn-preview')!.addEventListener('click', () => void this.startPreview());
    this.view.querySelector('#btn-stop')!.addEventListener('click', () => this.stopPreview());
    this.view.querySelector('#btn-sound')!.addEventListener('click', () => {
      void this.audio.unlock().then(() => this.audio.previewStrike(0.7));
    });
    this.view.querySelector('#btn-start')!.addEventListener('click', () => {
      this.stopPreview();
      this.hooks.onStart(cloneSong(this.song), this.cpuCount);
    });
  }

  private resizeTracks(n: number): void {
    n = Math.max(2, Math.min(8, n));
    this.song.poleCount = n;
    const old = this.song.tracks;
    this.song.tracks = Array.from({ length: n }, (_, i) =>
      old[i] ?? { poleIndex: i, patternId: i % 2 === 0 ? 'P2' : 'P4', phaseOffsetBeats: (i % 2) * 1 },
    );
    this.song.tracks.forEach((t, i) => (t.poleIndex = i));
    this.fillTrackTable();
  }

  private async startPreview(): Promise<void> {
    await this.audio.unlock();
    this.stopPreview();
    const box = this.view.querySelector<HTMLElement>('#preview-box')!;
    box.innerHTML = '';
    this.app = new Application();
    await this.app.init({
      width: Math.max(560, box.clientWidth),
      height: Math.max(300, Math.min(520, 70 * this.song.poleCount + 120)),
      background: 0x3a2d22,
      antialias: true,
    });
    box.appendChild(this.app.canvas);
    this.stage = new GameStage();
    this.stage.resize(this.app.renderer.width, this.app.renderer.height);
    this.stage.drawStatic(this.song.poleCount);
    this.app.stage.addChild(this.stage.root);

    this.previewEngine = new GameEngine(cloneSong(this.song), 0);
    this.previewing = true;
    this.audio.start(this.previewEngine.song, this.previewEngine.tempo, this.previewEngine.strikes);
    let last = performance.now();
    const loop = (ts: number): void => {
      if (!this.previewing || !this.app) return;
      const dt = Math.min(0.05, (ts - last) / 1000);
      last = ts;
      this.previewEngine!.update(dt);
      this.stage!.renderLive(this.previewEngine!, ts / 1000);
      if (this.previewEngine!.isFinished) {
        this.previewEngine = new GameEngine(cloneSong(this.song), 0);
        this.audio.start(this.previewEngine.song, this.previewEngine.tempo, this.previewEngine.strikes);
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private stopPreview(): void {
    this.previewing = false;
    cancelAnimationFrame(this.raf);
    this.audio.stop();
    if (this.app) {
      this.app.destroy({ removeView: true });
      this.app = null;
    }
    this.stage = null;
    this.previewEngine = null;
    const box = this.view.querySelector('#preview-box');
    if (box) box.innerHTML = '<p class="muted">点击「预览竹竿」查看开合与听敲击声</p>';
  }

  destroy(): void {
    this.stopPreview();
    this.view.remove();
  }
}
