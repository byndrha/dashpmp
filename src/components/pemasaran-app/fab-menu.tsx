"use client";

import { useState } from "react";
import { Plus, MapPin, ListOrdered, MessageCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";

export function FabMenu({
  onKunjungan,
  onPesanan,
  onPenawaran,
}: {
  onKunjungan: () => void;
  onPesanan: () => void;
  onPenawaran: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="absolute right-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-30 flex flex-col-reverse items-end gap-3">
      <button
        type="button"
        onClick={() => setExpanded((p) => !p)}
        className={cn(
          "flex size-14 items-center justify-center rounded-full shadow-lg transition-all",
          expanded
            ? "bg-muted text-muted-foreground"
            : "bg-primary text-primary-foreground shadow-primary/30"
        )}
      >
        {expanded ? <X className="size-5" /> : <Plus className="size-5" strokeWidth={2.5} />}
      </button>

      {expanded && (
        <>
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onKunjungan();
            }}
            className="flex items-center gap-2.5 rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-lg shadow-primary/20 animate-in fade-in slide-in-from-bottom-2"
          >
            Kunjungan
            <MapPin className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onPesanan();
            }}
            className="flex items-center gap-2.5 rounded-full border bg-card px-4 py-2.5 text-sm font-medium text-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2"
          >
            Pemesanan
            <ListOrdered className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onPenawaran();
            }}
            className="flex items-center gap-2.5 rounded-full border bg-card px-4 py-2.5 text-sm font-medium text-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2"
          >
            Tawaran
            <MessageCircle className="size-4" />
          </button>
        </>
      )}

      {expanded && (
        <div
          className="fixed inset-0 z-[-1]"
          onClick={() => setExpanded(false)}
        />
      )}
    </div>
  );
}
