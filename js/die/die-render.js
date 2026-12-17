/*
 * Vista fisica del die, zoomabile da "chip intero" fino al singolo transistor.
 *
 * Livelli di dettaglio (scala = pixel per µm):
 *   < 0.6   aspetto "foto del die": sezioni, banchi, righe di celle; titoli grandi
 *   0.6–4   texture ripetute generate dalla vera geometria delle celle; nomi delle sottosezioni
 *   ≥ 4     geometria procedurale cella per cella (poly, diffusioni, metallo); nomi delle celle
 *   ≥ 12    tutti gli strati: contatti, metal 1/2/3, via
 *   ≥ 45    etichette dei singoli transistor
 * Lo strato statico è disegnato in una cache e ridisegnato solo quando la vista cambia;
 * a ogni frame si aggiungono attività, segnali sui bus, impulsi di clock ed etichette.
 */
(function (global) {
  'use strict';
  const G = global.DieGeo;
  const { hash } = G;

  const CATCOL = {
    L1I: '#06d6a0', L1D: '#06d6a0', L2: '#06d6a0', ITLB: '#06d6a0', DTLB: '#06d6a0', BTB: '#3a86ff', FETCH: '#3a86ff', DEC: '#3a86ff', UROM: '#3a86ff',
    PLL: '#ffbe0b', TDIODE: '#ffbe0b', RAT: '#9b5de5', ROB: '#9b5de5', RS: '#9b5de5', RF: '#9b5de5', RET: '#9b5de5',
    ALU0: '#fb8500', ALU1: '#fb8500', FPU: '#fb8500', SIMD: '#fb8500', LOAD: '#fb8500', STORE: '#fb8500', SB: '#06d6a0',
    APIC: '#8d99ae', BIU: '#8d99ae',
  };
  const CAT_COLORS = { mem: '#06d6a0', front: '#3a86ff', exec: '#fb8500', ooo: '#9b5de5', io: '#8d99ae', clock: '#ffbe0b', xbar: '#ff70a6', fpu: '#f15bb5' };
  const colOf = (b) => (b && (CATCOL[b.id] || CAT_COLORS[b.cat])) || '#888';
  const FAR = {
    sram: ['#15303e', '#2c5a70'], cam: ['#221d42', '#423a7a'], regfile: ['#221d42', '#423a7a'], rom: ['#192c19', '#386238'],
    logic: ['#1f1a2c', '#3d3256'], dp: ['#2a1f16', '#4d3a27'], strip: ['#202028', '#3a3a47'],
    vco: ['#2c2712', '#5a4f22'], cap: ['#2a2410', '#4d4420'], diode: ['#272712', '#4f4f22'],
  };
  const KIND_INFO = {
    sram: 'Array di celle SRAM 6T: ogni cella tiene 1 bit con 6 transistor. Le righe sono le wordline (polisilicio), le colonne le bitline (metallo 2).',
    cam: 'Array di celle multiporta/CAM: più porte per leggere, scrivere o confrontare in parallelo nello stesso ciclo.',
    regfile: 'Array multiporta: molte letture e scritture contemporanee per tenere il passo con l\'esecuzione fuori ordine.',
    rom: 'ROM a NOR: i bit del microcodice sono fissati dalla maschera (transistor presente = 1).',
    logic: 'Logica sintetizzata: righe di standard cell CMOS (NAND, NOR, flip-flop...) alte 5 µm, alimentate dai binari VDD/GND in metal 1.',
    dp: 'Datapath "bit-slice": la stessa sequenza di celle ripetuta identica per ogni bit, così i bit scorrono in parallelo su righe affiancate.',
    strip: 'Periferia dell\'array: i decoder accendono una sola wordline; i sense amplifier leggono le piccole differenze di tensione sulle bitline.',
    vco: 'Oscillatore controllato in tensione (VCO): un anello di invertitori grandi che oscilla alla frequenza del core.',
    cap: 'Filtro d\'anello del PLL: grandi condensatori MOS (polisilicio sopra diffusione).',
    diode: 'Diodo termico: giunzioni P-N la cui tensione dipende dalla temperatura del silicio.',
  };
  const BUS_PITCH = 1.0, BUS_WIRE = 0.5;

  class DieRenderer {
    constructor(canvas, fp) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.cache = document.createElement('canvas');
      this.cctx = this.cache.getContext('2d');
      this.glow = {};
      this.hover = null;
      this.selected = null;
      this.ui = {};
      this.active = false;
      this.layers = { nwell: true, pdiff: true, ndiff: true, poly: true, cont: true, m1: true, via1: true, m2: true, m3: true, bus: true, pwr: true, clk: true };
      this.setFloorplan(fp);
      this.bindEvents();
    }

    // ---------------- costruzione ----------------
    setFloorplan(fp) {
      this.FP = fp;
      this.k = fp.geoScale || 1;        // scala della geometria delle celle rispetto ai 180 nm
      this.by = {};
      fp.blocks.forEach((b, i) => { b.idx = i; this.by[b.id] = b; });
      this.buildRegions();
      this.buildBuses();
      this.buildClock();
      this.buildPads();
      this.partCache = {};
      this.tiles = {};
      this.minimap = null;
      this.view = null;
      this.cacheKey = '';
    }

    buildRegions() {
      const R = [];
      let seed = 11;
      const add = (b, kind, x, y, w, h, label) => R.push({ blk: b.id, bi: b.idx, kind, x, y, w, h, label, seed: seed++ });
      for (const b of this.FP.blocks) {
        b.rects.forEach((rc, ri) => {
          const [x, y, w, h] = rc;
          if (b.kind === 'sram' || b.kind === 'cam' || b.kind === 'regfile') {
            const cols = b.banks ? b.banks[0] : Math.max(1, Math.round(w / 1250));
            const rows = b.banks ? b.banks[1] : Math.max(1, Math.round(h / 820));
            const gap = 24, bw = (w - gap * (cols + 1)) / cols, bh = (h - gap * (rows + 1)) / rows;
            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
              const bx = x + gap + c * (bw + gap), by = y + gap + r * (bh + gap), k = ri * 100 + r * cols + c;
              const dw = Math.min(110, bw * 0.08), sh = Math.min(80, bh * 0.08);
              const nw = b.ways === true ? 8 : b.ways;
              let name = b.ways ? `way ${k % nw} · banco ${Math.floor(k / nw) + 1}` : (b.tag && k === 0 ? 'array tag' : `banco ${k + 1}`);
              add(b, 'strip', bx, by, dw, bh - sh, 'decoder di riga');
              add(b, 'strip', bx + dw, by + bh - sh, bw - dw, sh, 'sense amp · mux colonne');
              add(b, b.kind === 'sram' ? 'sram' : 'cam', bx + dw, by, bw - dw, bh - sh, name);
            }
          } else if (b.kind === 'rom') {
            add(b, 'strip', x + 20, y + 20, 90, h - 40, 'decoder indirizzo µcode');
            add(b, 'rom', x + 120, y + 20, w - 140, h - 40, 'array ROM');
          } else if (b.kind === 'pll') {
            add(b, 'vco', x + 20, y + 20, w - 40, h * 0.38, 'VCO ad anello');
            add(b, 'cap', x + 20, y + h * 0.38 + 30, w - 40, h * 0.3, 'filtro d\'anello');
            add(b, 'logic', x + 20, y + h * 0.68 + 40, w - 40, h * 0.32 - 60, 'divisore · charge pump');
          } else if (b.kind === 'diode') {
            add(b, 'diode', x + 20, y + 20, w - 40, h - 40, 'diodi termici');
          } else { // logic / dp
            const subs = b.subs || [b.label], n = subs.length, gap = 16, vert = h > w * 1.3;
            subs.forEach((name, i) => {
              if (vert) { const sh = (h - gap * (n + 1)) / n; add(b, b.kind, x + gap, y + gap + i * (sh + gap), w - 2 * gap, sh, name); }
              else { const sw = (w - gap * (n + 1)) / n; add(b, b.kind, x + gap + i * (sw + gap), y + gap, sw, h - 2 * gap, name); }
            });
          }
        });
      }
      const k = this.k;
      if (k !== 1) for (const r of R) r.v = Object.assign({}, r, { x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k });
      this.regions = R;
    }

    buildBuses() {
      this.buses = {};
      for (const id in this.FP.buses) {
        const B = this.FP.buses[id], n = B.bits;
        const center = poly(B.pts);
        const wires = [];
        for (let i = 0; i < n; i++) wires.push(poly(offsetPolyline(B.pts, (i - (n - 1) / 2) * BUS_PITCH)));
        const xs = B.pts.map((p) => p[0]), ys = B.pts.map((p) => p[1]), half = n * BUS_PITCH / 2 + 2;
        this.buses[id] = { id, name: B.name, bits: n, center, wires, width: Math.max(1, n * BUS_PITCH),
          bbox: [Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) + half, Math.max(...ys) + half] };
      }
    }

    buildClock() {
      const edges = [];
      for (const C of this.FP.clocks || [this.FP.clock]) this.buildClockTree(C, edges);
      this.clockEdges = edges;
      this.clockMax = Math.max(...edges.map((e) => e.d1));
    }
    buildClockTree(C, edges) {
      let d = 0;
      for (let i = 1; i < C.trunk.length; i++) {
        const a = C.trunk[i - 1], b = C.trunk[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        edges.push({ a, b, d0: d, d1: d + l, w: 10 }); d += l;
      }
      const rec = (p, lvl, d0) => {
        if (lvl >= C.levels.length) return;
        const L = C.levels[lvl], horiz = lvl % 2 === 0;
        for (const s of [-1, 1]) {
          const q = horiz ? [p[0] + s * L, p[1]] : [p[0], p[1] + s * L * 0.6];
          const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
          edges.push({ a: p, b: q, d0, d1: d0 + l, w: Math.max(3, 9 - lvl * 1.5) });
          rec(q, lvl + 1, d0 + l);
        }
      };
      rec(C.root, 0, d);
    }

    buildPads() {
      if (this.FP.dies) { this.pads = []; this.padSize = 90; return; }
      const W = this.FP.w, H = this.FP.h, pads = [], P = 160, S = 90, off = 70;
      const groupOf = (side, pos) => {
        for (const g of this.FP.padGroups) if (g[0] === side && pos >= g[1] && pos <= g[2]) return g;
        return null;
      };
      for (let x = 300; x < W - 300; x += P) { pads.push({ x, y: off, side: 'top', g: groupOf('top', x) }); pads.push({ x, y: H - off - S, side: 'bottom', g: groupOf('bottom', x) }); }
      for (let y = 300; y < H - 300; y += P) { pads.push({ x: off, y, side: 'left', g: groupOf('left', y) }); pads.push({ x: W - off - S, y, side: 'right', g: groupOf('right', y) }); }
      this.pads = pads;
      this.padSize = S;
    }

    // ---------------- vista ----------------
    resize() {
      const cv = this.cv, dpr = window.devicePixelRatio || 1;
      const w = cv.parentElement.clientWidth;
      const h = Math.max(420, Math.min(window.innerHeight - 90, w * 0.78));
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      this.dpr = dpr; this.W = cv.width; this.H = cv.height;
      this.cache.width = this.W; this.cache.height = this.H;
      this.fitScale = Math.min(this.W / (this.FP.w * 1.04), this.H / (this.FP.h * 1.04));
      if (!this.view) this.fit();
      this.cacheKey = '';
    }
    fit() { this.view = { cx: this.FP.w / 2, cy: this.FP.h / 2, s: this.fitScale }; this.target = null; }
    flyTo(cx, cy, s) { this.target = { cx, cy, s: this.clampS(s) }; }
    clampS(s) { return Math.max(this.fitScale * 0.7, Math.min(320 * this.dpr / this.k, s)); }
    sCss() { return this.view.s / this.dpr; }
    toWorld(px, py) { const v = this.view; return [(px - this.W / 2) / v.s + v.cx, (py - this.H / 2) / v.s + v.cy]; }
    toScreen(x, y) { const v = this.view; return [(x - v.cx) * v.s + this.W / 2, (y - v.cy) * v.s + this.H / 2]; }
    worldRect() { const [x0, y0] = this.toWorld(0, 0), [x1, y1] = this.toWorld(this.W, this.H); return [x0, y0, x1, y1]; }

    bindEvents() {
      const cv = this.cv;
      let drag = null;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr]; };
      cv.addEventListener('wheel', (e) => {
        if (!this.active) return;
        e.preventDefault();
        const [px, py] = pos(e), [wx, wy] = this.toWorld(px, py);
        const k = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
        const s = this.clampS((this.target ? this.target.s : this.view.s) * k);
        this.target = null;
        this.view.s = s;
        this.view.cx = wx - (px - this.W / 2) / s;
        this.view.cy = wy - (py - this.H / 2) / s;
      }, { passive: false });
      cv.addEventListener('mousedown', (e) => {
        if (!this.active) return;
        const [px, py] = pos(e);
        if (this.inMinimap(px, py)) { this.minimapNav(px, py); drag = { mini: true }; return; }
        drag = { px, py, cx: this.view.cx, cy: this.view.cy, moved: false };
        this.target = null;
      });
      window.addEventListener('mousemove', (e) => {
        if (!this.active) return;
        const [px, py] = pos(e);
        if (drag && drag.mini) { this.minimapNav(px, py); return; }
        if (drag) {
          if (Math.abs(px - drag.px) + Math.abs(py - drag.py) > 4) drag.moved = true;
          this.view.cx = drag.cx - (px - drag.px) / this.view.s;
          this.view.cy = drag.cy - (py - drag.py) / this.view.s;
        } else if (e.target === cv) {
          this.hover = this.hitTest(px, py);
          this.mouse = [px, py];
        }
      });
      window.addEventListener('mouseup', (e) => {
        if (!this.active || !drag) return;
        const d = drag; drag = null;
        if (d.mini || d.moved) return;
        const [px, py] = pos(e);
        const h = this.hitTest(px, py);
        this.selected = h ? h.id : null;
        if (this.onSelect) this.onSelect(h);
      });
      cv.addEventListener('dblclick', (e) => {
        if (!this.active) return;
        const [px, py] = pos(e), [wx, wy] = this.toWorld(px, py), h = this.hitTest(px, py);
        if (h && this.sCss() < 0.5 && h.block) {
          const r = h.block.rects[0];
          this.flyTo(r[0] + r[2] / 2, r[1] + r[3] / 2, Math.min(this.W / r[2], this.H / r[3]) * 0.85);
        } else this.flyTo(wx, wy, this.view.s * 4);
      });
      cv.addEventListener('mouseleave', () => { this.hover = null; });
    }

    zoomBy(k) { this.flyTo(this.view.cx, this.view.cy, this.view.s * k); }
    zoomPreset(sCss) { const [wx, wy] = [this.view.cx, this.view.cy]; this.flyTo(wx, wy, sCss * this.dpr / this.k); }

    hitTest(px, py) {
      const [x, y] = this.toWorld(px, py);
      let region = null;
      for (const r of this.regions) if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { region = r; break; }
      let block = null;
      for (const b of this.FP.blocks) for (const rc of b.rects) if (x >= rc[0] && x <= rc[0] + rc[2] && y >= rc[1] && y <= rc[1] + rc[3]) block = b;
      if (!block) {
        for (const p of this.pads) if (x >= p.x && x <= p.x + this.padSize && y >= p.y && y <= p.y + this.padSize) return { id: 'PAD', label: 'Pad di I/O' + (p.g ? ' · ' + p.g[3] : ''), pad: p };
        return null;
      }
      return { id: block.id, label: block.label, block, region, wx: x, wy: y };
    }

    // ---------------- attività ----------------
    absorb(act) {
      const g = this.glow;
      for (const k in g) g[k] *= 0.6;
      for (const k in act) g[k] = (g[k] || 0) + 0.4 * Math.min(1, act[k]);
      g.UROM = (g.DEC || 0) * 0.5;
    }

    // ---------------- disegno ----------------
    draw(sim, T) {
      if (!this.view) this.resize();
      // animazione "vola verso"
      if (this.target) {
        const v = this.view, t = this.target, k = 0.18;
        const ls = Math.log(v.s) + (Math.log(t.s) - Math.log(v.s)) * k;
        v.s = Math.exp(ls); v.cx += (t.cx - v.cx) * k; v.cy += (t.cy - v.cy) * k;
        if (Math.abs(Math.log(v.s / t.s)) < 0.01 && Math.hypot(t.cx - v.cx, t.cy - v.cy) * v.s < 1) { this.view = { ...t }; this.target = null; }
      }
      const v = this.view;
      if (this.mouse && this.hover !== null) this.hover = this.hitTest(this.mouse[0], this.mouse[1]);
      const key = [v.cx.toFixed(2), v.cy.toFixed(2), v.s.toFixed(6), this.W, this.H, JSON.stringify(this.layers)].join('|');
      if (key !== this.cacheKey) { this.renderStatic(); this.cacheKey = key; }
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.cache, 0, 0);
      this.setWorld(ctx);
      this.drawActivity(ctx, sim, T);
      if (this.ui.rt) { this.drawUtil(ctx); if (this.layers.clk) this.drawClockRT(ctx, sim); }
      else { this.drawSignals(ctx, sim, T); if (this.layers.clk) this.drawClockPulses(ctx, sim, T); }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.drawLabels(ctx);
      this.drawHUD(ctx, sim, T);
    }
    setWorld(ctx) { const v = this.view; ctx.setTransform(v.s, 0, 0, v.s, this.W / 2 - v.cx * v.s, this.H / 2 - v.cy * v.s); }

    renderStatic() {
      const ctx = this.cctx, v = this.view, s = v.s, sc = s / this.dpr, FP = this.FP;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#050609';
      ctx.fillRect(0, 0, this.W, this.H);
      this.setWorld(ctx);
      const [vx0, vy0, vx1, vy1] = this.worldRect();
      // substrato del die e seal ring (con i chiplet: substrato del package e un bordo per ogni die)
      if (FP.dies) {
        ctx.fillStyle = '#0a1510';
        ctx.fillRect(0, 0, FP.w, FP.h);
        ctx.strokeStyle = 'rgba(70,120,90,0.18)'; ctx.lineWidth = Math.max(20, 1 / s);
        for (let y = 400; y < FP.h; y += 900) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(FP.w, y); ctx.stroke(); }
        for (const d of FP.dies) {
          ctx.fillStyle = '#0c0f15'; ctx.fillRect(d.x, d.y, d.w, d.h);
          ctx.strokeStyle = '#4a4e5a'; ctx.lineWidth = Math.max(12, 1.5 / s);
          ctx.strokeRect(d.x + 30, d.y + 30, d.w - 60, d.h - 60);
        }
      } else {
        ctx.fillStyle = '#0c0f15';
        ctx.fillRect(0, 0, FP.w, FP.h);
        ctx.strokeStyle = '#4a4e5a'; ctx.lineWidth = Math.max(12, 1.5 / s);
        ctx.strokeRect(30, 30, FP.w - 60, FP.h - 60);
      }
      this.gates = []; this.gateBlk = []; this.arrays = []; this.cellLabels = [];
      this.detailFailed = false;
      // la geometria delle celle è disegnata in coordinate "virtuali" (180 nm) e scalata di k
      const k = this.k, sk = s * k, sck = sc * k, vrv = [vx0 / k, vy0 / k, vx1 / k, vy1 / k];
      const mode = sck < 0.6 ? 'far' : sck < 4 ? 'mid' : 'deep';
      const B = mode === 'deep' ? new G.Batch() : null;
      let budget = 90000;
      ctx.save();
      ctx.scale(k, k);
      for (const r0 of this.regions) {
        if (r0.x > vx1 || r0.x + r0.w < vx0 || r0.y > vy1 || r0.y + r0.h < vy0) continue;
        const r = k === 1 ? r0 : r0.v || (r0.v = Object.assign({}, r0, { x: r0.x / k, y: r0.y / k, w: r0.w / k, h: r0.h / k }));
        if (mode === 'far') this.drawFar(ctx, r, sk);
        else if (mode === 'mid' || r.kind === 'vco' || r.kind === 'cap' || r.kind === 'diode') this.drawMid(ctx, r, sk);
        else if (budget <= 0) { this.drawMid(ctx, r, sk); this.detailFailed = true; }
        else {
          const l0 = this.cellLabels.length;
          const nb = this.drawDeep(B, r, vrv, sck, budget);
          for (let i = l0; i < this.cellLabels.length; i++) { this.cellLabels[i][0] *= k; this.cellLabels[i][1] *= k; }
          if (nb < 0) { this.drawMid(ctx, r, sk); this.detailFailed = true; budget = 0; } else budget = nb;
        }
      }
      if (B) {
        ctx.fillStyle = '#0c0f15';
        B.draw(ctx, this.layers);
      }
      ctx.restore();
      // bordi delle sezioni
      ctx.lineWidth = 1.2 / s;
      for (const b of FP.blocks) {
        ctx.strokeStyle = hexA(colOf(b), sc < 1 ? 0.55 : 0.25);
        for (const rc of b.rects) ctx.strokeRect(rc[0], rc[1], rc[2], rc[3]);
      }
      if (FP.groups) {
        ctx.lineWidth = 3 / s;
        for (const g of FP.groups) { ctx.strokeStyle = hexA(CAT_COLORS[g.cat] || '#aaa', 0.5); ctx.strokeRect(g.rect[0] - 40, g.rect[1] - 40, g.rect[2] + 80, g.rect[3] + 80); }
      }
      this.drawPads(ctx, s, [vx0, vy0, vx1, vy1]);
      if (this.layers.pwr) this.drawPowerGrid(ctx, sc, [vx0, vy0, vx1, vy1]);
      if (this.layers.clk) this.drawClockTree(ctx);
      if (this.layers.bus) this.drawBusesStatic(ctx, s, [vx0, vy0, vx1, vy1]);
      // etichette delle celle (scala fissa sullo schermo)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (this.cellLabels.length) {
        const fs = 10 * this.dpr;
        ctx.font = `600 ${fs}px ui-monospace, Consolas, monospace`;
        ctx.textAlign = 'center';
        for (const [x, y, t, col] of this.cellLabels) {
          const [px, py] = this.toScreen(x, y);
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          const w = ctx.measureText(t).width + 6 * this.dpr;
          ctx.fillRect(px - w / 2, py - fs * 0.9, w, fs * 1.25);
          ctx.fillStyle = col || '#fff';
          ctx.fillText(t, px, py);
        }
        ctx.textAlign = 'left';
      }
    }

    // ---- livello lontano: aspetto da foto del die
    drawFar(ctx, r, s) {
      const [base, line] = FAR[r.kind] || FAR.logic;
      ctx.fillStyle = base;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      if (r.kind === 'sram' || r.kind === 'cam' || r.kind === 'rom') {
        const cell = r.kind === 'sram' ? G.SRAM : r.kind === 'cam' ? G.CAM : G.ROM;
        let n = 1; while (cell.w * n * s < 4) n *= 2;
        const sx = cell.w * n, sy = cell.h * n;
        ctx.strokeStyle = hexA(line, 0.45); ctx.lineWidth = 1 / s;
        ctx.beginPath();
        for (let x = r.x; x < r.x + r.w; x += sx) { ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
        for (let y = r.y; y < r.y + r.h; y += sy) { ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); }
        ctx.stroke();
      } else if (r.kind === 'logic' || r.kind === 'dp' || r.kind === 'strip') {
        const rowStep = G.ROW_H * 2 * Math.max(1, Math.ceil(2.5 / (G.ROW_H * 2 * s)));
        const segLen = Math.max(30, 8 / s);
        const [vx0, vy0, vx1, vy1] = this.worldRect().map((v) => v / this.k);
        const y0 = Math.max(r.y, vy0 - rowStep), y1 = Math.min(r.y + r.h, vy1 + rowStep);
        const x0 = Math.max(r.x, vx0 - segLen), x1 = Math.min(r.x + r.w, vx1 + segLen);
        let k = 0;
        for (let y = r.y + Math.floor((y0 - r.y) / rowStep) * rowStep; y < y1; y += rowStep) {
          const ri = Math.round((y - r.y) / rowStep);
          for (let x = r.x + Math.floor((x0 - r.x) / segLen) * segLen; x < x1; x += segLen) {
            const ci = Math.round((x - r.x) / segLen);
            const h = r.kind === 'dp' ? hash(r.seed, ci) : hash(r.seed, ci, ri);
            ctx.fillStyle = hexA(line, 0.25 + 0.6 * h);
            ctx.fillRect(x, y, segLen * (0.6 + 0.4 * hash(r.seed + 1, ci, ri)), rowStep * 0.55);
            if (++k > 25000) break;
          }
        }
        if (r.kind === 'dp') {
          ctx.strokeStyle = hexA(line, 0.7); ctx.lineWidth = 1.5 / s; ctx.beginPath();
          for (let x = r.x; x < r.x + r.w; x += Math.max(60, 6 / s)) { ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
          ctx.stroke();
        }
      } else this.drawMid(ctx, r, s, true);
      ctx.restore();
    }

    // ---- livello medio: texture generate dalla vera geometria
    // Texture a più risoluzioni (come le mipmap): si usa quella vicina alla scala corrente,
    // così le strutture fini si "fondono" invece di creare moiré.
    tile(kind, s) {
      const TS = Math.min(8, Math.max(0.5, Math.pow(2, Math.floor(Math.log2(s)))));
      const key = kind + '@' + TS;
      if (this.tiles[key]) return this.tiles[key];
      const c = document.createElement('canvas');
      let tw, th, fn;
      if (kind === 'sram' || kind === 'cam' || kind === 'rom') {
        const cell = kind === 'sram' ? G.SRAM : kind === 'cam' ? G.CAM : G.ROM, n = kind === 'rom' ? 24 : 16;
        tw = cell.w * n; th = cell.h * n;
        fn = (B) => {
          for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
            if (kind === 'sram') G.sramCell(B, q * cell.w, r * cell.h, q & 1, r & 1, true);
            else if (kind === 'cam') G.camCell(B, q * cell.w, r * cell.h, q & 1, r & 1, true);
            else G.romCell(B, q * cell.w, r * cell.h, hash(7, q, r) < 0.5, true);
          }
        };
      } else {
        tw = G.CHUNK * 2; th = G.ROW_H * 8;
        fn = (B) => {
          for (let row = 0; row < 8; row++) {
            const yr = row * G.ROW_H, flip = row & 1;
            G.rowBase(B, 0, tw, yr, flip, true);
            for (let ch = 0; ch < 2; ch++) {
              const seed = kind === 'dp' ? 501 : kind === 'strip' ? 777 + row : 900 + row;
              for (const cl of G.chunkCells(seed, ch)) G.stdCell(B, cl.t, ch * G.CHUNK + cl.x, yr, flip, true, null);
            }
          }
        };
      }
      c.width = Math.round(tw * TS); c.height = Math.round(th * TS);
      const x = c.getContext('2d');
      x.scale(c.width / tw, c.height / th);
      x.fillStyle = '#0c0f15'; x.fillRect(0, 0, tw, th);
      const B = new G.Batch(); fn(B); B.draw(x, this.layers);
      const pat = this.ctx.createPattern(c, 'repeat');
      this.tiles[key] = { pat, tw, th, TS: c.width / tw };
      return this.tiles[key];
    }

    drawMid(ctx, r, s, far) {
      if (r.kind === 'vco' || r.kind === 'cap' || r.kind === 'diode') {
        const B = new G.Batch();
        this.analog(B, r);
        ctx.fillStyle = FAR[r.kind][0]; ctx.fillRect(r.x, r.y, r.w, r.h);
        B.draw(ctx, this.layers);
        return;
      }
      const t = this.tile(r.kind === 'regfile' ? 'cam' : r.kind, s);
      t.pat.setTransform(new DOMMatrix().translate(r.x, r.y).scale(1 / t.TS));
      ctx.fillStyle = t.pat;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }

    analog(B, r) {
      if (r.kind === 'vco') {      // 5 stadi invertitori con transistor a molte dita
        const n = 5, sw = (r.w - 20 * (n + 1)) / n;
        for (let i = 0; i < n; i++) {
          const x = r.x + 20 + i * (sw + 20), y = r.y + 30, h = r.h - 60;
          B.r('nwell', x - 6, y - 6, sw + 12, h * 0.5 + 6);
          B.r('pdiff', x, y, sw, h * 0.42);
          B.r('ndiff', x, y + h * 0.58, sw, h * 0.42);
          for (let fx = x + 3; fx < x + sw - 2; fx += 4) B.r('poly', fx, y - 4, 0.8, h + 8);
          B.r('m1', x, y + h * 0.46, sw, h * 0.08);
          B.r('m2', x + sw - 4, y - 10, 3, h + 20);
        }
        B.r('m3', r.x + 10, r.y + 8, r.w - 20, 6);
      } else if (r.kind === 'cap') { // condensatori MOS del filtro
        const p = 44;
        for (let y = r.y + 6; y + p < r.y + r.h; y += p) for (let x = r.x + 6; x + p < r.x + r.w; x += p) {
          B.r('ndiff', x, y, p - 6, p - 6);
          B.r('poly', x + 3, y + 3, p - 12, p - 12);
          B.r('m1', x + 6, y + p - 9, p - 18, 2);
        }
      } else if (r.kind === 'diode') {
        const p = 24;
        for (let y = r.y + 4; y + p < r.y + r.h; y += p) for (let x = r.x + 4; x + p < r.x + r.w; x += p) {
          B.r('nwell', x, y, p - 3, p - 3);
          B.r('pdiff', x + 5, y + 5, p - 13, p - 13);
          B.r('cont', x + p / 2 - 2, y + p / 2 - 2, 2.5, 2.5);
        }
      }
    }

    // ---- livello profondo: cella per cella
    drawDeep(B, r, vr, sc, budget) {
      const full = sc >= 12;
      const ix0 = Math.max(r.x, vr[0]), ix1 = Math.min(r.x + r.w, vr[2]);
      const iy0 = Math.max(r.y, vr[1]), iy1 = Math.min(r.y + r.h, vr[3]);
      const labels = sc >= 10;
      const tlabels = sc >= 45;
      if (r.kind === 'logic' || r.kind === 'dp' || r.kind === 'strip') {
        const H = G.ROW_H, nrows = Math.floor(r.h / H);
        const r0 = Math.max(0, Math.floor((iy0 - r.y) / H)), r1 = Math.min(nrows - 1, Math.floor((iy1 - r.y) / H));
        const c0 = Math.floor((ix0 - r.x) / G.CHUNK), c1 = Math.floor((ix1 - r.x) / G.CHUNK);
        for (let row = r0; row <= r1; row++) {
          const yr = r.y + row * H, flip = row & 1;
          G.rowBase(B, ix0, ix1, yr, flip, full);
          const seed = r.kind === 'dp' ? r.seed * 131 : r.seed * 131 + row + 1;
          for (let c = c0; c <= c1; c++) {
            const base = r.x + c * G.CHUNK;
            for (const cl of G.chunkCells(seed, c)) {
              const cx = base + cl.x, w = cl.t.w;
              if (cx + w > r.x + r.w) break;
              if (cx + w < ix0 || cx > ix1) continue;
              const before = this.gates.length;
              G.stdCell(B, cl.t, cx, yr, flip, full, this.gates.length < 40000 ? this.gates : null);
              for (let k = before; k < this.gates.length; k += 2) this.gateBlk.push(r.bi);
              if (labels && cl.t.g && w * sc > cl.t.name.length * 7 + 6) this.cellLabels.push([cx + w / 2, flip ? yr + 0.9 : yr + 4.4, cl.t.name, '#ffe9a8']);
              if (tlabels && cl.t.g) { // un'etichetta per cella: il primo gate forma un PMOS e un NMOS
                const gx = cx + 0.64;
                this.cellLabels.push([gx, flip ? yr + 3.75 : yr + 1.75, 'PMOS', '#ffd166']);
                this.cellLabels.push([gx, flip ? yr + 1.75 : yr + 3.75, 'NMOS', '#7ae582']);
              }
              if (--budget < 0) return budget;
            }
          }
          if (full && (this.layers.m2 || this.layers.m3)) {
            const tp = 0.56;
            for (let t = Math.ceil((ix0 - r.x) / tp); t <= Math.floor((ix1 - r.x) / tp); t++) {
              const hh = hash(r.seed, t, row);
              if (hh < 0.2) {
                const x = r.x + t * tp + 0.14;
                B.r('m2', x, yr + 0.8, 0.28, 3.4);
                B.r('via1', x, yr + 0.8, 0.28, 0.28); B.r('via1', x, yr + 3.92, 0.28, 0.28);
              }
            }
            for (let k = Math.floor((ix0 - r.x) / 10); k <= Math.floor((ix1 - r.x) / 10); k++) for (let j = 0; j < 6; j++) {
              const hh = hash(r.seed + 3, k * 8 + j, row);
              if (hh < 0.16) B.r('m3', r.x + k * 10 + hh * 25, yr + 0.85 + j * 0.62, 2 + hash(k, j, row) * 12, 0.28);
            }
          }
        }
      } else if (r.kind === 'sram' || r.kind === 'cam' || r.kind === 'rom') {
        const cell = r.kind === 'sram' ? G.SRAM : r.kind === 'cam' ? G.CAM : G.ROM;
        const nc = Math.floor(r.w / cell.w), nr = Math.floor(r.h / cell.h);
        const q0 = Math.max(0, Math.floor((ix0 - r.x) / cell.w)), q1 = Math.min(nc - 1, Math.floor((ix1 - r.x) / cell.w));
        const w0 = Math.max(0, Math.floor((iy0 - r.y) / cell.h)), w1 = Math.min(nr - 1, Math.floor((iy1 - r.y) / cell.h));
        if ((q1 - q0 + 1) * (w1 - w0 + 1) > budget) return -1;
        this.arrays.push({ r, cell, q0, q1, w0, w1, nr });
        for (let row = w0; row <= w1; row++) for (let q = q0; q <= q1; q++) {
          const x = r.x + q * cell.w, y = r.y + row * cell.h;
          if (r.kind === 'sram') G.sramCell(B, x, y, q & 1, row & 1, full);
          else if (r.kind === 'cam') G.camCell(B, x, y, q & 1, row & 1, full);
          else G.romCell(B, x, y, hash(r.seed, q, row) < 0.5, full);
          budget--;
          if (tlabels && r.kind === 'sram') {
            const mx = q & 1, my = row & 1, L = (u, v, t, c) => this.cellLabels.push([mx ? x + cell.w - u : x + u, my ? y + cell.h - v : y + v, t, c]);
            L(1.3, 1.98, 'WL', '#ff8f8f'); L(0.43, 1.45, 'BL', '#e9a8ff'); L(2.17, 0.5, '/BL', '#e9a8ff');
            L(1.12, 0.4, 'PU', '#ffd166'); L(1.48, 1.75, 'PU', '#ffd166'); L(0.43, 0.68, 'PD', '#7ae582'); L(2.17, 1.39, 'PD', '#7ae582');
            L(0.43, 1.92, 'AX', '#7ae582'); L(2.17, 1.92, 'AX', '#7ae582');
          } else if (labels && q === q0 + 1 && row === w0 + 1) {
            this.cellLabels.push([x + cell.w / 2, y + cell.h / 2, cell.name, '#ffe9a8']);
          }
        }
      }
      return budget;
    }

    drawPads(ctx, s, vr) {
      const S = this.padSize;
      for (const p of this.pads) {
        if (p.x > vr[2] || p.x + S < vr[0] || p.y > vr[3] || p.y + S < vr[1]) continue;
        ctx.fillStyle = '#7d828f';
        ctx.fillRect(p.x, p.y, S, S);
        ctx.fillStyle = '#5b606c';
        ctx.fillRect(p.x + 8, p.y + 8, S - 16, S - 16);
        if (s / this.dpr > 0.8) { // diodi ESD accanto al pad
          const horiz = p.side === 'top' || p.side === 'bottom';
          const ex = horiz ? p.x : p.side === 'left' ? p.x + S + 6 : p.x - 46;
          const ey = horiz ? (p.side === 'top' ? p.y + S + 6 : p.y - 46) : p.y;
          ctx.fillStyle = G.STYLE.pdiff; ctx.fillRect(ex, ey, horiz ? S : 18, horiz ? 18 : S);
          ctx.fillStyle = G.STYLE.ndiff; ctx.fillRect(ex + (horiz ? 0 : 22), ey + (horiz ? 22 : 0), horiz ? S : 18, horiz ? 18 : S);
        }
      }
    }

    drawPowerGrid(ctx, sc, vr) {
      const a = sc < 1 ? 0.2 : Math.max(0.035, 0.2 - 0.04 * (sc - 1));
      const FP = this.FP, P = 200, w = 16;
      for (const d of FP.dies || [{ x: 0, y: 0, w: FP.w, h: FP.h }]) {
        const x0 = d.x + 300, y0 = d.y + 300, x1 = d.x + d.w - 300, y1 = d.y + d.h - 300;
        ctx.fillStyle = `rgba(190,190,205,${a})`;
        for (let y = y0; y < y1; y += P) if (y + w > vr[1] && y < vr[3]) ctx.fillRect(x0, y, x1 - x0, w);
        ctx.fillStyle = `rgba(160,160,180,${a * 0.8})`;
        for (let x = x0; x < x1; x += P) if (x + w > vr[0] && x < vr[2]) ctx.fillRect(x + P / 2, y0, w, y1 - y0);
      }
    }

    drawClockTree(ctx) {
      ctx.strokeStyle = 'rgba(255,190,11,0.28)';
      ctx.lineCap = 'square';
      for (const e of this.clockEdges) {
        ctx.lineWidth = e.w;
        ctx.beginPath(); ctx.moveTo(e.a[0], e.a[1]); ctx.lineTo(e.b[0], e.b[1]); ctx.stroke();
      }
    }

    drawBusesStatic(ctx, s, vr) {
      const wireMode = BUS_PITCH * s >= 2.2;
      for (const id in this.buses) {
        const b = this.buses[id], bb = b.bbox;
        if (bb[0] > vr[2] || bb[2] < vr[0] || bb[1] > vr[3] || bb[3] < vr[1]) continue;
        if (!wireMode || b.bits === 1) {
          ctx.strokeStyle = 'rgba(225,185,85,0.30)';
          ctx.lineWidth = Math.max(b.width, 1.5 / s);
          ctx.lineJoin = 'miter';
          strokePoly(ctx, b.center, 0, 1);
        } else {
          ctx.strokeStyle = 'rgba(225,185,85,0.42)';
          ctx.lineWidth = BUS_WIRE;
          for (const w of b.wires) strokePoly(ctx, w, 0, 1);
        }
      }
    }

    // ---------------- overlay animati ----------------
    drawActivity(ctx, sim, T) {
      const sc = this.sCss(), cyc = Math.floor(T);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (sc * this.k < 4) {
        for (const r of this.regions) {
          const g = this.glow[r.blk] || 0;
          if (g < 0.02) continue;
          ctx.fillStyle = hexA(colOf(this.by[r.blk]), 0.38 * Math.min(1, g));
          ctx.fillRect(r.x, r.y, r.w, r.h);
        }
      } else {
        ctx.scale(this.k, this.k);
        // transistor che commutano: gate accesi nel ciclo corrente
        ctx.fillStyle = '#fff27a';
        const gt = this.gates, gb = this.gateBlk;
        let n = 0;
        for (let i = 0, k = 0; i < gt.length; i += 2, k++) {
          const g = this.glow[this.FP.blocks[gb[k]].id] || 0;
          if (g < 0.02) continue;
          if (hash(k, cyc, 5) < g * 0.35) { ctx.fillRect(gt[i] - 0.06, gt[i + 1], 0.3, 3.6); if (++n > 12000) break; }
        }
        // memorie: una wordline accesa + bitline che si scaricano
        for (const a of this.arrays) {
          const g = this.glow[a.r.blk] || 0;
          if (g < 0.03) continue;
          const row = Math.floor(hash(a.r.seed, cyc) * a.nr);
          if (row >= a.w0 && row <= a.w1) {
            const y = a.r.y + row * a.cell.h + (row & 1 ? a.cell.h - 1.85 - 0.18 : 1.85);
            ctx.fillStyle = `rgba(255,120,90,${Math.min(1, 0.5 + g)})`;
            ctx.fillRect(a.r.x + a.q0 * a.cell.w, y - 0.05, (a.q1 - a.q0 + 1) * a.cell.w, 0.28);
          }
          if (a.r.kind === 'sram') {
            ctx.fillStyle = `rgba(230,140,255,${0.25 * g})`;
            for (let q = a.q0; q <= a.q1; q++) {
              const x = a.r.x + q * a.cell.w;
              ctx.fillRect(x + (q & 1 ? a.cell.w - 0.58 : 0.28), a.r.y + a.w0 * a.cell.h, 0.3, (a.w1 - a.w0 + 1) * a.cell.h);
            }
          }
        }
      }
      if (sim.halted) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(0,0,10,0.35)';
        ctx.fillRect(300, 300, 9800, 5400);
      }
      ctx.restore();
    }

    parts(path) {
      const key = path.join(',');
      let p = this.partCache[key];
      if (p) return p;
      const ST = global.SignalTiming;
      p = { list: [], total: 0, onchip: false };
      for (const s of path) {
        const rev = s[0] === '-', name = rev ? s.slice(1) : s, bus = this.buses[name];
        const ns = bus ? bus.center.len * ST.NS_PER_UM : ST.OFFCHIP_NS;
        p.list.push({ bus, rev, a: p.total, b: p.total + ns });
        p.total += ns;
        if (bus) p.onchip = true;
      }
      this.partCache[key] = p;
      return p;
    }

    drawSignals(ctx, sim, T) {
      if (!this.layers.bus) return;
      const s = this.view.s, wireMode = BUS_PITCH * s >= 2.2, f = sim.freq, ST = global.SignalTiming;
      const KIND = global.RenderColors.KIND;
      const [vx0, vy0, vx1, vy1] = this.worldRect();
      let late = 0;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'miter';
      for (const pk of sim.packets) {
        const P = this.parts(pk.path);
        if (!P.onchip) continue;
        const st = ST.state(pk, T, f, P.total);
        if (!st) continue;
        if (st.multi && !st.arrived) late++;
        const col = st.multi ? global.RenderColors.MULTI : (KIND[pk.kind] || '#fff');
        const headNs = st.head * P.total, tailNs = st.tail * P.total;
        for (const part of P.list) {
          const b = part.bus;
          if (!b) continue;
          const bb = b.bbox;
          if (bb[0] > vx1 || bb[2] < vx0 || bb[1] > vy1 || bb[3] < vy0) continue;
          const span = part.b - part.a;
          const fr = (ns) => Math.max(0, Math.min(1, (ns - part.a) / span));
          const g0 = fr(part.a), g1 = fr(headNs), t0 = fr(tailNs);
          if (g1 <= 0) continue;
          const map = (u) => (part.rev ? 1 - u : u);
          const seg = (polyl, u0, u1) => (part.rev ? strokePoly(ctx, polyl, map(u1), map(u0)) : strokePoly(ctx, polyl, u0, u1));
          if (!wireMode || b.bits === 1) {
            ctx.globalAlpha = 0.18 * st.fade; ctx.strokeStyle = col; ctx.lineWidth = Math.max(b.width, 2 / s);
            seg(b.center, g0, g1);                          // traccia lasciata
            ctx.globalAlpha = 0.85 * st.fade; ctx.lineWidth = Math.max(b.width * 0.9, 3 / s);
            seg(b.center, t0, g1);                          // scia brillante
          } else {
            ctx.lineWidth = Math.max(BUS_WIRE, 1.2 / s);
            const id = pk.id || 0;
            for (let i = 0; i < b.wires.length; i++) {
              const one = hash(id, i, 3) < 0.5;             // il valore dei bit trasportati
              ctx.strokeStyle = col;
              ctx.globalAlpha = (one ? 0.9 : 0.12) * st.fade;
              seg(b.wires[i], t0, g1);
              ctx.globalAlpha = (one ? 0.2 : 0.04) * st.fade;
              seg(b.wires[i], g0, t0);
            }
          }
          if (g1 < 1 && st.fade > 0.5) {                     // testa del segnale
            const [hx, hy] = pointAt(b.center, map(g1));
            const rad = Math.max(b.width * 0.7, 7 / s);
            ctx.globalAlpha = 0.5; ctx.fillStyle = col;
            ctx.beginPath(); ctx.arc(hx, hy, rad, 0, 7); ctx.fill();
          }
        }
      }
      ctx.restore();
      this.ui.late = late;
    }

    // Tempo reale: occupazione media di ogni bus (frazione del tempo in cui porta un segnale)
    drawUtil(ctx) {
      if (!this.layers.bus) return;
      const util = this.ui.util || {}, s = this.view.s, wireMode = BUS_PITCH * s >= 2.2;
      const KIND = global.RenderColors.KIND;
      const [vx0, vy0, vx1, vy1] = this.worldRect();
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const n in util) {
        const u = util[n];
        if (u.v < 0.01) continue;
        const P = this.parts([n]);
        if (!P.onchip) continue;
        const col = KIND[u.kind] || '#fff', a = Math.min(1, u.v);
        for (const part of P.list) {
          const b = part.bus;
          if (!b) continue;
          const bb = b.bbox;
          if (bb[0] > vx1 || bb[2] < vx0 || bb[1] > vy1 || bb[3] < vy0) continue;
          ctx.strokeStyle = col;
          if (!wireMode || b.bits === 1) {
            ctx.globalAlpha = 0.2 + 0.7 * a; ctx.lineWidth = Math.max(b.width, 3 / s);
            strokePoly(ctx, b.center, 0, 1);
          } else {
            // ogni filo porta 1 la metà delle volte: in media è acceso a metà dell'occupazione
            ctx.lineWidth = Math.max(BUS_WIRE, 1.2 / s);
            for (let i = 0; i < b.wires.length; i++) {
              ctx.globalAlpha = 0.08 + 0.6 * a * (0.6 + 0.8 * hash(i, 5, 9));
              strokePoly(ctx, b.wires[i], 0, 1);
            }
          }
        }
      }
      ctx.restore();
      this.ui.late = 0;
    }
    drawClockRT(ctx, sim) {
      if (sim.halted) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = '#ffd34d'; ctx.globalAlpha = 0.45;
      for (const e of this.clockEdges) {
        ctx.lineWidth = e.w * 1.3;
        ctx.beginPath(); ctx.moveTo(e.a[0], e.a[1]); ctx.lineTo(e.b[0], e.b[1]); ctx.stroke();
      }
      ctx.restore();
    }

    drawClockPulses(ctx, sim, T) {
      if (sim.halted) return;
      const f = sim.freq, now = T / f, ST = global.SignalTiming, trail = ST.TRAIL_NS / ST.NS_PER_UM;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = '#ffd34d';
      ctx.lineCap = 'butt';
      let n = Math.floor(T), cnt = 0;
      while (cnt++ < 60) {
        const d = (now - n / f) / ST.NS_PER_UM;      // distanza percorsa dal fronte (µm)
        if (d - trail > this.clockMax) break;
        if (d >= 0) {
          for (const e of this.clockEdges) {
            const a = Math.max(e.d0, d - trail), b = Math.min(e.d1, d);
            if (b <= a) continue;
            const L = e.d1 - e.d0, u0 = (a - e.d0) / L, u1 = (b - e.d0) / L;
            ctx.globalAlpha = 0.75;
            ctx.lineWidth = e.w * 1.6;
            ctx.beginPath();
            ctx.moveTo(e.a[0] + (e.b[0] - e.a[0]) * u0, e.a[1] + (e.b[1] - e.a[1]) * u0);
            ctx.lineTo(e.a[0] + (e.b[0] - e.a[0]) * u1, e.a[1] + (e.b[1] - e.a[1]) * u1);
            ctx.stroke();
          }
        }
        n--;
      }
      ctx.restore();
    }

    // ---------------- etichette e HUD ----------------
    drawLabels(ctx) {
      const sc = this.sCss(), dpr = this.dpr;
      const pill = (text, px, py, size, alpha, col = '#fff', bg = 'rgba(5,8,16,0.72)') => {
        ctx.font = `600 ${size}px system-ui, Segoe UI, sans-serif`;
        const w = ctx.measureText(text).width;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = bg;
        ctx.fillRect(px - w / 2 - 5 * dpr, py - size * 0.85, w + 10 * dpr, size * 1.25);
        ctx.fillStyle = col;
        ctx.fillText(text, px - w / 2, py);
        ctx.globalAlpha = 1;
        return w;
      };
      // titoli dei gruppi (core, banchi L2): solo nella vista più lontana
      const f0 = this.fitScale / dpr, aGrp = this.FP.groups ? 1 - smooth(f0 * 1.4, f0 * 2.4, sc) : 0;
      if (aGrp > 0.02) {
        for (const g of this.FP.groups) {
          const [x0, y0] = this.toScreen(g.rect[0], g.rect[1]), [x1, y1] = this.toScreen(g.rect[0] + g.rect[2], g.rect[1] + g.rect[3]);
          const size = Math.max(11 * dpr, Math.min(20 * dpr, (x1 - x0) / (g.label.length * 0.6)));
          pill(g.label, (x0 + x1) / 2, (y0 + y1) / 2 + size * 0.35, size, aGrp, '#fff');
        }
      }
      // nome di ogni die del package (chiplet), sopra il die
      if (this.FP.dies) {
        const aDie = 1 - smooth(f0 * 3, f0 * 6, sc);
        if (aDie > 0.02) for (const d of this.FP.dies) {
          const [x0, y0] = this.toScreen(d.x, d.y), [x1] = this.toScreen(d.x + d.w, d.y);
          const size = Math.max(11 * dpr, Math.min(16 * dpr, (x1 - x0) / (d.label.length * 0.6)));
          pill(d.label, (x0 + x1) / 2, y0 - 6 * dpr, size, aDie, '#ffd166', 'rgba(5,8,16,0.85)');
        }
      }
      // titoli delle sezioni
      const aBlk = (1 - smooth(0.7, 2.2, sc * this.k)) * (this.FP.groups ? 1 - aGrp : 1);
      if (aBlk > 0.02) {
        for (const b of this.FP.blocks) {
          const rc = b.rects.reduce((m, r) => (r[2] * r[3] > m[2] * m[3] ? r : m));
          const [x0, y0] = this.toScreen(rc[0], rc[1]), [x1, y1] = this.toScreen(rc[0] + rc[2], rc[1] + rc[3]);
          const w = x1 - x0, size = Math.max(10 * dpr, Math.min(22 * dpr, w / (b.label.length * 0.62)));
          if (w < 40 * dpr || x1 < 0 || x0 > this.W || y1 < 0 || y0 > this.H) continue;
          if (b.group && y1 - y0 < size * 1.1) continue;
          pill(b.label, (x0 + x1) / 2, (y0 + y1) / 2 + size * 0.35, size, aBlk, '#fff');
        }
      }
      // sottosezioni
      const aReg = smooth(0.35, 0.8, sc * this.k) * (1 - smooth(7, 12, sc * this.k));
      if (aReg > 0.02) {
        const size = 11 * dpr;
        for (const r of this.regions) {
          const [x0, y0] = this.toScreen(r.x, r.y), [x1, y1] = this.toScreen(r.x + r.w, r.y + r.h);
          if (x1 < 0 || x0 > this.W || y1 < 0 || y0 > this.H) continue;
          if (x1 - x0 < r.label.length * 7 * dpr || y1 - y0 < 18 * dpr) continue;
          const cx = Math.min(Math.max((x0 + x1) / 2, x0 + 60 * dpr), x1 - 60 * dpr);
          const cy = Math.min(Math.max((y0 + y1) / 2, y0 + 20 * dpr, 20 * dpr), y1 - 8 * dpr, this.H - 20 * dpr);
          pill(r.label, cx, cy, size, aReg, '#e8f0ff');
        }
      }
      // nomi dei bus
      const aBus = smooth(f0 * 1.2, f0 * 2, sc) * (1 - smooth(2, 4, sc));
      if (aBus > 0.02 && this.layers.bus) {
        const size = 10 * dpr;
        for (const id in this.buses) {
          const b = this.buses[id], pts = this.FP.buses[id].pts;
          let best = null, bl = 0;
          for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (l > bl) { bl = l; best = i; } }
          if (bl * this.view.s < b.name.length * 7 * dpr) continue;
          const m = [(pts[best][0] + pts[best - 1][0]) / 2, (pts[best][1] + pts[best - 1][1]) / 2];
          const [px, py] = this.toScreen(m[0], m[1]);
          pill(`${b.name} · ${b.bits} fili`, px, py, size, aBus * 0.9, '#f3d58a', 'rgba(30,22,5,0.75)');
        }
      }
    }

    drawHUD(ctx, sim, T) {
      const dpr = this.dpr, sc = this.sCss();
      ctx.font = `${12 * dpr}px system-ui, Segoe UI, sans-serif`;
      // percorso nella gerarchia (al centro della vista)
      const h = this.hitTest(this.W / 2, this.H / 2);
      const crumbs = [this.FP.short || 'Die P6'], k = this.k, sck = sc * k;
      if (h && h.block) {
        const grp = h.block.group && this.FP.groups.find((g) => g.id === h.block.group);
        if (grp) crumbs.push(grp.label);
        crumbs.push(h.block.label);
        if (h.region && sck > 0.35) crumbs.push(h.region.label);
        if (h.region && sck >= 4) crumbs.push(this.cellAt(h.region.v || h.region, h.wx / k, h.wy / k));
      } else if (h && h.pad) crumbs.push(h.label);
      const [vx0, vy0, vx1, vy1] = this.worldRect();
      const fmtL = (um) => (um >= 1000 ? (um / 1000).toFixed(2) + ' mm' : um >= 1 ? um.toFixed(um < 10 ? 1 : 0) + ' µm' : (um * 1000).toFixed(0) + ' nm');
      const lines = [crumbs.join('  ›  '), `campo visivo ${fmtL(vx1 - vx0)} × ${fmtL(vy1 - vy0)} · ingrandimento ${(sc * 1000 / 3.78).toFixed(sc < 1 ? 1 : 0)}×`];
      ctx.fillStyle = 'rgba(5,8,16,0.8)';
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20 * dpr;
      ctx.fillRect(10 * dpr, 10 * dpr, bw, 44 * dpr);
      ctx.fillStyle = '#fff'; ctx.fillText(lines[0], 20 * dpr, 28 * dpr);
      ctx.fillStyle = '#9aa6bf'; ctx.fillText(lines[1], 20 * dpr, 46 * dpr);
      // livello di dettaglio
      const lod = sck < 0.6 ? 'vista d\'insieme' : sck < 4 ? 'struttura delle sezioni' : sck < 12 ? 'celle e transistor' : 'tutti gli strati (contatti, metal 1-3)';
      ctx.fillStyle = 'rgba(5,8,16,0.8)';
      const lw = ctx.measureText(lod).width + 20 * dpr;
      ctx.fillRect(10 * dpr, 58 * dpr, lw, 22 * dpr);
      ctx.fillStyle = '#4cc9f0'; ctx.fillText(lod, 20 * dpr, 74 * dpr);
      if (this.detailFailed) { ctx.fillStyle = '#ffbe0b'; ctx.fillText('(dettaglio ridotto: zooma ancora per vedere tutto)', lw + 18 * dpr, 74 * dpr); }
      // barra di scala
      const target = 140 * dpr / this.view.s;
      const nice = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((x) => x >= target * 0.6) || 5000;
      const px = nice * this.view.s, y = this.H - 22 * dpr, x = 20 * dpr;
      ctx.fillStyle = 'rgba(5,8,16,0.8)'; ctx.fillRect(x - 8 * dpr, y - 24 * dpr, px + 90 * dpr, 34 * dpr);
      ctx.fillStyle = '#fff'; ctx.fillRect(x, y, px, 3 * dpr); ctx.fillRect(x, y - 6 * dpr, 2 * dpr, 9 * dpr); ctx.fillRect(x + px - 2 * dpr, y - 6 * dpr, 2 * dpr, 9 * dpr);
      ctx.fillText(fmtL(nice), x + px + 8 * dpr, y + 4 * dpr);
      if (sck >= 4) { ctx.fillStyle = '#9aa6bf'; ctx.fillText(this.FP.gateLabel || 'gate = 0.18 µm', x, y - 10 * dpr); }
      // fuori dal chip
      // fuori dal chip: colonna sotto la minimappa
      const off = this.FP.offchip || [['Northbridge', 'NB'], ['RAM', 'RAM'], ['GPU (AGP)', 'PIX'], ['Disco', 'DISK']];
      const [mx0, my0, mw, mh] = this.minimapRect();
      let oy = my0 + mh + 8 * dpr;
      ctx.fillStyle = 'rgba(5,8,16,0.8)'; ctx.fillRect(mx0, oy, mw, 20 * dpr);
      ctx.fillStyle = '#9aa6bf'; ctx.fillText('fuori dal chip:', mx0 + 6 * dpr, oy + 14 * dpr);
      oy += 22 * dpr;
      for (const [name, id] of off) {
        const g = Math.min(1, (this.glow[id] || 0) + (id === 'PIX' ? (this.glow.TNL || 0) : 0));
        ctx.fillStyle = `rgba(${g > 0.05 ? '30,80,60' : '20,24,34'},0.9)`;
        ctx.fillRect(mx0, oy, mw, 20 * dpr);
        ctx.fillStyle = g > 0.05 ? '#7ae582' : '#6c7590';
        ctx.fillText((g > 0.05 ? '● ' : '○ ') + name, mx0 + 6 * dpr, oy + 14 * dpr);
        oy += 22 * dpr;
      }
      // violazioni di timing
      if (this.ui.late) {
        const msg = `⏳ ${this.ui.late} segnali in volo non stanno in un ciclo (${(1000 / sim.freq).toFixed(0)} ps): gli stadi li aspettano per più cicli e la CPU rallenta`;
        const w = ctx.measureText(msg).width + 20 * dpr;
        ctx.fillStyle = 'rgba(60,35,0,0.92)'; ctx.fillRect((this.W - w) / 2, 10 * dpr, w, 26 * dpr);
        ctx.fillStyle = '#ffc46b'; ctx.fillText(msg, (this.W - w) / 2 + 10 * dpr, 28 * dpr);
      }
      this.drawMinimap(ctx);
      // descrizione al passaggio del mouse
      if (this.hover && this.mouse && this.hover.block) {
        const r = this.hover.region;
        const t1 = this.hover.block.label + (r ? ' · ' + r.label : '');
        ctx.font = `600 ${12 * dpr}px system-ui`;
        const w = ctx.measureText(t1).width + 16 * dpr;
        let [mx, my] = this.mouse; mx += 14 * dpr; my += 18 * dpr;
        if (mx + w > this.W) mx = this.W - w - 4;
        ctx.fillStyle = 'rgba(5,8,16,0.88)'; ctx.fillRect(mx, my, w, 22 * dpr);
        ctx.fillStyle = '#fff'; ctx.fillText(t1, mx + 8 * dpr, my + 15 * dpr);
      }
    }

    cellAt(r, x, y) {
      if (r.kind === 'sram') return G.SRAM.name;
      if (r.kind === 'cam') return G.CAM.name;
      if (r.kind === 'rom') return G.ROM.name;
      if (r.kind === 'logic' || r.kind === 'dp' || r.kind === 'strip') {
        const row = Math.floor((y - r.y) / G.ROW_H), c = Math.floor((x - r.x) / G.CHUNK);
        const seed = r.kind === 'dp' ? r.seed * 131 : r.seed * 131 + row + 1;
        const lx = x - r.x - c * G.CHUNK;
        for (const cl of G.chunkCells(seed, c)) if (lx >= cl.x && lx < cl.x + cl.t.w) return `cella ${cl.t.name} (riga ${row + 1})`;
      }
      return r.label;
    }

    minimapRect() { const dpr = this.dpr, w = Math.min(150 * dpr, this.W * 0.2), h = w * this.FP.h / this.FP.w; return [this.W - w - 10 * dpr, 10 * dpr, w, h]; }
    inMinimap(px, py) { const [x, y, w, h] = this.minimapRect(); return px >= x && px <= x + w && py >= y && py <= y + h; }
    minimapNav(px, py) {
      const [x, y, w, h] = this.minimapRect();
      this.view.cx = Math.max(0, Math.min(this.FP.w, (px - x) / w * this.FP.w));
      this.view.cy = Math.max(0, Math.min(this.FP.h, (py - y) / h * this.FP.h));
      this.target = null;
    }
    drawMinimap(ctx) {
      const [x, y, w, h] = this.minimapRect();
      if (!this.minimap) {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const m = c.getContext('2d'), k = w / this.FP.w;
        m.fillStyle = '#0c0f15'; m.fillRect(0, 0, w, h);
        for (const r of this.regions) { m.fillStyle = FAR[r.kind][1]; m.fillRect(r.x * k, r.y * k, r.w * k, r.h * k); }
        this.minimap = c;
      }
      ctx.globalAlpha = 0.92;
      ctx.drawImage(this.minimap, x, y);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#4a4e5a'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
      const [vx0, vy0, vx1, vy1] = this.worldRect(), k = w / this.FP.w;
      const rx = x + Math.max(0, vx0) * k, ry = y + Math.max(0, vy0) * k;
      const rw = Math.max(3, (Math.min(this.FP.w, vx1) - Math.max(0, vx0)) * k), rh = Math.max(3, (Math.min(this.FP.h, vy1) - Math.max(0, vy0)) * k);
      ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 2; ctx.strokeRect(rx, ry, rw, rh);
    }
  }

  // ---------------- utilità geometriche ----------------
  function poly(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, len: cum[cum.length - 1] || 1 };
  }
  // Polilinea parallela a distanza o (angoli a 90°: spostamento = o·(n_in + n_out)).
  function offsetPolyline(pts, o) {
    const n = pts.length, out = [];
    const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
    for (let i = 0; i < n; i++) {
      const nin = i > 0 ? nrm(pts[i - 1], pts[i]) : null, nout = i < n - 1 ? nrm(pts[i], pts[i + 1]) : null;
      let ox, oy;
      if (nin && nout && Math.abs(nin[0] * nout[0] + nin[1] * nout[1]) < 0.5) { ox = nin[0] + nout[0]; oy = nin[1] + nout[1]; }
      else { const m = nout || nin; ox = m[0]; oy = m[1]; }
      out.push([pts[i][0] + o * ox, pts[i][1] + o * oy]);
    }
    return out;
  }
  function pointAt(p, u) {
    const d = Math.max(0, Math.min(1, u)) * p.len, c = p.cum;
    let i = 1;
    while (i < c.length - 1 && c[i] < d) i++;
    const a = p.pts[i - 1], b = p.pts[i] || a, k = (d - c[i - 1]) / ((c[i] - c[i - 1]) || 1);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  function strokePoly(ctx, p, u0, u1) {
    if (u1 <= u0) return;
    const d0 = u0 * p.len, d1 = u1 * p.len;
    ctx.beginPath();
    const a = pointAt(p, u0);
    ctx.moveTo(a[0], a[1]);
    for (let i = 1; i < p.pts.length - 1; i++) if (p.cum[i] > d0 && p.cum[i] < d1) ctx.lineTo(p.pts[i][0], p.pts[i][1]);
    const b = pointAt(p, u1);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1, 7), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
  }
  function fmtF(f) { return f < 1 ? f.toFixed(3).replace(/0+$/, '') : f.toFixed(f % 1 ? 1 : 0); }

  DieRenderer.KIND_INFO = KIND_INFO;
  global.DieRenderer = DieRenderer;
})(window);
