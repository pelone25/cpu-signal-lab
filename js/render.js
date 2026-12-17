/*
 * Renderer su <canvas>. Disegna scheda, die, fili, blocchi con bagliore di attività,
 * contenuti live (ROB, RS, registri, cache...), pacchetti in movimento e oscilloscopio.
 * T = tempo di simulazione in cicli (con parte frazionaria) per un'animazione fluida.
 */
(function (global) {
  'use strict';

  const CAT = {
    front: '#3a86ff', ooo: '#9b5de5', exec: '#fb8500', mem: '#06d6a0',
    io: '#8d99ae', gpu: '#2ec4b6', clock: '#ffbe0b', info: '#5c677d',
  };
  const MULTI_COL = '#ffa62b';   // segnale che richiede più di un ciclo
  const KIND = {
    inst: '#4cc9f0', wb: '#a0c4ff', wp: '#ff6b6b', load: '#7ae582', store: '#ffb703',
    miss: '#ff4d6d', fill: '#c7f464', agp: '#ffd60a', gpu: '#80ffdb', dma: '#c77dff',
    irq: '#f72585', flush: '#ff2a2a', ctrl: '#e0e1dd',
  };
  const KIND_LABEL = {
    inst: 'istruzioni / µop', wb: 'risultati (writeback)', wp: 'percorso sbagliato (speculativo)',
    load: 'lettura dati', store: 'scrittura dati', miss: 'richiesta dopo un miss',
    fill: 'dati che tornano (linea di cache)', agp: 'comandi verso la GPU (AGP)', gpu: 'lavoro interno GPU',
    dma: 'DMA disco → RAM', irq: 'interrupt', flush: 'redirect dopo salto sbagliato', ctrl: 'predizione salto',
  };
  const OPCOL = {
    int: '#4cc9f0', branch: '#e0e1dd', load: '#7ae582', store: '#ffb703', fpadd: '#f15bb5',
    fpmul: '#f15bb5', fpdiv: '#d00000', simd: '#fee440', hlt: '#8d99ae',
  };
  // segmenti che stanno sulla scheda madre / scheda video (non sul die)
  const OFFCHIP = /^(fsb|nb_|ich_|disk_|agp_|tnl_|setup_|pix_|vram_|dac_|clk$)/;
  const REGN = ['EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP', 'ESP'];

  class Renderer {
    constructor(canvas, layout) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.setLayout(layout);
      this.glow = {};
      this.hover = null;
      this.selected = null;
      this.ui = {};
    }

    setLayout(L) {
      this.L = L;
      this.by = {};
      for (const b of L.blocks) this.by[b.id] = b;
      this.pathCache = {};
      this.resize();
    }

    resize() {
      const L = this.L, cv = this.cv, dpr = window.devicePixelRatio || 1;
      const w = cv.parentElement.clientWidth;
      const h = w * L.height / L.width;
      cv.style.width = w + 'px';
      cv.style.height = h + 'px';
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      this.scale = (w * dpr) / L.width;
      this.cssScale = w / L.width;
    }

    // Accumula l'attività di un ciclo nel bagliore dei blocchi.
    absorb(act) {
      const g = this.glow;
      for (const k in g) g[k] *= 0.6;
      for (const k in act) g[k] = (g[k] || 0) + 0.4 * Math.min(1, act[k]);
    }

    blockAt(px, py) {
      const x = px / this.cssScale, y = py / this.cssScale;
      for (let i = this.L.blocks.length - 1; i >= 0; i--) {
        const b = this.L.blocks[i];
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b;
      }
      return null;
    }

    // ---------- percorsi ----------
    getPath(arr) {
      const key = arr.join(',');
      let p = this.pathCache[key];
      if (p) return p;
      let pts = [], travel = 0;
      const ST = global.SignalTiming;
      for (const s of arr) {
        const name = s[0] === '-' ? s.slice(1) : s;
        let seg = this.L.segs[name];
        if (!seg) { console.warn('segmento mancante', s); continue; }
        if (s[0] === '-') seg = seg.slice().reverse();
        let l = 0;
        for (let i = 1; i < seg.length; i++) l += Math.hypot(seg[i][0] - seg[i - 1][0], seg[i][1] - seg[i - 1][1]);
        // nello schema 1 px ≈ 10 µm di silicio; i segmenti fuori dal chip hanno ritardo di pista fisso
        travel += (this.L.offchipRe || OFFCHIP).test(name) ? ST.OFFCHIP_NS : l * (this.L.umPerPx || 10) * ST.NS_PER_UM;
        pts = pts.concat(seg);
      }
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      p = { pts, cum, len: cum[cum.length - 1] || 1, travel };
      this.pathCache[key] = p;
      return p;
    }
    at(p, u) {
      const d = Math.max(0, Math.min(1, u)) * p.len, c = p.cum;
      let i = 1;
      while (i < c.length - 1 && c[i] < d) i++;
      const a = p.pts[i - 1], b = p.pts[i] || a, sl = (c[i] - c[i - 1]) || 1, k = (d - c[i - 1]) / sl;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    }

    // ---------- disegno ----------
    draw(sim, T, cps) {
      const ctx = this.ctx, L = this.L;
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
      ctx.fillStyle = '#0b1a14';
      ctx.fillRect(0, 0, L.width, L.height);
      this.drawBoard(ctx, T);
      this.drawWires(ctx);
      for (const b of L.blocks) this.drawBlock(ctx, b, sim, T);
      this.drawOverlays(ctx, sim, T);
      if (this.ui.rt) { this.drawUtil(ctx); this.drawClockRT(ctx, sim); }
      else { this.drawPackets(ctx, sim, T, cps); this.drawClock(ctx, sim, T, cps); }
      this.drawScope(ctx, sim, T);
      if (this.hover) this.drawTooltip(ctx, this.hover);
    }

    drawBoard(ctx) {
      const L = this.L;
      // trama del PCB
      ctx.strokeStyle = 'rgba(80,160,110,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x < L.width; x += 20) { ctx.moveTo(x, 0); ctx.lineTo(x, L.height); }
      for (let y = 0; y < L.height; y += 20) { ctx.moveTo(0, y); ctx.lineTo(L.width, y); }
      ctx.stroke();
      // die
      const d = L.die;
      ctx.fillStyle = '#101522';
      ctx.strokeStyle = '#c9a227';
      ctx.lineWidth = 3;
      roundRect(ctx, d.x, d.y, d.w, d.h, 10); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(201,162,39,0.75)';
      ctx.font = '600 11px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(d.label, d.x + 14, d.y + d.h - 4 + 16);
      // scheda video (passo 1)
      for (const g of L.gpuCard ? [L.gpuCard] : L.cards || []) {
        ctx.fillStyle = '#0d2621';
        ctx.strokeStyle = '#2ec4b6aa';
        ctx.lineWidth = 2;
        roundRect(ctx, g.x, g.y, g.w, g.h, 8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#2ec4b6';
        ctx.font = '600 11px ui-monospace, Consolas, monospace';
        ctx.fillText(g.label, g.x + 10, g.y + 18);
      }
      // etichette dei bus
      ctx.fillStyle = 'rgba(200,220,210,0.55)';
      ctx.font = '10px ui-monospace, Consolas, monospace';
      for (const l of L.labels) { ctx.textAlign = l.align || 'center'; ctx.fillText(l.text, l.x, l.y); }
      ctx.textAlign = 'left';
    }

    drawWires(ctx) {
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      for (const k in this.L.segs) {
        const s = this.L.segs[k];
        const offChip = this.L.offchipRe ? this.L.offchipRe.test(k) : k === 'fsb' || k.startsWith('nb') || k.startsWith('ich') || k.startsWith('disk') || k === 'clk';
        ctx.strokeStyle = offChip ? 'rgba(201,162,39,0.35)' : 'rgba(150,170,210,0.16)';
        ctx.lineWidth = k === 'fsb' ? 4 : 2;
        ctx.beginPath();
        ctx.moveTo(s[0][0], s[0][1]);
        for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]);
        ctx.stroke();
      }
    }

    drawBlock(ctx, b, sim, T) {
      const g = Math.min(1, this.glow[b.id] || 0);
      const col = CAT[b.cat] || '#888';
      const halted = sim.halted && this.isCore(b);
      ctx.fillStyle = '#121826';
      roundRect(ctx, b.x, b.y, b.w, b.h, 6);
      ctx.fill();
      ctx.fillStyle = hexA(col, halted ? 0.04 : 0.10 + 0.45 * g);
      ctx.fill();
      ctx.strokeStyle = hexA(col, halted ? 0.25 : 0.45 + 0.55 * g);
      ctx.lineWidth = b.id === this.selected ? 3 : 1.5;
      if (b.id === this.selected) ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      // titolo
      ctx.fillStyle = halted ? 'rgba(230,235,245,0.45)' : '#e8edf7';
      ctx.font = '600 12px system-ui, Segoe UI, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(b.label, b.x + 7, b.y + 15);
      if (b.sub) {
        ctx.fillStyle = 'rgba(190,200,220,0.65)';
        ctx.font = '10px system-ui, Segoe UI, sans-serif';
        ctx.fillText(b.sub, b.x + 7, b.y + 28);
      }
      const fn = b.painter ? this['p_' + b.painter] : this['c_' + b.id] || (Sim.EXEC_UNITS.includes(b.id) ? this.c_exec : null);
      if (fn) { ctx.save(); fn.call(this, ctx, b, sim, T, g); ctx.restore(); }
    }

    isCore(b) {
      const c = this.L.core;
      return b.x >= c.x && b.y >= c.y && b.x + b.w <= c.x + c.w + 1 && b.y + b.h <= c.y + c.h + 1 || b.id === 'ITLB';
    }

    // ---------- contenuti dei blocchi ----------
    c_FETCH(ctx, b, sim) {
      const q = sim.fetchQ.slice(0, 6);
      q.forEach((ins, i) => chip(ctx, b.x + 7 + (i % 3) * 50, b.y + 36 + Math.floor(i / 3) * 20, 46, ins.mn, OPCOL[ins.op], ins.wp));
      if (sim.now < sim.fe.stallUntil && !sim.halted) {
        const why = { icache: sim.tcBuild !== undefined ? 'miss TC' : 'miss L1I: attesa', mispredict: 'redirect…', irq: 'risveglio' }[sim.fe.stallReason] || 'stallo';
        ctx.fillStyle = '#ff8fa3'; ctx.font = '600 10px system-ui';
        ctx.fillText('⏸ ' + why, b.x + b.w - 8 - ctx.measureText('⏸ ' + why).width, b.y + 27);
      }
    }
    c_DEC(ctx, b, sim) {
      sim.decQ.slice(0, 6).forEach((ins, i) => chip(ctx, b.x + 7 + (i % 3) * 50, b.y + 36 + Math.floor(i / 3) * 20, 46, ins.mn, OPCOL[ins.op], ins.wp));
    }
    // passo 3: la coda delle µop prende il posto del decoder; il decoder x86 lavora solo sui miss
    p_uq(ctx, b, sim) { this.c_DEC(ctx, b, sim); }
    p_xdec(ctx, b, sim) {
      ctx.font = '600 10px system-ui';
      if (sim.tcBuild > 0 || (sim.fe.stallReason === 'icache' && sim.now < sim.fe.stallUntil)) {
        ctx.fillStyle = '#ffd166';
        ctx.fillText(sim.tcBuild > 0 ? `costruisce traccia: ${sim.tcBuild} µop` : 'aspetta codice da L2', b.x + 7, b.y + 48);
      } else { ctx.fillStyle = 'rgba(200,210,230,0.5)'; ctx.fillText('spento (trace cache hit)', b.x + 7, b.y + 48); }
    }
    c_ROB(ctx, b, sim) {
      const n = sim.cpu.robSize, cw = (b.w - 14) / n, y = b.y + 36, h = 34;
      const bySlot = {};
      for (const ins of sim.rob) bySlot[ins.slot] = ins;
      for (let i = 0; i < n; i++) {
        const ins = bySlot[i], x = b.x + 7 + i * cw;
        let c = 'rgba(255,255,255,0.05)';
        if (ins) c = ins.state === 'done' ? '#2dc653' : ins.state === 'ex' ? '#fb8500' : '#3a86ff';
        ctx.fillStyle = c;
        ctx.fillRect(x + 1, y, cw - 2, h);
        if (ins && ins.wp) { ctx.strokeStyle = '#ff2a2a'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y, cw - 2, h); }
        if (ins && cw > 13) {
          ctx.save(); ctx.translate(x + cw / 2 + 3, y + h - 3); ctx.rotate(-Math.PI / 2);
          ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.font = '700 8px ui-monospace, Consolas, monospace';
          ctx.fillText(ins.mn.slice(0, 5), 0, 0); ctx.restore();
        }
      }
      const head = sim.rob.length ? sim.rob[0].slot : sim.robTail;
      const mark = (slot, txt, col) => {
        const x = b.x + 7 + slot * cw + cw / 2;
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y + h + 2); ctx.lineTo(x - 4, y + h + 8); ctx.lineTo(x + 4, y + h + 8); ctx.fill();
        ctx.font = '9px system-ui'; ctx.textAlign = 'center'; ctx.fillText(txt, x, y + h + 17 > b.y + b.h ? y - 3 : y + h + 17); ctx.textAlign = 'left';
      };
      mark(head, 'testa', '#2dc653');
      mark(sim.robTail, 'coda', '#9b5de5');
      ctx.fillStyle = 'rgba(220,225,240,0.8)'; ctx.font = '10px system-ui';
      ctx.textAlign = 'right'; ctx.fillText(`${sim.rob.length}/${n} occupate`, b.x + b.w - 8, b.y + 15); ctx.textAlign = 'left';
    }
    c_RS(ctx, b, sim) {
      const n = sim.cpu.rsSize, cw = (b.w - 14) / n;
      for (let i = 0; i < n; i++) {
        const ins = sim.rs[i], x = b.x + 7 + i * cw, y = b.y + 38;
        ctx.fillStyle = ins ? hexA(OPCOL[ins.op], ins.wp ? 0.35 : 0.8) : 'rgba(255,255,255,0.05)';
        ctx.fillRect(x + 1, y, cw - 2, 32);
        if (ins) {
          const ready = (!ins.dep || ['done', 'ret', 'flushed'].includes(ins.dep.state)) && (!ins.dep2 || ['done', 'ret', 'flushed'].includes(ins.dep2.state));
          ctx.strokeStyle = ready ? '#2dc653' : 'rgba(0,0,0,0.6)'; ctx.lineWidth = ready ? 2 : 1;
          ctx.strokeRect(x + 1, y, cw - 2, 32);
          ctx.save(); ctx.translate(x + cw / 2 + 3, y + 30); ctx.rotate(-Math.PI / 2);
          ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.font = '700 8px ui-monospace, Consolas, monospace';
          ctx.fillText(ins.mn.slice(0, 5), 0, 0); ctx.restore();
        }
      }
      ctx.fillStyle = 'rgba(220,225,240,0.8)'; ctx.font = '10px system-ui'; ctx.textAlign = 'right';
      ctx.fillText(`${sim.rs.length}/${n}`, b.x + b.w - 8, b.y + 15); ctx.textAlign = 'left';
    }
    c_RF(ctx, b, sim, T) {
      ctx.font = '9px ui-monospace, Consolas, monospace';
      for (let i = 0; i < 8; i++) {
        const x = b.x + 7 + (i % 2) * 76, y = b.y + 26 + Math.floor(i / 2) * 13;
        const fresh = !sim.lastReg.fp && sim.lastReg.i === i && T - sim.lastReg.t < 1.5;
        ctx.fillStyle = fresh ? '#fee440' : 'rgba(200,210,230,0.75)';
        ctx.fillText(REGN[i] + ' ' + sim.regs[i].toString(16).padStart(8, '0'), x, y + 9);
      }
      const fi = sim.lastReg.fp && T - sim.lastReg.t < 1.5 ? sim.lastReg.i : -1;
      ctx.fillStyle = fi >= 0 ? '#f15bb5' : 'rgba(200,210,230,0.5)';
      const k = fi >= 0 ? fi : 0;
      ctx.fillText(`ST${k} ${sim.fregs[k].toPrecision(6)}`, b.x + 7, b.y + 77);
    }
    c_RET(ctx, b, sim) {
      ctx.fillStyle = '#c9f7d3'; ctx.font = '600 18px ui-monospace, Consolas, monospace';
      ctx.fillText(fmtInt(sim.stats.retired), b.x + 8, b.y + 52);
      ctx.fillStyle = 'rgba(200,210,230,0.7)'; ctx.font = '10px system-ui';
      ctx.fillText('istruzioni ritirate', b.x + 8, b.y + 68);
    }
    c_exec(ctx, b, sim, T) {
      const list = sim.exec.filter((i) => i.unit === b.id && i.state === 'ex');
      list.sort((a, c) => c.issueAt - a.issueAt);
      list.slice(0, 3).forEach((ins, k) => {
        const y = b.y + 36 + k * 20;
        chip(ctx, b.x + 7, y, 52, ins.mn, OPCOL[ins.op], ins.wp);
        const p = Math.max(0, Math.min(1, (T - ins.issueAt) / (ins.doneAt - ins.issueAt)));
        ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(b.x + 64, y + 5, b.w - 72, 6);
        ctx.fillStyle = ins.wp ? '#ff6b6b' : OPCOL[ins.op]; ctx.fillRect(b.x + 64, y + 5, (b.w - 72) * p, 6);
        if (ins.op === 'load' && ins.mem !== 'L1') {
          ctx.fillStyle = '#ff8fa3'; ctx.font = '8px system-ui';
          ctx.fillText(ins.mem === 'RAM' ? 'aspetta RAM' : 'aspetta L2', b.x + 64, y + 20);
        }
      });
      if (list.length > 3) { ctx.fillStyle = '#ccc'; ctx.font = '9px system-ui'; ctx.fillText(`+${list.length - 3} in volo`, b.x + 7, b.y + b.h - 4); }
      if (b.id === 'FPU' && sim.fpdivBusyUntil > sim.now) {
        ctx.fillStyle = '#ff6b6b'; ctx.font = '600 9px system-ui'; ctx.fillText('FDIV: occupata', b.x + 60, b.y + 15);
      }
    }
    cacheGrid(ctx, b, g, cols, rows, y0, seed) {
      const cw = (b.w - 14) / cols, ch = Math.min(10, (b.h - (y0 - b.y) - 22) / rows);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const h = hash(r * 131 + c * 7 + seed + Math.floor(this.ui.T || 0) * 17);
        const lit = h < g * 0.6;
        ctx.fillStyle = lit ? 'rgba(6,214,160,0.85)' : 'rgba(6,214,160,0.12)';
        ctx.fillRect(b.x + 7 + c * cw, y0 + r * ch, cw - 1.5, ch - 1.5);
      }
    }
    c_L1I(ctx, b, sim, T, g) { this.cacheGrid(ctx, b, g, 16, 3, b.y + 36, 1); this.rate(ctx, b, 1 - sim.stats.l1iMiss / Math.max(1, sim.stats.l1iAcc), sim.stats.l1iAcc); }
    c_L1D(ctx, b, sim, T, g) {
      this.cacheGrid(ctx, b, g, 16, 6, b.y + 36, 2);
      this.rate(ctx, b, sim.stats.l1dHit / Math.max(1, sim.stats.l1dAcc), sim.stats.l1dAcc);
      const out = sim.mshrList.filter((t) => t > sim.now).length;
      ctx.fillStyle = out ? '#ff8fa3' : 'rgba(200,210,230,0.6)'; ctx.font = '9px system-ui';
      ctx.fillText(`miss in corso: ${out}/${sim.cpu.mshr}`, b.x + 7, b.y + b.h - 6);
      if (sim.trace.length && sim.trace[sim.trace.length - 1].miss) { ctx.strokeStyle = '#ff4d6d'; ctx.lineWidth = 3; roundRect(ctx, b.x, b.y, b.w, b.h, 6); ctx.stroke(); }
    }
    c_L2(ctx, b, sim, T, g) {
      this.cacheGrid(ctx, b, g, 8, 28, b.y + 40, 3);
      this.rate(ctx, b, sim.stats.l2Hit / Math.max(1, sim.stats.l2Acc), sim.stats.l2Acc);
    }
    rate(ctx, b, r, n) {
      ctx.fillStyle = 'rgba(220,240,230,0.9)'; ctx.font = '600 10px system-ui'; ctx.textAlign = 'right';
      ctx.fillText(n ? `hit ${(r * 100).toFixed(1)}%` : 'hit —', b.x + b.w - 7, b.y + 15); ctx.textAlign = 'left';
    }
    c_SB(ctx, b, sim) {
      const n = sim.cpu.sbSize, cw = (b.w - 14) / n;
      for (let i = 0; i < n; i++) {
        const e = sim.sb[i];
        ctx.fillStyle = e ? (e.agp ? '#ffd60a' : '#ffb703') : 'rgba(255,255,255,0.05)';
        ctx.fillRect(b.x + 7 + i * cw, b.y + 40, cw - 2, 40);
      }
      ctx.fillStyle = 'rgba(200,210,230,0.7)'; ctx.font = '9px system-ui';
      ctx.fillText(`write-combining AGP: ${sim.wcCount}/8`, b.x + 7, b.y + 100);
      if (sim.sbBusyUntil > sim.now + 1) { ctx.fillStyle = '#ff8fa3'; ctx.fillText('in attesa linea (RFO)', b.x + 7, b.y + 115); }
    }
    c_BTB(ctx, b, sim) {
      const s = sim.stats;
      ctx.fillStyle = 'rgba(220,225,240,0.85)'; ctx.font = '9px system-ui';
      ctx.fillText(`salti: ${fmtInt(s.branches)}`, b.x + 7, b.y + 46);
      ctx.fillStyle = '#ff8fa3';
      ctx.fillText(`sbagliati: ${fmtInt(s.mispredicts)}`, b.x + 7, b.y + 60);
      ctx.fillStyle = 'rgba(220,225,240,0.85)';
      ctx.fillText(s.branches ? `precisione ${(100 - 100 * s.mispredicts / s.branches).toFixed(1)}%` : '', b.x + 7, b.y + 74);
    }
    c_PLL(ctx, b, sim, T) {
      ctx.fillStyle = '#ffbe0b'; ctx.font = '600 11px system-ui';
      ctx.fillText(`${fmtF(sim.freq)} GHz · ×${(sim.freq * 1000 / (sim.cpu.fsb.clockMhz || sim.cpu.fsb.mhz)).toFixed(1)}`, b.x + 7, b.y + 30);
      ctx.strokeStyle = '#ffbe0b'; ctx.lineWidth = 1.5; ctx.beginPath();
      const x0 = b.x + 8, w = b.w - 16, y0 = b.y + 45, hh = 22, per = 4;
      for (let i = 0; i <= w; i += 1) {
        const ph = ((i / w) * per - (T % 1) + 10) % 1;
        const yy = ph < 0.5 ? y0 : y0 + hh;
        if (i === 0) ctx.moveTo(x0 + i, yy); else ctx.lineTo(x0 + i, yy);
      }
      ctx.stroke();
    }
    c_CLKGEN(ctx, b, sim) {
      ctx.fillStyle = 'rgba(255,190,11,0.9)'; ctx.font = '10px system-ui';
      const bclk = sim.cpu.fsb.clockMhz || sim.cpu.fsb.mhz;
      ctx.fillText(sim.cpu.fsb.clockMhz ? `bus ${bclk} MHz × 4 = ${sim.cpu.fsb.mhz} MT/s` : `bus ${bclk} MHz`, b.x + 7, b.y + 50);
      ctx.fillText(`core = bus × ${(sim.freq * 1000 / bclk).toFixed(2)}`, b.x + 7, b.y + 64);
    }
    c_APIC(ctx, b, sim, T) {
      const ago = sim.now - sim.lastIrqAt;
      ctx.font = '600 11px system-ui';
      if (sim.halted) {
        ctx.fillStyle = '#f72585';
        ctx.fillText('core in HLT', b.x + 7, b.y + 52);
        ctx.font = '10px system-ui'; ctx.fillStyle = 'rgba(230,200,220,0.85)';
        ctx.fillText(`sveglia tra ${Math.max(0, sim.wakeAt - sim.now)} cicli`, b.x + 7, b.y + 68);
      } else if (ago < 6) { ctx.fillStyle = '#f72585'; ctx.fillText('⚡ IRQ ricevuto', b.x + 7, b.y + 52); }
      ctx.fillStyle = 'rgba(200,210,230,0.7)'; ctx.font = '10px system-ui';
      ctx.fillText(`interrupt: ${sim.stats.irqs}`, b.x + 7, b.y + 120);
    }
    c_TDIODE(ctx, b, sim) {
      const u = this.ui, tj = sim.cpu.tjMax || 85;
      if (!u.pw) return;
      const t = u.pw.T;
      const col = t < tj - 15 ? '#06d6a0' : t < tj ? '#ffbe0b' : '#ff2a2a';
      ctx.fillStyle = col; ctx.font = '700 22px ui-monospace, Consolas, monospace';
      ctx.fillText(t > 9999 ? '>9999°C' : `${t.toFixed(0)}°C`, b.x + 8, b.y + 62);
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(b.x + 8, b.y + 76, b.w - 16, 8);
      ctx.fillStyle = col; ctx.fillRect(b.x + 8, b.y + 76, (b.w - 16) * Math.min(1, (t - 20) / 130), 8);
      ctx.fillStyle = 'rgba(200,210,230,0.7)'; ctx.font = '10px system-ui';
      ctx.fillText(`a regime · max ${tj}°C`, b.x + 8, b.y + 100);
      if (t > 1414) { ctx.fillStyle = '#ff2a2a'; ctx.fillText('il silicio fonde a 1414°C!', b.x + 8, b.y + 115); }
    }
    c_INFO(ctx, b, sim) {
      const c = sim.cpu, u = this.ui;
      const lines = [
        [c.name, '#fff'], [c.longName, '#9aa'],
        [`${c.transistorsM} M transistor · ${c.processNm} nm`, '#ccd'],
        [`L1 ${c.l1i.kb}+${c.l1d.kb} KB · L2 ${c.l2.kb} KB`, '#ccd'],
      ];
      if (u.pw) {
        lines.push([`Vcore richiesta: ${u.pw.V.toFixed(2)} V`, u.pw.V > c.vNom * 1.15 ? '#ffbe0b' : '#06d6a0']);
        lines.push([`Potenza: ${u.pw.P > 9999 ? '>9999' : u.pw.P.toFixed(1)} W`, u.pw.P > 40 ? '#ff4d6d' : '#06d6a0']);
      }
      ctx.font = '10px system-ui';
      lines.forEach(([t, col], i) => { ctx.fillStyle = col; ctx.fillText(t, b.x + 8, b.y + 44 + i * 18); });
    }
    c_RAM(ctx, b, sim, T, g) {
      for (let s = 0; s < 3; s++) {
        const x = b.x + 14 + s * 76, y = b.y + 40;
        ctx.fillStyle = '#0e3b2e'; ctx.fillRect(x, y, 62, 168);
        ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 1; ctx.strokeRect(x, y, 62, 168);
        for (let k = 0; k < 8; k++) {
          const lit = g > 0.05 && hash(s * 17 + k * 3 + Math.floor(T * 2)) < g;
          ctx.fillStyle = lit ? '#06d6a0' : '#1b1f2a';
          ctx.fillRect(x + 8, y + 8 + k * 19, 46, 14);
        }
      }
    }
    c_DISK(ctx, b, sim, T, g) {
      const cx = b.x + 180, cy = b.y + 62, r = 36;
      ctx.fillStyle = '#2b2f3a'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
      ctx.strokeStyle = '#8d99ae'; ctx.lineWidth = 1; ctx.stroke();
      const a = T * 0.4;
      ctx.strokeStyle = g > 0.05 ? '#c77dff' : '#555';
      ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx + 40, cy - 30); ctx.lineTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10 - 8); ctx.stroke();
      ctx.fillStyle = 'rgba(200,210,230,0.7)'; ctx.font = '10px system-ui';
      ctx.fillText(`DMA: ${sim.stats.dma}`, b.x + 7, b.y + 70);
    }
    c_NB(ctx, b, sim) {
      const q = Math.max(0, sim.busFreeAt - sim.now);
      ctx.fillStyle = 'rgba(220,225,240,0.8)'; ctx.font = '10px system-ui';
      ctx.fillText(q > 0 ? `FSB occupato: ${q.toFixed(0)} cicli` : 'FSB libero', b.x + 7, b.y + 60);
      ctx.fillText(`accessi RAM: ${fmtInt(sim.stats.ramAcc)}`, b.x + 7, b.y + 76);
    }
    c_ICH(ctx, b, sim) {
      ctx.fillStyle = 'rgba(220,225,240,0.75)'; ctx.font = '10px system-ui';
      ctx.fillText('timer di sistema (IRQ0)', b.x + 7, b.y + 60);
    }
    c_MON(ctx, b, sim, T) {
      const f = sim.stats.gpuFrames, x = b.x + 8, y = b.y + 20, w = b.w - 16, h = 38;
      const fresh = sim.gpu.lastFrameAt <= T && T - sim.gpu.lastFrameAt < 3;
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, `hsl(${(f * 37) % 360},70%,${f ? 45 : 8}%)`);
      grad.addColorStop(1, `hsl(${(f * 37 + 120) % 360},70%,${f ? 30 : 6}%)`);
      ctx.fillStyle = grad; ctx.fillRect(x, y, w, h);
      if (f) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.moveTo(x + 10 + (f * 7) % 20, y + h - 6); ctx.lineTo(x + w / 2, y + 6); ctx.lineTo(x + w - 8, y + h - 10); ctx.fill();
      }
      if (fresh) { ctx.strokeStyle = '#80ffdb'; ctx.lineWidth = 2; ctx.strokeRect(x - 2, y - 2, w + 4, h + 4); }
      ctx.fillStyle = '#ccc'; ctx.font = '9px system-ui'; ctx.fillText(`frame ${f}`, x, y + h + 12);
    }
    c_PIX(ctx, b, sim) {
      ctx.fillStyle = 'rgba(200,240,230,0.8)'; ctx.font = '10px system-ui';
      ctx.fillText(`comandi: ${fmtInt(sim.stats.gpuCmds)} · coda ${sim.gpu.queue.length}`, b.x + 7, b.y + 48);
    }

    // ---------- overlay: halt, flush ----------
    drawOverlays(ctx, sim, T) {
      const c = this.L.core;
      if (!this.by.ROB) return;
      if (sim.halted) {
        ctx.fillStyle = 'rgba(5,8,20,0.45)';
        ctx.fillRect(c.x, c.y, c.w, c.h);
        ctx.fillStyle = '#f72585'; ctx.font = '700 22px system-ui'; ctx.textAlign = 'center';
        ctx.fillText('HLT · core addormentato (clock gating)', c.x + c.w / 2, c.y + 330);
        ctx.font = '13px system-ui'; ctx.fillStyle = '#f0c8dc';
        ctx.fillText('in attesa dell\'interrupt del timer — tempi compressi: nella realtà ~1 ms', c.x + c.w / 2, c.y + 352);
        ctx.textAlign = 'left';
      }
      for (const f of sim.flashes) {
        if (f.kind !== 'flush') continue;
        const age = T - f.t;
        if (age < 0 || age > 3) continue;
        ctx.fillStyle = `rgba(255,40,40,${0.25 * (1 - age / 3)})`;
        for (const id of ['FETCH', 'DEC', 'ROB', 'RS', 'RAT']) { const b = this.by[id]; ctx.fillRect(b.x, b.y, b.w, b.h); }
        if (age < 1.5) {
          const b = this.by.ROB;
          ctx.fillStyle = '#ff6b6b'; ctx.font = '700 13px system-ui';
          ctx.fillText(`FLUSH! salto predetto male: ${f.n} µop buttate`, b.x + 200, b.y + 15);
        }
      }
    }

    // ---------- pacchetti ----------
    drawPackets(ctx, sim, T, cps) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const showLabels = cps <= 30, f = sim.freq;
      let late = 0;
      for (const p of sim.packets) {
        const path = this.getPath(p.path);
        const st = global.SignalTiming.state(p, T, f, path.travel);
        if (!st) continue;
        const col = st.multi ? MULTI_COL : (KIND[p.kind] || '#fff');
        if (st.multi && !st.arrived) late++;
        // traccia: tutto il tratto già percorso resta debolmente acceso e sfuma
        ctx.globalAlpha = st.fade;
        this.strokeSub(ctx, path, 0, st.head, hexA(col, 0.18), 2);
        // scia brillante dietro la testa del segnale
        this.strokeSub(ctx, path, st.tail, st.head, hexA(col, 0.75), 3);
        const [x, y] = this.at(path, st.head);
        if (!st.arrived || st.waiting) {
          ctx.fillStyle = hexA(col, 0.25); ctx.beginPath(); ctx.arc(x, y, st.waiting ? 6 : 9, 0, 7); ctx.fill();
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, st.waiting ? 3 : 4, 0, 7); ctx.fill();
          if (showLabels && (p.label || st.multi) && path.len > 60) {
            ctx.fillStyle = col; ctx.font = '600 9px ui-monospace, Consolas, monospace';
            ctx.fillText(st.multi ? `${st.k} CICLI` : p.label, x + 7, y - 6);
          }
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      this.ui.late = late;
    }

    // Tempo reale: i segnali sono troppo veloci per vederli muovere (un fronte attraversa il die in
    // ~1-2 ns, cioè 60 volte in un fotogramma). Si vede quanto è occupato ogni filo, in media.
    drawUtil(ctx) {
      const util = this.ui.util || {};
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const n in util) {
        const u = util[n];
        if (u.v < 0.01) continue;
        let path;
        try { path = this.getPath([n]); } catch (e) { continue; }
        if (!path || !path.len) continue;
        const col = KIND[u.kind] || '#fff', a = Math.min(1, u.v);
        this.strokeSub(ctx, path, 0, 1, hexA(col, 0.12 + 0.3 * a), 7);
        this.strokeSub(ctx, path, 0, 1, hexA(col, 0.25 + 0.7 * a), 2 + 2 * a);
      }
      ctx.restore();
      this.ui.late = 0;
    }
    // a 1 GHz i fronti partono ogni nanosecondo: in tempo reale l'albero del clock è sempre acceso
    drawClockRT(ctx, sim) {
      if (sim.halted) return;
      const p = this.by[this.L.clockId || 'PLL'], d = this.L.die, cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      ctx.save();
      ctx.beginPath(); ctx.rect(d.x, d.y, d.w, d.h); ctx.clip();
      const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, 1100);
      g.addColorStop(0, 'rgba(255,190,11,0.10)'); g.addColorStop(1, 'rgba(255,190,11,0)');
      ctx.fillStyle = g; ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.restore();
    }

    strokeSub(ctx, path, u0, u1, style, w) {
      if (u1 <= u0) return;
      const c = path.cum, d0 = u0 * path.len, d1 = u1 * path.len;
      ctx.strokeStyle = style; ctx.lineWidth = w;
      ctx.beginPath();
      const a = this.at(path, u0);
      ctx.moveTo(a[0], a[1]);
      for (let i = 1; i < c.length - 1; i++) if (c[i] > d0 && c[i] < d1) ctx.lineTo(path.pts[i][0], path.pts[i][1]);
      const b = this.at(path, u1);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // Fronti di clock che partono dal PLL e si propagano a velocità FISSA (non dipende dai GHz):
    // a frequenza alta ci sono più fronti in volo contemporaneamente.
    drawClock(ctx, sim, T) {
      if (sim.halted) return;
      const p = this.by[this.L.clockId || 'PLL'], cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      const f = sim.freq, now = T / f, nsPerPx = (this.L.umPerPx || 10) * global.SignalTiming.NS_PER_UM, maxR = 1100;
      const d = this.L.die;
      ctx.save();
      ctx.beginPath(); ctx.rect(d.x, d.y, d.w, d.h); ctx.clip();
      ctx.lineWidth = 2;
      let n = Math.floor(T), drawn = 0;
      while (drawn < 40) {
        const r = (now - n / f) / nsPerPx;
        if (r > maxR) break;
        if (r >= 0) {
          ctx.strokeStyle = `rgba(255,190,11,${0.22 * (1 - r / maxR)})`;
          ctx.beginPath(); ctx.arc(cx, cy, 10 + r, 0, 7); ctx.stroke();
        }
        n--; drawn++;
      }
      ctx.restore();
    }

    // ---------- oscilloscopio ----------
    drawScope(ctx, sim, T) {
      const s = this.L.scope;
      ctx.fillStyle = '#05070d'; ctx.strokeStyle = '#2a3550'; ctx.lineWidth = 1.5;
      roundRect(ctx, s.x, s.y, s.w, s.h, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#7fb3ff'; ctx.font = '600 11px ui-monospace, Consolas, monospace';
      ctx.fillText('ANALIZZATORE LOGICO · ultimi 64 cicli', s.x + 10, s.y + 16);
      const rows = this.L.scopeRows || [
        ['CLK', '#ffbe0b', null],
        ['µop emesse', '#fb8500', (x) => x.iss / 4],
        ['µop ritirate', '#2dc653', (x) => x.ret / 3],
        ['miss L1D', '#ff4d6d', (x) => x.miss],
        ['FSB occupato', '#c9a227', (x) => x.fsb],
        ['stallo', '#ff8fa3', (x) => x.stall],
        ['HLT', '#f72585', (x) => x.halt],
      ];
      const N = 64, x0 = s.x + 110, w = s.w - 130, cw = w / N, rh = (s.h - 30) / rows.length;
      const tr = sim.trace.slice(-N);
      const frac = T - Math.floor(T);
      rows.forEach(([name, col, fn], r) => {
        const y = s.y + 26 + r * rh, base = y + rh - 4, amp = rh - 9;
        ctx.fillStyle = 'rgba(200,210,230,0.75)'; ctx.font = '10px ui-monospace, Consolas, monospace';
        ctx.fillText(name, s.x + 10, base - 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.beginPath(); ctx.moveTo(x0, base); ctx.lineTo(x0 + w, base); ctx.stroke();
        ctx.strokeStyle = col; ctx.fillStyle = hexA(col, 0.35); ctx.lineWidth = 1.5;
        if (!fn) { // clock: due semiperiodi per ciclo
          ctx.beginPath();
          for (let i = 0; i <= N; i++) {
            const x = x0 + (i - frac) * cw;
            if (x < x0) continue;
            ctx.lineTo(x, base - amp); ctx.lineTo(x + cw / 2, base - amp); ctx.lineTo(x + cw / 2, base); ctx.lineTo(Math.min(x0 + w, x + cw), base);
          }
          ctx.stroke();
          return;
        }
        const off = N - tr.length;
        for (let i = 0; i < tr.length; i++) {
          const v = Math.min(1, fn(tr[i]));
          if (v <= 0) continue;
          const x = x0 + (off + i - frac) * cw;
          if (x < x0) continue;
          ctx.fillRect(x, base - amp * v, cw - 1, amp * v);
        }
      });
      // cursore "adesso"
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x0 + w, s.y + 22); ctx.lineTo(x0 + w, s.y + s.h - 4); ctx.stroke(); ctx.setLineDash([]);
    }

    drawTooltip(ctx, b) {
      const BI = global.BLOCK_INFO || {}, pre = this.L.infoPrefix;
      const txt = BI[b.info] || (pre && (BI[pre + b.id] || BI[pre + b.id.replace(/\d+$/, '')])) || BI[b.id];
      if (!txt) return;
      const maxW = 300, lines = wrap(ctx, txt, maxW, '11px system-ui');
      const w = maxW + 16, h = lines.length * 15 + 30;
      let x = b.x + b.w + 8, y = b.y;
      if (x + w > this.L.width) x = b.x - w - 8;
      if (x < 0) x = 10;
      if (y + h > this.L.height) y = this.L.height - h - 6;
      ctx.fillStyle = 'rgba(10,14,26,0.96)'; ctx.strokeStyle = CAT[b.cat] || '#888'; ctx.lineWidth = 1.5;
      roundRect(ctx, x, y, w, h, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '600 12px system-ui'; ctx.fillText(b.label, x + 8, y + 17);
      ctx.fillStyle = '#cdd6e6'; ctx.font = '11px system-ui';
      lines.forEach((l, i) => ctx.fillText(l, x + 8, y + 34 + i * 15));
    }
  }

  // ---------- utilità di disegno ----------
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function chip(ctx, x, y, w, text, col, wp) {
    ctx.fillStyle = hexA(col || '#888', wp ? 0.3 : 0.85);
    roundRect(ctx, x, y, w, 16, 3); ctx.fill();
    if (wp) { ctx.strokeStyle = '#ff2a2a'; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.fillStyle = wp ? '#ffb3b3' : '#0b0f1a';
    ctx.font = '700 9px ui-monospace, Consolas, monospace';
    ctx.fillText(text, x + 4, y + 11.5);
  }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1, 7), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
  }
  function hash(n) { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }
  function fmtInt(n) { return Math.round(n).toLocaleString('it-IT'); }
  function fmtF(f) { return f < 1 ? f.toFixed(3).replace(/0+$/, '') : f.toFixed(f % 1 ? 1 : 0); }
  function wrap(ctx, text, maxW, font) {
    ctx.font = font;
    const words = text.split(' '), lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  Renderer.util = { roundRect, chip, hexA, hash, fmtInt, wrap };
  global.Renderer = Renderer;
  global.RenderColors = { KIND, KIND_LABEL, CAT, OPCOL, MULTI: MULTI_COL };
  global.fmtF = fmtF;
})(window);
