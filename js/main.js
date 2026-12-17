/* Collega simulatore, le due viste (die fisico / schema) e l'interfaccia. */
(function () {
  'use strict';

  const FREQS = [0.1, 0.2, 0.3, 0.5, 0.733, 1, 1.13, 1.2, 1.4, 1.5, 2, 2.8, 3, 3.4, 3.8, 4, 4.3, 5, 5.6, 6, 7, 8, 9, 10];   // GHz
  // ns simulati per secondo reale (0.01 = 10 picosecondi al secondo: si vede il segnale correre sul filo)
  const SLOWMO = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
  const FUTURE = [
    'Passo 6 · ~2004 · x86 a 64 bit con controller RAM integrato',
    'Passo 7 · ~2021 · XuanTie C910 (RISC-V fuori ordine, progetto originale)',
  ];

  const $ = (id) => document.getElementById(id);
  const state = { cpuId: 'p6_1999', wl: 'gaming', fi: 5, si: 4, playing: true, acc: 0, stepAnim: false, view: 'die', rt: false };

  let sim, R, D;
  const cv = $('cv');
  const cur = () => (state.view === 'die' ? D : R);

  function cps() { return FREQS[state.fi] * SLOWMO[state.si]; } // cicli al secondo reale

  function build() {
    const cpu = CPU_MODELS[state.cpuId];
    SignalTiming.NS_PER_UM = SignalTiming.speed(cpu);
    const Engine = cpu.engine ? window[cpu.engine] : Sim;
    sim = new Engine(cpu, WORKLOADS[state.wl], { freqGHz: FREQS[state.fi], seed: (Math.random() * 1e9) | 0 });
    if (!R) {
      R = new Renderer(cv, CPU_LAYOUTS[state.cpuId]);
      D = new DieRenderer(cv, DIE_FLOORPLANS[state.cpuId]);
      D.onSelect = () => updateInfo();
    } else { R.setLayout(CPU_LAYOUTS[state.cpuId]); D.setFloorplan(DIE_FLOORPLANS[state.cpuId]); }
    R.glow = {}; D.glow = {};
    state.acc = 0;
    applyRT();
    $('cpuDesc').textContent = `${cpu.longName} · ${cpu.transistorsM} M transistor · ${cpu.era}`;
    if (R) { R.selected = null; D.selected = null; }
    refreshWl();
    if ($('fVal').textContent) refreshSpeed();
  }

  function setView(v) {
    state.view = v;
    D.active = v === 'die';
    for (const b of $('viewBtns').children) b.classList.toggle('on', b.dataset.v === v);
    $('dieTools').style.display = v === 'die' ? '' : 'none';
    cur().resize();
    updateInfo();
  }

  // ---------- controlli ----------
  function initUI() {
    const sel = $('cpuSel');
    for (const id in CPU_MODELS) sel.add(new Option(CPU_MODELS[id].name, id));
    for (const f of FUTURE) { const o = new Option(f + ' (in arrivo)', ''); o.disabled = true; sel.add(o); }
    sel.value = state.cpuId;
    sel.onchange = () => {
      state.cpuId = sel.value;
      // si parte dalla frequenza a cui questa CPU era venduta
      const nom = CPU_MODELS[state.cpuId].nominalGHz;
      let best = 0;
      FREQS.forEach((f, i) => { if (Math.abs(f - nom) < Math.abs(FREQS[best] - nom)) best = i; });
      state.fi = best; $('fRange').value = best;
      build();
    };

    for (const b of $('viewBtns').children) b.onclick = () => setView(b.dataset.v);

    const box = $('wlBtns');
    for (const id in WORKLOADS) {
      const w = WORKLOADS[id], b = document.createElement('button');
      b.textContent = `${w.icon} ${w.name}`;
      b.dataset.id = id;
      b.onclick = () => { state.wl = id; sim.setWorkload(w); refreshWl(); };
      box.appendChild(b);
    }
    refreshWl();

    const fr = $('fRange');
    fr.min = 0; fr.max = FREQS.length - 1; fr.step = 1; fr.value = state.fi;
    fr.oninput = () => { state.fi = +fr.value; sim.setFreq(FREQS[state.fi]); sim.resetStats(); refreshSpeed(); };
    const sr = $('sRange');
    sr.min = 0; sr.max = SLOWMO.length - 1; sr.step = 1; sr.value = state.si;
    sr.oninput = () => { state.si = +sr.value; refreshSpeed(); };
    refreshSpeed();

    $('play').onclick = togglePlay;
    $('step').onclick = stepOne;
    $('reset').onclick = () => { build(); };
    $('rt').onclick = () => { state.rt = !state.rt; if (state.rt && !state.playing) togglePlay(); applyRT(); };
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      if (e.code === 'ArrowRight') { e.preventDefault(); stepOne(); }
      if (state.view === 'die') {
        if (e.key === '+' || e.key === '=') D.zoomBy(2);
        if (e.key === '-') D.zoomBy(0.5);
        if (e.key === '0') D.fit();
      }
    });

    // strumenti della vista die
    $('zFit').onclick = () => D.fit();
    $('zIn').onclick = () => D.zoomBy(3);
    $('zOut').onclick = () => D.zoomBy(1 / 3);
    $('zCell').onclick = () => D.zoomPreset(8);
    $('zTr').onclick = () => D.zoomPreset(70);
    const ly = $('layers');
    const LAY = Object.assign({}, DieGeo.LAYER_NAMES, { bus: 'Bus globali (M4/M5)', pwr: 'Rete di alimentazione (M6)', clk: 'Albero del clock' });
    for (const k in LAY) {
      const l = document.createElement('label');
      const sw = DieGeo.STYLE[k] || (k === 'bus' ? '#e1b955' : k === 'pwr' ? '#bebecd' : '#ffbe0b');
      l.innerHTML = `<input type="checkbox" checked data-k="${k}"><i style="background:${sw}"></i>${LAY[k]}`;
      l.querySelector('input').onchange = (e) => { D.layers[k] = e.target.checked; D.tiles = {}; };
      ly.appendChild(l);
    }

    const lg = $('legend');
    for (const k in RenderColors.KIND) {
      const d = document.createElement('div');
      d.innerHTML = `<i style="background:${RenderColors.KIND[k]}"></i>${RenderColors.KIND_LABEL[k]}`;
      lg.appendChild(d);
    }
    const dm = document.createElement('div');
    dm.innerHTML = `<i style="background:${RenderColors.MULTI}"></i>stadio multiciclo: il segnale non sta in un ciclo, il chip lo aspetta`;
    lg.appendChild(dm);

    // eventi mouse della vista schema (la vista die gestisce i suoi)
    cv.addEventListener('mousemove', (e) => {
      if (state.view !== 'schema') return;
      const r = cv.getBoundingClientRect();
      R.hover = R.blockAt(e.clientX - r.left, e.clientY - r.top);
      cv.style.cursor = R.hover ? 'pointer' : 'crosshair';
    });
    cv.addEventListener('mouseleave', () => { R.hover = null; });
    cv.addEventListener('click', (e) => {
      if (state.view !== 'schema') return;
      const r = cv.getBoundingClientRect();
      const b = R.blockAt(e.clientX - r.left, e.clientY - r.top);
      R.selected = b ? b.id : null;
      updateInfo();
    });
    window.addEventListener('resize', () => cur().resize());
  }

  function refreshWl() {
    for (const b of $('wlBtns').children) b.classList.toggle('on', b.dataset.id === state.wl);
    const w = WORKLOADS[state.wl], key = sim && sim.cpu.wlKey, spec = key && w[key];
    $('wlDesc').textContent = spec && spec.desc ? spec.desc : w.desc;
  }

  function refreshSpeed() {
    const f = FREQS[state.fi], k = SLOWMO[state.si], cpu = sim.cpu;
    $('fVal').textContent = `${fmtF(f)} GHz`;
    const re = $('realism');
    const fp = DIE_FLOORPLANS[cpu.id], stg = SignalTiming.stages(cpu, fp), crit = stg[0];
    const fmax = 1 / crit.ns, nSlow = stg.filter((x) => x.ns * f > 1 + 1e-9).length;
    if (f <= fmax) {
      re.className = 'badge ok';
      re.textContent = f < cpu.nominalGHz * 0.5
        ? '✓ Realistico (più lento delle versioni in commercio)'
        : `✓ Ogni stadio sta in un ciclo. Percorso critico: ${crit.name} (${(crit.ns * 1000).toFixed(0)} ps) → max ${fmtF(fmax)} GHz; il modello più veloce prodotto andava a ${cpu.maxRealGHz} GHz`;
    } else {
      re.className = f <= fmax * 1.4 ? 'badge warn' : 'badge bad';
      const eff = 1 / Math.max(...stg.map((x) => Math.ceil(x.ns * f - 1e-9) / f));
      re.textContent = `⏳ Un ciclo dura ${(1000 / f).toFixed(0)} ps: ${nSlow} stadi su ${stg.length} non ci stanno e diventano multiciclo (in arancione). ` +
        `Il percorso critico (${(crit.ns * 1000).toFixed(0)} ps) prende ${Math.ceil(crit.ns * f - 1e-9)} cicli: il chip va come a ~${fmtF(eff)} GHz. ` +
        `Un miss in RAM costa ${Math.round(cpu.mem.latencyNs * f)} cicli.`;
    }
    $('sVal').textContent = k < 1 ? `1 s = ${(k * 1000).toFixed(0)} ps` : `1 s = ${k} ns`;
    const slow = 1e9 / k;
    const c = cps();
    $('sInfo').textContent = `${c < 1 ? 'un ciclo ogni ' + (1 / c).toFixed(1) + ' s' : c.toFixed(c < 10 ? 1 : 0) + ' cicli al secondo'} · rallentato ${slow.toExponential(0).replace('e+', '×10^')} volte · i segnali viaggiano sempre a ~${Math.round(SignalTiming.speed(cpu) * 1e6)} ps/mm; una porta logica (FO4) impiega ~${Math.round(cpu.timing.fo4Ns * 1000)} ps`;
  }

  function togglePlay() {
    state.playing = !state.playing;
    state.stepAnim = false;
    $('play').textContent = state.playing ? '⏸ Pausa' : '▶ Avvia';
  }

  // ---------- tempo reale ----------
  // 1 secondo dell'orologio = 1 secondo di CPU. Nessun browser calcola un miliardo di cicli al secondo
  // con questo dettaglio: ogni fotogramma simula per intero un CAMPIONE di cicli consecutivi e lo usa
  // come immagine dei ~16 ms reali del fotogramma. Le grandezze medie (occupazione dei fili, IPC,
  // hit rate, potenza) sono quelle vere; i totali nel tempo reale sono stime dichiarate come tali.
  const rt = { wall: 0, cyc: 0, util: {}, rate: 0 };
  function applyRT() {
    if (!sim) return;
    sim.visual = !state.rt;
    sim.use = state.rt ? {} : null;
    sim.packets = []; sim.spans = []; if (sim.flashes) sim.flashes = [];
    rt.wall = 0; rt.cyc = 0; rt.util = {}; rt.rate = 0;
    R.ui.rt = D.ui.rt = state.rt; R.ui.util = D.ui.util = rt.util;
    $('rt').classList.toggle('on', state.rt);
    $('rt').textContent = state.rt ? '⚡ Tempo reale attivo · torna al rallentatore' : '⚡ Tempo reale';
    $('sRange').disabled = state.rt;
    $('rtInfo').textContent = state.rt ? '' : 'Al ritmo vero il segnale attraversa il chip in un paio di nanosecondi: non si vede muovere, si vede quanto lavora ogni filo.';
    state.acc = 0;
  }
  function rtFrame(dt) {
    const t0 = performance.now(), acc = {};
    let n = 0;
    while (performance.now() - t0 < 14 && n < 2e5) {
      for (let i = 0; i < 100; i++) { sim.step(); for (const k in sim.act) acc[k] = (acc[k] || 0) + sim.act[k]; }
      n += 100;
    }
    for (const k in acc) acc[k] /= n;
    R.absorb(acc); D.absorb(acc);
    // occupazione media di ogni filo nel campione, smussata fra i fotogrammi
    const use = sim.use;
    for (const k in rt.util) if (!use[k]) rt.util[k].v *= 0.85;
    for (const k in use) {
      const v = Math.min(1, use[k].c / n), o = rt.util[k] || (rt.util[k] = { v: 0, kind: use[k].kind });
      o.v = o.v * 0.7 + v * 0.3; o.kind = use[k].kind;
    }
    sim.use = {};
    rt.wall += dt; rt.cyc += n;
    rt.rate = rt.rate ? rt.rate * 0.9 + 0.1 * n / Math.max(dt, 1e-3) : n / Math.max(dt, 1e-3);
  }
  function rtText() {
    const f = sim.freq, real = f * 1e9, s = sim.stats, ipc = s.cycles ? s.retired / s.cycles : 0;
    const ratio = real / Math.max(1, rt.rate);
    const big = (x) => x >= 1e9 ? (x / 1e9).toFixed(2) + ' miliardi' : x >= 1e6 ? (x / 1e6).toFixed(1) + ' milioni' : Math.round(x).toLocaleString('it-IT');
    return `1 s qui = 1 s di CPU = ${big(real)} di cicli. Il browser ne calcola per intero ~${big(rt.rate)} al secondo, ` +
      `quindi ogni fotogramma è un campione di cicli consecutivi (1 ciclo calcolato su ~${big(ratio)} reali): le medie (occupazione dei fili, IPC, potenza) sono vere. ` +
      `Da quando è attivo: ${rt.wall.toFixed(1)} s di CPU, ~${big(ipc * real * rt.wall)} istruzioni (stima da IPC × frequenza × tempo).`;
  }

  function stepOne() {
    if (state.rt) { state.rt = false; applyRT(); }
    if (state.playing) togglePlay();
    sim.step();
    R.absorb(sim.act); D.absorb(sim.act);
    state.acc = 0;
    state.stepAnim = true;
  }

  // ---------- statistiche ----------
  const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
  function updateStatsT1() {
    const s = sim.stats, f = sim.freq, cpu = sim.cpu, pw = R.ui.pw || sim.power();
    const t2 = cpu.engine === 'SimT2', perCore = t2 ? 2 : 1, nThr = cpu.cores * cpu.threadsPerCore;
    const ipc = s.cycles ? s.retired / s.cycles : 0, cyc = Math.max(1, s.cycles);
    const nAct = sim.threads.filter((t) => t.st !== 'off').length;
    const rows = [
      ['h', 'Prestazioni (tutto il chip)'],
      ['Cicli simulati', s.cycles.toLocaleString('it-IT') + ` (${(s.cycles / f).toFixed(1)} ns)`],
      ['Istruzioni per ciclo', ipc.toFixed(2) + ` / max ${cpu.cores * perCore}`],
      ['Per core', (ipc / cpu.cores).toFixed(2) + ` / max ${perCore}`],
      ['Velocità equivalente', (ipc * f * 1000).toFixed(0) + ' MIPS'],
      ['Thread con lavoro', `${nAct} / ${nThr}`],
      ['Istruzioni annullate (rollback)', pct(s.rolled, s.issued)],
      ['Trasferimenti multiciclo', pct(s.multiHops, s.hops)],
    ];
    if (t2) rows.push(['h', 'Due gruppi di thread per core'],
      ['Cicli con 2 istruzioni nello stesso core', pct(s.dual, cyc * cpu.cores)],
      ['Conflitti LSU / FGU fra i gruppi', `${s.lsuConf.toLocaleString('it-IT')} / ${s.fguConf.toLocaleString('it-IT')}`],
      ['Salti presi (4 cicli persi dal thread)', s.taken.toLocaleString('it-IT')]);
    rows.push(['h', 'Memoria'],
      ['Hit L1 istruzioni', pct(s.l1iAcc - s.l1iMiss, s.l1iAcc)],
      ['Hit L1 dati (8 KB)', pct(s.l1dHit, s.l1dAcc)],
      [t2 ? 'Hit L2 (4 MB, 8 banchi)' : 'Hit L2 (3 MB condivisa)', pct(s.l2Hit, s.l2Acc)],
      ['Miss L1D: attesa media', s.missLat[1] ? `${(s.missLat[0] / s.missLat[1]).toFixed(0)} cicli = ${(s.missLat[0] / s.missLat[1] / f).toFixed(0)} ns` : '—'],
      ['h', t2 ? 'Crossbar e FGU' : 'Crossbar e FPU'],
      ['Pacchetti PCX / CPX per ciclo', `${(s.pcxPk / cyc).toFixed(2)} / ${(s.cpxPk / cyc).toFixed(2)}`],
      ['Attesa media in arbitraggio', s.pcxPk ? (s.pcxWait / s.pcxPk).toFixed(2) + ' cicli' : '—']);
    if (t2) rows.push(['Operazioni FGU (8 unità)', `${s.fguOps.toLocaleString('it-IT')} · ${(s.fguOps / cyc).toFixed(2)} per ciclo`],
      ['Divisori (FPD) occupati', pct(Math.min(cyc * cpu.cores, s.fpdBusy), cyc * cpu.cores)],
      ['h', 'I/O sul chip'],
      ['Pacchetti di rete (DMA in L2)', s.net.toLocaleString('it-IT')],
      ['DMA PCI-Express / comandi PIO', `${s.pcie.toLocaleString('it-IT')} / ${s.pio.toLocaleString('it-IT')}`]);
    else rows.push(['FPU: operazioni', `${s.fpOps.toLocaleString('it-IT')} · ritorno ${s.fpLat[1] ? (s.fpLat[0] / s.fpLat[1]).toFixed(0) : '—'} cicli`],
      ['FPU divisore occupato', pct(Math.min(cyc, s.fpuBusyBy.fpdiv), cyc)]);
    rows.push(['h', 'Energia (a regime)'], ['Tensione richiesta', pw.V.toFixed(2) + ' V'], ['Potenza', pw.P > 9999 ? '> 9999 W' : pw.P.toFixed(1) + ' W'], ['Temperatura', pw.T > 9999 ? '> 9999 °C' : pw.T.toFixed(0) + ' °C']);
    $('stats').innerHTML = rows.map(([a, b]) => (a === 'h' ? `<span class="h">${b}</span>` : `<span>${a}</span><span class="v">${b}</span>`)).join('');
    const parts = t2 ? [
      ['istruzione emessa', '#2dc653', s.slotIssue - s.rolled],
      ['emessa ma annullata (rollback)', '#ffd166', Math.min(s.rolled, s.slotIssue)],
      ['conflitto fra i gruppi (LSU/FGU/MUL)', '#ffa62b', s.slotHazard],
      ['stadio multiciclo (clock troppo veloce)', '#e76f51', s.slotMulti],
      ['tutti i thread del gruppo aspettano la memoria', '#ff4d6d', s.slotMem],
      ['aspettano la FGU / il divisore', '#f15bb5', s.slotFgu],
      ['salti presi', '#3a86ff', s.slotOther],
      ['nessun thread con lavoro', '#7b2cbf', s.slotIdle],
    ] : [
      ['istruzione emessa', '#2dc653', s.slotIssue - s.rolled],
      ['emessa ma annullata (rollback)', '#ffd166', Math.min(s.rolled, s.slotIssue)],
      ['stadio multiciclo (clock troppo veloce)', '#ffa62b', s.slotMulti],
      ['tutti i thread aspettano la memoria', '#ff4d6d', s.slotMem],
      ['tutti aspettano la FPU', '#f15bb5', s.slotFpu],
      ['salti / MUL / DIV', '#3a86ff', s.slotOther],
      ['nessun thread con lavoro', '#7b2cbf', s.slotIdle],
    ];
    const tot = Math.max(1, s.slots);
    $('stallBar').innerHTML = parts.map(([n, c, v]) => `<div title="${n}: ${pct(v, tot)}" style="width:${100 * v / tot}%;background:${c}"></div>`).join('');
    $('stallLegend').innerHTML = parts.map(([n, c, v]) => `<span><i style="background:${c}"></i>${n} ${pct(v, tot)}</span>`).join('');
    updateInfo();
  }

  function updateStatsZ5() {
    const s = sim.stats, f = sim.freq, cpu = sim.cpu, pw = R.ui.pw || sim.power();
    const cyc = Math.max(1, s.cycles), ipc = s.retired / cyc;
    const nAct = sim.threads.filter((t) => t.st !== 'off').length;
    const lat = (i) => (s.loadLat[i][1] ? s.loadLat[i][0] / s.loadLat[i][1] : 0);
    const rows = [
      ['h', 'Prestazioni (tutto il chip)'],
      ['Cicli simulati', s.cycles.toLocaleString('it-IT') + ` (${(s.cycles / f).toFixed(1)} ns)`],
      ['µop ritirate per ciclo', ipc.toFixed(2) + ` / max ${cpu.cores * cpu.retireWidth}`],
      ['Per core', (ipc / cpu.cores).toFixed(2) + ` / max ${cpu.retireWidth}`],
      ['Velocità equivalente', (ipc * f).toFixed(0) + ' miliardi di µop/s'],
      ['Thread con lavoro', `${nAct} / ${cpu.cores * cpu.threadsPerCore}`],
      ['Trasferimenti multiciclo', pct(s.multiHops, s.hops)],
      ['h', 'Fuori ordine'],
      ['Salti predetti male', pct(s.mispredicts, s.branches)],
      ['Penalità media di un salto sbagliato', s.mpPenalty[1] ? (s.mpPenalty[0] / s.mpPenalty[1]).toFixed(0) + ' cicli' : '—'],
      ['ROB più pieno (per thread)', `${s.maxRob} / ${cpu.robSize}`],
      ['Miss dell\'op cache (decoder x86 acceso)', pct(s.ocMiss, s.dispatched / 6)],
      ['h', 'Memoria (latenza di una load)'],
      ['L1D 48 KB', `${pct(s.l1dHit, s.l1dAcc)} hit · ${lat(0).toFixed(0)} cicli`],
      ['L2 1 MB', `${pct(s.l2Hit, s.l2Acc)} hit · ${lat(1).toFixed(0)} cicli`],
      ['L3 96 MB per CCD', `${pct(s.l3Hit, s.l3Acc)} hit · ${lat(2).toFixed(0)} cicli`],
      ['…di cui dalla cache 3D', pct(s.l3Stacked, s.l3Hit)],
      ['RAM DDR5', s.loadLat[3][1] ? `${lat(3).toFixed(0)} cicli = ${(lat(3) / f).toFixed(0)} ns` : '—'],
      ['Linee portate dal prefetcher', pct(s.prefetched, s.ramAcc)],
      ['h', 'Infinity Fabric e DDR5'],
      ['Banda RAM usata', `${sim.ramGBs().toFixed(1)} GB/s / ${(cpu.mem.channels * cpu.mem.mts * 8 / 1000).toFixed(1)}`],
      ['Canali DDR5 occupati', s.umcBusy.map((x) => pct(Math.min(x, cyc), cyc)).join(' · ')],
      ['Link GMI in lettura (CCD 0 · 1)', s.gmiRdBusy.map((x) => pct(Math.min(x, cyc), cyc)).join(' · ')],
      ['Comandi GPU / DMA SSD / interrupt', `${s.gpuCmds} / ${s.nvme} / ${s.irqs}`],
      ['h', 'Energia (a regime)'], ['Tensione richiesta', pw.V.toFixed(2) + ' V'], ['Potenza', pw.P > 9999 ? '> 9999 W' : pw.P.toFixed(1) + ' W'], ['Temperatura', pw.T > 9999 ? '> 9999 °C' : pw.T.toFixed(0) + ' °C'],
    ];
    $('stats').innerHTML = rows.map(([a, b]) => (a === 'h' ? `<span class="h">${b}</span>` : `<span>${a}</span><span class="v">${b}</span>`)).join('');
    const parts = [
      ['µop ritirate', '#2dc653', s.slotRet],
      ['perse per salti sbagliati', '#ff2a2a', s.slotBad],
      ['front-end (op cache, L1I, salti presi)', '#3a86ff', s.slotFe],
      ['ROB pieno dietro la memoria', '#ff4d6d', s.slotMem],
      ['core: ROB/scheduler pieni, dipendenze', '#ffa62b', s.slotCore],
      ['stadio multiciclo (clock troppo veloce)', '#e76f51', s.slotMulti],
      ['core in sonno / senza lavoro', '#7b2cbf', s.slotIdle],
    ];
    const tot = Math.max(1, s.slots);
    $('stallBar').innerHTML = parts.map(([n, c, v]) => `<div title="${n}: ${pct(v, tot)}" style="width:${100 * v / tot}%;background:${c}"></div>`).join('');
    $('stallLegend').innerHTML = parts.map(([n, c, v]) => `<span><i style="background:${c}"></i>${n} ${pct(v, tot)}</span>`).join('');
    updateInfo();
  }

  function updateStats() {
    if (sim.cpu.engine === 'SimZ5') return updateStatsZ5();
    if (sim.cpu.engine === 'SimT1' || sim.cpu.engine === 'SimT2') return updateStatsT1();
    const s = sim.stats, f = sim.freq, cpu = sim.cpu;
    const ipc = s.cycles ? s.retired / s.cycles : 0;
    const ram = s.loadLat.RAM;
    const ramCyc = ram[1] ? ram[0] / ram[1] : cpu.mem.latencyNs * f + cpu.l1d.lat + cpu.l2.lat + 3;
    const pw = R.ui.pw;
    const rows = [
      ['h', 'Prestazioni'],
      ['Cicli simulati', s.cycles.toLocaleString('it-IT') + ` (${(s.cycles / f).toFixed(1)} ns)`],
      ['IPC (istruzioni per ciclo)', ipc.toFixed(2) + ` / max ${cpu.retireWidth}`],
      ['IPC ultimi 256 cicli', sim.windowIPC().toFixed(2)],
      ['Velocità equivalente', (ipc * f * 1000).toFixed(0) + ' MIPS'],
      ['Trasferimenti multiciclo', pct(s.multiHops, s.hops)],
      ['h', 'Memoria'],
      ['Hit L1 istruzioni', pct(s.l1iAcc - s.l1iMiss, s.l1iAcc)],
      ['Hit L1 dati', pct(s.l1dHit, s.l1dAcc)],
      ['Hit L2', pct(s.l2Hit, s.l2Acc)],
      ['Miss RAM: attesa', `${ramCyc.toFixed(0)} cicli = ${(ramCyc / f).toFixed(0)} ns`],
      ['FSB utilizzato', pct(Math.min(s.fsbBusy, s.cycles), s.cycles)],
      ['h', 'Salti'],
      ['Salti predetti male', pct(s.mispredicts, s.branches)],
      ['µop buttate (flush)', s.flushed.toLocaleString('it-IT')],
    ];
    if (sim.branchDepth) {
      rows.push(['h', 'Pipeline lunga'],
        ['Profondità fino alla verifica di un salto', `${sim.branchDepth()} cicli`],
        ['µop ripartite a vuoto (replay)', `${s.replays.toLocaleString('it-IT')} (${pct(s.replays, s.issued)} delle emissioni)`],
        ['Cicli a costruire tracce (miss TC)', pct(s.tcBuildCycles, s.cycles)],
        ['ALU a doppia frequenza', sim.dpump ? `attiva · 2 µop nello stesso ciclo: ${pct(s.dualIssue, s.cycles)} dei cicli` : 'NO: a questo clock mezzo ciclo non basta all\'ALU']);
    }
    if (s.gpuCmds || state.wl === 'gaming') {
      rows.push(['h', 'Scheda video'], ['GPU occupata', pct(Math.min(s.gpuBusy, s.cycles), s.cycles)], ['Comandi / frame', `${s.gpuCmds} / ${s.gpuFrames}`]);
      if (s.gpuStallCycles) rows.push(['CPU bloccata dalla GPU', pct(s.gpuStallCycles, s.cycles)]);
    }
    if (pw) rows.push(['h', 'Energia (a regime)'], ['Tensione richiesta', pw.V.toFixed(2) + ' V'], ['Potenza', pw.P > 9999 ? '> 9999 W' : pw.P.toFixed(1) + ' W'], ['Temperatura', pw.T > 9999 ? '> 9999 °C' : pw.T.toFixed(0) + ' °C']);
    $('stats').innerHTML = rows.map(([a, b]) => (a === 'h' ? `<span class="h">${b}</span>` : `<span>${a}</span><span class="v">${b}</span>`)).join('');

    const useful = s.cycles - s.haltCycles - s.stallFrontend - s.stallMemory - s.stallExec;
    const parts = [
      ['ritira istruzioni', '#2dc653', useful],
      ['aspetta memoria', '#ff4d6d', s.stallMemory],
      ['front-end vuoto (miss I$ / salto sbagliato)', '#3a86ff', s.stallFrontend],
      ['aspetta calcoli/dipendenze', '#fb8500', s.stallExec],
      ['HLT (dorme)', '#f72585', s.haltCycles],
    ];
    $('stallBar').innerHTML = parts.map(([n, c, v]) => `<div title="${n}: ${pct(v, s.cycles)}" style="width:${s.cycles ? 100 * v / s.cycles : 0}%;background:${c}"></div>`).join('');
    $('stallLegend').innerHTML = parts.map(([n, c, v]) => `<span><i style="background:${c}"></i>${n} ${pct(v, s.cycles)}</span>`).join('');
    updateInfo();
  }

  function updateInfo() {
    const V = cur();
    const h = V.selected ? { id: V.selected } : V.hover;
    if (!h || !h.id) return;
    if (h.id === 'PAD') { $('info').innerHTML = '<b style="color:#fff">Pad di I/O</b><br>Piazzole metalliche sul bordo del die: qui il chip è collegato al package (e da lì ai pin del socket). Accanto a ogni pad ci sono diodi di protezione ESD.'; return; }
    const b = V.by[h.id];
    if (!b) return;
    const pre = sim.cpu.infoPrefix || '';
    const up = sim.cpu.unitPrefix || 'T1_';
    const info = BLOCK_INFO[b.info] || (b.unit && (BLOCK_INFO[up + b.unit] || BLOCK_INFO['T1_' + b.unit])) || (pre && (BLOCK_INFO[pre + h.id] || BLOCK_INFO[pre + h.id.replace(/\d+$/, '')])) || BLOCK_INFO[h.id] || BLOCK_INFO[h.id.replace(/\d+$/, '')] || '';
    let html = `<b style="color:#fff">${b.label}</b><br>${info}`;
    const reg = state.view === 'die' && V.hover && V.hover.id === h.id ? V.hover.region : null;
    if (reg) html += `<br><br><b style="color:#cfe">${reg.label}</b><br>${DieRenderer.KIND_INFO[reg.kind] || ''}`;
    $('info').innerHTML = html;
  }

  // ---------- ciclo di animazione ----------
  let last = performance.now(), lastStats = 0;
  function frame(t) {
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (state.playing && state.rt) {
      rtFrame(dt);
    } else if (state.playing) {
      state.acc += dt * cps();
      let n = 0;
      while (state.acc >= 1 && n < 5000) { sim.step(); R.absorb(sim.act); D.absorb(sim.act); state.acc -= 1; n++; }
      if (state.acc > 1) state.acc = 0.999;
    } else if (state.stepAnim) {
      // il passo singolo avanza alla stessa velocità del rallentatore
      state.acc = Math.min(0.999, state.acc + dt * Math.max(cps(), 0.5));
      if (state.acc >= 0.999) state.stepAnim = false;
    }
    const T = sim.now - 1 + state.acc;
    const pw = sim.power();
    R.ui.T = T; R.ui.pw = pw; D.ui.pw = pw;
    cur().draw(sim, T, state.playing ? cps() : 1);
    if (t - lastStats > 250) { updateStats(); if (state.rt) $('rtInfo').textContent = rtText(); lastStats = t; }
    requestAnimationFrame(frame);
  }

  build();
  initUI();
  setView('die');
  requestAnimationFrame(frame);
  window.__app = { get sim() { return sim; }, get R() { return R; }, get D() { return D; }, state };
})();
