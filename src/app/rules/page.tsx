import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/mark";

export const metadata: Metadata = {
  title: "Правила",
  description: "Правила использования PULSE.",
};

const RULES = [
  {
    title: "18+",
    text: "Сервис только для совершеннолетних. Если тебе меньше 18 — не пользуйся им.",
  },
  {
    title: "Без незаконного",
    text: "Запрещены угрозы, травля, сексуальные материалы с несовершеннолетними, призывы к насилию, продажа запрещённых веществ и всё, что нарушает закон.",
  },
  {
    title: "Без спама и рекламы",
    text: "Нельзя рассылать рекламу, ссылки на сторонние сервисы и пытаться автоматизировать переписку.",
  },
  {
    title: "Не делись личным",
    text: "Не отправляй паспорт, адрес, банковские данные и фотографии, которыми не готов поделиться публично. Собеседник — незнакомец. Даже если вы общаетесь неделю, у тебя нет способа проверить, кто он на самом деле.",
  },
  {
    title: "Мошенники",
    text: "Здесь встречаются люди, которые просят денег: «переведи на билет», «помоги с долгом», «дай доступ к карте», «проголосуй по ссылке». Никогда не переводи деньги незнакомцу, не диктуй коды из SMS и не заходи в ссылки, где просят данные карты. Если человек давит на жалость или торопит — это повод прекратить разговор.",
  },
  {
    title: "Жалоба и блок",
    text: "Если человек нарушает правила — жалуйся и блокируй. Жалоба сохраняется на сервере и учитывается при разборе.",
  },
  {
    title: "Ответственность",
    text: "Ты сам отвечаешь за то, что пишешь и отправляешь. Сервис не проверяет каждое сообщение вручную.",
  },
];

export default function RulesPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between px-6">
          <Wordmark />
          <Link href="/" className="text-sm text-muted hover:text-text">
            На главную
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-14 md:py-20">
        <h1 className="text-3xl font-medium tracking-tight md:text-4xl">Правила</h1>
        <p className="mt-4 max-w-xl text-sm leading-6 text-muted">
          Коротко и без юридического тумана: что здесь можно и что нельзя.
        </p>
        <ul className="mt-10 divide-y divide-line border-y border-line">
          {RULES.map((rule) => (
            <li key={rule.title} className="py-5">
              <p className="text-base text-text">{rule.title}</p>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{rule.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-xs leading-5 text-faint">
          Правила могут меняться. Актуальная версия всегда на этой странице.
        </p>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-6 text-xs text-faint">
          <p>pulsedate</p>
          <Link href="/privacy/" className="hover:text-text">
            Конфиденциальность
          </Link>
        </div>
      </footer>
    </div>
  );
}
