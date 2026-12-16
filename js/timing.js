/*
 * Tempo fisico dei segnali.
 *
 * Quanto ci mette un segnale ad arrivare dipende solo dal filo e dalla logica che
 * attraversa, NON dal clock:
 *   tempo di uno stadio = logica (in FO4, il ritardo di una porta tipica)
 *                       + overhead del registro (setup, clock-to-q, skew)
 *                       + volo sul filo (lunghezza × ~80 ps/mm a 180 nm con ripetitori).
 * Se il ciclo è più corto del tempo dello stadio, il registro a valle non può
 * catturare il dato al fronte successivo: lo stadio deve TENERE il dato per
 * k = ⌈tempo / periodo⌉ cicli (percorso multiciclo). Il segnale arriva quando
 * arriva; il chip va più lento in cicli, e oltre la frequenza del percorso critico
 * alzare i GHz non dà più prestazioni.
 */
window.SignalTiming = {
  NS_PER_UM: 0.00008,     // 80 ps/mm
  OFFCHIP_NS: 0.6,        // per segmento fuori chip (driver del pad + pista sul PCB)
  TRAIL_NS: 0.25,         // lunghezza della scia, espressa in tempo di volo
  FADE_NS: 1.2,           // per quanto resta la traccia dopo l'arrivo

  polyLen(pts) {
    let l = 0;
    for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
  },
  // volo sul filo di un bus del die (ns); 0 se il bus non è sul die
  wireNs(fp, name, nsPerUm) {
    const b = fp && fp.buses[name.replace(/^-/, '')];
    return b ? this.polyLen(b.pts) * (nsPerUm || this.NS_PER_UM) : 0;
  },
  // velocità del filo del processo di questa CPU (ns/µm)
  speed(cpu) { return (cpu && cpu.timing && cpu.timing.nsPerUm) || 0.00008; },
  // stadi di pipeline assegnati dal progetto a un bus (stadi "Drive" per i fili lunghi)
  busStages(fp, name) {
    const b = fp && fp.buses[name.replace(/^-/, '')];
    return (b && b.stages) || 1;
  },
  // tempo di UNO stadio che termina sul bus `name` (ns). Se il progetto ha diviso il filo
  // in più stadi (latch intermedi), ognuno porta una parte del volo e ha il suo registro.
  busStageNs(cpu, fp, name) {
    const t = cpu.timing, b = fp && fp.buses[name.replace(/^-/, '')];
    const logic = b && b.logic != null ? b.logic : t.busLogicFO4;
    return (logic + t.latchFO4) * t.fo4Ns + this.wireNs(fp, name, this.speed(cpu)) / this.busStages(fp, name);
  },
  // tempo di uno stadio interno di un'unità (ALU, cache...) (ns)
  unitStageNs(cpu, unit) {
    const t = cpu.timing;
    return ((t.unitFO4[unit] ?? t.busLogicFO4) + t.latchFO4) * t.fo4Ns;
  },
  // tutti gli stadi del chip con il loro tempo, dal più lento
  stages(cpu, fp) {
    const out = [];
    if (fp) for (const n in fp.buses) if (!fp.buses[n].offchip) out.push({ id: n, name: fp.buses[n].name, ns: this.busStageNs(cpu, fp, n), wire: this.wireNs(fp, n, this.speed(cpu)) });
    for (const u in cpu.timing.unitFO4) out.push({ id: u, name: (cpu.timing.unitNames || {})[u] || 'stadio ' + u, ns: this.unitStageNs(cpu, u), wire: 0 });
    return out.sort((a, b) => b.ns - a.ns);
  },
  // frequenza massima: quella del percorso critico
  fmaxGHz(cpu, fp) { return 1 / this.stages(cpu, fp)[0].ns; },

  // p: pacchetto {t0,t1,k} in cicli; T: tempo corrente in cicli; f: GHz; travelNs: tempo di volo del percorso.
  state(p, T, f, travelNs) {
    const now = T / f, t0 = p.t0 / f, t1 = p.t1 / f;
    const el = now - t0;
    if (el < 0) return null;
    const travel = Math.max(1e-4, travelNs);
    const arrive = t0 + travel;
    const end = Math.max(arrive, t1);
    if (now > end + this.FADE_NS) return null;
    const head = Math.min(1, el / travel);
    const tail = Math.max(0, (el - this.TRAIL_NS) / travel);
    // stadio multiciclo: il segnale non sta in un ciclo, il chip lo aspetta k cicli
    const multi = (p.k || 1) > 1;
    const fade = now > end ? 1 - (now - end) / this.FADE_NS : 1;
    return { head, tail: Math.min(head, tail), arrived: el >= travel, multi, k: p.k || 1, fade, waiting: el >= travel && now < t1 };
  },
};
