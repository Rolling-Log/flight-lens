"use client";

import { PanelButton } from "./glass-control";
import { PopoverClose } from "@ui-sdk/react/popover";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUpRight, Pause, Play, Plane, Building2, PlaneLanding, Info } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import { locationOptions, type LocationOption } from "@flight-lens/contracts";
import { GlassButton } from "@/components/liquid-glass";
import { GlassSearch } from "@/components/liquid-glass/glass-search";
import { GlassPopover, GlassPopoverTrigger, GlassPopoverContent, GlassPopoverTitle, GlassPopoverDescription } from "@/components/liquid-glass/glass-popover";
import { GlassAccordion, GlassAccordionContent, GlassAccordionItem, GlassAccordionTrigger } from "@/components/liquid-glass/glass-accordion";

const destinations = (["city", "airport"] as const).map(kind => ({
  value: kind, label: kind === "city" ? "城市" : "机场",
  icon: kind === "city" ? <Building2 /> : <PlaneLanding />,
  items: locationOptions.filter(place => place.kind === kind).map(place => ({
    value: place.code,
    label: place.kind === "city" ? place.cityNameZh : place.airportNameZh ?? place.code,
    description: place.kind === "city" ? "所有机场 · " + place.airportCodes.join(" / ") : place.cityNameZh + " · " + place.code,
    keywords: [place.cityNameZh, place.cityNameEn, place.code, ...place.pinyin.split(" "), ...place.aliases],
  })),
}));

const questions = [
  ["如何比较不同平台的机票？", "输入目的地选择机场，或者用一句话描述行程。确认日期、乘客和行李后，航探会汇总各来源返回的报价。"],
  ["最低展示价就是付款金额吗？", "展示价可能未包含税费或托运行李。只有满足完整价格条件的报价，才会参与最低可核验全价的比较。"],
  ["某个平台没有返回怎么办？", "在来源中查看每个入口的状态。如果需要登录或验证，在对应平台完成后可单独重试，其他报价会保留。"],
];

const HeroAircraft = dynamic(() => import("./hero-aircraft"), { ssr: false });

export function LandingHero({ onSearch, onCoverage, onDestination }: {
  onDestination(place: LocationOption): void;
  onSearch(): void;
  onCoverage(trigger: HTMLElement): void;
}) {
  preload("/hero/boeing-707.glb", { as: "fetch", crossOrigin: "anonymous" });
  preload("/hero/sky-environment.hdr", { as: "fetch", crossOrigin: "anonymous" });
  const [motionAllowed, setMotionAllowed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sceneVisible, setSceneVisible] = useState(true);
  const sectionRef = useRef<HTMLElement>(null);
  const aircraftReady = useCallback(() => setReady(true), []);
  const aircraftFailed = useCallback(() => setFailed(true), []);
  const playing = motionAllowed && !userPaused && ready && !failed && sceneVisible;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setMotionAllowed(!motion.matches);
    syncMotion();
    motion.addEventListener("change", syncMotion);
    return () => { motion.removeEventListener("change", syncMotion); };
  }, []);

  useEffect(() => {
    let inView = true;
    const syncVisibility = () => setSceneVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncVisibility();
    });
    observer.observe(sectionRef.current!);
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  return <>
    <section ref={sectionRef} className="cinema-hero" id="top" aria-labelledby="hero-title">
      <div className="hero-media" data-ready={ready && !failed} data-playing={playing}>
        <div className="hero-clouds hero-clouds-far" aria-hidden="true"><i /></div>
        <div className="hero-clouds hero-clouds-near" aria-hidden="true"><i /><i /></div>
        {(!ready || failed) && <div className="hero-fallback" aria-hidden="true" />}
        {!failed && <HeroAircraft playing={playing} visible={sceneVisible} reducedMotion={!motionAllowed}
          onReady={aircraftReady} onError={aircraftFailed} />}
        <div className="hero-clouds hero-clouds-foreground" aria-hidden="true"><i /><i /></div>
      </div>
      <div className="departure">
        <h1 id="hero-title">下一站，<br /><strong>想去哪里？</strong></h1>
        <div className="route-finder">
          <GlassSearch label="搜索目的地" placeholder="目的地、机场或三字码" className="w-full! [&_.whitespace-pre]:text-slate-600" layers={destinations}
            empty="未找到城市或机场" limit={4} onAction={(item, layer) => {
              const place = locationOptions.find(p => p.kind === layer.value && p.code === item.value);
              if (place) onDestination(place);
            }} />
          <GlassButton size="lg" className="bg-[#092e4d] text-white hero-search" material="tinted" onClick={onSearch}
            aria-haspopup="dialog" icon={<ArrowUpRight />}>开始探索</GlassButton>
        </div>
      </div>
      <div className="hero-loading" role="status" aria-live="polite" aria-hidden={ready || failed}
        data-loading={!ready && !failed}>
        <span className="hero-loading-orbit" aria-hidden="true"><Plane size={18} strokeWidth={1.5} /></span>
        <span>{!ready && !failed ? "正在准备飞行画面" : ""}</span>
      </div>
      <div className="flight-deck">
        <GlassButton asChild icon={<ArrowDown />} iconPosition="start"><a href="#approach">了解航探</a></GlassButton>
        <div className="flight-controls">
          <GlassPopover tempo="quick">
            <GlassPopoverTrigger className="glass-tool">Boeing 707 <Info /></GlassPopoverTrigger>
            <GlassPopoverContent over="edge" side="top" align="end">
              <GlassPopoverTitle>波音 707</GlassPopoverTitle>
              <GlassPopoverDescription>拖动机身或使用方向键旋转，松开后回到飞行视角。</GlassPopoverDescription>
              <GlassButton asChild material="tinted" className="bg-[#103951] text-white"><PopoverClose>继续探索</PopoverClose></GlassButton>
            </GlassPopoverContent>
          </GlassPopover>
          <GlassButton className="glass-tool size-10! p-0!" disabled={failed || !ready || !motionAllowed}
            aria-label={playing ? "暂停飞机动画" : "播放飞机动画"} icon={playing ? <Pause /> : <Play />}
            onClick={() => setUserPaused(paused => !paused)} />
        </div>
      </div>
    </section>
    <section className="approach" id="approach" aria-labelledby="approach-title">
      <div><h2 id="approach-title">关于航探</h2>
        <PanelButton icon={<ArrowUpRight />} onClick={event => onCoverage(event.currentTarget)}>查看来源与边界</PanelButton>
      </div>
      <GlassAccordion tempo="quick" variant="tiles" defaultValue={["0"]}>
        {questions.map(([label, copy], i) => <GlassAccordionItem key={label} value={String(i)}>
          <GlassAccordionTrigger>{label}</GlassAccordionTrigger>
          <GlassAccordionContent>{copy}</GlassAccordionContent>
        </GlassAccordionItem>)}
      </GlassAccordion>
    </section>
  </>;
}
