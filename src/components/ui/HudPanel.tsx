import type { ReactNode } from "react";

/** Reusable dark-theme HUD panel used by game overlays. */
export function HudPanel({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={`rounded-md border border-ash/60 bg-pathstone/85 px-3 py-2 backdrop-blur ${className ?? ""}`}>
      {children}
    </div>
  );
}
