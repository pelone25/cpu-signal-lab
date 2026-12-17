/* Contenuti dei blocchi della vista Schema per il Ryzen 9 9950X3D2 (Zen 5): core fuori ordine con SMT,
   slice L3, cache 3D, Infinity Fabric, controller DDR5, PCIe, mappa dei 32 thread. */
(function (global) {
  'use strict';
  const R = global.Renderer.prototype, { roundRect, hexA, fmtInt } = global.Renderer.util;
  const OPCOL = Object.assign({}, global.RenderColors.OPCOL, { mul: '#fb8500' });
  const mono = (px, w = 400) => `${w} ${px}px ui-monospace, Consolas, monospace`;
  const REASON = { bad: ['#ff2a2a', 'salto sbagliato'], fe: ['#3a86ff', 'front-end'], mem: ['#ff4d6d', 'aspetta memoria'], core: ['#ffa62b', 'ROB/scheduler pieno'] };
  const STATE = (sim, th) => {
    if (th.st === 'off') return ['#2a3040', 'nessun lavoro'];
    if (th.st === 'halt') return ['#7b2cbf', 'C-state'];
    const now = sim.now;
    if (th.feUntil > now) return th.feReason === 'bad' ? REASON.bad : REASON.fe;
    if (th.cnt >= sim.robCap(sim.cores[th.core])) return th.robLev[th.head] >= 1 ? REASON.mem : REASON.core;
    return ['#2dc653', 'invia µop'];
  };
  const OPS = ['int', 'branch', 'load', 'store', 'fpadd', 'fpmul', 'fpdiv', 'simd', 'mul', 'hlt'];

  R.p_z5core = function (ctx, b, sim) {
    const core = sim.cores[b.n], cap = sim.robCap(core), sl = core.sleep;
    if (sl) {
      ctx.fillStyle = 'rgba(123,44,191,0.85)'; ctx.font = '600 10px system-ui';
      ctx.fillText(core.thr[0].st === 'off' && core.thr[1].st === 'off' ? 'spento (parcheggiato)' : 'C-state · dorme', b.x + 6, b.y + 52);
    }
    // µop inviate in questo ciclo
    const ops = core.lastOps;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i < ops.length && core.disp ? hexA(OPCOL[ops[i]] || '#ccc', 0.9) : 'rgba(255,255,255,0.06)';
      ctx.fillRect(b.x + 62 + i * 7, b.y + 7, 6, 9);
    }
    // ROB dei due thread
    for (let t = 0; t < 2; t++) {
      const th = core.thr[t], y = b.y + 40 + t * 16, [col] = STATE(sim, th);
      ctx.fillStyle = hexA(col, 0.9); roundRect(ctx, b.x + 6, y, 14, 12, 3); ctx.fill();
      ctx.fillStyle = '#0b0f1a'; ctx.font = mono(8, 700); ctx.fillText('T' + t, b.x + 8, y + 9);
      ctx.fillStyle = '#0a0e18'; ctx.fillRect(b.x + 24, y + 2, 64, 8);
      const fr = th.cnt / sim.cpu.robSize;
      ctx.fillStyle = th.cnt >= cap ? '#ff4d6d' : '#4cc9f0'; ctx.fillRect(b.x + 24, y + 2, 64 * fr, 8);
    }
    // miss L1D in corso, IPC
    const out = core.mshr.filter((t) => t > sim.now).length;
    ctx.fillStyle = out ? '#ff8fa3' : 'rgba(200,210,230,0.55)'; ctx.font = '9px system-ui';
    ctx.fillText(`miss ${out}/24`, b.x + 6, b.y + 84);
    const r = sim.stats.threadRetired, cyc = Math.max(1, sim.stats.cycles);
    ctx.fillStyle = 'rgba(200,210,230,0.75)';
    ctx.fillText(`IPC ${((r[2 * b.n] + r[2 * b.n + 1]) / cyc).toFixed(2)}`, b.x + 6, b.y + 98);
    ctx.fillStyle = 'rgba(160,175,200,0.5)'; ctx.font = '8px system-ui';
    ctx.fillText('ROB', b.x + 92, b.y + 50);
  };

  R.p_z5l3 = function (ctx, b, sim) {
    const busy = Math.max(0, sim.l3[b.d][b.n] - sim.now), g = Math.min(1, this.glow[b.id] || 0);
    ctx.fillStyle = hexA('#06d6a0', 0.15 + 0.6 * g); ctx.fillRect(b.x + 4, b.y + 30, b.w - 8, 8);
    if (busy > 0) { ctx.fillStyle = '#ffd166'; ctx.fillRect(b.x + 4, b.y + 30, Math.min(b.w - 8, busy * 4), 3); }
  };

  R.p_z5vc = function (ctx, b, sim) {
    const g = Math.min(1, this.glow[b.id] || 0), st = sim.stats;
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = hexA('#06d6a0', 0.12 + 0.6 * g * ((i + Math.floor(sim.now / 4)) % 4 === 0 ? 1 : 0.35));
      ctx.fillRect(b.x + 6, b.y + 44 + i * 15, b.w - 12, 11);
    }
    ctx.fillStyle = 'rgba(200,240,230,0.8)'; ctx.font = '9px system-ui';
    ctx.fillText(`${st.l3Hit ? (100 * st.l3Stacked / st.l3Hit).toFixed(0) : '—'}% hit`, b.x + 6, b.y + b.h - 12);
  };

  R.p_z5df = function (ctx, b, sim) {
    const s = sim.stats, cyc = Math.max(1, s.cycles);
    ctx.fillStyle = 'rgba(230,200,215,0.85)'; ctx.font = '9px system-ui';
    const lines = [
      `GMI lettura CCD0 ${(100 * s.gmiRdBusy[0] / cyc).toFixed(0)}%`,
      `GMI lettura CCD1 ${(100 * s.gmiRdBusy[1] / cyc).toFixed(0)}%`,
      `RAM ${sim.ramGBs().toFixed(1)} GB/s`,
      `FCLK ${(sim.cpu.fabric.fclkMHz / 1000).toFixed(1)} GHz`,
      '32 B/ciclo in lettura', '16 B/ciclo in scrittura',
    ];
    lines.forEach((l, i) => ctx.fillText(l, b.x + 7, b.y + 46 + i * 15));
  };

  R.p_z5umc = function (ctx, b, sim) {
    const q = Math.max(0, sim.umc[b.n] - sim.now), busy = q > 0;
    ctx.fillStyle = busy ? '#c9a227' : 'rgba(150,160,180,0.5)'; ctx.font = '9px system-ui';
    ctx.fillText(busy ? `● coda ${(q / sim.freq).toFixed(0)} ns` : '○ libero', b.x + 7, b.y + 46);
    ctx.fillStyle = 'rgba(200,210,230,0.7)';
    ctx.fillText(`occupato ${(100 * sim.stats.umcBusy[b.n] / Math.max(1, sim.stats.cycles)).toFixed(0)}%`, b.x + 7, b.y + 62);
  };

  R.p_z5pcie = function (ctx, b, sim) {
    const s = sim.stats;
    ctx.fillStyle = 'rgba(200,210,230,0.8)'; ctx.font = '9px system-ui';
    ctx.fillText(`comandi GPU ${fmtInt(s.gpuCmds)}`, b.x + 7, b.y + 46);
    ctx.fillText(`DMA SSD ${fmtInt(s.nvme)}`, b.x + 7, b.y + 61);
    ctx.fillText(`interrupt ${fmtInt(s.irqs)}`, b.x + 7, b.y + 76);
  };

  R.p_z5gfx = function (ctx, b) {
    ctx.fillStyle = 'rgba(200,240,230,0.6)'; ctx.font = '9px system-ui';
    ctx.fillText('display: la scheda video', b.x + 7, b.y + 46);
    ctx.fillText('esterna disegna il gioco', b.x + 7, b.y + 60);
  };

  R.p_z5ext = function (ctx, b, sim) {
    const s = sim.stats;
    ctx.fillStyle = 'rgba(200,210,230,0.8)'; ctx.font = '9px system-ui';
    if (b.id === 'GPU') ctx.fillText(`comandi ricevuti ${fmtInt(s.gpuCmds)} · 64 GB/s per verso`, b.x + 7, b.y + 50);
    if (b.id === 'SSD') ctx.fillText(`trasferimenti DMA → RAM ${fmtInt(s.nvme)}`, b.x + 7, b.y + 50);
  };

  R.p_z5info = function (ctx, b, sim) {
    const c = sim.cpu, pw = this.ui.pw;
    ctx.fillStyle = 'rgba(210,220,235,0.85)'; ctx.font = mono(10);
    const lines = [
      'AMD Ryzen 9 9950X3D2 · Zen 5 · ricostruito da dati pubblici',
      `${c.transistorsM / 1000} G transistor · CCD 4 nm + I/O 6 nm · ${c.dieMm2} mm²`,
      'L1 32+48 KB · L2 1 MB per core · L3 2 × (32 + 64) MB',
      `base ${c.baseGHz} GHz · boost ${c.maxRealGHz} GHz · TDP 200 W`,
    ];
    lines.forEach((l, i) => ctx.fillText(l, b.x + 8, b.y + 36 + i * 15));
    if (pw) {
      ctx.fillStyle = pw.T > c.tjMax ? '#ff4d6d' : '#ffd166';
      ctx.fillText(`Vcore ${pw.V.toFixed(2)} V · ${pw.P > 9999 ? '>9999' : pw.P.toFixed(0)} W · ${pw.T > 9999 ? '>9999' : pw.T.toFixed(0)} °C`, b.x + 8, b.y + 36 + 4 * 15 + 8);
    }
  };

  R.p_z5threads = function (ctx, b, sim) {
    const cw = (b.w - 20) / 8, ch = 50;
    for (let n = 0; n < 16; n++) {
      const col = n & 7, row = n >> 3, x = b.x + 10 + col * cw, y = b.y + 40 + row * (2 * ch + 40);
      ctx.fillStyle = 'rgba(180,190,210,0.7)'; ctx.font = mono(9);
      ctx.fillText(`core ${n}`, x + 4, y - 4);
      for (let t = 0; t < 2; t++) {
        const th = sim.cores[n].thr[t], [c, txt] = STATE(sim, th), yy = y + t * ch;
        ctx.fillStyle = hexA(c, 0.85); roundRect(ctx, x + 3, yy, cw - 8, ch - 6, 4); ctx.fill();
        ctx.fillStyle = '#0b0f1a'; ctx.font = mono(9, 700);
        if (th.st !== 'off') ctx.fillText((th.mn || '').slice(0, 9), x + 7, yy + 18);
        ctx.font = '8px system-ui'; ctx.fillText(txt.slice(0, 14), x + 7, yy + 32);
      }
    }
    ctx.fillStyle = 'rgba(180,190,210,0.5)'; ctx.font = '9px system-ui';
    ctx.fillText('CCD 0 sopra (core 0-7), CCD 1 sotto (core 8-15) · in ogni core: thread 0 e thread 1 (SMT)', b.x + 10, b.y + b.h - 24);
    const leg = [['#2dc653', 'invia µop'], ['#ff2a2a', 'salto sbagliato'], ['#3a86ff', 'front-end'], ['#ff4d6d', 'memoria'], ['#ffa62b', 'ROB pieno'], ['#7b2cbf', 'C-state'], ['#2a3040', 'libero']];
    leg.forEach(([c, n], i) => { const x = b.x + 10 + i * 67; ctx.fillStyle = c; ctx.fillRect(x, b.y + b.h - 14, 9, 9); ctx.fillStyle = '#ccd'; ctx.fillText(n, x + 12, b.y + b.h - 6); });
  };
  void OPS;
})(window);
