import { useId, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import {
  CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious, CalendarWeekdays, CalendarWeeks,
  DatePicker, DatePickerContent, DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { Popover, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { GlassDateReel } from "@/components/liquid-glass/glass-date-reel";

type PickerField = {
  label: string;
  value: string;
  onChange(value: string): void;
};

export function TravelDate({ label, value, min, disabled, onChange }: PickerField & { min: string; disabled?: boolean }) {
  const description = useId();
  return <DatePicker key={min} defaultMonth={(value || min).slice(0, 7)} className="field-stack" mode="single" locale="zh-CN" weekStartsOn={1}
    weekdayFormat="narrow" fixedWeeks showOutsideDays={false} min={min} disabled={disabled} value={value || null}
    onValueChange={date => { if (typeof date === "string") onChange(date); }}>
    <span>{label}</span>
    <DatePickerTrigger className="field-control" aria-label={label} aria-describedby={description}>
      <span id={description} className={value ? "" : "empty-value"}>{value.replaceAll("-", "/") || (disabled ? "单程" : "选择日期")}</span>
      <CalendarDays aria-hidden />
    </DatePickerTrigger>
    <DatePickerContent aria-label={label + "日历"} align="start" sideOffset={6} collisionPadding={12} className="field-popup date-popup">
      <div className="picker-heading">
        <CalendarPrevious className="field-icon" aria-label="上个月"><ChevronLeft /></CalendarPrevious>
        <CalendarHeading />
        <CalendarNext className="field-icon" aria-label="下个月"><ChevronRight /></CalendarNext>
      </div>
      <CalendarGrid>
        <CalendarWeekdays />
        <CalendarWeeks>{cell => <CalendarDay value={cell.date}>{Number(cell.date.slice(-2))}</CalendarDay>}</CalendarWeeks>
      </CalendarGrid>
    </DatePickerContent>
  </DatePicker>;
}

type TimeProps = PickerField & { optional?: boolean; initial?: string; compact?: boolean };

export function FlightTime({ label, value, onChange, optional, initial = "00:00", compact }: TimeProps) {
  const description = useId();
  const [draft, setDraft] = useState(value || initial);
  return <div className="field-stack">
    {!compact && <span>{label}</span>}
    <Popover onOpenChange={open => { if (open) setDraft(value || initial); }}>
      <PopoverTrigger className="field-control" aria-label={label} aria-describedby={description}>
        <span id={description} className={value ? "" : "empty-value"}>{value || "不限"}</span>
        <Clock3 aria-hidden />
      </PopoverTrigger>
      <PopoverContent className="field-popup time-popup" initialFocus="content" align="center" sideOffset={6} collisionPadding={12}>
        <PopoverTitle>{label}</PopoverTitle>
        <div className="time-window">
          <GlassDateReel mode="time" intro={false} hourCycle={24} locale="zh-CN" aria-label={label + "时分"}
            value={draft} onValueChange={next => { if (next) setDraft(next); }} />
        </div>
        <div className="picker-actions">
          {optional && <PopoverClose onClick={() => onChange("")}>不限</PopoverClose>}
          <PopoverClose className="picker-done" onClick={() => onChange(draft)}>确定</PopoverClose>
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}
