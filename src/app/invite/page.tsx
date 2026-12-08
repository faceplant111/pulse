import type { Metadata } from "next";
import { Site } from "@/components/site";

export const metadata: Metadata = {
  title: "Приглашение",
  description: "Тебя позвали в PULSE — анонимный чат без регистрации.",
  robots: { index: false, follow: false },
};

export default function InvitePage() {
  return <Site initial="talk" />;
}
