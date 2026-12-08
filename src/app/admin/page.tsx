"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

/* eslint-disable react-hooks/set-state-in-effect */

type Report = {
  id: string;
  reason: string;
  created_at: string;
  reporter_nick: string | null;
  reported_nick: string | null;
  reported_id: string | null;
  reported_banned: boolean;
  reported_admin: boolean;
  status: string;
  auto: boolean;
  suspended: boolean;
  reports_count: number;
};

type Stats = {
  users_total: number;
  users_today: number;
  searches_today: number;
  matches_today: number;
  messages_today: number;
  reports_open: number;
  queue_now: number;
};

export default function AdminPage() {
  const [state, setState] = useState<"loading" | "guest" | "denied" | "ready">("loading");
  const [reports, setReports] = useState<Report[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(true);

  const load = useCallback(async () => {
    const supabase = getSupabase();
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      setState("guest");
      return;
    }
    const { data: admin } = await supabase.rpc("am_i_admin");
    if (admin !== true) {
      setState("denied");
      return;
    }
    const { data, error } = await supabase.rpc("admin_list_reports");
    if (error) {
      setNote("Не удалось загрузить жалобы.");
      setState("ready");
      return;
    }
    setReports((data as Report[] | null) ?? []);
    const { data: statsData } = await supabase.rpc("admin_stats");
    setStats((Array.isArray(statsData) ? statsData[0] : statsData) as Stats | null);
    setState("ready");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(report: Report, action: "dismiss" | "ban" | "unban" | "suspend" | "unsuspend") {
    const { error } = await getSupabase().rpc("admin_resolve", { p_report: report.id, p_action: action });
    if (error) {
      setNote(error.message.includes("not admin") ? "Нет прав." : "Не получилось. Попробуй ещё раз.");
      return;
    }
    const titles: Record<typeof action, string> = {
      dismiss: "Жалоба закрыта без мер.",
      ban: "Пользователь забанен.",
      unban: "Бан снят.",
      suspend: "Пауза на 24 часа.",
      unsuspend: "Пауза снята.",
    };
    setNote(titles[action]);
    await load();
  }

  const visible = onlyOpen ? reports.filter((item) => item.status === "open") : reports;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-5 py-10">
      <h1 className="text-2xl font-medium tracking-tight">Жалобы</h1>
      <p className="mt-2 text-sm text-muted">
        Три разные жалобы за неделю ставят человека на паузу, шесть — банят автоматически. Здесь можно поправить вручную.
      </p>

      <div className="mt-5 flex items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-muted">
          <input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} />
          только открытые
        </label>
        <button type="button" className="text-accent hover:text-accent-hover" onClick={() => void load()}>
          Обновить
        </button>
      </div>

      {state === "ready" && stats ? (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "сейчас ищут", value: stats.queue_now },
            { label: "зашли сегодня", value: stats.users_today },
            { label: "поисков сегодня", value: stats.searches_today },
            { label: "пар сегодня", value: stats.matches_today },
            { label: "сообщений сегодня", value: stats.messages_today },
            { label: "открытых жалоб", value: stats.reports_open },
            { label: "всего аккаунтов", value: stats.users_total },
          ].map((item) => (
            <div key={item.label} className="rounded-lg border border-line bg-panel px-3 py-3">
              <p className="font-mono text-xl text-text">{item.value}</p>
              <p className="mt-0.5 text-xs text-faint">{item.label}</p>
            </div>
          ))}
        </div>
      ) : null}

      {state === "loading" ? <p className="mt-8 text-sm text-muted">Загружаем…</p> : null}
      {state === "guest" ? (
        <p className="mt-8 text-sm text-muted">Сначала войди на сайте, потом открой эту страницу.</p>
      ) : null}
      {state === "denied" ? <p className="mt-8 text-sm text-muted">Нет доступа. Этот аккаунт не админ.</p> : null}

      {note ? <p className="mt-4 rounded-lg border border-line bg-panel px-3 py-2 text-sm">{note}</p> : null}

      {state === "ready" ? (
        visible.length === 0 ? (
          <p className="mt-8 text-sm text-muted">Жалоб нет.</p>
        ) : (
          <ul className="mt-8 divide-y divide-line border-y border-line">
            {visible.map((report) => (
              <li key={report.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm text-text">
                      <span>{report.reported_nick ?? "неизвестный"}</span>
                      <span className="text-accent">{report.reason}</span>
                      {report.reported_admin ? (
                        <span className="rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-wider text-faint">
                          админ
                        </span>
                      ) : null}
                      {report.reported_banned ? (
                        <span className="rounded-full border border-[#5b2a2a] px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#e39a9a]">
                          бан
                        </span>
                      ) : null}
                      {report.suspended ? (
                        <span className="rounded-full border border-[#5b4a2a] px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#ebc37c]">
                          пауза
                        </span>
                      ) : null}
                      {report.auto ? (
                        <span className="rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-wider text-faint">
                          авто
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-xs text-faint">
                      пожаловался {report.reporter_nick ?? "неизвестный"} ·{" "}
                      {new Date(report.created_at).toLocaleString("ru-RU")} · всего жалоб за неделю:{" "}
                      {report.reports_count}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {report.reported_admin ? (
                    <span className="rounded-lg border border-line px-3 py-1.5 text-sm text-faint">админ — не трогаем</span>
                  ) : (
                    <>
                      {report.reported_banned ? (
                        <button
                          type="button"
                          className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:bg-panel"
                          onClick={() => void act(report, "unban")}
                        >
                          Снять бан
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="rounded-lg border border-[#5b2a2a] px-3 py-1.5 text-sm text-[#e39a9a] hover:bg-[#241416]"
                          onClick={() => void act(report, "ban")}
                        >
                          Забанить
                        </button>
                      )}
                      {report.suspended ? (
                        <button
                          type="button"
                          className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:bg-panel"
                          onClick={() => void act(report, "unsuspend")}
                        >
                          Снять паузу
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:bg-panel"
                          onClick={() => void act(report, "suspend")}
                        >
                          Пауза 24ч
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:bg-panel"
                    onClick={() => void act(report, "dismiss")}
                  >
                    Закрыть без мер
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </main>
  );
}
