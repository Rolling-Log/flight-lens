import type { ComponentPropsWithRef, ReactNode } from "react";
import { Input, InputClear, InputGroup } from "@ui-sdk/react/input";
import { Minus, Plus, X } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass";

type PanelButtonProps = ComponentPropsWithRef<"button"> & { size?: "sm" | "md"; icon?: ReactNode };

export function PanelButton({ className = "", size = "md", icon, children, ...props }: PanelButtonProps) {
  return <button type="button" className={`panel-button ${className}`} data-size={size} {...props}>{children}{icon}</button>;
}

type PanelInputProps = Omit<ComponentPropsWithRef<typeof Input>, "size" | "className" | "type"> & {
  size?: "md" | "lg";
  type?: "text" | "email" | "password" | "number";
  clearLabel?: string;
};

export function PanelInput({ clearLabel, size = "lg", ...props }: PanelInputProps) {
  return <InputGroup className="field-control" data-size={size}>
    <Input {...props} />
    {clearLabel && <InputClear className="field-icon" aria-label={clearLabel}><X aria-hidden /></InputClear>}
  </InputGroup>;
}

export function PassengerCount({ value, onChange }: { value: number; onChange(value: number): void }) {
  return <div className="field-stack"><span>成人数</span>
    <span className="field-control stepper">
      <button type="button" className="field-icon" aria-label="减少成人数" disabled={value <= 1} onClick={() => onChange(value - 1)}><Minus /></button>
      <input type="number" aria-label="成人数" min={1} max={9} value={value}
        onChange={event => onChange(Math.min(9, Math.max(1, Number(event.target.value))))} />
      <button type="button" className="field-icon" aria-label="增加成人数" disabled={value >= 9} onClick={() => onChange(value + 1)}><Plus /></button>
    </span>
  </div>;
}

export function GlassLink({ className = "", children, ...props }: ComponentPropsWithRef<"a">) {
  return <GlassButton asChild material="tinted" className="bg-[#103951] text-white">
    <a {...props} className={className}>{children}</a>
  </GlassButton>;
}
