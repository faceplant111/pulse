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
            привет, я похожа на меган фокс в прайме
          </div>
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md border border-[#314864] bg-[#1c2a40] px-3.5 py-2.5 text-[15px] leading-relaxed">
            трансформеры 2007 или 2009?
          </div>
          <div className="max-w-[78%] rounded-2xl rounded-bl-md border border-line bg-panel-2 px-3.5 py-2.5 text-[15px] leading-relaxed">
            2007))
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
