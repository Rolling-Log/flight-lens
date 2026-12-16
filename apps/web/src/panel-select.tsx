import { Select, SelectContent, SelectItem, SelectLabel, SelectList, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { ChevronDown, Check } from "lucide-react";
import type { GlassSelectProps } from "@/components/liquid-glass/glass-select";

type PanelSelectProps = Pick<GlassSelectProps, "label" | "value" | "options" | "disabled" | "onValueChange">;

export function PanelSelect({ label, value, options, onValueChange, disabled }: PanelSelectProps) {
  return (
    <Select value={value} disabled={disabled} onValueChange={onValueChange}>
      <div className="field-stack">
        <SelectLabel>{label}</SelectLabel>
        <SelectTrigger className="field-control">
          <SelectValue />
          <ChevronDown aria-hidden />
        </SelectTrigger>
      </div>
      <SelectContent sideOffset={6} collisionPadding={12} className="field-popup option-popup">
        <SelectList>
          {options.map(option => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}{option.value === value && <Check size={16} aria-hidden />}
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
