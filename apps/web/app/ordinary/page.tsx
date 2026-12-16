import { notFound } from "next/navigation";
import { Trial } from "./trial";

export const metadata = { title: "航探 · 国内机票比价", robots: { index: false } };

export default function OrdinaryPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <Trial />;
}
