import { AudioEngine } from './audio/AudioEngine';
import { ArrangementScreen } from './screens/ArrangementScreen';
import { GameScreen } from './screens/GameScreen';
import { ReplayScreen } from './screens/ReplayScreen';
import type { ReplayData } from './core/GameEngine';
import type { Song } from './core/types';

type Screen = ArrangementScreen | GameScreen | ReplayScreen;

/** 三页路由：编排页 → 跳舞页 → 得分回放页 */
export class App {
  private current: Screen | null = null;
  private readonly host: HTMLElement;
  private readonly audio = new AudioEngine();
  private lastSong: Song | null = null;
  private lastCpuCount = 3;

  constructor(host: HTMLElement) {
    this.host = host;
    this.showArrangement();
  }

  private swap(screen: Screen): void {
    this.current?.destroy();
    this.current = screen;
    this.host.innerHTML = '';
    this.host.appendChild(screen.view);
  }

  showArrangement(): void {
    this.swap(new ArrangementScreen(this.audio, {
      onStart: (song, cpuCount) => {
        this.lastSong = song;
        this.lastCpuCount = cpuCount;
        this.showGame(song, cpuCount);
      },
    }));
  }

  private showGame(song: Song, cpuCount: number): void {
    const screen = new GameScreen(song, cpuCount, this.audio, {
      onExit: () => this.showArrangement(),
      onFinish: (replay: ReplayData) => this.showReplay(replay),
    });
    this.swap(screen);
    const canvasHost = screen.view.querySelector<HTMLElement>('#game-canvas')!;
    // 音频需要用户手势：点击“开始跳舞”本身就是手势链的一部分
    void this.audio.unlock().then(() => screen.mount(canvasHost));
  }

  private showReplay(data: ReplayData): void {
    const screen = new ReplayScreen(data, {
      onRetry: () => {
        if (this.lastSong) this.showGame(this.lastSong, this.lastCpuCount);
        else this.showArrangement();
      },
      onRearrange: () => this.showArrangement(),
    });
    this.swap(screen);
    const box = screen.view.querySelector<HTMLElement>('#replay-box')!;
    void screen.mount(box);
  }
}
