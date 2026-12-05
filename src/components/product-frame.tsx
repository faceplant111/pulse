export function ProductFrame() {
  return (
    <figure className="w-full">
      <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_70px_rgba(0,0,0,0.35)]">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-sm">
            <span className="size-1.5 rounded-full bg-accent" />
            <span>Кино и сериалы</span>
          </div>
          <span className="text-xs text-faint">аноним</span>
        </div>
        <div className="space-y-3 px-4 py-5">
          <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-line bg-panel-2 px-3.5 py-2.5 text-[15px] leading-relaxed text-text">
            Нужен один фильм на вечер. Не шедевр — чтобы не выключить на двадцатой минуте.
          </div>
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md border border-[#314864] bg-[#1c2a40] px-3.5 py-2.5 text-[15px] leading-relaxed">
            Тогда не бери ничего с «великий». Возьми то, что можно смотреть молча.
          </div>
          <div className="max-w-[78%] rounded-2xl rounded-bl-md border border-line bg-panel-2 px-3.5 py-2.5 text-[15px] leading-relaxed">
            Ок. Это честнее, чем я ждал.
          </div>
        </div>
        <div className="border-t border-line p-3">
          <div className="flex h-11 items-center rounded-lg border border-line bg-ink px-3 text-sm text-faint">
            Написать сообщение
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-xs text-faint">
        Макет разговора.
      </figcaption>
    </figure>
  );
}
