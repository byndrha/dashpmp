"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { LogOut, User, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AccountSettingsDialog, type OwnProfile } from "@/components/dashboard/account-settings-dialog";
import { GantiPeran } from "@/components/dashboard/ganti-peran";

// triggerClassName diisi = tombol ikon bulat tanpa label (mis. tombol
// melayang Aplikasi Satpam); nama tetap ada di judul menu & aria-label.
export function UserMenu({
  name,
  profile,
  triggerClassName,
}: {
  name: string;
  profile: OwnProfile | null;
  triggerClassName?: string;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        {triggerClassName ? (
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className={triggerClassName} aria-label={`Akun ${name}`} title={name} />}>
            <User className="size-4" />
          </DropdownMenuTrigger>
        ) : (
          <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="gap-2" />}>
            <User className="size-4" />
            {name}
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <GantiPeran varian="menu" />
            <DropdownMenuItem disabled={!profile} onClick={() => setSettingsOpen(true)}>
              <Settings className="size-4" />
              Pengaturan Akun
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => signOut({ callbackUrl: "/login" })}>
              <LogOut className="size-4" />
              Keluar
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {profile && (
        <AccountSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} profile={profile} />
      )}
    </>
  );
}
