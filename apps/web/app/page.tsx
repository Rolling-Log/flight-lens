"use client";

import { PanelButton } from "@/src/glass-control";
import { GlassToaster } from "@/components/liquid-glass/glass-toast";
import Image from "next/image";
import { FlightNavigation } from "@/src/flight-navigation";
import { LandingHero } from "@/src/landing-hero";
import { TripPlanner } from "@/src/trip-planner";
import { FlightResults } from "@/src/flight-results";
import { QuoteDetails } from "@/src/quote-details";
import { FlightShortlist } from "@/src/flight-shortlist";
import { SourceCoverage } from "@/src/source-coverage";
import { useFlightWorkspace } from "@/src/use-flight-workspace";

export default function Home() {
  const { planner, results, detail, basket, sources, shell } = useFlightWorkspace();
  const { activeView, setActiveView, setShowSearch, result, openCoverage, activeNavigation, openSearch } = shell;
  return (
    <main className={activeView === "search" ? "landing-page" : "workspace-page"}>
      <FlightNavigation active={activeNavigation} available={Boolean(result)}
        onHome={() => { setShowSearch(false); setActiveView("search"); window.scrollTo({ top: 0 }); }}
        onResults={() => { setActiveView("results"); window.scrollTo({ top: 0 }); }}
        onSearch={openSearch} onCoverage={openCoverage}>
        <FlightShortlist {...basket} />
      </FlightNavigation>

      {activeView === "search" && <LandingHero onSearch={openSearch} onCoverage={openCoverage} onDestination={place => {
        planner.updateIntent({ destination: { kind: place.kind, code: place.code, name: place.kind === "city" ? place.cityNameZh : place.airportNameZh } });
        planner.setLocationValidity({ origin: true, destination: true });
        planner.setMode("form"); openSearch();
      }} />}
      <TripPlanner {...planner} />
      <FlightResults {...results} />
      <QuoteDetails {...detail} />

      {activeView === "search" && <footer>
        <div className="brand"><Image src="/flight-lens-logo.svg" alt="" width={30} height={30} />航探 Flight Lens</div>
        <p>航探不售票。价格与规则请以来源平台支付页为准。</p>
        <PanelButton onClick={(event) => openCoverage(event.currentTarget)}>来源与边界 ↗</PanelButton>
      </footer>}
      <GlassToaster />
      <SourceCoverage {...sources} />
    </main>
  );
}
