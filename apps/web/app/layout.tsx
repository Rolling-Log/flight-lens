import type { Metadata } from "next";
import "./glass-kit.css";
import "./globals.css";
import "./landing.css";
import "./journey.css";
import "./decisions.css";
import "./panels.css";
import "./fields.css";

export const metadata: Metadata = {
  title: "航探 Flight Lens｜中国航线透明比价",
  description: "核对航司官网、国内 OTA 与国际比价渠道，以统一全价口径找到更合适的机票。",
  icons: {
    icon: "/wing-f.svg",
    shortcut: "/wing-f.svg",
    apple: "/flight-lens-logo.svg",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
