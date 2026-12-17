/* Contenuti dei blocchi della vista Schema per l'UltraSPARC T2 (8 thread in 2 gruppi, FGU per core,
   8 banchi L2, controller FB-DIMM, rete e PCI-Express sul chip). */
(function (global) {
  'use strict';
  const R = global.Renderer.prototype, { roundRect, hexA, fmtInt } = global.Renderer.util;
  const OPCOL = Object.assign({}, global.RenderColors.OPCOL, { vis: '#9b5de5', mul: '#fb8500', div: '#fb8500' });
  const TCOL = ['#4cc9f0', '#f9c74f', '#90be6d', '#f8961e', '#4cc9f0', '#f9c74f', '#90be6d', '#f8961e'];
  const STATE = (th, now) => {
    if (th.st === 'off') return ['#2a3040', 'nessun lavoro'];
    if (th.st === 'halt') return ['#7b2cbf', 'in pausa'];
    if (th.st === 'wait') {
      if (th.reason.startsWith('miss')) return ['#ff4d6d', th.reason];
      return ['#ff8fa3', th.reason];
    }
    if (th.readyAt > now) {
      if (th.reason.includes('FGU') || th.reason.includes('FPD') || th.reason.includes('divis')) return ['#f15bb5', th.reason];
      return ['#3a86ff', th.reason || 'occupato'];
    }
    if (th.reason.startsWith('conflitto') || th.reason.startsWith('blocco')) return ['#ffa62b', th.reason];
    if (th.spec && th.specUntil > now) return ['#ffd166', 'speculativo (load)'];
    return ['#2dc653', 'pronto'];
  };
  const STAGES = ['P', 'D', 'E', 'M', 'B', 'W'];
  const mono = (px, w = 400) => `${w} ${px}px ui-monospace, Consolas, monospace`;

  R.p_t2core = function (ctx, b, sim) {
    const core = sim.cores[b.n], now = sim.now, kp = sim.kPipe, half = (b.w - 14) / 2;
    // 8 thread: gruppo 0 a sinistra, gruppo 1 a destra
    for (let i = 0; i < 8; i++) {
      const th = core.thr[i], g = i >> 2, x = b.x + 7 + g * half, y = b.y + 33 + (i & 3) * 15, [col, txt] = STATE(th, now);
      ctx.fillStyle = hexA(col, 0.85); roundRect(ctx, x, y, 22, 12, 3); ctx.fill();
      ctx.fillStyle = '#0b0f1a'; ctx.font = mono(9, 600); ctx.fillText('T' + i, x + 4, y + 9.5);
      ctx.fillStyle = 'rgba(220,228,240,0.85)'; ctx.font = '9px system-ui';
      const t = th.st === 'off' ? '—' : txt;
      ctx.fillText(t.length > 18 ? t.slice(0, 17) + '…' : t, x + 26, y + 9.5);
      if (th.sb > 0) { ctx.fillStyle = '#ffb703'; ctx.fillText(`SB${th.sb}`, x + half - 26, y + 9.5); }
    }
    // pipeline dei due gruppi: chi è in ogni stadio (P D E M B W)
    const cw = (b.w - 44) / 6;
    for (let g = 0; g < 2; g++) {
      const py = b.y + 101 + g * 19;
      ctx.fillStyle = 'rgba(160,175,200,0.7)'; ctx.font = mono(9);
      ctx.fillText('TG' + g, b.x + 7, py + 11);
      STAGES.forEach((s, i) => {
        const x = b.x + 34 + i * cw;
        if (g === 0) { ctx.fillStyle = 'rgba(160,175,200,0.55)'; ctx.fillText(s, x + cw / 2 - 3, py - 3); }
        ctx.fillStyle = '#0a0e18'; ctx.fillRect(x, py, cw - 3, 15);
        const ins = core.pipe[g].find((p) => Math.floor((now - p.t) / kp) === i && now - p.t >= 0);
        if (!ins) return;
        ctx.fillStyle = hexA(TCOL[ins.tid], 0.9); ctx.fillRect(x, py, cw - 3, 3);
        ctx.fillStyle = hexA(OPCOL[ins.op] || '#ccc', 0.85); ctx.fillRect(x, py + 3, cw - 3, 12);
        ctx.fillStyle = '#0b0f1a'; ctx.font = mono(8, 700);
        ctx.fillText(ins.mn.slice(0, 6), x + 2, py + 12);
      });
    }
    // FGU: operazioni in corso nella pipeline a 6 stadi / divisore
    const fy = b.y + 143, live = core.fguPipe.filter((x) => x.t0 <= now && x.t1 > now);
    ctx.fillStyle = 'rgba(246,198,227,0.85)'; ctx.font = mono(9);
    ctx.fillText('FGU', b.x + 7, fy + 9);
    for (let i = 0; i < 6; i++) { ctx.fillStyle = 'rgba(241,91,181,0.12)'; ctx.fillRect(b.x + 34 + i * 22, fy, 20, 11); }
    live.slice(-6).forEach((x, i) => {
      ctx.fillStyle = x.div ? '#fb8500' : '#f15bb5'; ctx.fillRect(b.x + 34 + i * 22, fy, 20, 11);
      ctx.fillStyle = '#0b0f1a'; ctx.font = mono(8, 700); ctx.fillText('T' + x.tid, b.x + 37 + i * 22, fy + 9);
    });
    if (core.fpdBusy > now) { ctx.fillStyle = '#fb8500'; ctx.font = '9px system-ui'; ctx.fillText(`FPD ${Math.ceil(core.fpdBusy - now)}`, b.x + 170, fy + 9); }
    // IPC del core
    const iss = sim.stats.threadIssues;
    let tot = 0; for (let i = 0; i < 8; i++) tot += iss[b.n * 8 + i];
    ctx.fillStyle = 'rgba(190,200,220,0.7)'; ctx.font = '9px system-ui';
    ctx.fillText(`IPC ${sim.stats.cycles ? (tot / sim.stats.cycles).toFixed(2) : '—'} / 2`, b.x + 7, b.y + b.h - 6);
    if (core.lsuQ.length) { ctx.fillStyle = '#ff70a6'; ctx.fillText(`coda → PCX: ${core.lsuQ.length}`, b.x + 80, b.y + b.h - 6); }
  };

  R.p_t2l2 = function (ctx, b, sim) {
    const bank = sim.banks[b.n], now = sim.now, g = Math.min(1, this.glow['L2T' + b.n] || 0);
    const out = bank.mshr.filter((t) => t > now).length;
    for (let w = 0; w < 16; w++) {
      ctx.fillStyle = hexA('#06d6a0', 0.12 + 0.5 * g * ((w * 7 + now) % 16 < 4 ? 1 : 0.3));
      ctx.fillRect(b.x + 7 + w * 7.3, b.y + 34, 5.5, 34);
    }
    ctx.fillStyle = 'rgba(200,240,230,0.85)'; ctx.font = '9px system-ui';
    ctx.fillText(`miss buffer ${out}/32`, b.x + 7, b.y + 80);
    ctx.fillStyle = '#0a0e18'; ctx.fillRect(b.x + 7, b.y + 84, b.w - 14, 4);
    ctx.fillStyle = out > 24 ? '#ff4d6d' : '#06d6a0'; ctx.fillRect(b.x + 7, b.y + 84, (b.w - 14) * out / 32, 4);
    ctx.fillStyle = 'rgba(200,240,230,0.7)';
    ctx.fillText(`coda ${Math.max(0, Math.round(bank.freeAt - now))} cicli`, b.x + 7, b.y + 99);
  };

  R.p_mcu = function (ctx, b, sim) {
    const m = sim.mcu[b.n], busy = m.freeAt > sim.now;
    ctx.fillStyle = busy ? '#c9a227' : 'rgba(150,160,180,0.5)'; ctx.font = '9px system-ui';
    ctx.fillText(busy ? '● occupato' : '○ libero', b.x + 6, b.y + 46);
    ctx.fillStyle = 'rgba(200,210,230,0.65)';
    ctx.fillText('RRQ · WRQ', b.x + 6, b.y + 62);
    ctx.fillText('FB-DIMM', b.x + 6, b.y + 76);
    ctx.fillText('×2 canali', b.x + 6, b.y + 90);
  };

  R.p_t2xbar = function (ctx, b, sim) {
    const now = sim.now, pcx = b.dir === 'pcx';
    const names = pcx ? ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'NCU'] : ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];
    const free = pcx ? sim.pcxFree : sim.cpxFree, cw = (b.w - 14) / names.length;
    names.forEach((n, i) => {
      const x = b.x + 7 + i * cw, q = Math.max(0, free[i] - now);
      ctx.fillStyle = q > 0 ? hexA('#ff70a6', Math.min(1, 0.35 + q * 0.15)) : 'rgba(255,112,166,0.12)';
      ctx.fillRect(x, b.y + 36, cw - 3, 14);
      ctx.fillStyle = '#fff'; ctx.font = mono(8);
      ctx.fillText(n, x + 2, b.y + 46);
    });
    ctx.fillStyle = 'rgba(230,200,215,0.7)'; ctx.font = '9px system-ui';
    ctx.fillText(pcx ? 'destinazioni (accese = pacchetto in coda)' : 'core di arrivo', b.x + 7, b.y + 64);
  };

  R.p_t2io = function (ctx, b, sim) {
    const st = sim.stats;
    ctx.fillStyle = 'rgba(200,210,230,0.75)'; ctx.font = '9px system-ui';
    const y = b.h > 40 ? b.y + 44 : b.y + 25, x = b.h > 40 ? b.x + 7 : b.x + 170;
    if (b.id === 'NCU') ctx.fillText(`interrupt ${fmtInt(st.irqs)} · PIO ${fmtInt(st.pio)}`, x, y);
    if (b.id === 'NIU') ctx.fillText(`pacchetti ricevuti (DMA → L2): ${fmtInt(st.net)}`, x, y);
    if (b.id === 'DMU' || b.id === 'PEU') ctx.fillText(`DMA ${fmtInt(st.pcie)} · PIO ${fmtInt(st.pio)}`, x, y);
    if (b.id === 'ETH') ctx.fillText(`2 × 10 Gb/s · pacchetti ${fmtInt(st.net)}`, x, b.y + 50);
    if (b.id === 'IODEV') ctx.fillText(`comandi ricevuti (PIO): ${fmtInt(st.pio)} · DMA ${fmtInt(st.pcie)}`, x, b.y + 50);
  };

  R.p_t2info = function (ctx, b, sim) {
    const c = sim.cpu, pw = this.ui.pw;
    ctx.fillStyle = 'rgba(210,220,235,0.85)'; ctx.font = mono(10);
    const lines = [
      'UltraSPARC T2 · OpenSPARC T2 (RTL pubblico, GPL)',
      `${c.processNm} nm · ${c.transistorsM} M transistor · ${c.dieMm2} mm²`,
      'L1 16 KB I + 8 KB D per core · L2 4 MB in 8 banchi',
      'RAM: 4 MCU sul chip · 8 canali FB-DIMM · ~42 GB/s',
    ];
    lines.forEach((l, i) => ctx.fillText(l, b.x + 8, b.y + 36 + i * 15));
    if (pw) {
      ctx.fillStyle = pw.T > c.tjMax ? '#ff4d6d' : '#ffd166';
      ctx.fillText(`Vcore ${pw.V.toFixed(2)} V · ${pw.P > 9999 ? '>9999' : pw.P.toFixed(0)} W · ${pw.T > 9999 ? '>9999' : pw.T.toFixed(0)} °C`, b.x + 8, b.y + 36 + 4 * 15 + 6);
    }
  };

  R.p_t2threads = function (ctx, b, sim) {
    const now = sim.now, cw = (b.w - 20) / 8, ch = 40;
    for (let k = 0; k < 8; k++) {
      ctx.fillStyle = 'rgba(180,190,210,0.7)'; ctx.font = mono(9);
      ctx.fillText('core ' + k, b.x + 10 + k * cw + 4, b.y + 42);
      for (let t = 0; t < 8; t++) {
        const th = sim.cores[k].thr[t], [col] = STATE(th, now), x = b.x + 10 + k * cw, y = b.y + 48 + t * ch + (t >> 2) * 6;
        ctx.fillStyle = hexA(col, 0.85); roundRect(ctx, x + 3, y, cw - 8, ch - 6, 4); ctx.fill();
        ctx.fillStyle = '#0b0f1a'; ctx.font = mono(9, 700);
        ctx.fillText(th.st === 'off' ? '' : (th.mn || '').slice(0, 7), x + 7, y + 20);
      }
    }
    ctx.fillStyle = 'rgba(180,190,210,0.5)'; ctx.font = '9px system-ui';
    ctx.fillText('gruppo 0 (T0-T3) sopra, gruppo 1 (T4-T7) sotto', b.x + 10, b.y + b.h - 22);
    const leg = [['#2dc653', 'pronto'], ['#ffd166', 'speculativo'], ['#ffa62b', 'conflitto'], ['#3a86ff', 'salto'], ['#ff4d6d', 'miss'], ['#f15bb5', 'FGU'], ['#7b2cbf', 'pausa'], ['#2a3040', 'libero']];
    leg.forEach(([c, n], i) => { const x = b.x + 10 + i * 60; ctx.fillStyle = c; ctx.fillRect(x, b.y + b.h - 14, 9, 9); ctx.fillStyle = '#ccd'; ctx.fillText(n, x + 12, b.y + b.h - 6); });
  };
})(window);
