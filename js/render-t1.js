/* Contenuti dei blocchi della vista Schema per l'UltraSPARC T1 (core multithread, crossbar, L2...). */
(function (global) {
  'use strict';
  const R = global.Renderer.prototype, { roundRect, hexA, fmtInt } = global.Renderer.util;
  const OPCOL = global.RenderColors.OPCOL;
  const TCOL = ['#4cc9f0', '#f9c74f', '#90be6d', '#f8961e'];          // colore di ciascuno dei 4 thread
  const STATE = (th, now) => {
    if (th.st === 'off') return ['#2a3040', 'nessun lavoro'];
    if (th.st === 'halt') return ['#7b2cbf', 'in pausa'];
    if (th.st === 'wait') {
      if (th.reason === 'FPU') return ['#f15bb5', 'aspetta la FPU'];
      if (th.reason.startsWith('miss')) return ['#ff4d6d', th.reason];
      return ['#ff8fa3', th.reason];
    }
    if (th.readyAt > now) return ['#3a86ff', th.reason || 'occupato'];
    if (th.spec && th.specUntil > now) return ['#ffd166', 'speculativo (load)'];
    return ['#2dc653', 'pronto'];
  };
  const STAGES = ['S', 'D', 'E', 'M', 'W'];

  R.p_core = function (ctx, b, sim, T) {
    const core = sim.cores[b.n], now = sim.now, kp = sim.kPipe;
    ctx.font = '600 10px ui-monospace, Consolas, monospace';
    // 4 thread
    core.thr.forEach((th, i) => {
      const y = b.y + 36 + i * 22, [col, txt] = STATE(th, now);
      ctx.fillStyle = hexA(col, 0.85); roundRect(ctx, b.x + 7, y, 26, 17, 3); ctx.fill();
      ctx.fillStyle = '#0b0f1a'; ctx.fillText('T' + i, b.x + 12, y + 12);
      ctx.fillStyle = hexA(TCOL[i], 0.9); ctx.fillRect(b.x + 36, y + 2, 4, 13);
      ctx.fillStyle = 'rgba(220,228,240,0.85)'; ctx.font = '10px system-ui';
      ctx.fillText(th.st === 'off' ? '—' : txt, b.x + 45, y + 12);
      if (th.sb > 0) { ctx.fillStyle = '#ffb703'; ctx.fillText(`SB ${th.sb}/8`, b.x + b.w - 44, y + 12); }
      ctx.font = '600 10px ui-monospace, Consolas, monospace';
    });
    // pipeline S D E M W: chi è in ogni stadio
    const py = b.y + 130, cw = (b.w - 14) / 5;
    STAGES.forEach((s, i) => {
      const x = b.x + 7 + i * cw;
      ctx.fillStyle = 'rgba(160,175,200,0.6)'; ctx.font = '9px ui-monospace, Consolas, monospace';
      ctx.fillText(s, x + cw / 2 - 3, py - 3);
      const ins = core.pipe.find((p) => Math.floor((now - p.t) / kp) === i && now - p.t >= 0);
      ctx.fillStyle = '#0a0e18'; ctx.fillRect(x, py, cw - 3, 24);
      if (ins) {
        ctx.fillStyle = hexA(TCOL[ins.tid], 0.9); ctx.fillRect(x, py, cw - 3, 4);
        ctx.fillStyle = hexA(OPCOL[ins.op] || (ins.op === 'mul' || ins.op === 'div' ? '#fb8500' : '#ccc'), 0.85);
        ctx.fillRect(x, py + 5, cw - 3, 19);
        ctx.fillStyle = '#0b0f1a'; ctx.font = '700 8px ui-monospace, Consolas, monospace';
        ctx.fillText(ins.mn.slice(0, 6), x + 2, py + 18);
      }
    });
    const iss = sim.stats.threadIssues;
    let tot = 0; for (let i = 0; i < 4; i++) tot += iss[b.n * 4 + i];
    ctx.fillStyle = 'rgba(190,200,220,0.7)'; ctx.font = '10px system-ui';
    ctx.fillText(`IPC core ${sim.stats.cycles ? (tot / sim.stats.cycles).toFixed(2) : '—'} / 1`, b.x + 7, b.y + b.h - 22);
    if (core.lsuQ.length) { ctx.fillStyle = '#ff70a6'; ctx.fillText(`coda LSU→PCX: ${core.lsuQ.length}`, b.x + 80, b.y + b.h - 22); }
    if (core.mulBusy > now) { ctx.fillStyle = '#fb8500'; ctx.fillText('MUL in uso', b.x + 7, b.y + b.h - 8); }
    if (core.divBusy > now) { ctx.fillStyle = '#fb8500'; ctx.fillText('DIV in uso', b.x + 80, b.y + b.h - 8); }
  };

  R.p_l2 = function (ctx, b, sim) {
    const bank = sim.banks[b.n], now = sim.now;
    const out = bank.mshr.filter((t) => t > now).length;
    // 12 vie
    for (let w = 0; w < 12; w++) {
      const g = Math.min(1, this.glow['L2_' + b.n] || 0);
      ctx.fillStyle = hexA('#06d6a0', 0.12 + 0.5 * g * ((w * 7 + now) % 12 < 3 ? 1 : 0.3));
      ctx.fillRect(b.x + 8 + w * 11.3, b.y + 40, 9, 110);
    }
    ctx.fillStyle = 'rgba(200,240,230,0.85)'; ctx.font = '10px system-ui';
    ctx.fillText('12 vie × 1024 set', b.x + 8, b.y + 165);
    ctx.fillText(`miss in corso (MSHR): ${out}/16`, b.x + 8, b.y + 182);
    ctx.fillStyle = '#0a0e18'; ctx.fillRect(b.x + 8, b.y + 188, b.w - 16, 6);
    ctx.fillStyle = out > 12 ? '#ff4d6d' : '#06d6a0'; ctx.fillRect(b.x + 8, b.y + 188, (b.w - 16) * out / 16, 6);
    const st = sim.stats;
    ctx.fillStyle = 'rgba(200,240,230,0.7)';
    ctx.fillText(`hit L2 (tutti i banchi) ${st.l2Acc ? (100 * st.l2Hit / st.l2Acc).toFixed(1) + '%' : '—'}`, b.x + 8, b.y + 210);
    ctx.fillText(`coda: ${Math.max(0, Math.round(bank.freeAt - now))} cicli`, b.x + 8, b.y + 226);
  };

  R.p_dramctl = function (ctx, b, sim) {
    const busy = sim.dram[b.n].freeAt > sim.now;
    ctx.fillStyle = busy ? '#c9a227' : 'rgba(150,160,180,0.5)'; ctx.font = '9px system-ui';
    ctx.fillText(busy ? '● bus DDR2 occupato' : '○ libero', b.x + 7, b.y + 28);
  };

  R.p_xbar = function (ctx, b, sim) {
    const now = sim.now, pcx = b.dir === 'pcx';
    const names = pcx ? ['L2 0', 'L2 1', 'L2 2', 'L2 3', 'IOB', 'FPU'] : ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];
    const free = pcx ? sim.pcxFree : sim.cpxFree;
    const cw = (b.w - 200) / names.length;
    names.forEach((n, i) => {
      const x = b.x + 190 + i * cw, q = Math.max(0, free[i] - now);
      ctx.fillStyle = q > 0 ? hexA('#ff70a6', Math.min(1, 0.35 + q * 0.15)) : 'rgba(255,112,166,0.12)';
      ctx.fillRect(x, b.y + 32, cw - 4, 14);
      ctx.fillStyle = '#fff'; ctx.font = '9px ui-monospace, Consolas, monospace';
      ctx.fillText(q > 0 ? `${n}·${Math.ceil(q)}` : n, x + 2, b.y + 43);
    });
    ctx.fillStyle = 'rgba(230,200,215,0.7)'; ctx.font = '9px system-ui';
    ctx.fillText('destinazioni (coda in cicli):', b.x + 7, b.y + 43);
  };

  R.p_fpu = function (ctx, b, sim) {
    const now = sim.now, f = sim.fpu;
    [['FPA +', f.fpadd], ['FPM ×', f.fpmul], ['FPD ÷', f.fpdiv]].forEach(([n, t], i) => {
      const busy = t > now, y = b.y + 38 + i * 18;
      ctx.fillStyle = busy ? '#f15bb5' : 'rgba(241,91,181,0.15)'; ctx.fillRect(b.x + 6, y, b.w - 12, 14);
      ctx.fillStyle = busy ? '#0b0f1a' : '#f6c6e3'; ctx.font = '600 9px ui-monospace, Consolas, monospace';
      ctx.fillText(busy ? `${n} ${Math.ceil(t - now)}` : n, b.x + 9, y + 11);
    });
    const st = sim.stats, cyc = Math.max(1, st.cycles);
    ctx.fillStyle = 'rgba(246,198,227,0.8)'; ctx.font = '9px system-ui';
    ctx.fillText(`ritorno: ${st.fpLat[1] ? (st.fpLat[0] / st.fpLat[1]).toFixed(0) : '—'} cicli`, b.x + 6, b.y + 103);
  };

  R.p_io = function (ctx, b, sim) {
    const st = sim.stats;
    ctx.fillStyle = 'rgba(200,210,230,0.75)'; ctx.font = '10px system-ui';
    if (b.id === 'IOB') ctx.fillText(`interrupt: ${fmtInt(st.irqs)} · PIO: ${fmtInt(st.pio)}`, b.x + 7, b.y + 44);
    if (b.id === 'JBI') ctx.fillText(`DMA: ${fmtInt(st.dma)} · PIO: ${fmtInt(st.pio)}`, b.x + 7, b.y + 44);
    if (b.id === 'JBUS') ctx.fillText(`200 MHz · 2.56 GB/s · DMA ${fmtInt(st.dma)}`, b.x + 7, b.y + 50);
    if (b.id === 'IODEV') ctx.fillText(`comandi ricevuti (PIO): ${fmtInt(st.pio)}`, b.x + 7, b.y + 50);
  };

  R.p_ctu = function (ctx, b, sim, T) {
    const f = sim.freq;
    ctx.fillStyle = '#ffbe0b'; ctx.font = '600 11px ui-monospace, Consolas, monospace';
    ctx.fillText(`${f < 1 ? (f * 1000).toFixed(0) + ' MHz' : f.toFixed(2) + ' GHz'}`, b.x + 7, b.y + 44);
    const ph = T - Math.floor(T);
    ctx.strokeStyle = '#ffbe0b'; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const x = b.x + 80 + i * 16 - ph * 16;
      if (x < b.x + 78) continue;
      ctx.moveTo(x, b.y + 46); ctx.lineTo(x, b.y + 34); ctx.lineTo(x + 8, b.y + 34); ctx.lineTo(x + 8, b.y + 46); ctx.lineTo(x + 16, b.y + 46);
    }
    ctx.stroke();
  };

  R.p_dimm = function (ctx, b, sim, T, g) {
    for (let m = 0; m < 2; m++) {
      const x = b.x + 10, y = b.y + 38 + m * 28;
      ctx.fillStyle = '#103a2c'; ctx.fillRect(x, y, b.w - 20, 22);
      for (let c = 0; c < 9; c++) {
        ctx.fillStyle = hexA('#2dc653', 0.25 + 0.7 * Math.min(1, this.glow['DIMM' + b.n] || 0) * ((c + m + Math.floor(T)) % 3 === 0 ? 1 : 0.4));
        ctx.fillRect(x + 6 + c * 23, y + 4, 18, 14);
      }
    }
  };

  R.p_info = function (ctx, b, sim) {
    const c = sim.cpu, pw = this.ui.pw;
    ctx.fillStyle = 'rgba(210,220,235,0.85)'; ctx.font = '10px ui-monospace, Consolas, monospace';
    const lines = [
      'UltraSPARC T1 · OpenSPARC T1 (RTL pubblico, GPL)',
      `${c.processNm} nm · ${c.transistorsM} M transistor · ${c.dieMm2} mm²`,
      'L1 16 KB I + 8 KB D per core · L2 3 MB in 4 banchi',
      `crossbar ${(132).toFixed(0)} GB/s · 4 × DDR2 · J-Bus`,
    ];
    lines.forEach((l, i) => ctx.fillText(l, b.x + 8, b.y + 36 + i * 15));
    if (pw) {
      ctx.fillStyle = pw.T > c.tjMax ? '#ff4d6d' : '#ffd166';
      ctx.fillText(`Vcore ${pw.V.toFixed(2)} V · ${pw.P > 9999 ? '>9999' : pw.P.toFixed(0)} W · ${pw.T > 9999 ? '>9999' : pw.T.toFixed(0)} °C`, b.x + 8, b.y + 36 + 4 * 15 + 6);
    }
  };

  R.p_threads = function (ctx, b, sim) {
    const now = sim.now, cw = (b.w - 20) / 8, ch = 30;
    for (let k = 0; k < 8; k++) {
      ctx.fillStyle = 'rgba(180,190,210,0.7)'; ctx.font = '9px ui-monospace, Consolas, monospace';
      ctx.fillText('core ' + k, b.x + 10 + k * cw + 4, b.y + 40);
      for (let t = 0; t < 4; t++) {
        const th = sim.cores[k].thr[t], [col] = STATE(th, now), x = b.x + 10 + k * cw, y = b.y + 46 + t * ch;
        ctx.fillStyle = hexA(col, 0.85); roundRect(ctx, x + 3, y, cw - 8, ch - 6, 4); ctx.fill();
        ctx.fillStyle = '#0b0f1a'; ctx.font = '700 9px ui-monospace, Consolas, monospace';
        ctx.fillText(th.st === 'off' ? '' : (th.mn || '').slice(0, 6), x + 7, y + 15);
      }
    }
    const leg = [['#2dc653', 'pronto'], ['#ffd166', 'speculativo'], ['#3a86ff', 'salto/MUL'], ['#ff4d6d', 'miss cache'], ['#f15bb5', 'FPU'], ['#7b2cbf', 'pausa'], ['#2a3040', 'senza lavoro']];
    ctx.font = '9px system-ui';
    leg.forEach(([c, n], i) => { const x = b.x + 10 + i * 68; ctx.fillStyle = c; ctx.fillRect(x, b.y + b.h - 14, 9, 9); ctx.fillStyle = '#ccd'; ctx.fillText(n, x + 12, b.y + b.h - 6); });
  };
})(window);
