import { Application } from 'pixi.js';
import type { ReplayData, ReplayFrame } from '../core/GameEngine';
import { CPU_PROFILES } from '../core/GameEngine';
import { GameStage } from '../render/GameStage';

export interface ReplayHooks {
  onRetry: () => void;
  onRearrange: () => void;
}

/** 得分回放页：成绩单、录像回放（拖动/变速）、判定流水 */
export class ReplayScreen {
  readonly view = document.createElement('div');
  private app: Application | null = null;
  private stage: GameStage | null = null;
  private raf = 0;
  private frameIndex = 0;
  private playing = true;
  private speed = 1;
  private lastTs = 0;
  private readonly frameInterval = 1 / 60;

  constructor(private readonly data: ReplayData, private readonly hooks: ReplayHooks) {
    this.view.className = 'screen replay-screen';
    this.render();
  }

  private render(): void {
    const r = this.data.report;
    const judgeRows = this.data.judges
      .filter((j) => j.dancerId === 'player')
      .map((j) => {
        const cls = j.judgement === 'hit' ? 'j-hit' : j.judgement === 'perfect' ? 'j-perfect' : 'j-safe';
        const label = j.judgement === 'hit' ? '夹脚' : j.judgement === 'perfect' ? '完美' : '安全';
        return `<tr class="${cls}"><td>${j.time.toFixed(2)}s</td><td>${j.fromCell + 1}→${j.toCell + 1}</td><td>宽度 ${(j.widthAtLand * 100).toFixed(0)}%</td><td>${label}</td></tr>`;
      })
      .join('');

    this.view.innerHTML = `
      <header class="page-header">
        <h1>得分回放 · ${r.songName}</h1>
      </header>
      <div class="replay-grid">
        <section class="panel">
          <div class="rank-badge rank-${r.rank.toLowerCase()}">${r.rank}</div>
          <div class="score-big">${r.score}</div>
          <div class="score-stats">
            <div><span>穿过格数</span><strong>${r.crossed} / ${this.data.song.poleCount}</strong></div>
            <div><span>夹脚次数</span><strong class="${r.hits > 0 ? 'text-danger' : ''}">${r.hits}</strong></div>
            <div><span>完美 / 安全</span><strong>${r.perfects} / ${r.safes}</strong></div>
            <div><span>最高连击</span><strong>${r.maxCombo}</strong></div>
            <div><span>平均 BPM</span><strong>${r.avgBpm.toFixed(0)}</strong></div>
            <div><span>时长</span><strong>${r.durationSec.toFixed(1)}s</strong></div>
          </div>
          <div class="btn-row">
            <button class="btn btn-primary" id="btn-retry">再跳一次</button>
            <button class="btn btn-ghost" id="btn-arrange">回编排页</button>
          </div>
          <h2>判定流水</h2>
          <div class="judge-table-wrap">
            <table class="judge-table">
              <thead><tr><th>时刻</th><th>动作</th><th>落地宽度</th><th>判定</th></tr></thead>
              <tbody>${judgeRows || '<tr><td colspan="4" class="muted">本曲没有起跳记录</td></tr>'}</tbody>
            </table>
          </div>
        </section>
        <section class="panel panel-wide">
          <div class="replay-box" id="replay-box"></div>
          <div class="replay-controls">
            <button class="btn btn-ghost" id="btn-play">暂停</button>
            <input type="range" id="seek" min="0" max="${Math.max(0, this.data.frames.length - 1)}" value="0" step="1">
            <select id="speed">
              <option value="0.5">0.5×</option>
              <option value="1" selected>1×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
          </div>
          <div class="replay-meta" id="replay-meta"></div>
        </section>
      </div>
    `;
    this.bindEvents();
  }

  private bindEvents(): void {
    this.view.querySelector('#btn-retry')!.addEventListener('click', () => this.hooks.onRetry());
    this.view.querySelector('#btn-arrange')!.addEventListener('click', () => this.hooks.onRearrange());
    this.view.querySelector('#btn-play')!.addEventListener('click', (e) => {
      this.playing = !this.playing;
      (e.target as HTMLElement).textContent = this.playing ? '暂停' : '播放';
    });
    this.view.querySelector<HTMLInputElement>('#seek')!.addEventListener('input', (e) => {
      this.frameIndex = Number((e.target as HTMLInputElement).value);
      this.drawFrame(this.data.frames[this.frameIndex]);
    });
    this.view.querySelector<HTMLSelectElement>('#speed')!.addEventListener('change', (e) => {
      this.speed = Number((e.target as HTMLSelectElement).value);
    });
  }

  async mount(box: HTMLElement): Promise<void> {
    this.app = new Application();
    await this.app.init({
      width: Math.max(560, box.clientWidth),
      height: Math.max(360, Math.min(560, 72 * this.data.song.poleCount + 120)),
      background: 0x3a2d22,
      antialias: true,
    });
    box.appendChild(this.app.canvas);
    this.stage = new GameStage();
    this.stage.resize(this.app.renderer.width, this.app.renderer.height);
    this.stage.drawStatic(this.data.song.poleCount);
    this.stage.ensureDancer('player', 0xff5a5f, '你');
    for (const c of CPU_PROFILES) this.stage.ensureDancer(c.id, c.color, c.name);
    this.app.stage.addChild(this.stage.root);
    this.lastTs = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (ts: number): void => {
    const dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    if (this.playing && this.data.frames.length > 1) {
      const step = (dt * this.speed) / this.frameInterval;
      this.frameIndex = Math.min(this.data.frames.length - 1, this.frameIndex + step);
      if (this.frameIndex >= this.data.frames.length - 1) this.playing = false;
    }
    const frame = this.data.frames[Math.floor(this.frameIndex)];
    if (frame) this.drawFrame(frame);
    this.raf = requestAnimationFrame(this.loop);
  };

  private drawFrame(frame: ReplayFrame): void {
    if (!this.stage || !this.app) return;
    this.stage.renderReplay(frame, performance.now() / 1000);
    const seek = this.view.querySelector<HTMLInputElement>('#seek');
    if (seek && document.activeElement !== seek) seek.value = String(Math.floor(this.frameIndex));
    const meta = this.view.querySelector<HTMLElement>('#replay-meta');
    if (meta) {
      meta.textContent = `乐曲时间 ${frame.time.toFixed(2)}s / ${this.data.report.durationSec.toFixed(1)}s`;
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.app?.destroy({ removeView: true });
    this.view.remove();
  }
}
