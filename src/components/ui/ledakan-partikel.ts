// Ledakan partikel kecil dari tengah sebuah elemen — umpan balik "berhasil"
// untuk momen penting saja (mis. Pengiriman Berhasil di aplikasi driver).
// Murni DOM + Web Animations API, tanpa pustaka; partikel dihapus setelah
// selesai. Dilewati bila pengguna memilih kurangi gerakan.

const WARNA = ["var(--primary)", "#22c55e", "#f59e0b", "#3b82f6", "#ec4899"];

export function ledakanPartikel(el: HTMLElement | null, jumlah = 18): void {
  if (!el || typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const wadah = document.createElement("div");
  wadah.setAttribute("aria-hidden", "true");
  wadah.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9999;overflow:hidden";
  document.body.appendChild(wadah);
  let sisa = jumlah;
  for (let i = 0; i < jumlah; i++) {
    const p = document.createElement("span");
    const ukuran = 4 + Math.random() * 5;
    const bulat = Math.random() > 0.4;
    p.style.cssText = `position:absolute;left:${cx}px;top:${cy}px;width:${ukuran}px;height:${bulat ? ukuran : ukuran * 0.45}px;border-radius:${bulat ? "50%" : "1px"};background:${WARNA[i % WARNA.length]}`;
    wadah.appendChild(p);
    const sudut = (i / jumlah) * Math.PI * 2 + Math.random() * 0.5;
    const jarak = 50 + Math.random() * 60;
    const dx = Math.cos(sudut) * jarak;
    const dy = Math.sin(sudut) * jarak;
    const putar = (Math.random() - 0.5) * 540;
    p.animate(
      [
        { transform: "translate(-50%,-50%) scale(0.4)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${putar}deg) scale(1)`, opacity: 1, offset: 0.6 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy * 1.15 + 24}px)) rotate(${putar * 1.3}deg) scale(0.6)`, opacity: 0 },
      ],
      { duration: 750 + Math.random() * 250, easing: "cubic-bezier(.2,.7,.3,1)" }
    ).onfinish = () => {
      if (--sisa === 0) wadah.remove();
    };
  }
}
