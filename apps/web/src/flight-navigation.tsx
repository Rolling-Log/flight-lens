import Image from "next/image";
import { Radar, Search, ListFilter } from "lucide-react";
import { GlassButtonGroup, GlassButtonGroupItem } from "@/components/liquid-glass";
import { AccountPanel } from "./account-panel";

type NavigationProps = {
  children: React.ReactNode;
  active: "search" | "results";
  available: boolean;
  onHome(): void;
  onSearch(): void;
  onResults(): void;
  onCoverage(trigger: HTMLElement): void;
};

export function FlightNavigation({ children, active, available, onHome, onSearch, onResults, onCoverage }: NavigationProps) {
  return <header className="flight-bar">
    <button className="brand" onClick={onHome} aria-label="航探首页">
      <Image src="/flight-lens-logo.svg" alt="" width={39} height={39} priority />
      <b>航探</b><span>Flight Lens</span>
    </button>
    <nav aria-label="主导航">
      <GlassButtonGroup className="glass-tool" size="lg" tempo="quick" aria-label="航班工具" material="clear" tint={0.65}>
        <GlassButtonGroupItem aria-current={active === "search" ? "page" : undefined} onClick={onSearch}><Search />搜索</GlassButtonGroupItem>
        <GlassButtonGroupItem aria-current={active === "results" ? "page" : undefined} onClick={onResults} disabled={!available}><ListFilter />结果</GlassButtonGroupItem>
        <GlassButtonGroupItem onClick={event => onCoverage(event.currentTarget)}><Radar />来源</GlassButtonGroupItem>
      </GlassButtonGroup>
    </nav>
    <div className="personal-tools">{children}<AccountPanel /></div>
  </header>;
}
