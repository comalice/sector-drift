import { GalacticStarSummary, scanStarNeighborhood } from '../rng.ts';

export interface GalacticMapCallbacks {
  onJumpToStar: (sx: number, sy: number, sz: number) => void;
  onClose: () => void;
}

/**
 * 3rd Focus Tier: Interactive 3D Galactic Star Neighborhood Map.
 * Pre-computes all deterministic 1% star systems within ±9 sectors (~6,859 sectors in ~2ms),
 * renders them as an orbitable 3D tactical constellation with ecliptic drop-stems,
 * and lets the player click or double-click any star to Blink/Hyperspace Jump directly there!
 */
export class GalacticMapOverlay {
  private el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private titleEl: HTMLSpanElement;
  private infoEl: HTMLDivElement;
  private jumpBtn: HTMLButtonElement;
  private callbacks: GalacticMapCallbacks;

  private stars: GalacticStarSummary[] = [];
  private centerCoords: [number, number, number] = [0, 0, 0];
  private universeKey = 'KADESH-09';
  private hovered: GalacticStarSummary | null = null;
  private selected: GalacticStarSummary | null = null;

  private yaw = 0.55;
  private pitch = 0.42;
  private zoom = 26; // pixels per sector unit
  private dragging = false;
  private lastMouse = { x: 0, y: 0 };
  private open = false;
  private onResizeBound: () => void;
  private projected: Array<{ star: GalacticStarSummary; x: number; y: number; depth: number }> = [];
  private bgStars: Array<{ dx: number; dy: number; dz: number; size: number; alpha: number; tint: string }> = [];

