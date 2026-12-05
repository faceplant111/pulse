"use client";

import { useState } from "react";
import { Landing } from "@/components/landing";
import { TalkApp } from "@/components/talk-app";

export function Site({ initial = "home" }: { initial?: "home" | "talk" }) {
  const [view, setView] = useState(initial);
  if (view === "talk") return <TalkApp onHome={() => setView("home")} />;
  return <Landing onStart={() => setView("talk")} />;
}
