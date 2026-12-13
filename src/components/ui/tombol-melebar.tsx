"use client";

// Expanding button: tombol ikon yang memanjang menampilkan label saat disorot
// atau difokus keyboard. Murni CSS (grid 0fr→1fr) sehingga bisa diinterupsi.
// Di perangkat sentuh (tanpa hover) label selalu tampil.
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function TombolMelebar({
  ikon,
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & { ikon: ReactNode; label: string }) {
  return (
    <Button aria-label={label} title={label} className={cn("group/melebar gap-0", className)} {...props}>
      {ikon}
      <span className="grid grid-cols-[0fr] transition-[grid-template-columns,margin-left] duration-200 ease-out group-hover/melebar:ml-1.5 group-hover/melebar:grid-cols-[1fr] group-focus-visible/melebar:ml-1.5 group-focus-visible/melebar:grid-cols-[1fr] [@media(hover:none)]:ml-1.5 [@media(hover:none)]:grid-cols-[1fr]">
        <span className="overflow-hidden">{label}</span>
      </span>
    </Button>
  );
}
