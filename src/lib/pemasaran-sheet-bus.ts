type Listener = () => void;

const kunjunganListeners = new Set<Listener>();
const pesananListeners = new Set<Listener>();

export function bukaKunjunganSheet(): void {
  for (const l of kunjunganListeners) l();
}

export function subscribeBukaKunjungan(listener: Listener): () => void {
  kunjunganListeners.add(listener);
  return () => kunjunganListeners.delete(listener);
}

export function bukaPesananSheet(): void {
  for (const l of pesananListeners) l();
}

export function subscribeBukaPesanan(listener: Listener): () => void {
  pesananListeners.add(listener);
  return () => pesananListeners.delete(listener);
}
