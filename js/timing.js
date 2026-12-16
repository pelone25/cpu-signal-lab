/*
 * Tempo fisico dei segnali.
 *
 * Il simulatore decide QUANDO un segnale parte (fronte di clock, in cicli).
 * Quanto ci mette ad arrivare dipende solo dal filo, NON dal clock:
 *   ritardo = lunghezza × ritardo per unità di lunghezza.
 * A 180 nm un filo globale con ripetitori fa circa 80 ps/mm.
 * Quindi a frequenza bassa il segnale arriva presto e poi aspetta il fronte
 * successivo; a frequenza alta un filo lungo può NON arrivare entro il ciclo
 * (violazione di timing) — il motivo fisico per cui un chip ha una frequenza massima.
 */
window.SignalTiming = {
  NS_PER_UM: 0.00008,     // 80 ps/mm
  OFFCHIP_NS: 0.6,        // per segmento fuori chip (driver del pad + pista sul PCB)
  TRAIL_NS: 0.25,         // lunghezza della scia, espressa in tempo di volo
  FADE_NS: 1.2,           // per quanto resta la traccia dopo l'arrivo

  // p: pacchetto {t0,t1} in cicli; T: tempo corrente in cicli; f: GHz; travelNs: tempo di volo del percorso.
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
    // violazione: un trasferimento "da un ciclo" che arriva dopo il fronte successivo
    const late = (p.t1 - p.t0) <= 2.01 && arrive > t1 + 1e-6;
    const fade = now > end ? 1 - (now - end) / this.FADE_NS : 1;
    return { head, tail: Math.min(head, tail), arrived: el >= travel, late, fade, waiting: el >= travel && now < t1 };
  },
};
