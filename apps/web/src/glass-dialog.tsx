import type { ReactNode, RefObject } from "react";
import { DialogClose } from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass";
import { GlassDialog as Dialog, GlassDialogContent } from "@/components/liquid-glass/glass-dialog";
export { GlassDialogTitle, GlassDialogFooter } from "@/components/liquid-glass/glass-dialog";

export function CloseButton({ label, className = "" }: { label: string; className?: string }) {
  return <GlassButton asChild material="tinted" className={`glass-tool bg-white text-slate-800 w-10! p-0! ${className}`}>
    <DialogClose aria-label={label}><X aria-hidden /></DialogClose>
  </GlassButton>;
}

type DialogProps = {
  open: boolean;
  onClose(): void;
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  className: string;
  describedBy?: string;
  triggerRef?: RefObject<HTMLElement | null>;
};

export function WorkspaceDialog({ open, onClose, children, header, footer, className, describedBy, triggerRef }: DialogProps) {
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <GlassDialogContent className={className} aria-describedby={describedBy} tint={.84}
      finalFocus={triggerRef ? () => triggerRef.current : undefined}>
      {header}
      <div className="panel-scroll min-h-0 overflow-y-auto">{children}</div>
      {footer}
    </GlassDialogContent>
  </Dialog>;
}
