/*
 * Carichi di lavoro. Descrivono il PROGRAMMA, non la CPU:
 *  - mix: frazione di istruzioni per tipo (somma = 1)
 *  - l1iMiss / l1dMiss: miss rate misurato con cache da 16 KB
 *  - l2Miss: miss rate locale dell'L2 misurato con L2 da 256 KB
 *    (per CPU con cache diverse si scala con la regola empirica miss ∝ 1/√dimensione)
 *  - mispredict: frazione di salti predetti male con un predittore di riferimento
 *  - depProb / depDist: probabilità che un'istruzione dipenda da una delle ultime depDist
 *  - agpFrac: frazione degli store diretti alla scheda video (write-combining)
 *  - dmaPerUs: trasferimenti DMA disco→RAM per microsecondo (compresso per la visualizzazione)
 *  - haltNs: durata di ogni HLT (nella realtà ~1 ms; qui compresso a centinaia di ns)
 *  - stream: quanto il programma legge la memoria in sequenza (0-1): misura cosa può fare un prefetcher
 *  - nb: descrizione specifica per la CPU a pipeline lunga (passo 3)
 *  - t2: come sopra per l'UltraSPARC T2 (passo 4, 64 thread); netPerUs = pacchetti di rete in arrivo
 *  - z5: Ryzen 9 9950X3D2 (passo 5, 32 thread); l3Miss = miss locale della L3 con 96 MB e 16 thread
 *        sul CCD; gpuFrac = store diretti alla scheda video
 *  - t1: come gira lo stesso programma su una CPU multithread (UltraSPARC T1, passo 2):
 *        threads = quanti dei 32 thread hardware hanno lavoro; desc = spiegazione specifica
 */
