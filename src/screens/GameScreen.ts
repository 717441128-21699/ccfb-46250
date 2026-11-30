import { Application, Container, Text } from 'pixi.js';
import { AudioEngine } from '../audio/AudioEngine';
import { GameEngine, type ReplayData } from '../core/GameEngine';
import type { Song } from '../core/types';
import { GameStage } from '../render/GameStage';

export interface GameScreenHooks {
  onExit: () => void;
  onFinish: (replay: ReplayData) => void;
}

interface Toast {
  text: Text;
  bornAt: number;
  color: number;
}

/** 跳舞页：驱动 GameEngine + AudioEngine + GameStage */
export class GameScreen {
  readonly view = document.createElement('div');
  private app: Application;
  private stage = new GameStage();
  private engine: GameEngine;
  private readonly audio: AudioEngine;
  private readonly hooks: GameScreenHooks;
  private raf = 0;
  private lastTs = 0;
  private running = false;
  private toasts: Toast[] = [];
  private toastLayer = new Container();
  private hud: {
    bpm: HTMLElement;
    crossed: HTMLElement;
    hits: HTMLElement;
    score: HTMLElement;
    combo: HTMLElement;
    progress: HTMLElement;
  };
  private muted = false;
  private destroyed = false;
  private replaySaved = false;
  private lastPlayerJudgeAt = -1;

  constructor(song: Song, cpuCount: number, audio: AudioEngine, hooks: GameScreenHooks) {
    this.audio = audio;
    this.hooks = hooks;
    this.engine = new GameEngine(song, cpuCount, {
      onJudge: (r) => this.onJudge(r.judgement, r.dancerId === 'player', r.time),
      onFinish: () => this.finish(),
    });
    this.view.className = 'screen game-screen';
    this.view.innerHTML = `
      <div class="hud">
        <div class="hud-item"><span class="hud-label">曲目</span><span class="hud-value" id="hud-song">${song.name}</span></div>
        <div class="hud-item"><span class="hud-label">BPM</span><span class="hud-value" id="hud-bpm">${song.startBpm}</span></div>
        <div class="hud-item"><span class="hud-label">穿过</span><span class="hud-value" id="hud-crossed">0/${song.poleCount}</span></div>
        <div class="hud-item"><span class="hud-label">夹脚</span><span class="hud-value" id="hud-hits">0</span></div>
        <div class="hud-item"><span class="hud-label">得分</span><span class="hud-value" id="hud-score">0</span></div>
        <div class="hud-item"><span class="hud-label">连击</span><span class="hud-value" id="hud-combo">0</span></div>
      </div>
      <div class="progress-track"><div class="progress-fill" id="hud-progress"></div></div>
      <div class="game-canvas" id="game-canvas"></div>
      <div class="game-controls">
        <button class="btn" id="btn-jump">跳！（空格 / ↑）</button>
        <button class="btn btn-ghost" id="btn-mute">静音</button>
        <button class="btn btn-ghost" id="btn-quit">退出</button>
      </div>
      <div class="hint">空格 / ↑ / 点击「跳」向前一格；落地时格宽小于一只脚会被夹脚</div>
      <div class="countdown" id="countdown" hidden></div>
    `;
    this.hud = {
      bpm: this.view.querySelector('#hud-bpm')!,
      crossed: this.view.querySelector('#hud-crossed')!,
      hits: this.view.querySelector('#hud-hits')!,
      score: this.view.querySelector('#hud-score')!,
      combo: this.view.querySelector('#hud-combo')!,
      progress: this.view.querySelector('#hud-progress')!,
    };
    this.app = new Application();
  }

  async mount(canvasHost: HTMLElement): Promise<void> {
    const rect = canvasHost.getBoundingClientRect();
    await this.app.init({
      width: Math.max(640, rect.width),
      height: Math.max(420, rect.height),
      background: this.stage.background,
      antialias: true,
      resizeTo: canvasHost,
    });
    canvasHost.appendChild(this.app.canvas);
    this.app.stage.addChild(this.stage.root);
    this.app.stage.addChild(this.toastLayer);
    this.stage.drawStatic(this.engine.poles.length);
    this.stage.ensureDancer('player', 0xff5a5f, '你');
    this.stage.resize(this.app.renderer.width, this.app.renderer.height);
    this.stage.drawStatic(this.engine.poles.length);

    this.bindInput();
    await this.startCountdown();
  }

