import { Container, Graphics, Text } from 'pixi.js';
import { FOOT_WIDTH, FLIGHT_TIME } from '../core/constants';
import type { GameEngine, ReplayFrame } from '../core/GameEngine';
import { CPU_PROFILES } from '../core/GameEngine';
import type { PolePair } from '../core/PolePair';

interface DancerView {
  root: Container;
  body: Graphics;
  shadow: Graphics;
  label: Text;
}

interface Flash {
  g: Graphics;
  bornAt: number;
}

const COLOR_GROUND = 0x3a2d22;
const COLOR_SILL = 0x6b4a2b;
const COLOR_POLE_A = 0x7ec850;
const COLOR_POLE_B = 0x5da238;
const COLOR_PLAYER = 0xff5a5f;
const COLOR_SAFE = 0x8ff0a4;
const COLOR_DANGER = 0xff7670;

/**
 * 竹竿舞舞台（俯视侧视混合的示意视角）。
 * 两根垫木横向架在画面上、下沿；若干对长竹竿纵向垂直架在垫木之间，
 * 一对对竹竿沿垫木方向从左到右排开，每对一开一合，
 * 中间的格子供舞者落脚；舞者从左向右一格格穿过。
 */
export class GameStage {
  readonly root = new Container();
  private readonly sillLayer = new Container();
  private readonly poleLayer = new Container();
  private readonly effectLayer = new Container();
  private readonly dancerLayer = new Container();
  private readonly previewLayer = new Container();

  private readonly poleGraphics: Graphics[] = [];
  private readonly flashes: Flash[] = [];
  private readonly dancerViews = new Map<string, DancerView>();
  private readonly previewFoot = new Graphics();

  private layout = {
    width: 960,
    height: 560,
    poleCount: 4,
    startX: 80,
    pitch: 160,
    midY: 300,
    poleLen: 260,
    gapMax: 70,
    bandW: 130,
  };

  constructor() {
    this.root.addChild(this.sillLayer, this.poleLayer, this.previewLayer, this.effectLayer, this.dancerLayer);
    this.previewLayer.addChild(this.previewFoot);
  }

  resize(width: number, height: number, poleCount = this.layout.poleCount): void {
    const marginX = 76;
    const pitch = Math.min(168, Math.max(96, (width - marginX * 2) / Math.max(1, poleCount)));
    const totalWidth = pitch * poleCount;
    const startX = (width - totalWidth) / 2;
    const poleLen = Math.min(300, height * 0.52);
    this.layout = {
      width,
      height,
      poleCount,
      startX,
      pitch,
      midY: height * 0.52,
      poleLen,
      gapMax: pitch * 0.52,
      bandW: pitch * 0.86,
    };
  }

  /** 第 index 格（第 index 对竹竿）的中心 x */
  private cellCenterX(index: number): number {
    return this.layout.startX + this.layout.pitch * (index + 0.5);
  }

  drawStatic(poleCount: number): void {
    this.resize(this.layout.width, this.layout.height, poleCount);
    this.sillLayer.removeChildren().forEach((c) => c.destroy());
    this.poleGraphics.length = 0;

    const { startX, pitch, midY, poleLen } = this.layout;
    const left = startX - pitch * 0.55;
    const right = startX + pitch * poleCount - pitch * 0.45;
    const sill = new Graphics();
    const sillThick = 14;
    const sillY1 = midY - poleLen / 2 - 16;
    const sillY2 = midY + poleLen / 2 + 16;
    sill.roundRect(left, sillY1, right - left, sillThick, 6).fill({ color: COLOR_SILL });
    sill.roundRect(left, sillY2, right - left, sillThick, 6).fill({ color: COLOR_SILL });
    // 木纹
    sill.rect(left + 10, sillY1 + 3, right - left - 20, 2).fill({ color: 0x8a6238, alpha: 0.55 });
    sill.rect(left + 10, sillY2 + 3, right - left - 20, 2).fill({ color: 0x8a6238, alpha: 0.55 });
    this.sillLayer.addChild(sill);

    for (let i = 0; i < poleCount; i++) {
      const g = new Graphics();
      this.poleLayer.addChild(g);
      this.poleGraphics.push(g);
    }
  }

