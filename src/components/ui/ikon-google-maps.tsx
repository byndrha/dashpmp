import { useId } from "react";
import { cn } from "@/lib/utils";

// Ikon pin Google Maps (empat warna) untuk tautan "buka di Google Maps".
export function IkonGoogleMaps({ className }: { className?: string }) {
  const klip = useId();
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4", className)}>
      <defs>
        <clipPath id={klip}>
          <path d="M12 1.5a7.5 7.5 0 0 0-7.5 7.5c0 5.6 7.5 13.5 7.5 13.5s7.5-7.9 7.5-13.5A7.5 7.5 0 0 0 12 1.5z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${klip})`}>
        <rect x="0" y="0" width="12" height="9" fill="#4285F4" />
        <rect x="12" y="0" width="12" height="9" fill="#EA4335" />
        <rect x="0" y="9" width="12" height="15" fill="#FBBC04" />
        <rect x="12" y="9" width="12" height="15" fill="#34A853" />
      </g>
      <circle cx="12" cy="9" r="2.7" fill="#fff" />
    </svg>
  );
}

/** Tombol ikon yang membuka titik di Google Maps pada tab baru. */
export function TautanGoogleMaps({ href, className }: { href: string; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Buka di Google Maps"
      aria-label="Buka di Google Maps"
      className={cn("inline-flex shrink-0 items-center justify-center rounded p-0.5 hover:bg-muted/60", className)}
    >
      <IkonGoogleMaps />
    </a>
  );
}
