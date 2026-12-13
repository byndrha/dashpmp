// Pergantian tema/palet beranimasi lewat View Transitions API: tampilan baru
// "terbuka" sebagai lingkaran dari titik klik (mode) atau memudar (palet).
// next-themes menerapkan kelas lewat effect (tidak sinkron), jadi kelas
// <html> diubah langsung di dalam callback supaya tangkapan "baru" sudah
// bertema baru; setTheme tetap dipanggil agar status & localStorage benar.
// Tanpa dukungan API / reduced motion → langsung berganti tanpa animasi.

type Asal = { x: number; y: number } | null;

function dukung(): boolean {
  return (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// Token transisi terakhir: transisi lama yang selesai belakangan tidak boleh
// menghapus atribut milik transisi yang lebih baru.
let tokenTransisi = 0;

export function jalankanTransisiTampilan(asal: Asal, ubah: () => void): void {
  if (!dukung()) {
    ubah();
    return;
  }
  const root = document.documentElement;
  const token = ++tokenTransisi;
  root.dataset.transisiTema = asal ? "lingkaran" : "pudar";
  const vt = document.startViewTransition(ubah);
  vt.ready
    .then(() => {
      if (!asal) return;
      const r = Math.hypot(Math.max(asal.x, innerWidth - asal.x), Math.max(asal.y, innerHeight - asal.y));
      root.animate(
        { clipPath: [`circle(0px at ${asal.x}px ${asal.y}px)`, `circle(${r}px at ${asal.x}px ${asal.y}px)`] },
        { duration: 450, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" }
      );
    })
    .catch(() => {});
  vt.finished
    .catch(() => {})
    .finally(() => {
      if (token === tokenTransisi) delete root.dataset.transisiTema;
    });
}

export function terapkanKelasTema(mode: string): void {
  const gelap = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.toggle("dark", gelap);
  root.classList.toggle("light", !gelap);
  root.style.colorScheme = gelap ? "dark" : "light";
}