  ensureDancer(id: string, color: number, name: string): void {
    if (this.dancerViews.has(id)) return;
    const root = new Container();
    const body = new Graphics();
    const shadow = new Graphics();
    const label = new Text({
      text: name,
      style: { fill: 0xffffff, fontSize: 12, fontFamily: 'system-ui, sans-serif' },
    });
    label.anchor.set(0.5, 1);
    root.addChild(shadow, body, label);
    this.dancerLayer.addChild(root);
    this.dancerViews.set(id, { root, body, shadow, label });
    void color;
  }

  /** 实时模式渲染 */
  renderLive(engine: GameEngine, now: number): void {
    this.drawPoles(engine.poles, engine.time);
    this.drawJumpPreview(engine);
    this.drawDancersLive(engine);
    this.updateFlashes(now);
  }

  /** 回放模式渲染（从录像帧还原） */
  renderReplay(frame: ReplayFrame, now: number): void {
    for (let i = 0; i < this.poleGraphics.length; i++) {
      this.drawPolePair(this.poleGraphics[i], i, frame.widths[i]);
    }
    this.previewFoot.clear();
    for (const f of frame.dancers) {
      const view = this.dancerViews.get(f.id);
      if (!view) continue;
      const targetCell = f.airborne ? f.toCell : f.cell;
      const baseX = targetCell < 0 ? this.layout.startX - this.layout.pitch * 0.7 : this.cellCenterX(targetCell);
      const lift = f.airborne ? Math.sin(Math.PI * f.jumpProgress) * 36 : 0;
      view.root.position.set(baseX, this.layout.midY + this.laneOffset(f.id) - lift);
      view.root.alpha = f.stunned ? 0.55 : 1;
      view.shadow.alpha = f.airborne ? 0.25 : 0.4;
      view.shadow.scale.set(1, f.airborne ? 0.6 : 1);
    }
    this.updateFlashes(now);
  }

  /** 舞者纵向分道：玩家走中线，电脑舞者在上下两侧，避免互相遮挡 */
  private laneOffset(id: string): number {
    if (id === 'player') return 0;
    const idx = CPU_PROFILES.findIndex((p) => p.id === id);
    const sign = idx % 2 === 0 ? 1 : -1;
    return sign * (78 + Math.floor(idx / 2) * 30);
  }

  private drawPoles(poles: PolePair[], time: number): void {
    for (let i = 0; i < poles.length; i++) {
      const g = this.poleGraphics[i];
      if (!g) continue;
      this.drawPolePair(g, i, poles[i].widthAt(time));
    }
  }

  /** 画一对竹竿：两竿关于格心左右对称，间距 = gapMax * 宽度比例 */
  private drawPolePair(g: Graphics, index: number, widthRatio: number): void {
    g.clear();
    const { midY, poleLen, gapMax, bandW } = this.layout;
    const cx = this.cellCenterX(index);
    const gap = gapMax * Math.max(0, Math.min(1, widthRatio));
    const poleR = 9;
    const x1 = cx - gap / 2;
    const x2 = cx + gap / 2;
    const top = midY - poleLen / 2;

    // 格底安全区提示：宽度够放一只脚时显绿，否则显红
    const safe = widthRatio >= FOOT_WIDTH;
    g.roundRect(cx - bandW / 2, top - 6, bandW, poleLen + 12, 10)
      .fill({ color: safe ? 0x2e4d33 : 0x4d2e2e, alpha: 0.35 });

    for (const [x, color] of [[x1, COLOR_POLE_A], [x2, COLOR_POLE_B]] as const) {
      g.roundRect(x - poleR, top, poleR * 2, poleLen, poleR)
        .fill({ color })
        .stroke({ color: 0x2f5a1f, width: 2, alpha: 0.8 });
      // 竹节
      for (let s = 1; s <= 4; s++) {
        const y = top + (poleLen / 5) * s;
        g.moveTo(x - poleR + 1, y);
        g.lineTo(x + poleR - 1, y);
      }
      // 竿头环
      g.circle(x, top, poleR + 1).stroke({ color: 0xd9f2c2, width: 2, alpha: 0.7 });
      g.circle(x, top + poleLen, poleR + 1).stroke({ color: 0xd9f2c2, width: 2, alpha: 0.7 });
    }

    // 一只脚的最小宽度刻度
    const footGap = gapMax * FOOT_WIDTH;
    g.roundRect(cx - footGap / 2, midY - 13, footGap, 26, 4)
      .stroke({ color: safe ? COLOR_SAFE : COLOR_DANGER, width: 1.5, alpha: 0.85 });
  }

