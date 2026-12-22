import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/mark";

export const metadata: Metadata = {
  title: "Конфиденциальность",
  description: "Какие данные хранит PULSE и что с ними происходит.",
};

const ITEMS = [
  {
    title: "Что мы храним",
    text: "Анонимный идентификатор, ник, переписку, отправленные фото и голосовые, жалобы и блокировки. Почту и телефон не запрашиваем.",
  },
  {
    title: "Зачем",
    text: "Чтобы работали поиск, переписка и контакты, чтобы можно было заблокировать нарушителя и разобрать жалобу.",
  },
  {
    title: "Код входа",
    text: "Сам код на сервере не хранится — только его хэш. Показать код можно один раз, при создании или смене. Восстановить забытый код невозможно.",
  },
  {
    title: "Почта",
    text: "Почту просим только при оформлении подписки или если ты сам укажешь её в профиле. Она нужна, чтобы вернуть аккаунт. Рекламу на неё не отправляем и третьим лицам не передаём. Удалить почту можно, написав через жалобу в приложении.",
  },
  {
    title: "Кто видит переписку",
    text: "Только ты и собеседник. База отдаёт сообщения участникам разговора и никому больше.",
  },
  {
    title: "Куда идут данные",
    text: "На сервер приложения (Supabase) для хранения и доставки сообщений. Рекламных трекеров и продажи данных нет.",
  },
  {
    title: "Уведомления",
    text: "Если ты включил уведомления, браузер сохраняет технический ключ подписки. Он нужен только чтобы показать «тебе написали», когда вкладка закрыта. Отключить можно в любой момент в профиле или в настройках браузера.",
  },
  {
    title: "Бета-версия",
    text: "Сейчас всё бесплатно для всех, включая функции Plus. Платные тарифы появятся позже, и тогда о них будет отдельное уведомление — автоматических списаний нет и не будет без твоего согласия.",
  },
  {
    title: "Удаление",
    text: "В профиле есть «Удалить аккаунт»: стираются профиль, переписка, контакты, блокировки и жалобы. Ещё можно скачать копию своих данных кнопкой «Скачать всё». Удаление необратимо.",
  },
];

export default function PrivacyPage() {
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
        <h1 className="text-3xl font-medium tracking-tight md:text-4xl">Конфиденциальность</h1>
        <p className="mt-4 max-w-xl text-sm leading-6 text-muted">
          Что происходит с данными. Без обещаний, которые нельзя выполнить.
        </p>
        <ul className="mt-10 divide-y divide-line border-y border-line">
          {ITEMS.map((item) => (
            <li key={item.title} className="py-5">
              <p className="text-base text-text">{item.title}</p>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{item.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-xs leading-5 text-faint">
          Вопросы по данным — через жалобу в приложении.
        </p>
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