  constructor(parent: HTMLElement, callbacks: GalacticMapCallbacks) {
    this.callbacks = callbacks;
    // Deterministic 3D far-background galactic starfield + Milky Way band for spatial orientation
    let s = 1337;
    const rand = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < 320; i++) {
      const lon = rand() * Math.PI * 2;
      const inBand = rand() < 0.65;
      const lat = inBand ? (rand() + rand() - 1.0) * 0.28 : (rand() - 0.5) * Math.PI;
      const r = 46;
      const cLat = Math.cos(lat);
      this.bgStars.push({
        dx: Math.cos(lon) * cLat * r,
        dy: Math.sin(lat) * r,
        dz: Math.sin(lon) * cLat * r,
        size: rand() < 0.12 ? 1.8 : 1.0,
        alpha: 0.18 + rand() * 0.45,
        tint: rand() < 0.3 ? '#9bc6ff' : rand() < 0.7 ? '#dce8f5' : '#ffd8a8',
      });
    }
    this.el = document.createElement('div');
    this.el.className = 'sd-galaxy-overlay sd-hidden';
    this.el.innerHTML = `
      <div class="sd-galaxy-shell sd-panel">
        <div class="sd-galaxy-head">
          <div style="display:flex;align-items:center;gap:10px">
            <span class="sd-galaxy-dot"></span>
            <span id="sd-gal-title" style="font-weight:700;letter-spacing:0.12em">GALACTIC NEIGHBORHOOD</span>
            <span class="sd-dim" style="font-size:10px">DRAG TO ORBIT · SCROLL TO ZOOM · 2× CLICK STAR TO BLINK JUMP</span>
          </div>
          <button class="sd-btn" id="sd-gal-close">CLOSE [ESC]</button>
        </div>
        <div class="sd-galaxy-body">
          <canvas id="sd-gal-canvas"></canvas>
          <div class="sd-galaxy-inspector sd-panel">
            <div class="sd-dim" style="font-size:9px;letter-spacing:0.14em;margin-bottom:6px">SELECTED STAR SYSTEM</div>
            <div id="sd-gal-info" style="font-size:11px;line-height:1.55;color:#d6e9f5">
              Click any star system in the neighborhood to inspect jump coordinates.
            </div>
            <button class="sd-btn accent" id="sd-gal-jump" style="margin-top:10px;width:100%" disabled>
              ENGAGE INTERSTELLAR JUMP
            </button>
          </div>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.canvas = this.el.querySelector('#sd-gal-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.titleEl = this.el.querySelector('#sd-gal-title') as HTMLSpanElement;
    this.infoEl = this.el.querySelector('#sd-gal-info') as HTMLDivElement;
    this.jumpBtn = this.el.querySelector('#sd-gal-jump') as HTMLButtonElement;

    // Keep the galactic canvas crisp & correctly framed whenever the viewport
    // changes while the overlay is open (browser resize / devtools / rotation).
    this.onResizeBound = () => {
      if (!this.open) return;
      this.resizeCanvas();
      this.render();
    };
    window.addEventListener('resize', this.onResizeBound);

    this.el.querySelector('#sd-gal-close')!.addEventListener('click', () => this.hide());
    this.jumpBtn.addEventListener('click', () => {
      if (!this.selected || this.selected.isCurrent) return;
      const { sx, sy, sz } = this.selected;
      this.hide();
      this.callbacks.onJumpToStar(sx, sy, sz);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.lastMouse = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', () => {
      this.dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.open) return;
      if (this.dragging) {
        this.yaw += (e.clientX - this.lastMouse.x) * 0.007;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch + (e.clientY - this.lastMouse.y) * 0.007));
        this.lastMouse = { x: e.clientX, y: e.clientY };
        this.render();
        return;
      }
      const hit = this.pickStar(e.clientX, e.clientY);
      if (hit !== this.hovered) {
        this.hovered = hit;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        this.render();
      }
    });
    this.canvas.addEventListener('click', (e) => {
      const hit = this.pickStar(e.clientX, e.clientY);
      if (hit) {
        this.selected = hit;
        this.updateInspector();
        this.render();
      }
    });
    this.canvas.addEventListener('dblclick', (e) => {
      const hit = this.pickStar(e.clientX, e.clientY);
      if (hit && !hit.isCurrent) {
        this.hide();
        this.callbacks.onJumpToStar(hit.sx, hit.sy, hit.sz);
      }
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom = Math.max(12, Math.min(68, this.zoom * (e.deltaY > 0 ? 0.9 : 1.11)));
        this.render();
      },
      { passive: false },
    );
  }

  public isOpen(): boolean {
    return this.open;
  }

  public show(universeKey: string, sx: number, sy: number, sz: number): void {
    this.universeKey = universeKey;
    this.centerCoords = [sx, sy, sz];
    this.stars = scanStarNeighborhood(universeKey, sx, sy, sz, 9);
    this.selected = this.stars.find((s) => !s.isCurrent) ?? this.stars[0] ?? null;
    this.hovered = null;
    this.dragging = false;
    this.open = true;
    this.el.classList.remove('sd-hidden');
    this.titleEl.textContent = `GALACTIC MAP // ${universeKey} · ${this.stars.length} SYSTEMS IN RANGE`;
    this.resizeCanvas();
    this.updateInspector();
    this.render();
  }

  public hide(): void {
    if (!this.open) return;
    this.open = false;
    this.dragging = false;
    this.el.classList.add('sd-hidden');
    this.callbacks.onClose();
  }

  private resizeCanvas(): void {
    const rect = this.canvas.parentElement!.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(240, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private updateInspector(): void {
    const s = this.selected;
    if (!s) {
      this.infoEl.textContent = 'Select a star system to inspect coordinates.';
      this.jumpBtn.disabled = true;
      return;
    }
    const ly = (s.distSectors * 4.2).toFixed(1);
    this.infoEl.innerHTML = `
      <div style="font-size:13px;font-weight:700;color:${s.starColor};margin-bottom:4px">${s.name}</div>
      <div><span class="sd-dim">COORDS</span> [${s.sx}, ${s.sy}, ${s.sz}]</div>
      <div><span class="sd-dim">CLASS</span> ${s.spectral}</div>
      <div><span class="sd-dim">BODIES</span> ~${s.planetCount} PLANETS</div>
      <div><span class="sd-dim">RANGE</span> ${s.isCurrent ? 'CURRENT SECTOR' : `${ly} LY (${s.distSectors.toFixed(1)} SECTORS)`}</div>
    `;
    this.jumpBtn.disabled = s.isCurrent;
    this.jumpBtn.textContent = s.isCurrent
      ? 'FLEET CURRENTLY HERE'
      : `BLINK JUMP → ${s.name}`;
  }

  private pickStar(clientX: number, clientY: number): GalacticStarSummary | null {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: GalacticStarSummary | null = null;
    let bestD = 18;
    for (const p of this.projected) {
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < bestD) {
        bestD = d;
        best = p.star;
      }
    }
    return best;
  }

  private project3D(dx: number, dy: number, dz: number, cx: number, cy: number) {
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    const x1 = dx * cosY - dz * sinY;
    const z1 = dx * sinY + dz * cosY;
    const y2 = dy * cosP - z1 * sinP;
    const z2 = dy * sinP + z1 * cosP;

    const persp = 28 / Math.max(8, 28 + z2);
    return {
      x: cx + x1 * this.zoom * persp,
      y: cy - y2 * this.zoom * persp,
      depth: z2,
      scale: persp,
    };
  }

  private render(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const cx = w * 0.5;
    const cy = h * 0.52;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, w, h);

    // 1. Deep galactic radial gradient + rotating Milky Way dust-band backdrop for instant spatial orientation
    const bgGrad = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(w, h) * 0.68);
    bgGrad.addColorStop(0, '#091522');
    bgGrad.addColorStop(0.45, '#040a12');
    bgGrad.addColorStop(1, '#010306');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Rotating far-field galactic stars (subtle parallax against the foreground neighborhood)
    for (const bs of this.bgStars) {
      const p = this.project3D(bs.dx, bs.dy, bs.dz, cx, cy);
      if (p.depth > 22) continue;
      ctx.globalAlpha = bs.alpha;
      ctx.fillStyle = bs.tint;
      ctx.fillRect(p.x, p.y, bs.size, bs.size);
    }
    ctx.globalAlpha = 1;

    // 2. Subtle 3D Galactic Ecliptic Crosshairs, Cardinal Axes & Range Rings (y = 0 plane)
    const axisLen = 9.8;
    const axes: Array<{ p0: [number, number, number]; p1: [number, number, number]; label: string; col: string }> = [
      { p0: [-axisLen, 0, 0], p1: [axisLen, 0, 0], label: '+X CORE', col: 'rgba(114, 214, 245, 0.24)' },
      { p0: [0, 0, -axisLen], p1: [0, 0, axisLen], label: '+Z SPIN', col: 'rgba(114, 214, 245, 0.24)' },
    ];
    for (const ax of axes) {
      const a0 = this.project3D(ax.p0[0], ax.p0[1], ax.p0[2], cx, cy);
      const a1 = this.project3D(ax.p1[0], ax.p1[1], ax.p1[2], cx, cy);
      ctx.beginPath();
      ctx.moveTo(a0.x, a0.y);
      ctx.lineTo(a1.x, a1.y);
      ctx.strokeStyle = ax.col;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(114, 214, 245, 0.55)';
      ctx.fillText(ax.label, a1.x + 6, a1.y + 3);
    }

    for (const ringR of [3, 6, 9]) {
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const p = this.project3D(Math.cos(a) * ringR, 0, Math.sin(a) * ringR, cx, cy);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = ringR === 9 ? 'rgba(114, 214, 245, 0.22)' : 'rgba(114, 214, 245, 0.13)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const lblP = this.project3D(ringR, 0, 0.35, cx, cy);
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(114, 214, 245, 0.38)';
      ctx.fillText(`${(ringR * 4.2).toFixed(0)} LY`, lblP.x + 4, lblP.y - 3);
    }

    const [ox, oy, oz] = this.centerCoords;
    this.projected = [];

    // Draw jump-lane lines from current star to nearest 8 neighbor systems
    const originP = this.project3D(0, 0, 0, cx, cy);
    for (const s of this.stars.slice(1, 9)) {
      const p = this.project3D(s.sx - ox, s.sy - oy, s.sz - oz, cx, cy);
      ctx.beginPath();
      ctx.moveTo(originP.x, originP.y);
      ctx.lineTo(p.x, p.y);
      ctx.strokeStyle =
        s === this.selected ? 'rgba(240, 168, 72, 0.55)' : 'rgba(114, 214, 245, 0.16)';
      ctx.lineWidth = s === this.selected ? 1.5 : 1;
      ctx.stroke();
    }

    // Project all stars & sort back-to-front
    const items = this.stars.map((star) => {
      const dx = star.sx - ox;
      const dy = star.sy - oy;
      const dz = star.sz - oz;
      const p = this.project3D(dx, dy, dz, cx, cy);
      const base = this.project3D(dx, 0, dz, cx, cy);
      return { star, p, base };
    });
    items.sort((a, b) => b.p.depth - a.p.depth);

    for (const { star, p, base } of items) {
      this.projected.push({ star, x: p.x, y: p.y, depth: p.depth });

      // Ecliptic vertical drop-stem
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(p.x, p.y);
      ctx.strokeStyle = star.isCurrent
        ? 'rgba(114, 214, 245, 0.55)'
        : 'rgba(114, 214, 245, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const isSel = star === this.selected;
      const isHov = star === this.hovered;
      const r = (star.isCurrent ? 5.5 : isSel ? 5 : 3.4) * p.scale;

      // Soft stellar glow
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.4);
      grad.addColorStop(0, star.starColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 3.4, 0, Math.PI * 2);
      ctx.fill();

      // Core dot
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1.6, r * 0.65), 0, Math.PI * 2);
      ctx.fill();

      // Selection / Current ring
      if (star.isCurrent || isSel || isHov) {
        ctx.strokeStyle = star.isCurrent ? '#72d6f5' : '#f0a848';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Label for current, hovered, selected, or close neighbor stars
      if (star.isCurrent || isSel || isHov || star.distSectors < 5.5) {
        ctx.font = `${isSel || star.isCurrent ? '700' : '500'} 10px "JetBrains Mono", monospace`;
        ctx.fillStyle = star.isCurrent ? '#72d6f5' : isSel ? '#ffd699' : 'rgba(210, 232, 245, 0.78)';
        ctx.fillText(star.name, p.x + r + 8, p.y + 3);
      }
    }
  }
}
