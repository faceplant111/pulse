import Link from "next/link";
import { ProductFrame } from "@/components/product-frame";
import { Wordmark } from "@/components/mark";
import { CATEGORIES } from "@/lib/catalog";

const primary =
  "inline-flex h-12 items-center justify-center rounded-lg bg-accent px-6 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover";
const ghost =
  "inline-flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm text-text transition-colors hover:bg-panel-2";

const STEPS = [
  ["01", "Выбираешь", "свободный поиск или тему"],
  ["02", "Говоришь", "текст, фото, голос"],
  ["03", "Возвращаешься", "контакты и история на месте"],
];

export function Landing({ onStart }: { onStart: () => void }) {
  return (
    <div className="flex flex-1 flex-col bg-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-ink/85 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-6 md:px-8">
          <Wordmark />
          <button type="button" onClick={onStart} className={ghost}>
            Начать
          </button>
        </div>
      </header>

      <main className="flex-1">
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(700px_340px_at_18%_-10%,rgba(142,182,255,0.12),transparent_70%)]" />
          <div className="relative mx-auto grid w-full max-w-6xl items-center gap-12 px-6 py-20 md:px-8 md:py-28 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs text-muted">
                <span className="size-1.5 rounded-full bg-accent" />
                Анонимный чат · 18+
              </span>
              <h1 className="mt-6 max-w-lg text-4xl font-medium leading-[1.08] tracking-tight sm:text-5xl">
                Поговорить с незнакомцем. Прямо сейчас.
              </h1>
              <p className="mt-5 max-w-md text-base leading-7 text-muted">
                Свободный поиск или тема по интересу. Без регистрации и анкеты.
              </p>
              <div className="mt-8">
                <button type="button" className={primary} onClick={onStart}>
                  Начать разговор
                </button>
              </div>
              <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">
                <span>Бесплатно</span>
                <span className="text-line-2">·</span>
                <span>Без почты</span>
                <span className="text-line-2">·</span>
                <span>7 тем</span>
              </p>
            </div>
            <div className="lg:pl-4">
              <ProductFrame />
            </div>
          </div>
        </section>

        <section className="border-y border-line bg-ink-2">
          <div className="mx-auto w-full max-w-6xl px-6 py-10 md:px-8 md:py-12">
            <p className="font-mono text-xs uppercase tracking-[0.18em] text-faint">Темы</p>
            <ul className="mt-5 flex flex-wrap gap-2">
              {CATEGORIES.map((category) => (
                <li key={category.id}>
                  <Link
                    href={`/topic/${category.id}/`}
                    className="inline-flex rounded-full border border-line bg-panel px-3.5 py-1.5 text-sm text-muted transition-colors hover:border-line-2 hover:text-text"
                  >
                    {category.title}
                  </Link>
                </li>
              ))}
              <li className="rounded-full border border-dashed border-line px-3.5 py-1.5 text-sm text-faint">
                свободный поиск
              </li>
            </ul>
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-6 py-16 md:px-8 md:py-20">
          <div className="grid gap-8 sm:grid-cols-3 sm:gap-6">
            {STEPS.map(([index, title, note]) => (
              <div key={index} className="flex items-baseline gap-3">
                <span className="font-mono text-xs text-accent-dim">{index}</span>
                <p className="text-sm text-text">
                  {title}
                  <span className="block text-xs text-faint">{note}</span>
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-6 pb-20 md:px-8 md:pb-24">
          <div className="overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-panel to-ink-2 px-6 py-10 md:px-10 md:py-12">
            <div className="flex flex-col items-start justify-between gap-7 md:flex-row md:items-center">
              <div>
                <h2 className="text-2xl font-medium tracking-tight md:text-3xl">Открыть и найти собеседника.</h2>
                <p className="mt-2 text-sm text-muted">Очередь живая: пара появится, когда кто-то ещё ищет.</p>
              </div>
              <button type="button" className={primary} onClick={onStart}>
                Начать разговор
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-6 py-7 text-xs text-faint md:flex-row md:items-center md:justify-between md:px-8">
          <p>pulsedate — анонимный чат</p>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/rules/" className="hover:text-text">
              Правила
            </Link>
            <Link href="/privacy/" className="hover:text-text">
              Конфиденциальность
            </Link>
            <span>18+</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