  /** 玩家起跳预览：在目标格画绿色（安全）/红色（夹脚）脚印 */
  private drawJumpPreview(engine: GameEngine): void {
    const g = this.previewFoot;
    g.clear();
    const p = engine.player;
    if (p.airborne || p.finished || engine.time < p.stunUntil) return;
    const target = p.cell + 1;
    if (target >= engine.poles.length) return;
    const pole = engine.poles[target];
    const preview = pole.previewLanding(engine.time, FLIGHT_TIME);
    const cx = this.cellCenterX(target);
    const color = preview.safe ? COLOR_SAFE : COLOR_DANGER;
    g.roundRect(cx - 11, this.layout.midY - 12, 22, 24, 5)
      .fill({ color, alpha: 0.28 })
      .stroke({ color, width: 2, alpha: 0.95 });
  }

  private drawDancersLive(engine: GameEngine): void {
    const t = engine.time;
    for (const d of engine.dancers) {
      const cpu = CPU_PROFILES.find((c) => c.id === d.id);
      this.ensureDancer(
        d.id,
        d.kind === 'player' ? COLOR_PLAYER : cpu?.color ?? 0xffffff,
        d.kind === 'player' ? '你' : cpu?.name ?? d.id,
      );
      const view = this.dancerViews.get(d.id)!;
      const targetCell = d.airborne ? d.toCell : d.cell;
      const baseX = targetCell < 0 ? this.layout.startX - this.layout.pitch * 0.7 : this.cellCenterX(targetCell);
      const progress = d.airborne ? Math.min(1, (t - d.jumpStart) / FLIGHT_TIME) : 1;
      const lift = d.airborne ? Math.sin(Math.PI * progress) * 36 : 0;
      view.root.position.set(baseX, this.layout.midY + this.laneOffset(d.id) - lift);
      view.label.position.set(0, 30);
      view.root.alpha = t < d.stunUntil ? 0.55 : 1;

      const color = d.kind === 'player' ? COLOR_PLAYER : cpu?.color ?? 0xffffff;
      this.drawBody(view.body, color);
      view.shadow.clear();
      view.shadow.ellipse(0, 24, 18, 7).fill({ color: 0x000000, alpha: d.airborne ? 0.2 : 0.35 });
      view.shadow.scale.set(1, d.airborne ? 0.6 : 1);
    }
  }

  private drawBody(body: Graphics, color: number): void {
    body.clear();
    // 身体
    body.roundRect(-11, -8, 22, 26, 8).fill({ color });
    // 头
    body.circle(0, -16, 9).fill({ color: 0xf2c9a0 });
    // 头饰（黎锦纹样简化点）
    body.circle(0, -20, 4).fill({ color, alpha: 0.9 });
    // 两只脚
    body.roundRect(-10, 16, 8, 6, 3).fill({ color: 0x2b2b2b });
    body.roundRect(2, 16, 8, 6, 3).fill({ color: 0x2b2b2b });
  }

  /** 夹脚/碰击闪光 */
  spawnStrikeFlash(poleIndex: number, now: number): void {
    const g = new Graphics();
    const cx = this.cellCenterX(poleIndex);
    g.circle(cx, this.layout.midY, 12).fill({ color: 0xffe28a, alpha: 0.85 });
    g.circle(cx, this.layout.midY, 22).stroke({ color: 0xffd35e, width: 3, alpha: 0.7 });
    this.effectLayer.addChild(g);
    this.flashes.push({ g, bornAt: now });
  }

  private updateFlashes(now: number): void {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      const age = (now - f.bornAt) / 0.22;
      if (age >= 1) {
        this.effectLayer.removeChild(f.g);
        f.g.destroy();
        this.flashes.splice(i, 1);
      } else {
        f.g.alpha = 1 - age;
        f.g.scale.set(1 + age * 1.4);
      }
    }
  }

  clearEffects(): void {
    for (const f of this.flashes) {
      this.effectLayer.removeChild(f.g);
      f.g.destroy();
    }
    this.flashes.length = 0;
  }

  get background(): number {
    return COLOR_GROUND;
  }
}
