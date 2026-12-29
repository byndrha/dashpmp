type Listener = () => void;
type PesananListener = (mode?: "pesanan" | "penawaran") => void;

const kunjunganListeners = new Set<Listener>();
const pesananListeners = new Set<PesananListener>();

export function bukaKunjunganSheet(): void {
  for (const l of kunjunganListeners) l();
}

export function subscribeBukaKunjungan(listener: Listener): () => void {
  kunjunganListeners.add(listener);
  return () => kunjunganListeners.delete(listener);
}

export function bukaPesananSheet(mode?: "pesanan" | "penawaran"): void {
  for (const l of pesananListeners) l(mode);
}

export function subscribeBukaPesanan(listener: PesananListener): () => void {
  pesananListeners.add(listener);
  return () => pesananListeners.delete(listener);
}
