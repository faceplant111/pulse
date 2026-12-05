export const CATEGORIES = [
  { id: "anime", title: "Аниме и манга", hint: "Тайтлы, манга, сезоны" },
  { id: "cinema", title: "Кино и сериалы", hint: "Фильм на вечер, не рейтинг" },
  { id: "games", title: "Видеоигры", hint: "Во что играешь, когда один" },
  { id: "books", title: "Книги и музыка", hint: "Что читаешь и что в ушах" },
  { id: "mind", title: "Поговорить о серьёзном", hint: "Философия, психология, жизнь" },
  { id: "humor", title: "Порофлить", hint: "Про обычный день" },
  { id: "flirt", title: "Флирт", hint: "Только если оба выбрали эту тему" },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];

export function topicTitle(id: string | null | undefined) {
  if (!id) return null;
  return CATEGORIES.find((item) => item.id === id)?.title ?? null;
}