  private bindInput(): void {
    this.view.querySelector('#btn-jump')!.addEventListener('click', () => this.jump());
    this.view.querySelector('#btn-mute')!.addEventListener('click', (e) => {
      this.muted = !this.muted;
      this.audio.setMuted(this.muted);
      (e.target as HTMLElement).textContent = this.muted ? '取消静音' : '静音';
    });
    this.view.querySelector('#btn-quit')!.addEventListener('click', () => this.hooks.onExit());
    window.addEventListener('keydown', this.onKey);
    this.app.canvas.addEventListener('pointerdown', () => this.jump());
    window.addEventListener('resize', this.onResize);
  }

  private onResize = (): void => {
    if (this.destroyed) return;
    this.stage.resize(this.app.renderer.width, this.app.renderer.height);
    this.stage.drawStatic(this.engine.poles.length);
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      e.preventDefault();
      this.jump();
    }
  };

  private jump(): void {
    if (!this.running || this.destroyed) return;
    this.engine.requestPlayerJump();
  }

  private async startCountdown(): Promise<void> {
    const el = this.view.querySelector<HTMLElement>('#countdown')!;
    el.hidden = false;
    for (const n of ['3', '2', '1', '跳！']) {
      el.textContent = n;
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
      await this.wait(650);
      if (this.destroyed) return;
    }
    el.hidden = true;
    this.begin();
  }

  private wait(ms: number): Promise<void> {
    return new Promise((res) => setTimeout(res, ms));
  }

  private begin(): void {
    if (this.destroyed) return;
    this.running = true;
    this.lastTs = performance.now();
    this.audio.start(this.engine.song, this.engine.tempo, this.engine.strikes);
    this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (ts: number): void => {
    if (this.destroyed) return;
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    if (this.running) {
      this.engine.update(dt);
      // 碰击闪光：以引擎内预计算事件为准，与音频同一个时间轴
      for (const ev of this.engine.pollStrikes(this.engine.time)) {
        this.stage.spawnStrikeFlash(ev.poleIndex, performance.now() / 1000);
      }
      this.stage.renderLive(this.engine, performance.now() / 1000);
      this.updateHud();
      this.updateToasts();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private updateHud(): void {
    const p = this.engine.player;
    this.hud.bpm.textContent = Math.round(this.engine.currentBpm).toString();
    this.hud.crossed.textContent = `${p.crossed}/${this.engine.poles.length}`;
    this.hud.hits.textContent = p.hits.toString();
    this.hud.score.textContent = this.engine.buildReport().score.toString();
    this.hud.combo.textContent = this.engine.currentCombo.toString();
    const ratio = Math.min(1, this.engine.time / this.engine.duration);
    this.hud.progress.style.width = `${ratio * 100}%`;
  }

  private onJudge(judgement: 'perfect' | 'safe' | 'hit', isPlayer: boolean, time: number): void {
    if (!isPlayer || time === this.lastPlayerJudgeAt) return;
    this.lastPlayerJudgeAt = time;
    const map = {
      perfect: { text: '完美！', color: 0x8ff0a4 },
      safe: { text: '安全', color: 0x9ad0ff },
      hit: { text: '夹脚！', color: 0xff7670 },
    } as const;
    const info = map[judgement];
    const text = new Text({
      text: info.text,
      style: { fill: info.color, fontSize: 30, fontWeight: '700', fontFamily: 'system-ui, sans-serif' },
    });
    text.anchor.set(0.5);
    text.position.set(this.app.renderer.width / 2, this.app.renderer.height / 2 - 40);
    this.toastLayer.addChild(text);
    this.toasts.push({ text, bornAt: performance.now() / 1000, color: info.color });
  }

  private updateToasts(): void {
    const now = performance.now() / 1000;
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const t = this.toasts[i];
      const age = now - t.bornAt;
      if (age > 0.8) {
        this.toastLayer.removeChild(t.text);
        t.text.destroy();
        this.toasts.splice(i, 1);
      } else {
        t.text.alpha = 1 - age / 0.8;
        t.text.position.y -= 0.6;
      }
    }
  }

  private finish(): void {
    if (!this.running) return;
    this.running = false;
    this.audio.stop();
    if (!this.replaySaved) {
      this.replaySaved = true;
      this.hooks.onFinish(this.engine.buildReplay());
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
    this.audio.stop();
    this.app.destroy({ removeView: true });
    this.view.remove();
  }

  get rootElement(): HTMLElement {
    return this.view;
  }
}