window.WORKLOADS = {
  idle: {
    name: 'IDLE', icon: '💤',
    desc: 'Sistema operativo inattivo. Il core esegue HLT e si addormenta (clock gating) finché il timer del southbridge non manda un interrupt: allora esegue un breve gestore e torna a dormire. Tempi di sonno compressi per renderli visibili.',
    mix: { int: 0.40, branch: 0.20, load: 0.25, store: 0.12, fp: 0, simd: 0, hlt: 0.03 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.04, l1dMiss: 0.10, l2Miss: 0.30, mispredict: 0.10,
    depProb: 0.5, depDist: 4, agpFrac: 0, dmaPerUs: 0.05, haltNs: 400,

    t1: { threads: 32, haltNs: 2500, desc: 'Sistema inattivo: i 32 thread eseguono il loop di idle dell\'hypervisor e si fermano finché l\'I/O bridge non manda un interrupt. Il core resta acceso ma quasi tutti gli slot sono vuoti.' },
    t2: { threads: 64, haltNs: 2500, dmaPerUs: 0.05, desc: 'Sistema inattivo: i 64 thread eseguono il loop di idle dell\'hypervisor e si fermano finché la NCU non manda un interrupt. Gli slot di emissione restano quasi tutti vuoti, ma a 65 nm il chip consuma comunque una ventina di watt di leakage.' },
    z5: { threads: 32, haltNs: 3000, l3Miss: 0.2, desc: 'Sistema inattivo: i 32 thread eseguono MWAIT e i core scendono negli stati di sonno (C-state) finché il die di I/O non manda un interrupt. I CCD sono quasi spenti, ma il die di I/O (controller RAM, PCIe, Infinity Fabric) resta acceso: è lui a consumare la maggior parte dei ~30 W a riposo.' },
    stream: 0.0,
    nb: { desc: 'Sistema inattivo: il core esegue HLT e si spegne a ogni interrupt del timer. A 90 nm però la corrente di leakage scorre anche a clock fermo: il chip consuma decine di watt senza fare niente.' },
  },
  highload: {
    name: 'Carico elevato', icon: '🔥',
    desc: 'Codice intero "generico" (compilazione, server, database): tanti salti difficili da prevedere e accessi sparsi alla memoria. È il caso tipico in cui la CPU spreca molti cicli in attesa.',
    mix: { int: 0.40, branch: 0.18, load: 0.26, store: 0.12, fp: 0.02, simd: 0.02, hlt: 0 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.03, l1dMiss: 0.06, l2Miss: 0.20, mispredict: 0.08,
    depProb: 0.55, depDist: 5, agpFrac: 0, dmaPerUs: 0.3, haltNs: 0,

    t1: { threads: 32, desc: 'Server web/database: 32 richieste servite in parallelo, una per thread hardware. È il carico per cui il T1 è stato progettato: mentre un thread aspetta la memoria, gli altri tre del core lavorano.' },
    t2: { threads: 64, netPerUs: 0.6, desc: 'Server web/database: 64 richieste in parallelo, una per thread hardware. Le richieste arrivano dalle due porte Ethernet 10 Gb integrate (NIU) e i pacchetti vanno in L2 via DMA. Mentre un thread aspetta la memoria, gli altri 3 del suo gruppo lavorano.' },
    z5: { threads: 32, l3Miss: 0.25, desc: 'Compilazione o server: 32 thread su 16 core (2 per core con SMT). Il predittore di salti di Zen 5 ne sbaglia pochi, ma ogni errore costa ~13 cicli del thread; i miss sparsi in memoria riempiono il ROB da 448 voci e i due thread dello stesso core si spartiscono le risorse.' },
    stream: 0.1,
    nb: { desc: 'Codice intero con tanti salti difficili: è il caso peggiore per una pipeline di 31 stadi. Ogni salto sbagliato butta via ~30 cicli di lavoro, e le load che mancano la L1 fanno ripartire a vuoto le µop dipendenti (replay).' },
  },
  image: {
    name: 'Elaborazione immagini', icon: '🖼️',
    desc: 'Filtri su immagini grandi con istruzioni SIMD (MMX/SSE): molti pixel per istruzione, cicli semplici e prevedibili, ma l\'immagine non sta in cache e i dati arrivano in streaming dalla RAM.',
    mix: { int: 0.14, branch: 0.05, load: 0.30, store: 0.14, fp: 0.02, simd: 0.35, hlt: 0 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.002, l1dMiss: 0.12, l2Miss: 0.60, mispredict: 0.02,
    depProb: 0.35, depDist: 6, agpFrac: 0, dmaPerUs: 1.0, haltNs: 0,

    t1: { threads: 32, desc: 'L\'immagine viene divisa in 32 strisce, una per thread. Il T1 non ha un\'unità SIMD: i filtri diventano istruzioni intere. I dati arrivano in streaming dai 4 canali DDR2.' },
    t2: { threads: 64, desc: 'L\'immagine viene divisa in 64 strisce. I filtri usano le istruzioni VIS nella FGU del core (6 cicli, una per ciclo). I dati arrivano in streaming dagli 8 canali FB-DIMM: è il carico che misura la banda di memoria.' },
    z5: { threads: 32, l3Miss: 0.6, desc: 'Filtri AVX-512 su immagini da centinaia di MB: ogni istruzione lavora 64 byte alla volta su 4 pipe da 512 bit. I dati arrivano in streaming dalla DDR5: il prefetcher li chiede in anticipo, ma 2 canali (~90 GB/s) non bastano a 32 thread così veloci. È il carico limitato dalla banda di memoria.' },
    stream: 0.9,
    nb: { desc: "Filtri con SSE2/SSE3 su 128 bit: codice prevedibile, che la pipeline lunga digerisce bene. Il prefetcher hardware della L2 riconosce la lettura in sequenza dell'immagine e porta i dati prima che servano." },
  },
  numeric: {
    name: 'Simulazione numerica', icon: '🧮',
    desc: 'Calcolo scientifico in virgola mobile (x87): catene di FADD/FMUL dipendenti e qualche FDIV lenta. Salti quasi perfettamente prevedibili, ma matrici grandi che mancano spesso la cache.',
    mix: { int: 0.12, branch: 0.07, load: 0.30, store: 0.11, fp: 0.40, simd: 0, hlt: 0 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.001, l1dMiss: 0.08, l2Miss: 0.45, mispredict: 0.015,
    depProb: 0.7, depDist: 3, agpFrac: 0, dmaPerUs: 0, haltNs: 0,

    t1: { threads: 32, desc: 'Calcolo in virgola mobile su 32 thread: tutti devono passare dall\'UNICA FPU del chip, attraverso il crossbar. È il punto debole noto del T1: la FPU diventa il collo di bottiglia.' },
    t2: { threads: 64, desc: 'Calcolo in virgola mobile su 64 thread. A differenza del T1 ogni core ha la sua FGU (6 cicli, una operazione per ciclo): il collo di bottiglia del passo 2 è sparito, resta il conflitto quando entrambi i gruppi di thread vogliono la FGU nello stesso ciclo.' },
    z5: { threads: 32, l3Miss: 0.35, desc: 'Calcolo in virgola mobile vettoriale: catene di FMA da 512 bit (4 cicli). Ogni core ne avvia 2 per ciclo; il ROB enorme permette di lavorare su molte iterazioni del ciclo insieme mentre le load aspettano la memoria.' },
    stream: 0.6,
    nb: { desc: 'Calcolo in virgola mobile x87: catene di FADD (6 cicli) e FMUL (8 cicli) dipendenti. Le latenze sono più lunghe in cicli che nel passo 1, ma ogni ciclo dura un terzo: il prefetcher aiuta sulle matrici lette in ordine.' },
  },
  gaming: {
    name: 'Gaming', icon: '🎮',
    desc: 'Un gioco 3D: logica e fisica sulla CPU, poi i comandi di disegno vengono scritti verso la scheda video via AGP (write-combining). Se la CPU è veloce, il collo di bottiglia diventa la GPU.',
    mix: { int: 0.36, branch: 0.14, load: 0.24, store: 0.12, fp: 0.10, simd: 0.04, hlt: 0 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.02, l1dMiss: 0.06, l2Miss: 0.25, mispredict: 0.07,
    depProb: 0.5, depDist: 4, agpFrac: 0.30, dmaPerUs: 0.5, haltNs: 0,

    t1: { threads: 2, pioFrac: 0.3, desc: 'Un gioco del 2005 usa 1-2 thread: 30 dei 32 thread hardware restano senza lavoro e ogni istruzione paga la pipeline semplice senza predizione dei salti. I comandi grafici escono via J-Bus verso una scheda video.' },
    t2: { threads: 2, pioFrac: 0.3, desc: 'Un gioco usa 1-2 thread: 62 dei 64 thread hardware restano senza lavoro. Ogni thread non va più veloce che sul T1 (pipeline in ordine, nessuna predizione dei salti): il T2 è fatto per il throughput, non per il singolo thread. I comandi grafici escono via PCI-Express.' },
    z5: { threads: 8, l3Miss: 0.3, l2Miss: 0.5, gpuFrac: 0.02, depProb: 0.7, depDist: 3, desc: 'Un gioco moderno usa ~8 thread: il sistema li mette sul CCD 0, uno per core, e lascia dormire il CCD 1. Il codice del gioco salta molto e legge dati sparsi: è qui che la cache 3D da 64 MB conta, perché gran parte del gioco sta nei 96 MB di L3 e i miss verso la DDR5 crollano. I comandi di disegno escono verso la scheda video su PCIe 5.0 x16.' },
    stream: 0.2,
    nb: { desc: 'Un gioco del 2004: logica e fisica sulla CPU, comandi di disegno scritti verso la scheda video su PCI Express x16. Molti salti e accessi sparsi: la pipeline lunga paga spesso, la GPU raramente è il limite.' },
  },
  bench: {
    name: 'Benchmark', icon: '🏁',
    desc: 'Benchmark sintetico tipo Dhrystone: codice e dati stanno interamente nella L1, i salti sono prevedibili e le dipendenze poche. Mostra il massimo che il core può fare (IPC vicino al limite).',
    mix: { int: 0.50, branch: 0.16, load: 0.20, store: 0.10, fp: 0.02, simd: 0.02, hlt: 0 },
    fpSplit: [0.5, 0.45, 0.05],
    l1iMiss: 0.0005, l1dMiss: 0.005, l2Miss: 0.05, mispredict: 0.02,
    depProb: 0.3, depDist: 8, agpFrac: 0, dmaPerUs: 0, haltNs: 0,

    t1: { threads: 32, desc: 'Benchmark di throughput: 32 copie di un programma che sta tutto in L1. Ogni core emette quasi un\'istruzione per ciclo alternando i suoi 4 thread.' },
    t2: { threads: 64, desc: 'Benchmark di throughput: 64 copie di un programma che sta tutto in L1. Ogni core emette fino a 2 istruzioni per ciclo, una per gruppo di thread; quando entrambi i gruppi vogliono la LSU uno dei due aspetta.' },
    z5: { threads: 32, l3Miss: 0.02, depProb: 0.65, depDist: 4, desc: 'Benchmark di throughput (tipo Cinebench): 32 thread che stanno quasi tutti nelle cache private. È il caso in cui il core largo di Zen 5 lavora a pieno ritmo: fino a 8 µop per ciclo per core.' },
    stream: 0.0,
    nb: { desc: 'Benchmark sintetico che sta tutto in trace cache e L1: le due ALU veloci a doppia frequenza lavorano quasi senza sosta. È il caso per cui la pipeline lunga era stata progettata.' },
  },
};
