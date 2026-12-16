"use client";

import type { ReactNode } from "react";
import { WorkspaceDialog, GlassDialogTitle, CloseButton } from "./glass-dialog";

export function SearchWorkspace({ open, onClose, tabs, footer, children }: { open: boolean; onClose(): void; tabs: ReactNode; footer: ReactNode; children: ReactNode }) {
  return <WorkspaceDialog open={open} onClose={onClose} className="search-dialog" footer={footer}
    header={<header className="search-dialog-heading">
      <GlassDialogTitle id="search-workspace-title">规划行程</GlassDialogTitle>
      {tabs}
      <CloseButton label="关闭搜索面板" />
    </header>}>
    {children}
  </WorkspaceDialog>;
}
