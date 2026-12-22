import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/mark";

export const metadata: Metadata = {
  title: "Частые вопросы об анонимном чате",
  description:
    "Как работает pulsedate: вход без регистрации, поиск собеседника по теме, анонимность, бесплатность, жалобы и удаление аккаунта.",
};

const FAQ = [
  {
    q: "Что такое pulsedate?",
    a: "Анонимный чат, где можно поговорить с незнакомцем. Нажимаешь «Начать разговор», выбираешь свободный поиск или одну из семи тем — кино, аниме, игры, музыка, флирт и другие — и через несколько секунд оказываешься в переписке. Регистрация не нужна: только ник и код входа.",
  },
  {
    q: "Это чат-рулетка?",
    a: "Похоже, но не то же самое. В рулетке тебя соединяют с первым попавшимся человеком и часто сразу на видео. В pulsedate вы разговариваете текстом, фото или голосовыми, а тему выбираете сами. Видеозвонков нет — только голосовой чат, если оба его включили.",
  },
  {
    q: "Нужна ли регистрация и почта?",
    a: "Нет. При первом входе сервер создаёт анонимный аккаунт и показывает код восстановления. Сохрани его — по нему можно вернуться в тот же аккаунт с другого устройства. Почту и телефон мы не спрашиваем.",
  },
  {
    q: "Сколько это стоит?",
    a: "Сейчас всё бесплатно: поиск, темы, переписка, фото, голосовые, история разговоров. Пока идёт бета, функции Plus тоже включены у всех.",
  },
  {
    q: "Кто видит, что я пишу?",
    a: "Только ты и собеседник. Сообщения хранятся на сервере и выдаются участникам диалога. Администрация видит жалобы, но не читает переписку без причины.",
  },
  {
    q: "Можно ли найти собеседника по интересам?",
    a: "Да. На главной есть темы: «Кино и сериалы», «Аниме и манга», «Видеоигры», «Книги и музыка», «Поговорить о серьёзном», «Профиль» и «Флирт». Поиск внутри темы подбирает людей, которые тоже её выбрали.",
  },
  {
    q: "Как начать разговор, если не знаешь, что сказать?",
    a: "Спроси, что человек смотрел последним, или назови то, что сам любишь. Работает простое «привет, о чём хочешь поговорить?». Если разговор не клеится — нажми «Новый поиск» и найди другого собеседника.",
  },
  {
    q: "Что делать, если человек ведёт себя странно или оскорбляет?",
    a: "Нажми «Пожаловаться» в меню диалога или заблокируй собеседника. После трёх жалоб от разных людей аккаунт автоматически уходит на паузу, после шести — блокируется. Если человек просит деньги или личные данные — это мошенник, жалуйтесь сразу.",
  },
  {
    q: "Как удалить аккаунт и данные?",
    a: "В профиле есть «Удалить аккаунт» — стираются профиль, переписка, контакты и жалобы. Там же кнопка «Скачать всё», чтобы сначала забрать копию своих данных. Удаление необратимо.",
  },
  {
    q: "Работает ли сайт как приложение на телефоне?",
    a: "Да. pulsedate — это PWA: страницу можно добавить на главный экран (в меню браузера «Установить приложение»). После этого она открывается как обычное приложение и присылает уведомления о новых сообщениях.",
  },
];

export default function FaqPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  return (
    <div className="flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between px-6">
          <Wordmark />
          <Link href="/" className="text-sm text-muted hover:text-text">
            На главную
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-14 md:py-20">
        <h1 className="text-3xl font-medium tracking-tight md:text-4xl">
          Частые вопросы
        </h1>
        <p className="mt-4 max-w-xl text-sm leading-6 text-muted">
          Коротко о том, как работает pulsedate, сколько это стоит и что делать с
          нарушителями.
        </p>
        <div className="mt-10 divide-y divide-line border-y border-line">
          {FAQ.map((item) => (
            <details key={item.q} className="group py-5">
              <summary className="cursor-pointer list-none text-base text-text marker:hidden">
                {item.q}
              </summary>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{item.a}</p>
            </details>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap gap-4 text-sm">
          <Link
            href="/"
            className="rounded-lg bg-accent px-4 py-2 font-medium text-ink hover:opacity-90"
          >
            Начать разговор
          </Link>
          <Link
            href="/topic/anime/"
            className="rounded-lg border border-line px-4 py-2 text-muted hover:text-text"
          >
            Чат про аниме
          </Link>
          <Link
            href="/topic/cinema/"
            className="rounded-lg border border-line px-4 py-2 text-muted hover:text-text"
          >
            Чат про кино
          </Link>
        </div>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-6 text-xs text-faint">
          <p>pulsedate</p>
          <Link href="/rules/" className="hover:text-text">
            Правила
          </Link>
        </div>
      </footer>
    </div>
  );
}
