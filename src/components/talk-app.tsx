"use client";

import { useEffect, useRef, useState } from "react";
import { Wordmark } from "@/components/mark";
import {
  BanIcon,
  CheckIcon,
  CrownIcon,
  ChevronIcon,
  FlagIcon,
  ImageIcon,
  MicIcon,
  SearchIcon,
  SendIcon,
  ShieldIcon,
  SkipIcon,
  UserMinusIcon,
  UserPlusIcon,
} from "@/components/icons";
import { CATEGORIES, topicTitle, type CategoryId } from "@/lib/catalog";
import { compressImage, uploadChatFile } from "@/lib/media";
import { changeRecoveryPassword, linkRecovery } from "@/lib/recovery";
import { VoiceRoom, type VoiceStatus } from "@/lib/call";
import { ACCENTS, CHAT_BACKGROUNDS, applyAccent, type AccentKey, type ChatBackgroundKey } from "@/lib/theme";
import { track } from "@/lib/metrics";
import { Avatar } from "@/components/avatar";
import { solveChallenge } from "@/lib/pow";
import { getSupabase } from "@/lib/supabase/client";

type Phase = "boot" | "gate" | "home" | "topics" | "search" | "chat" | "people";
type Mode = "free" | "topic";
type Profile = {
  code: string;
  recovery_code: string | null;
  age_ok: boolean;
  nickname: string | null;
  code_confirmed: boolean;
  gender: string | null;
  pref_gender: string;
  accent: string;
  plan: string;
  chat_bg: string;
  plan_until: string | null;
  chat_bg_path: string | null;
  contact_email: string | null;
  is_admin?: boolean;
  avatar_path?: string | null;
};
type Staged = { blob: Blob; kind: "image" | "audio"; extension: string; contentType: string; url: string };
type Msg = {
  id: string;
  sender_id: string | null;
  body: string;
  created_at: string;
  kind?: "text" | "image" | "audio";
  media_path?: string | null;
};
type Contact = {
  conversation_id: string;
  peer_code: string;
  peer_nickname: string | null;
  topic_id: string | null;
  mode: string;
  saved: boolean;
  last_body: string | null;
  unread: number;
  peer_admin?: boolean;
  peer_avatar_path?: string | null;
};
type Meta = {
  peer_code: string;
  peer_nickname: string | null;
  topic_id: string | null;
  mode: string;
  saved: boolean;
  peer_left: boolean;
  peer_admin?: boolean;
  peer_avatar_path?: string | null;
  peer_chat_bg?: string | null;
  peer_chat_bg_path?: string | null;
  peer_has_plus?: boolean;
};

const primary =
  "inline-flex h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40";
const ghost =
  "inline-flex h-10 items-center justify-center rounded-lg border border-line px-3 text-sm text-text transition-colors hover:bg-panel-2 disabled:opacity-40";
const REPORTS = ["Спам", "Оскорбления", "Домогательства", "Другое"] as const;

function firstRow<T>(data: T | T[] | null): T | null {
  if (!data) return null;
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

async function copyText(value: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* ниже запасной способ */
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function explain(message: string) {
  const text = message.toLowerCase();
  if (text.includes("banned")) return "Аккаунт заблокирован модератором.";
  if (text.includes("suspended")) return "Пауза на 24 часа из-за жалоб. Поиск и сообщения временно недоступны.";
  if (text.includes("rate") || text.includes("slow")) {
    return "Слишком часто. Подожди немного.";
  }
  if (text.includes("too many links")) return "Слишком много ссылок в одном сообщении.";
  if (text.includes("duplicate")) return "Это сообщение уже отправлено.";
  if (text.includes("not a participant")) return "Это не твой диалог.";
  if (text.includes("not authenticated")) return "Сессия пропала. Обнови страницу.";
  return "Не получилось. Попробуй ещё раз.";
}

export function TalkApp({ onHome }: { onHome?: () => void }) {
  const [phase, setPhase] = useState<Phase>("boot");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [topicId, setTopicId] = useState<CategoryId | null>(null);
  const [mode, setMode] = useState<Mode>("free");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [draft, setDraft] = useState("");
  const [adult, setAdult] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [copied, setCopied] = useState<"code" | "recovery" | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchNote, setSearchNote] = useState("Ищем живого человека.");
  const [offerWiden, setOfferWiden] = useState(false);
  const [restoreCode, setRestoreCode] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [viewer, setViewer] = useState<string | null>(null);
  const [needPlus, setNeedPlus] = useState(false);
  const [safetyHidden, setSafetyHidden] = useState(false);
  const [gate, setGate] = useState<{ id: string; salt: string; difficulty: number } | null>(null);
  const [gateProgress, setGateProgress] = useState(0);
  const [queueNow, setQueueNow] = useState<number | null>(null);
  const [nowTs, setNowTs] = useState(0);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [notifyState, setNotifyState] = useState<NotificationPermission | "unsupported">("default");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const invitePath = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/invite/`;
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const [pendingStart, setPendingStart] = useState<{ mode: Mode; topic: CategoryId | null } | null>(null);
  const [customBg, setCustomBg] = useState<{ path: string; url: string } | null>(null);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [emailSheet, setEmailSheet] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [pendingPeriod, setPendingPeriod] = useState<"month" | "year" | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [genderDraft, setGenderDraft] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [codeSaved, setCodeSaved] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");
  const [voicePath, setVoicePath] = useState<"direct" | "relay" | null>(null);
  const [voiceRtt, setVoiceRtt] = useState<number | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState("");
  const [volume, setVolume] = useState(1);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [chatMode, setChatMode] = useState<"text" | "voice">("text");
  const [peerVoice, setPeerVoice] = useState(false);
  const peerVoiceTimer = useRef<number | null>(null);
  const [peerMenu, setPeerMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{ nickname: string; code: string }[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const callRef = useRef<VoiceRoom | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [staged, setStaged] = useState<Staged | null>(null);
  const matched = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const customBgInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  async function loadProfile() {
    const supabase = getSupabase();
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    let session = sessionData.session;
    if (!session) {
      const signed = await supabase.auth.signInAnonymously();
      if (signed.error || !signed.data.session) {
        throw signed.error ?? new Error("anonymous sign-in failed");
      }
      session = signed.data.session;
    }
    const { data, error } = await supabase.rpc("ensure_profile");
    if (error) throw error;
    const row = firstRow(data as Profile | Profile[] | null);
    if (!row) throw new Error("profile missing");
    setUserId(session.user.id);
    setProfile(row);
    track("open", { plan: row.plan, nick: row.nickname ?? null });
    if (row.recovery_code) {
      if (!session.user.email) void linkRecovery(session.access_token, row.recovery_code);
    }
    return row;
  }

  async function loadContacts() {
    const { data, error } = await getSupabase().rpc("my_threads");
    if (error) return;
    setContacts((data as Contact[] | null) ?? []);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const row = await loadProfile();
        if (cancelled) return;
        setNicknameDraft(row.nickname ?? "");
        setGenderDraft(row.gender);
        setPhase(row.age_ok && row.nickname ? "home" : "gate");
        await loadContacts();
        if (!cancelled && row.age_ok && row.nickname) {
          const wanted = new URLSearchParams(window.location.search).get("topic");
          if (wanted && CATEGORIES.some((item) => item.id === wanted)) {
            setTopicId(wanted as CategoryId);
            setMode("topic");
            setPhase("topics");
          }
        }
      } catch {
        if (!cancelled) {
          setNotice("Не удалось войти. Проверь интернет и обнови страницу.");
          setPhase("home");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!profile) return;
    const timer = window.setInterval(() => void loadContacts(), 8000);
    return () => window.clearInterval(timer);
  }, [profile]);

  useEffect(() => {
    applyAccent(profile?.accent);
  }, [profile?.accent]);

  useEffect(() => {
    const ownPlus = profile?.plan === "plus";
    const path = ownPlus
      ? profile?.chat_bg_path ?? null
      : meta?.peer_has_plus
        ? meta?.peer_chat_bg_path ?? null
        : null;
    if (!path) return;
    let cancelled = false;
    const load = async () => {
      const { data } = await getSupabase().storage.from("chat-bg").createSignedUrl(path, 3600);
      if (!cancelled && data?.signedUrl) setCustomBg({ path, url: data.signedUrl });
    };
    void load();
    const timer = window.setInterval(load, 45 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [profile?.plan, profile?.chat_bg_path, meta?.peer_has_plus, meta?.peer_chat_bg_path]);

  useEffect(() => {
    if (!gate) return;
    let cancelled = false;
    void (async () => {
      const nonce = await solveChallenge(gate.salt, gate.difficulty, (attempts) => {
        if (!cancelled) setGateProgress(attempts);
      });
      if (cancelled) return;
      if (!nonce) {
        setGate(null);
        setNotice("Проверка не прошла. Попробуй ещё раз.");
        return;
      }
      const { data, error } = await getSupabase().rpc("confirm_search", { p_id: gate.id, p_nonce: nonce });
      if (cancelled) return;
      setGate(null);
      setGateProgress(0);
      if (error || data !== true) {
        setNotice("Проверка не прошла. Попробуй ещё раз.");
        return;
      }
      if (pendingStart) {
        begin(pendingStart.mode, pendingStart.topic);
        setPendingStart(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, pendingStart]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register(`${basePath}/sw.js`, { scope: `${basePath}/` })
        .catch(() => undefined);
    }
  }, [basePath]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (typeof Notification === "undefined") {
        setNotifyState("unsupported");
        return;
      }
      setNotifyState(Notification.permission);
      if (Notification.permission === "granted") {
        void ensurePushSubscription();
      }
    }, 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSafetyHidden(window.localStorage.getItem("pulse:safety") === "1");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const unread = contacts.reduce((sum, item) => sum + Number(item.unread || 0), 0);
    document.title = unread > 0 ? `pulsedate · ${unread}` : "Разговор — pulsedate";
  }, [contacts]);

  useEffect(() => {
    if (!conversationId || !userId) return;
    const room = new VoiceRoom(conversationId, userId, {
      onStatus: (status, note) => {
        setVoiceStatus(status);
        setVoiceNote(note ?? null);
        if (status !== "active") setCallSeconds(0);
      },
      onRemoteStream: (stream) => {
        if (audioRef.current) audioRef.current.srcObject = stream;
      },
      onPeerPresence: (inVoice) => {
        setPeerVoice(inVoice);
        if (peerVoiceTimer.current) window.clearTimeout(peerVoiceTimer.current);
        if (inVoice) {
          peerVoiceTimer.current = window.setTimeout(() => setPeerVoice(false), 21000);
        }
      },
      onStats: (info) => {
        setVoicePath(info.path === "relay" ? "relay" : info.path === "direct" ? "direct" : null);
        setVoiceRtt(info.rtt);
      },
    });
    callRef.current = room;
    return () => {
      room.destroy();
      callRef.current = null;
      setVoiceStatus("idle");
      setVoiceNote(null);
      setPeerVoice(false);
      setChatMode("text");
    };
  }, [conversationId, userId]);

  useEffect(() => {
    if (voiceStatus !== "active") return;
    const timer = window.setInterval(() => setCallSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [voiceStatus]);

  useEffect(() => {
    if (chatMode !== "voice") return;
    const stream = callRef.current?.getLocalStream();
    if (!stream) return;
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    let last = 0;
    const tick = (time: number) => {
      raf = requestAnimationFrame(tick);
      if (time - last < 120) return;
      last = time;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const value = (data[i] - 128) / 128;
        sum += value * value;
      }
      setMicLevel(Math.min(1, Math.sqrt(sum / data.length) * 3));
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      void ctx.close();
    };
  }, [chatMode, voiceStatus]);

  useEffect(() => {
    if (chatMode !== "voice") return;
    const load = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        const inputs = list.filter((item) => item.kind === "audioinput");
        setMics(inputs);
        setMicId((current) => current || inputs[0]?.deviceId || "");
      } catch {
        /* устройства недоступны */
      }
    };
    void load();
    navigator.mediaDevices.addEventListener?.("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener?.("devicechange", load);
  }, [chatMode]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume, voiceStatus]);

  useEffect(() => {
    if (phase !== "search") return;
    matched.current = false;
    let stop = false;

    const tick = async () => {
      const { data, error } = await getSupabase().rpc("join_queue", {
        p_mode: mode,
        p_topic: mode === "topic" ? topicId : null,
      });
      if (stop) {
        await getSupabase().rpc("leave_queue");
        return;
      }
      if (error) {
        setNotice(explain(error.message));
        return;
      }
      if (typeof data === "string" && data) {
        matched.current = true;
        track("match", { mode });
        setConversationId(data);
        setReportOpen(false);
        setReported(false);
        setPhase("chat");
      }
    };

    void tick();
    const poll = window.setInterval(() => void tick(), 2000);
    const widen = window.setTimeout(() => {
      if (mode === "topic") setOfferWiden(true);
      else setSearchNote("Пока ты один в очереди. Второй человек может зайти с другого браузера или инкогнито.");
    }, 20000);

    return () => {
      stop = true;
      window.clearInterval(poll);
      window.clearTimeout(widen);
      if (!matched.current) void getSupabase().rpc("leave_queue");
    };
  }, [phase, mode, topicId]);

  useEffect(() => {
    if (phase !== "chat" || !conversationId) return;
    let stop = false;
    const supabase = getSupabase();

    const pull = async () => {
      const [metaResult, messageResult] = await Promise.all([
        supabase.rpc("conversation_meta", { p_conversation: conversationId }),
        supabase
          .from("messages")
          .select("id, sender_id, body, created_at, kind, media_path")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: true }),
      ]);
      if (stop) return;
      if (metaResult.error) setNotice(explain(metaResult.error.message));
      setMeta(firstRow(metaResult.data as Meta | Meta[] | null));
      if (!messageResult.error) setMessages((messageResult.data as Msg[] | null) ?? []);
      setNowTs(Date.now());
      await supabase.rpc("mark_read", { p_conversation: conversationId });
      await loadContacts();
    };

    void pull();
    const channel = supabase
      .channel(`conv:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = payload.new as Msg;
          setMessages((current) => (current.some((item) => item.id === row.id) ? current : [...current, row]));
          if (
            row.sender_id !== userId &&
            document.hidden &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            const body =
              row.kind === "image" ? "Прислал фото" : row.kind === "audio" ? "Прислал голосовое" : (row.body ?? "").slice(0, 120);
            try {
              new Notification("pulsedate", { body, tag: conversationId });
            } catch {
              /* уведомления запрещены системой */
            }
          }
          void supabase.rpc("mark_read", { p_conversation: conversationId });
          void loadContacts();
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const removed = (payload.old as { id?: string }).id;
          if (removed) setMessages((current) => current.filter((item) => item.id !== removed));
        },
      )
      .subscribe();
    const refresh = window.setInterval(() => void pull(), 5000);

    return () => {
      stop = true;
      window.clearInterval(refresh);
      void supabase.removeChannel(channel);
    };
  }, [phase, conversationId]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, phase]);

  useEffect(() => {
    const paths = messages.map((message) => message.media_path).filter((path): path is string => Boolean(path));
    if (paths.length === 0) return;
    let stop = false;
    void getSupabase()
      .storage.from("chat-media")
      .createSignedUrls(paths, 3600)
      .then(({ data }) => {
        if (stop || !data) return;
        const next: Record<string, string> = {};
        for (const item of data) {
          if (item.path && item.signedUrl) next[item.path] = item.signedUrl;
        }
        setMediaUrls(next);
      });
    return () => {
      stop = true;
    };
  }, [messages]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setRecordSeconds((value) => {
        if (value >= 19) {
          recorder.current?.stop();
          return value;
        }
        return value + 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSheet(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  useEffect(() => {
    if (!viewer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer]);

  async function startSearch(nextMode: Mode, nextTopic: CategoryId | null) {
    const { data, error } = await getSupabase().rpc("request_search");
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    const row = firstRow(data as { need: boolean; challenge_id: string; salt: string; difficulty: number } | null);
    if (row?.need && row.challenge_id) {
      setPendingStart({ mode: nextMode, topic: nextTopic });
      setGateProgress(0);
      setGate({ id: row.challenge_id, salt: row.salt, difficulty: row.difficulty });
      return;
    }
    begin(nextMode, nextTopic);
  }

  function begin(nextMode: Mode, nextTopic: CategoryId | null) {
    setMode(nextMode);
    setTopicId(nextTopic);
    setConversationId(null);
    setMeta(null);
    setMessages([]);
    setOfferWiden(false);
    setSearchNote("Ищем живого человека.");
    clearStaged();
    track("search_start", { mode: nextMode, topic: nextTopic });
    setPhase("search");
  }

  async function completeProfile() {
    const clean = nicknameDraft.trim();
    if (clean.length < 3) {
      setNotice("Ник — хотя бы 3 символа.");
      return;
    }
    const { data, error } = await getSupabase().rpc("set_nickname", { p_nickname: clean });
    if (error) {
      setNotice(error.message.includes("nickname taken") ? "Такой ник уже занят. Придумай другой." : "Ник не подошёл. Буквы, цифры, дефис, 3–24 символа.");
      return;
    }
    const { error: ageError } = await getSupabase().rpc("accept_age");
    if (ageError) {
      setNotice(explain(ageError.message));
      return;
    }
    const saved = typeof data === "string" ? data : clean;
    const { error: genderError } = await getSupabase().rpc("set_gender", { p_gender: genderDraft });
    if (genderError) {
      setNotice(explain(genderError.message));
      return;
    }
    const { error: confirmError } = await getSupabase().rpc("confirm_code");
    if (confirmError) {
      setNotice(explain(confirmError.message));
      return;
    }
      setProfile((current) =>
      current ? { ...current, age_ok: true, nickname: saved, code_confirmed: true, gender: genderDraft } : current,
    );
    setNotice("Ник сохранён.");
    if (phase === "gate") setPhase("home");
  }

  async function saveGender(value: string | null) {
    const { error } = await getSupabase().rpc("set_gender", { p_gender: value });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setGenderDraft(value);
    setProfile((current) => (current ? { ...current, gender: value } : current));
  }

  async function savePref(value: string) {
    const { error } = await getSupabase().rpc("set_pref_gender", { p_pref: value });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setProfile((current) => (current ? { ...current, pref_gender: value } : current));
  }

  async function saveAccent(value: AccentKey) {
    const { error } = await getSupabase().rpc("set_accent", { p_accent: value });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setProfile((current) => (current ? { ...current, accent: value } : current));
    applyAccent(value);
  }

  async function onAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !userId) return;
    setUploadingAvatar(true);
    try {
      const blob = await compressImage(file);
      const path = `${userId}/avatar-${crypto.randomUUID()}.jpg`;
      const { error } = await getSupabase().storage.from("avatars").upload(path, blob, {
        contentType: "image/jpeg",
        upsert: true,
      });
      if (error) throw error;
      const { error: rpcError } = await getSupabase().rpc("set_avatar", { p_path: path });
      if (rpcError) throw rpcError;
      const row = await loadProfile();
      setProfile(row);
      setNotice("Аватар обновлён.");
    } catch {
      setNotice("Не удалось загрузить аватар. Возьми картинку поменьше.");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function onCustomBg(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !userId) return;
    if (profile?.plan !== "plus") {
      setNeedPlus(true);
      return;
    }
    setUploadingBg(true);
    try {
      const blob = await compressImage(file);
      const path = `${userId}/${crypto.randomUUID()}.jpg`;
      const { error } = await getSupabase().storage.from("chat-bg").upload(path, blob, {
        contentType: "image/jpeg",
      });
      if (error) throw error;
      const { error: rpcError } = await getSupabase().rpc("set_chat_bg_custom", { p_path: path });
      if (rpcError) throw rpcError;
      const row = await loadProfile();
      setProfile(row);
      setNeedPlus(false);
      setNotice("Фон из твоего фото включён.");
    } catch {
      setNotice("Не удалось загрузить фон. Возьми картинку поменьше.");
    } finally {
      setUploadingBg(false);
    }
  }

  async function saveChatBg(value: ChatBackgroundKey) {
    const { error } = await getSupabase().rpc("set_chat_bg", { p_bg: value });
    if (error) {
      if (error.message.includes("plus required")) {
        setNeedPlus(true);
        return;
      }
      setNotice(explain(error.message));
      return;
    }
    setNeedPlus(false);
    setProfile((current) => (current ? { ...current, chat_bg: value } : current));
  }

  async function ensurePushSubscription() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
    const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
    if (!key || !userId) return false;
    try {
      const registration = await navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/` });
      await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key),
        }));
      const raw = subscription.toJSON();
      if (!raw.endpoint || !raw.keys?.p256dh || !raw.keys?.auth) return "Пустая подписка";
      await getSupabase().from("push_subscriptions").delete().eq("endpoint", raw.endpoint);
      const { error } = await getSupabase().from("push_subscriptions").insert({
        user_id: userId,
        endpoint: raw.endpoint,
        p256dh: raw.keys.p256dh,
        auth: raw.keys.auth,
      });
      return !error;
    } catch {
      return false;
    }
  }

  async function enablePush() {
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
      setNotice("Этот браузер не поддерживает уведомления.");
      return;
    }
    const permission = await Notification.requestPermission();
    setNotifyState(permission);
    if (permission !== "granted") return;
    const ok = await ensurePushSubscription();
    setNotice(ok ? "Уведомления включены. Придут, даже если браузер закрыт." : "Не удалось включить уведомления.");
    if (ok) track("push_on");
  }
  async function pushPeer(preview: string) {
    if (!conversationId) return;
    try {
      const { data } = await getSupabase().auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      void fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/push`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ conversationId, body: preview }),
      });
    } catch {
      /* push не критичен */
    }
  }

  async function shareChat() {
    if (!messages.length) {
      setNotice("Пока нечего показывать — напишите друг другу пару сообщений.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#07090d";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const glow = ctx.createRadialGradient(220, -120, 40, 220, -120, 1000);
    glow.addColorStop(0, "rgba(142,182,255,0.20)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#8eb6ff";
    ctx.font = "600 46px system-ui, sans-serif";
    ctx.fillText("pulsedate", 80, 130);
    ctx.fillStyle = "#93a0b0";
    ctx.font = "28px system-ui, sans-serif";
    ctx.fillText("анонимный разговор", 80, 178);

    let y = 290;
    ctx.font = "32px system-ui, sans-serif";
    for (const message of messages.slice(-6)) {
      const mine = message.sender_id === userId;
      const text =
        message.kind === "image" ? "фото" : message.kind === "audio" ? "голосовое" : message.body ?? "";
      const lines = wrapText(ctx, text, 560);
      const height = lines.length * 46 + 52;
      const x = mine ? canvas.width - 80 - 640 : 80;
      ctx.fillStyle = mine ? "#1c2a40" : "#11161d";
      roundRect(ctx, x, y, 640, height, 28);
      ctx.fill();
      ctx.fillStyle = "#e8eef6";
      lines.forEach((line, index) => ctx.fillText(line, x + 30, y + 58 + index * 46));
      y += height + 28;
      if (y > canvas.height - 260) break;
    }

    ctx.fillStyle = "#ebc37c";
    ctx.font = "600 30px system-ui, sans-serif";
    ctx.fillText("pulsedate", 80, canvas.height - 96);
    ctx.fillStyle = "#5b6776";
    ctx.font = "26px system-ui, sans-serif";
    ctx.fillText("анонимный чат · без регистрации", 80, canvas.height - 52);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const file = new File([blob], "pulsedate-chat.png", { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "pulsedate" });
        track("share_chat");
        return;
      }
    } catch {
      /* пользователь отменил — ниже просто скачаем */
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "pulsedate-chat.png";
    link.click();
    URL.revokeObjectURL(url);
    track("share_chat");
    setNotice("Картинка сохранена — можно отправить другу.");
  }

  async function exportData() {
    const supabase = getSupabase();
    const { data: threads } = await supabase.rpc("my_threads");
    const rows = (threads as Contact[] | null) ?? [];
    const conversations = [];
    for (const thread of rows.slice(0, 50)) {
      const { data: items } = await supabase
        .from("messages")
        .select("created_at, sender_id, body, kind")
        .eq("conversation_id", thread.conversation_id)
        .order("created_at", { ascending: true });
      conversations.push({ peer: thread.peer_nickname, messages: items ?? [] });
    }
    const payload = {
      exported_at: new Date().toISOString(),
      profile: { nickname: profile?.nickname, code: profile?.code, plan: profile?.plan },
      conversations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "pulsedate-data.json";
    link.click();
    URL.revokeObjectURL(url);
    setNotice("Данные сохранены в файл.");
  }

  async function deleteAccount() {
    const supabase = getSupabase();
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/account/delete`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      setNotice("Не удалось удалить аккаунт. Попробуй позже.");
      return;
    }
    await supabase.auth.signOut();
    window.location.href = `${basePath}/`;
  }

  async function saveEmail() {
    const clean = emailDraft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      setNotice("Похоже, почта с ошибкой. Проверь адрес.");
      return;
    }
    setSavingEmail(true);
    try {
      const supabase = getSupabase();
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setNotice("Сессия пропала. Обнови страницу.");
        return;
      }
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/billing/email`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ email: clean }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setNotice(
          payload.error === "email taken"
            ? "Эта почта уже занята."
            : payload.error === "bad email"
              ? "Похоже, почта с ошибкой. Проверь адрес."
              : "Не удалось сохранить почту.",
        );
        return;
      }
      const row = await loadProfile();
      setProfile(row);
      setEmailSheet(false);
      setNotice("Почта сохранена. Теперь аккаунт можно восстановить.");
      if (pendingPeriod) {
        const period = pendingPeriod;
        setPendingPeriod(null);
        await goCheckout(period);
      }
    } finally {
      setSavingEmail(false);
    }
  }

  async function goCheckout(period: "month" | "year") {
    track("checkout_click", { period });
    if (!profile?.contact_email) {
      setPendingPeriod(period);
      setEmailDraft("");
      setEmailSheet(true);
      return;
    }
    const supabase = getSupabase();
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) {
      setNotice("Сессия пропала. Обнови страницу.");
      return;
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    try {
      const response = await fetch(`${url}/functions/v1/billing/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ period, email: profile?.contact_email ?? "" }),
      });
      const payload = (await response.json()) as { url?: string; error?: string };
      if (response.ok && payload.url) {
        window.location.href = payload.url;
        return;
      }
      setNotice(
        response.status === 501
          ? "Оплата ещё не подключена: нужен аккаунт платёжной системы."
          : "Не удалось открыть оплату. Попробуй позже.",
      );
    } catch {
      setNotice("Не удалось открыть оплату. Проверь интернет.");
    }
  }

  async function confirmCode() {    const { error } = await getSupabase().rpc("confirm_code");
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setProfile((current) => (current ? { ...current, code_confirmed: true } : current));
  }

  async function rotateCode() {
    setRotating(true);
    try {
      const { data, error } = await getSupabase().rpc("rotate_recovery");
      if (error) {
        setNotice(explain(error.message));
        return;
      }
      const code = String(data);
      const { data: sessionData } = await getSupabase().auth.getSession();
      if (sessionData.session) await changeRecoveryPassword(sessionData.session.access_token, code);
      setProfile((current) => (current ? { ...current, recovery_code: code } : current));
      setShowCode(true);
      setNotice("Код сменён. Старый больше не работает — запиши новый.");
    } finally {
      setRotating(false);
    }
  }

  function stage(blob: Blob, kind: "image" | "audio", extension: string, contentType: string) {
    setStaged((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return { blob, kind, extension, contentType, url: URL.createObjectURL(blob) };
    });
  }

  function clearStaged() {
    setStaged((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  async function sendStaged() {
    if (!staged) return;
    const current = staged;
    setStaged(null);
    await sendMedia(current.blob, current.kind, current.extension, current.contentType);
    URL.revokeObjectURL(current.url);
  }

  async function send() {
    const text = draft.trim();
    if (!text || !conversationId || !userId || sending) return;
    setSending(true);
    const { error } = await getSupabase().from("messages").insert({
      conversation_id: conversationId,
      sender_id: userId,
      body: text.slice(0, 1000),
    });
    setSending(false);
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setDraft("");
    track("message");
    void pushPeer(text.slice(0, 140));
  }

  async function sendMedia(file: Blob, kind: "image" | "audio", extension: string, contentType: string) {
    if (!conversationId || !userId || sending) return;
    const caption = draft.trim().slice(0, 200);
    setSending(true);
    try {
      const path = await uploadChatFile(conversationId, file, extension, contentType);
      const { error } = await getSupabase().from("messages").insert({
        conversation_id: conversationId,
        sender_id: userId,
        body: caption,
        kind,
        media_path: path,
      });
      if (error) {
        setNotice(explain(error.message));
        return;
      }
      setDraft("");
      track("media", { kind });
      void pushPeer(kind === "image" ? "Прислал фото" : "Прислал голосовое");
    } catch {
      setNotice("Файл не отправился. Нужен файл меньше 2 МБ.");
    } finally {
      setSending(false);
    }
  }

  async function onPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const blob = await compressImage(file);
      stage(blob, "image", "jpg", "image/jpeg");
    } catch {
      setNotice("Фото не подошло. Возьми картинку поменьше.");
    }
  }

  async function toggleRecord() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNotice("Этот браузер не записывает голос. Фото отправить можно.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (item) => {
        if (item.data.size) chunks.push(item.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || mime });
        const type = rec.mimeType || mime;
        const extension = type.includes("mp4") ? "m4a" : "webm";
        if (blob.size > 10) stage(blob, "audio", extension, type);
      };
      recorder.current = rec;
      rec.start();
      setRecordSeconds(0);
      setRecording(true);
    } catch {
      setNotice("Нет доступа к микрофону.");
    }
  }

  async function toggleSaved() {
    if (!conversationId || !meta) return;
    const next = !meta.saved;
    const { error } = await getSupabase().rpc("set_saved", {
      p_conversation: conversationId,
      p_saved: next,
    });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setMeta((current) => (current ? { ...current, saved: next } : current));
    setNotice(next ? "В контактах. Разговор не потеряется." : "Убран из контактов. Он останется в недавних.");
    await loadContacts();
  }

  function goNext() {
    const nextMode = meta?.mode === "topic" ? "topic" : mode;
    const nextTopic = (meta?.topic_id as CategoryId | null) ?? topicId;
    void startSearch(nextMode === "topic" && nextTopic ? "topic" : "free", nextMode === "topic" ? nextTopic : null);
  }

  async function blockActive() {
    if (!conversationId) return;
    const { error } = await getSupabase().rpc("block_peer", { p_conversation: conversationId });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setConversationId(null);
    setMeta(null);
    setPhase("home");
    setNotice("Собеседник заблокирован и больше не попадёт к тебе в поиск.");
    await loadContacts();
  }

  async function report(reason: string) {
    if (!conversationId) return;
    const { error } = await getSupabase().rpc("report_peer", {
      p_conversation: conversationId,
      p_reason: reason,
    });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setReported(true);
  }

  async function copy(value: string, kind: "code" | "recovery") {
    const done = await copyText(value);
    if (done) {
      setCopied(kind);
      setNotice("Скопировано. Вставь в заметки или отправь себе.");
      window.setTimeout(() => setCopied(null), 1800);
    } else {
      setNotice("Браузер не дал скопировать. Выдели код пальцем и скопируй вручную.");
    }
  }

  async function restore(event: React.FormEvent) {
    event.preventDefault();
    setRestoring(true);
    try {
      const code = restoreCode.trim().toLowerCase();
      const supabase = getSupabase();
      const lookup = await supabase.rpc("login_email_for", { p_code: code });
      const email = typeof lookup.data === "string" ? lookup.data : null;
      if (!email) {
        setNotice("Код не найден. Проверь, что скопировал его целиком.");
        return;
      }
      await supabase.auth.signOut();
      const signed = await supabase.auth.signInWithPassword({
        email,
        password: code,
      });
      if (signed.error) {
        setNotice("Код не найден. Проверь, что скопировал его целиком.");
        return;
      }
      const row = await loadProfile();
      setRestoreCode("");
      setSheet(false);
      setNicknameDraft(row.nickname ?? "");
      setPhase(row.age_ok && row.nickname ? "home" : "gate");
      await loadContacts();
      setNotice("Вход восстановлен.");
    } catch {
      setNotice("Не удалось восстановить вход.");
    } finally {
      setRestoring(false);
    }
  }

  async function signOut() {
    await getSupabase().auth.signOut();
    window.location.reload();
  }

  async function unsend(id: string) {
    const { data, error } = await getSupabase().rpc("delete_message", { p_id: id });
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    if (data === true) {
      setMessages((current) => current.filter((item) => item.id !== id));
      track("unsend");
    } else {
      setNotice("Удалить можно только своё сообщение в первые 30 секунд.");
    }
  }

  function openContact(id: string) {
    setConversationId(id);
    setMessages([]);
    setMeta(null);
    setReportOpen(false);
    setReported(false);
    setPeerMenu(false);
    clearStaged();
    setPhase("chat");
  }

  useEffect(() => {
    if (phase !== "home" || !profile) return;
    const isInvite = window.location.pathname.replace(/\/$/, "").endsWith("/invite");
    const code = new URLSearchParams(window.location.search).get("c");
    if (!isInvite || !code) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await getSupabase().rpc("start_chat_by_code", { p_code: code });
      if (cancelled) return;
      window.history.replaceState({}, "", `${window.location.pathname.replace(/\/invite\/?$/, "/") }`);
      if (error) {
        setNotice(explain(error.message));
        return;
      }
      if (typeof data === "string") {
        track("invite_open");
        openContact(data);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, profile]);

  useEffect(() => {
    if (phase !== "home" && phase !== "search") return;
    let cancelled = false;
    const load = async () => {
      const { data } = await getSupabase().rpc("queue_count");
      if (!cancelled && typeof data === "number") setQueueNow(data);
    };
    void load();
    const timer = window.setInterval(load, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phase]);

  async function enterVoice() {
    if (!callRef.current) return;
    setChatMode("voice");
    setMuted(false);
    setPeerMenu(false);
    track("voice_join");
    await callRef.current.join();
  }

  async function exitVoice() {
    if (chatMode === "voice") {
      await callRef.current?.leave();
      setMuted(false);
    }
    setChatMode("text");
  }

  async function runSearch() {
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setNotice("Для поиска нужно хотя бы два символа ника.");
      return;
    }
    setSearchBusy(true);
    const { data, error } = await getSupabase().rpc("search_users", { p_query: query });
    setSearchBusy(false);
    if (error) {
      setNotice(explain(error.message));
      return;
    }
    setSearchResults((data as { nickname: string; code: string }[] | null) ?? []);
  }

  async function startChatWith(nickname: string) {
    setSearchBusy(true);
    const { data, error } = await getSupabase().rpc("start_chat", { p_nickname: nickname });
    setSearchBusy(false);
    if (error) {
      setNotice(
        error.message.includes("not found")
          ? "Такого ника нет."
          : error.message.includes("self")
            ? "Это твой ник."
            : error.message.includes("blocked")
              ? "С этим человеком переписка закрыта."
              : explain(error.message),
      );
      return;
    }
    if (typeof data === "string") {
      setSearchQuery("");
      setSearchResults([]);
      openContact(data);
    }
  }

  if (phase === "boot") {
    return (
      <div className="flex h-dvh items-center justify-center bg-ink">
        <Wordmark onClick={onHome} />
      </div>
    );
  }

  const screen: Phase = phase === "chat" && !conversationId ? "home" : phase;
  const ownPlus = profile?.plan === "plus";
  const activeBgId = ownPlus ? profile?.chat_bg ?? "default" : meta?.peer_has_plus ? meta?.peer_chat_bg ?? "default" : "default";
  const activeBgPath = ownPlus ? profile?.chat_bg_path ?? null : meta?.peer_has_plus ? meta?.peer_chat_bg_path ?? null : null;
  const bgTheme = CHAT_BACKGROUNDS[activeBgId as ChatBackgroundKey] ?? CHAT_BACKGROUNDS.default;
  const bgPattern =
    bgTheme.pattern === "stars"
      ? "pattern-stars"
      : bgTheme.pattern === "grid"
        ? "pattern-grid"
        : bgTheme.pattern === "noise"
          ? "pattern-noise"
          : "";
  const customUrl = customBg && customBg.path === activeBgPath ? customBg.url : null;
  const customBgStyle =
    activeBgId === "custom" && customUrl
      ? {
          backgroundImage: `linear-gradient(rgba(7,9,13,0.55), rgba(7,9,13,0.82)), url("${customUrl}")`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }
      : null;

  if (screen === "gate") {
    return (
      <div className="flex min-h-dvh items-center justify-center px-5 py-10">
        <div className="w-full max-w-md">
          <Wordmark onClick={onHome} />
          <h1 className="mt-8 text-3xl font-medium tracking-tight">Ник и 18+.</h1>
          <p className="mt-4 text-sm leading-6 text-muted">
            Ник видят собеседники. Придумай его один раз — потом можно поменять в профиле. Почта и паспорт не нужны.
          </p>

          <label htmlFor="nick" className="mt-6 block text-sm text-muted">
            Твой ник
          </label>
          <input
            id="nick"
            value={nicknameDraft}
            onChange={(event) => setNicknameDraft(event.target.value)}
            maxLength={24}
            autoComplete="off"
            spellCheck={false}
            placeholder="например, северный_кот"
            className="mt-2 h-11 w-full rounded-lg border border-line bg-ink px-3 text-sm text-text outline-none placeholder:text-faint focus:border-[#3d5168]"
          />
          <p className="mt-1 text-xs text-faint">3–24 символа: буквы, цифры, пробел, дефис, подчёркивание.</p>

          <p className="mt-5 text-sm text-muted">Ты кто? Необязательно.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {[
              ["m", "Парень"],
              ["f", "Девушка"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setGenderDraft(value)}
                className={`rounded-full border px-4 py-1.5 text-sm transition-colors ${
                  genderDraft === value
                    ? "border-accent bg-accent-wash text-text"
                    : "border-line text-muted hover:text-text"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setGenderDraft(null)}
              className={`rounded-full border px-4 py-1.5 text-sm transition-colors ${
                genderDraft === null ? "border-accent bg-accent-wash text-text" : "border-line text-muted hover:text-text"
              }`}
            >
              Не указывать
            </button>
          </div>

          {profile?.recovery_code ? (
            <div className="mt-5 rounded-xl border border-line bg-panel p-4">
              <p className="text-sm text-text">Код входа</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                Это твой пароль. Запиши в заметки или на бумагу. Без него аккаунт и переписки не вернуть.
              </p>
              <p className="mt-3 break-all font-mono text-sm text-accent">{profile.recovery_code}</p>
              <button
                type="button"
                className={`${ghost} mt-3`}
                onClick={() => void copy(profile.recovery_code!, "recovery")}
              >
                {copied === "recovery" ? "Скопировано" : "Скопировать код"}
              </button>
              <label className="mt-4 flex items-start gap-3 text-sm text-text">
                <input
                  type="checkbox"
                  checked={codeSaved}
                  onChange={(event) => setCodeSaved(event.target.checked)}
                  className="mt-0.5 size-4 accent-[#8eb6ff]"
                />
                Я записал код
              </label>
            </div>
          ) : null}

          <label className="mt-5 flex items-start gap-3 text-sm text-text">
            <input
              type="checkbox"
              checked={adult}
              onChange={(event) => setAdult(event.target.checked)}
              className="mt-0.5 size-4 accent-[#8eb6ff]"
            />
            Мне есть 18 лет
          </label>
          <p className="mt-1 text-xs text-faint">
            Случайный анонимный чат не для несовершеннолетних. Галочка паспорт не проверяет.
          </p>

          <button
            type="button"
            className={`${primary} mt-6 w-full`}
            disabled={!adult || nicknameDraft.trim().length < 3 || (Boolean(profile?.recovery_code) && !codeSaved)}
            onClick={() => void completeProfile()}
          >
            Войти
          </button>
          <RestoreForm code={restoreCode} setCode={setRestoreCode} busy={restoring} onSubmit={restore} />
          {notice ? <p className="mt-4 text-sm text-muted">{notice}</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-ink">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-3">
          <Wordmark onClick={onHome} />
          <span className="hidden rounded-full border border-line px-2 py-0.5 text-xs text-faint sm:inline">живой</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSheet(true)}
            className="flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-2.5 text-xs text-muted hover:text-text"
          >
            <Avatar path={profile?.avatar_path} name={profile?.nickname} size={30} />
            <span className="max-w-[92px] truncate font-mono">{profile?.nickname ?? profile?.code ?? "код"}</span>
            {profile?.is_admin ? <CrownIcon className="size-3.5 text-[#ebc37c]" /> : null}
          </button>
          <button type="button" className={`${ghost} md:hidden`} onClick={() => setPhase("people")}>
            Чаты{contacts.some((item) => Number(item.unread) > 0) ? " · новые" : ""}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-72 shrink-0 flex-col border-r border-line md:flex">
          <div className="border-b border-line p-3">
            <button
              type="button"
              className={`${primary} w-full`}
              onClick={() => {
                setConversationId(null);
                setMessages([]);
                setMeta(null);
                setReportOpen(false);
                setReported(false);
                setPeerMenu(false);
                setChatMode("text");
                setPhase("home");
              }}
            >
              Новый поиск
            </button>
          </div>
          <ThreadList
            threads={contacts}
            activeId={conversationId}
            onOpen={openContact}
            limitNote={profile?.plan === "plus" ? null : "Показаны 5 последних разговоров. Вся история — в Plus."}
            onUpgrade={() => setSheet(true)}
          />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {profile && !profile.code_confirmed ? (
            <div className="flex flex-wrap items-center gap-3 border-b border-line bg-panel px-4 py-2 text-sm">
              <p className="text-text">Запиши код входа — без него аккаунт не вернуть.</p>
              <button
                type="button"
                className={ghost}
                onClick={() => {
                  setShowCode(true);
                  setSheet(true);
                }}
              >
                Открыть код
              </button>
              <button type="button" className={ghost} onClick={() => void confirmCode()}>
                Я записал
              </button>
            </div>
          ) : null}
          {notice ? <p className="border-b border-line bg-panel px-4 py-2 text-sm text-muted">{notice}</p> : null}

          {screen === "home" ? (
            <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-10">
              <h1 className="text-3xl font-medium tracking-tight">Поиск собеседника</h1>
              <p className="mt-3 text-sm leading-6 text-muted">
                Регистрации нет. {queueNow && queueNow > 0 ? `Сейчас ищут: ${queueNow}.` : "Очередь живая: пара появится, только если кто-то ещё ищет прямо сейчас."}
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-faint">Искать</span>
                {[
                  ["any", "любого"],
                  ["m", "парней"],
                  ["f", "девушек"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => void savePref(value)}
                    className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                      profile?.pref_gender === value
                        ? "border-accent bg-accent-wash text-text"
                        : "border-line text-muted hover:text-text"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-8 space-y-3">
                <button
                  type="button"
                  onClick={() => void startSearch("free", null)}
                  className="w-full rounded-xl border border-line bg-panel px-5 py-5 text-left transition-colors hover:border-[#3d5168]"
                >
                  <span className="block text-base">Свободный поиск</span>
                  <span className="mt-1 block text-sm text-muted">
                    Случайный человек без темы. Флирт сюда не попадает.
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhase("topics")}
                  className="w-full rounded-xl border border-line bg-panel px-5 py-5 text-left transition-colors hover:border-[#3d5168]"
                >
                  <span className="block text-base">По теме</span>
                  <span className="mt-1 block text-sm text-muted">
                    7 тем. Свои создавать нельзя — иначе поиск развалится на пустые комнаты.
                  </span>
                </button>
              </div>

              <div className="mt-6 rounded-xl border border-line bg-panel p-4">
                <p className="text-sm text-text">Найти по нику</p>
                <p className="mt-1 text-xs text-faint">Если знаешь ник — можно написать сразу, не ждав очередь.</p>
                <div className="mt-3 flex gap-2">
                  <input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void runSearch();
                      }
                    }}
                    placeholder="ник собеседника"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-sm text-text outline-none placeholder:text-faint focus:border-[#3d5168]"
                  />
                  <button
                    type="button"
                    className={ghost}
                    onClick={() => void runSearch()}
                    disabled={searchBusy}
                    aria-label="Найти"
                  >
                    <SearchIcon />
                  </button>
                </div>
                {searchResults.length > 0 ? (
                  <ul className="mt-3 divide-y divide-line border-t border-line">
                    {searchResults.map((user) => (
                      <li key={user.code}>
                        <button
                          type="button"
                          onClick={() => void startChatWith(user.nickname)}
                          className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-accent"
                        >
                          <span>{user.nickname}</span>
                          <span className="text-xs text-faint">написать</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {searchResults.length === 0 && searchQuery.trim().length >= 2 && !searchBusy ? (
                  <p className="mt-3 text-xs text-faint">Пока никого. Проверь написание или попробуй другую часть ника.</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {screen === "topics" ? (
            <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto px-5 py-8">
              <button type="button" onClick={() => setPhase("home")} className="text-sm text-muted hover:text-text">
                ← Назад
              </button>
              <h1 className="mt-4 text-3xl font-medium tracking-tight">Тема</h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
                Если в теме никого нет, поиск предложит свободный режим. Флирт в свободный режим сам не перетекает.
              </p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {CATEGORIES.map((category) => {
                  const selected = topicId === category.id;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => setTopicId(category.id)}
                      className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                        selected ? "border-accent bg-panel-2" : "border-line bg-panel hover:border-[#3d5168]"
                      }`}
                    >
                      <span className="block text-sm">{category.title}</span>
                      <span className="mt-1 block text-xs text-faint">{category.hint}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`${primary} mt-6`}
                disabled={!topicId}
                onClick={() => topicId && void startSearch("topic", topicId)}
              >
                Искать в этой теме
              </button>
            </div>
          ) : null}

          {screen === "search" ? (
            <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
              <div className="relative flex size-24 items-center justify-center">
                <span className="pulse-ring absolute size-16 rounded-full border border-accent" />
                <span className="size-2.5 rounded-full bg-accent" />
              </div>
              <h1 className="mt-8 text-2xl font-medium tracking-tight">Ищем собеседника</h1>
              <p className="mt-2 text-sm text-muted">
                {mode === "topic" ? topicTitle(topicId) : "Свободный поиск"}
              </p>
              <p className="mt-3 max-w-sm text-sm leading-6 text-faint">{searchNote}</p>
              {offerWiden ? (
                <button type="button" className={`${ghost} mt-6`} onClick={() => void startSearch("free", null)}>
                  В теме никого. Искать свободно
                </button>
              ) : null}
              <button type="button" className={`${ghost} mt-4`} onClick={() => setPhase("home")}>
                Отмена
              </button>
            </div>
          ) : null}

          {screen === "people" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-line px-4 py-3">
                <button type="button" onClick={() => setPhase("home")} className="text-sm text-muted hover:text-text">
                  ← Назад
                </button>
                <h1 className="mt-2 text-lg">Чаты</h1>
              </div>
              <ThreadList
            threads={contacts}
            activeId={conversationId}
            onOpen={openContact}
            limitNote={profile?.plan === "plus" ? null : "Показаны 5 последних разговоров. Вся история — в Plus."}
            onUpgrade={() => setSheet(true)}
          />
            </div>
          ) : null}

          {screen === "chat" && conversationId ? (
            <div className={`flex min-h-0 flex-1 flex-col ${bgPattern}`} style={customBgStyle ?? { background: bgTheme.css }}>
              <div className="relative flex items-center justify-between gap-3 border-b border-line px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setPeerMenu((open) => !open)}
                  className="flex min-w-0 items-center gap-3 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-panel"
                  aria-expanded={peerMenu}
                  aria-label="Меню собеседника"
                >
                  <Avatar path={meta?.peer_avatar_path} name={meta?.peer_nickname} size={44} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 truncate text-sm text-text">
                      <span className="truncate">
                        {meta ? meta.peer_nickname || `незнакомец · ${meta.peer_code}` : "Подключаемся"}
                      </span>
                      {meta?.peer_admin ? <CrownIcon className="size-3.5 shrink-0 text-[#ebc37c]" /> : null}
                    </span>
                    <span className="block truncate text-xs text-faint">
                      {topicTitle(meta?.topic_id) ?? "Свободный разговор"}
                      {meta?.saved ? " · в контактах" : ""}
                    </span>
                  </span>
                  <ChevronIcon className="size-4 shrink-0 text-faint" />
                </button>

                {peerMenu ? (
                  <div className="absolute left-3 top-full z-20 mt-1 w-60 overflow-hidden rounded-xl border border-line bg-ink-2 shadow-[0_18px_40px_rgba(0,0,0,0.45)]">
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text hover:bg-panel"
                      onClick={() => {
                        setPeerMenu(false);
                        void enterVoice();
                      }}
                    >
                      <MicIcon className="size-4 text-accent" />
                      Голосовой чат
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text hover:bg-panel disabled:opacity-40"
                      onClick={() => {
                        setPeerMenu(false);
                        void toggleSaved();
                      }}
                      disabled={!meta}
                    >
                      {meta?.saved ? <UserMinusIcon className="size-4 text-muted" /> : <UserPlusIcon className="size-4 text-muted" />}
                      {meta?.saved ? "Убрать из контактов" : "В контакты"}
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text hover:bg-panel"
                      onClick={() => {
                        setPeerMenu(false);
                        void shareChat();
                      }}
                    >
                      <ImageIcon className="size-4 text-muted" />
                      Поделиться разговором
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text hover:bg-panel"
                      onClick={() => {
                        setPeerMenu(false);
                        goNext();
                      }}
                    >
                      <SkipIcon className="size-4 text-muted" />
                      Дальше
                    </button>
                    <div className="h-px bg-line" />
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text hover:bg-panel"
                      onClick={() => {
                        setPeerMenu(false);
                        setReportOpen(true);
                      }}
                    >
                      <FlagIcon className="size-4 text-muted" />
                      Пожаловаться
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#e39a9a] hover:bg-panel"
                      onClick={() => {
                        setPeerMenu(false);
                        void blockActive();
                      }}
                    >
                      <BanIcon className="size-4" />
                      Заблокировать
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-1 border-b border-line px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => void exitVoice()}
                  className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${
                    chatMode === "text" ? "bg-panel-2 text-text" : "text-faint hover:text-text"
                  }`}
                >
                  Текст
                </button>
                <button
                  type="button"
                  onClick={() => (chatMode === "voice" ? void exitVoice() : void enterVoice())}
                  className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${
                    chatMode === "voice" ? "bg-panel-2 text-text" : "text-faint hover:text-text"
                  }`}
                >
                  Голос
                </button>
                {peerVoice && chatMode === "text" ? (
                  <span className="ml-auto flex items-center gap-2 text-xs text-accent">
                    <span className="size-1.5 rounded-full bg-accent" />
                    собеседник в голосе
                  </span>
                ) : null}
              </div>

              {!safetyHidden ? (
                <div className="flex items-start gap-2.5 border-b border-line bg-[#191307] px-4 py-2.5">
                  <ShieldIcon className="mt-0.5 size-4 shrink-0 text-[#ebc37c]" />
                  <p className="flex-1 text-xs leading-5 text-[#d9c7a2]">
                    Не переводи деньги, не диктуй коды из SMS и не отправляй адрес, паспорт или карту. Здесь могут быть мошенники.
                  </p>
                  <button
                    type="button"
                    className="shrink-0 text-xs text-faint hover:text-text"
                    onClick={() => {
                      setSafetyHidden(true);
                      window.localStorage.setItem("pulse:safety", "1");
                    }}
                  >
                    Понятно
                  </button>
                </div>
              ) : null}

              <div
                ref={scroller}
                className={`min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-5 ${chatMode === "voice" ? "hidden" : ""}`}
              >
                {messages.length === 0 ? (
                  <p className="text-center text-xs leading-5 text-faint">
                    Живой чат. Напиши первым — ответа от заготовки не будет.
                  </p>
                ) : null}
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-relaxed sm:max-w-[70%] ${
                      message.sender_id === userId
                        ? "ml-auto rounded-br-md border border-line-2 bg-bubble"
                        : "rounded-bl-md border border-line bg-panel-2"
                    }`}
                  >
                    {message.kind === "image" && message.media_path ? (
                      mediaUrls[message.media_path ?? ""] ? (
                        <button
                          type="button"
                          onClick={() => setViewer(mediaUrls[message.media_path ?? ""])}
                          className="block cursor-zoom-in overflow-hidden rounded-lg"
                          aria-label="Открыть фото"
                        >
                          <img
                            src={mediaUrls[message.media_path ?? ""]}
                            alt=""
                            className="max-h-64 w-auto max-w-full rounded-lg object-contain"
                          />
                        </button>
                      ) : (
                        <span className="text-xs text-faint">Фото загружается</span>
                      )
                    ) : null}
                    {message.kind === "audio" && message.media_path ? (
                      mediaUrls[message.media_path ?? ""] ? (
                        <audio controls src={mediaUrls[message.media_path ?? ""]} className="w-full" />
                      ) : (
                        <span className="text-xs text-faint">Голос загружается</span>
                      )
                    ) : null}
                    {message.body ? <span className={message.kind && message.kind !== "text" ? "mt-2 block" : ""}>{message.body}</span> : null}
                    {message.sender_id === userId && nowTs - new Date(message.created_at).getTime() < 30000 ? (
                      <button
                        type="button"
                        onClick={() => void unsend(message.id)}
                        className="mt-1 block text-[11px] text-faint transition-colors hover:text-text"
                      >
                        Удалить
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              {reportOpen && chatMode === "text" ? (
                <div className="border-t border-line bg-panel px-4 py-4">
                  {reported ? (
                    <p className="text-sm text-muted">Жалоба записана на сервере.</p>
                  ) : (
                    <>
                      <p className="text-sm">Почему жалоба?</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {REPORTS.map((reason) => (
                          <button key={reason} type="button" className={ghost} onClick={() => void report(reason)}>
                            {reason}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  <div className="mt-3 flex gap-2">
                    <button type="button" className={ghost} onClick={() => void blockActive()}>
                      Заблокировать
                    </button>
                    <button type="button" className={ghost} onClick={() => setReportOpen(false)}>
                      Закрыть
                    </button>
                  </div>
                </div>
              ) : null}
              <form
                className={`border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${chatMode === "voice" ? "hidden" : ""}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (staged) void sendStaged();
                  else void send();
                }}
              >
                {staged ? (
                  <div className="mb-3 rounded-xl border border-line bg-panel p-3">
                    <p className="mb-2 text-xs text-faint">
                      {staged.kind === "image" ? "Фото готово к отправке" : "Голос готов к отправке"} — проверь и отправь
                    </p>
                    {staged.kind === "image" ? (
                      <img src={staged.url} alt="Выбранное фото" className="max-h-56 rounded-lg object-contain" />
                    ) : (
                      <audio controls src={staged.url} className="w-full" />
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className={primary} onClick={() => void sendStaged()} disabled={sending}>
                        {sending ? "Отправляем" : "Отправить"}
                      </button>
                      <button type="button" className={ghost} onClick={clearStaged} disabled={sending}>
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : null}
                <div className="mb-2 flex items-center gap-2">
                  <button
                    type="button"
                    className={`${ghost} gap-2`}
                    onClick={() => fileInput.current?.click()}
                    disabled={sending || recording}
                    aria-label="Отправить фото"
                    title="Фото"
                  >
                    <ImageIcon className="size-4" />
                    <span className="hidden sm:inline">Фото</span>
                  </button>
                  <button
                    type="button"
                    className={`${ghost} gap-2`}
                    onClick={() => void toggleRecord()}
                    disabled={sending}
                    aria-label={recording ? "Остановить запись" : "Записать голос"}
                    title="Голос"
                  >
                    <MicIcon className="size-4" />
                    <span className="hidden sm:inline">{recording ? `Стоп · ${recordSeconds}с` : "Голос"}</span>
                    {recording ? <span className="sm:hidden">{recordSeconds}с</span> : null}
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => void onPhoto(event)}
                  />
                </div>
                <div className="flex items-end gap-2">
                  <label className="sr-only" htmlFor="draft">
                    Сообщение
                  </label>
                  <textarea
                    id="draft"
                    value={draft}
                    rows={1}
                    maxLength={1000}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void send();
                      }
                    }}
                    placeholder="Написать сообщение"
                    className="max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-line bg-ink px-3 py-2.5 text-sm text-text outline-none placeholder:text-faint focus:border-[#3d5168]"
                  />
                  <button
                    type="submit"
                    className={`${primary} gap-2`}
                    disabled={staged ? sending : !draft.trim() || sending}
                    aria-label="Отправить"
                  >
                    <SendIcon className="size-4" />
                    <span className="hidden sm:inline">Отправить</span>
                  </button>
                </div>
                <p className="mt-2 text-xs text-faint">
                  {staged
                    ? "Можно добавить подпись и нажать «Отправить»."
                    : "Enter — отправить. Фото до 2 МБ, голос до 20 секунд."}
                </p>
              </form>

              {chatMode === "voice" ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
                  <div className="relative grid size-24 place-items-center rounded-full border border-line bg-panel">
                    {voiceStatus === "active" ? (
                      <span className="pulse-ring absolute size-20 rounded-full border border-accent" />
                    ) : null}
                    <Avatar path={meta?.peer_avatar_path} name={meta?.peer_nickname} size={88} />
                  </div>

                  <h2 className="mt-6 flex items-center gap-2 text-xl font-medium">
                    {voiceStatus === "active" ? (meta?.peer_nickname ?? "Собеседник") : "Голосовой чат"}
                    {meta?.peer_admin ? <CrownIcon className="size-4 text-[#ebc37c]" /> : null}
                  </h2>

                  <p className="mt-2 max-w-xs text-sm leading-6 text-muted">
                    {voiceStatus === "idle" ? "Нажми «Войти в голос», чтобы начать." : null}
                    {voiceStatus === "waiting" ? "Ты в голосовом чате. Ждём собеседника — он увидит это в переписке." : null}
                    {voiceStatus === "connecting" ? "Соединяем голос…" : null}
                    {voiceStatus === "active"
                      ? `${Math.floor(callSeconds / 60)}:${String(callSeconds % 60).padStart(2, "0")} · звук идёт напрямую, записи нет`
                      : null}
                    {voiceStatus === "error" ? (voiceNote ?? "Не удалось включить голос") : null}
                    {voiceStatus === "error" ? (
                      <button
                        type="button"
                        className={`${ghost} mt-3`}
                        onClick={() => {
                          void exitVoice();
                          if (!recorder.current) void toggleRecord();
                        }}
                      >
                        Отправить голосовое
                      </button>
                    ) : null}
                  </p>

                  <div className="mt-6 w-full max-w-xs space-y-3 text-left">
                    {mics.length > 1 ? (
                      <label className="block text-xs text-faint">
                        Микрофон
                        <select
                          value={micId}
                          onChange={(event) => {
                            setMicId(event.target.value);
                            void callRef.current?.setDevice(event.target.value);
                          }}
                          className="mt-1 w-full rounded-lg border border-line bg-ink px-2 py-2 text-sm text-text outline-none focus:border-[#3d5168]"
                        >
                          {mics.map((item, index) => (
                            <option key={item.deviceId || index} value={item.deviceId}>
                              {item.label || `Микрофон ${index + 1}`}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}

                    <div>
                      <div className="flex items-center justify-between text-xs text-faint">
                        <span>Уровень микрофона</span>
                        <span>{micLevel > 0.02 ? "слышно" : "тихо"}</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-2">
                        <div
                          className="h-full rounded-full bg-accent transition-[width] duration-100"
                          style={{ width: `${Math.round(micLevel * 100)}%` }}
                        />
                      </div>
                    </div>

                    <label className="block text-xs text-faint">
                      Звук собеседника
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={volume}
                        onChange={(event) => setVolume(Number(event.target.value))}
                        className="mt-1 w-full accent-[var(--accent)]"
                      />
                    </label>

                    {voiceStatus === "active" ? (
                      <p className="text-xs text-faint">
                        {voicePath === "relay"
                          ? "Через релей"
                          : voicePath === "direct"
                            ? "Напрямую"
                            : "Считаем маршрут…"}
                        {voiceRtt ? ` · ${voiceRtt} мс` : ""}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
                    {voiceStatus === "idle" || voiceStatus === "error" ? (
                      <button type="button" className={primary} onClick={() => void callRef.current?.join()}>
                        Войти в голос
                      </button>
                    ) : null}

                    {voiceStatus === "active" ? (
                      <button
                        type="button"
                        className={`${ghost} gap-2`}
                        onClick={() => {
                          const next = !muted;
                          setMuted(next);
                          callRef.current?.setMuted(next);
                        }}
                      >
                        {muted ? <MicIcon className="size-4" /> : <MicIcon className="size-4 text-accent" />}
                        {muted ? "Включить микрофон" : "Выключить микрофон"}
                      </button>
                    ) : null}

                    <button type="button" className={ghost} onClick={() => void exitVoice()}>
                      Вернуться в текст
                    </button>
                  </div>

                  <p className="mt-6 max-w-xs text-xs leading-5 text-faint">
                    Если слышно плохо или сеть не пропускает звук — напиши текстом, сообщения всегда доходят.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </main>
      </div>

      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {gate ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="gate-title"
            className="w-full max-w-sm rounded-xl border border-line bg-ink-2 p-5 text-center"
          >
            <div className="mx-auto grid size-12 place-items-center rounded-full border border-line bg-panel">
              <ShieldIcon className="size-5 text-accent" />
            </div>
            <h2 id="gate-title" className="mt-4 text-lg font-medium">
              Проверяем, что ты человек
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Иногда просим это перед поиском, чтобы поиском не пользовались боты. Занимает пару секунд.
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-panel-2">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${Math.min(96, 8 + (Math.log10(gateProgress + 1) / 6) * 100)}%` }}
              />
            </div>
            <p className="mt-2 font-mono text-xs text-faint">{gateProgress.toLocaleString("ru-RU")} проверок</p>
          </div>
        </div>
      ) : null}

      {emailSheet ? (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          onClick={() => setEmailSheet(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="email-title"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-ink-2 p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="email-title" className="text-lg font-medium">
              Почта для восстановления
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Нужна, чтобы вернуть аккаунт, если потеряешь код. Рекламу не пишем.
            </p>
            <input
              value={emailDraft}
              onChange={(event) => setEmailDraft(event.target.value)}
              type="email"
              autoComplete="email"
              spellCheck={false}
              placeholder="you@mail.com"
              className="mt-4 h-11 w-full rounded-lg border border-line bg-ink px-3 text-sm outline-none focus:border-[#3d5168]"
            />
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={primary} onClick={() => void saveEmail()} disabled={savingEmail}>
                {savingEmail ? "Сохраняем" : "Сохранить и продолжить"}
              </button>
              <button type="button" className={ghost} onClick={() => setEmailSheet(false)}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {viewer ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр фото"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setViewer(null)}
        >
          <img src={viewer} alt="" className="max-h-[92vh] max-w-[92vw] rounded-lg object-contain" />
          <button
            type="button"
            onClick={() => setViewer(null)}
            className="absolute right-4 top-4 grid size-10 place-items-center rounded-full border border-line bg-ink-2 text-text"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>
      ) : null}

      {sheet && profile ? (
        <div
          className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 p-4 sm:items-center"
          onClick={() => setSheet(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="id-title"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-ink-2 p-5 pb-7"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => avatarInput.current?.click()}
                className="relative rounded-full"
                aria-label="Сменить аватар"
              >
                <Avatar path={profile.avatar_path} name={profile.nickname} size={72} />
                <span className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full border border-line bg-ink text-[11px] text-muted">
                  {uploadingAvatar ? "…" : "+"}
                </span>
              </button>
              <div className="min-w-0">
                <h2 id="id-title" className="flex items-center gap-1.5 text-lg font-medium">
                  <span className="truncate">{profile.nickname ?? "Анонимный код"}</span>
                  {profile.is_admin ? <CrownIcon className="size-4 shrink-0 text-[#ebc37c]" /> : null}
                </h2>
                <p className="mt-0.5 text-xs text-faint">
                  {profile.is_admin ? "Админ · аватар и ник видят собеседники" : "Ник и аватар видят собеседники"}
                </p>
              </div>
            </div>
            <input
              ref={avatarInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => void onAvatar(event)}
            />
            {notice ? (
              <p className="mt-3 rounded-lg border border-line bg-panel px-3 py-2 text-xs text-text">{notice}</p>
            ) : null}
            <div className="mt-3 flex gap-2">
              <input
                id="nick-edit"
                value={nicknameDraft}
                onChange={(event) => setNicknameDraft(event.target.value)}
                maxLength={24}
                autoComplete="off"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-sm outline-none focus:border-[#3d5168]"
              />
              <button type="button" className={ghost} onClick={() => void completeProfile()} disabled={nicknameDraft.trim().length < 3}>
                Сохранить ник
              </button>
            </div>
            <p className="mt-3 font-mono text-sm text-accent">{profile.code}</p>

            <div className="mt-4 border-t border-line pt-4">
              <p className="text-xs uppercase tracking-[0.14em] text-faint">Уведомления</p>
              {notifyState === "granted" ? (
                <p className="mt-1 text-xs leading-5 text-muted">
                  Включены: если вкладка свёрнута, увидишь новое сообщение.
                </p>
              ) : notifyState === "denied" ? (
                <p className="mt-1 text-xs leading-5 text-faint">
                  Запрещены в настройках браузера. Разреши их для сайта, если хочешь получать сообщения.
                </p>
              ) : notifyState === "unsupported" ? (
                <p className="mt-1 text-xs leading-5 text-faint">Этот браузер не поддерживает уведомления.</p>
              ) : (
                <button type="button" className={`${ghost} mt-2`} onClick={() => void enablePush()}>
                  Включить уведомления
                </button>
              )}
            </div>

            <div className="mt-4 border-t border-line pt-4">
              <p className="text-xs uppercase tracking-[0.14em] text-faint">Позвать человека</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                Ссылка откроет чат с тобой — даже если человек ещё не заходил.
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  readOnly
                  value={typeof window === "undefined" ? "" : `${window.location.origin}${invitePath}?c=${profile.code}`}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 font-mono text-xs text-muted outline-none"
                />
                <button
                  type="button"
                  className={ghost}
                  onClick={() => {
                    const link = `${window.location.origin}${invitePath}?c=${profile.code}`;
                    void copyText(link).then((ok) => {
                      if (ok) {
                        setInviteCopied(true);
                        window.setTimeout(() => setInviteCopied(false), 2000);
                      } else {
                        setNotice("Браузер не дал скопировать — выдели ссылку и скопируй вручную.");
                      }
                    });
                  }}
                >
                  {inviteCopied ? "Скопировано" : "Копировать"}
                </button>
              </div>
            </div>

            <div className="mt-4 border-t border-line pt-4">
              <p className="text-xs uppercase tracking-[0.14em] text-faint">Почта для восстановления</p>
              {profile.contact_email ? (
                <p className="mt-2 text-sm text-text">{profile.contact_email}</p>
              ) : (
                <p className="mt-1 text-xs text-faint">Не указана. Без неё аккаунт не восстановить.</p>
              )}
              <div className="mt-2 flex gap-2">
                <input
                  value={emailDraft}
                  onChange={(event) => setEmailDraft(event.target.value)}
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  placeholder="you@mail.com"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-sm outline-none focus:border-[#3d5168]"
                />
                <button type="button" className={ghost} onClick={() => void saveEmail()} disabled={savingEmail}>
                  {savingEmail ? "..." : "Сохранить"}
                </button>
              </div>
            </div>

            <div className="mt-5 space-y-4 border-t border-line pt-4">
              <div>
                <p className="text-xs uppercase tracking-[0.14em] text-faint">Пол</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    ["m", "Парень"],
                    ["f", "Девушка"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => void saveGender(value)}
                      className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                        profile.gender === value
                          ? "border-accent bg-accent-wash text-text"
                          : "border-line text-muted hover:text-text"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void saveGender(null)}
                    className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                      profile.gender === null
                        ? "border-accent bg-accent-wash text-text"
                        : "border-line text-muted hover:text-text"
                    }`}
                  >
                    Не указывать
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs uppercase tracking-[0.14em] text-faint">Кого искать</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    ["any", "Любого"],
                    ["m", "Парней"],
                    ["f", "Девушек"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => void savePref(value)}
                      className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                        profile.pref_gender === value
                          ? "border-accent bg-accent-wash text-text"
                          : "border-line text-muted hover:text-text"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <p className="text-xs uppercase tracking-[0.14em] text-faint">Оформление</p>
                  <span className="rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-faint">
                    {profile.plan === "plus" ? "plus" : "бесплатно"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(Object.keys(ACCENTS) as AccentKey[]).map((key) => {
                    const accent = ACCENTS[key];
                    const active = profile.accent === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => void saveAccent(key)}
                        aria-label={accent.label}
                        title={accent.label}
                        className={`size-8 rounded-full border-2 transition-transform ${
                          active ? "scale-110 border-text" : "border-transparent hover:scale-105"
                        }`}
                        style={{ backgroundColor: accent.base }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-line bg-panel">
                <div className="bg-accent-wash px-4 py-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-text">
                      pulsedate <span className="text-accent">Plus</span>
                    </p>
                    <span className="rounded-full border border-accent/40 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-accent">
                      {profile.plan === "plus" ? "активен" : "$1.99 / мес"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted">
                    {profile.plan === "plus"
                      ? profile.plan_until
                        ? `Действует до ${new Date(profile.plan_until).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`
                        : profile.is_admin
                          ? "Бессрочный доступ. Поиск и переписка бесплатны навсегда."
                          : "Бета: Plus бесплатно для всех. Потом часть функций станет платной."
                      : "Косметика и удобство. Поиск и переписка бесплатны навсегда."}
                  </p>
                </div>

                <div className="px-4 py-3.5">
                  <ul className="space-y-2 text-sm">
                    {[
                      ["Фоны чата", "7 тем, видно собеседнику"],
                      ["История без лимита", "все разговоры, а не 20"],
                      ["Приоритет в очереди", "пара находится быстрее"],
                      ["Бейдж Plus", "в профиле и в чате"],
                      ["Без рекламы", "когда она появится"],
                    ].map(([title, note]) => (
                      <li key={title} className="flex items-start gap-2.5">
                        <CheckIcon className="mt-0.5 size-4 shrink-0 text-accent" />
                        <span className="text-text">
                          {title}
                          <span className="block text-xs text-faint">{note}</span>
                        </span>
                      </li>
                    ))}
                  </ul>

                  {profile.plan !== "plus" ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" className={primary} onClick={() => void goCheckout("month")}>
                        $1.99 в месяц
                      </button>
                      <button type="button" className={ghost} onClick={() => void goCheckout("year")}>
                        $12.99 в год
                      </button>
                    </div>
                  ) : null}

                  <p className="mt-4 text-xs uppercase tracking-[0.14em] text-faint">Фон чата</p>
                  {needPlus && profile.plan !== "plus" ? (
                    <div className="mt-2 rounded-lg border border-accent/40 bg-accent-wash px-3 py-2.5">
                      <p className="text-xs text-text">Фоны чата входят в Plus. Подключить?</p>
                      <button
                        type="button"
                        className={`${primary} mt-2 h-9 px-3 text-xs`}
                        onClick={() => void goCheckout("month")}
                      >
                        Оформить Plus
                      </button>
                    </div>
                  ) : null}
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(Object.keys(CHAT_BACKGROUNDS) as ChatBackgroundKey[]).map((key) => {
                      const bg = CHAT_BACKGROUNDS[key];
                      const active = profile.chat_bg === key;
                      const locked = bg.plus && profile.plan !== "plus";
                      const pattern =
                        bg.pattern === "stars" ? "pattern-stars" : bg.pattern === "grid" ? "pattern-grid" : bg.pattern === "noise" ? "pattern-noise" : "";
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => void saveChatBg(key)}
                          className={`overflow-hidden rounded-lg border text-left transition-colors ${
                            active ? "border-accent" : "border-line hover:border-line-2"
                          }`}
                        >
                          <span className={`relative block h-14 ${pattern}`} style={{ background: bg.preview }}>
                            {locked ? (
                              <span className="absolute inset-0 grid place-items-center bg-black/55 text-[10px] uppercase tracking-[0.14em] text-muted">
                                plus
                              </span>
                            ) : null}
                          </span>
                          <span className="block px-2 py-1.5 text-[11px] text-muted">{bg.label}</span>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => {
                        if (profile.plan !== "plus") {
                          setNeedPlus(true);
                          return;
                        }
                        customBgInput.current?.click();
                      }}
                      className={`overflow-hidden rounded-lg border text-left transition-colors ${
                        profile.chat_bg === "custom" ? "border-accent" : "border-line hover:border-line-2"
                      }`}
                    >
                      <span
                        className="relative block h-14"
                        style={
                          customBg && customBg.path === (profile.chat_bg_path ?? null)
                            ? { backgroundImage: `url("${customBg.url}")`, backgroundSize: "cover", backgroundPosition: "center" }
                            : { background: "#0c1117" }
                        }
                      >
                        {profile.plan !== "plus" ? (
                          <span className="absolute inset-0 grid place-items-center bg-black/55 text-[10px] uppercase tracking-[0.14em] text-muted">
                            plus
                          </span>
                        ) : (
                          <span className="absolute inset-0 grid place-items-center text-[10px] uppercase tracking-[0.14em] text-faint">
                            {uploadingBg ? "..." : profile.chat_bg_path ? "" : "фото"}
                          </span>
                        )}
                      </span>
                      <span className="block px-2 py-1.5 text-[11px] text-muted">Своё фото</span>
                    </button>
                    <input
                      ref={customBgInput}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => void onCustomBg(event)}
                    />
                  </div>
                </div>
              </div>
            </div>

            <p className="mt-4 text-xs text-faint">
              Код восстановления — единственный ключ к аккаунту. Кто его увидит, тот заберёт переписку и контакты. Сервер хранит только хэш, сам код не сохранён нигде.
            </p>
            {profile.recovery_code ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="font-mono text-sm text-text">
                  {showCode ? profile.recovery_code : "•".repeat(20)}
                </p>
                <button type="button" className={ghost} onClick={() => setShowCode((value) => !value)}>
                  {showCode ? "Скрыть" : "Показать"}
                </button>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted">
                Код не хранится на сервере. Если ты его не записал — нажми «Сменить код» и сохрани новый.
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {profile.recovery_code ? (
                <button type="button" className={primary} onClick={() => void copy(profile.recovery_code!, "recovery")}>
                  {copied === "recovery" ? "Скопировано" : "Скопировать код"}
                </button>
              ) : (
                <button type="button" className={primary} onClick={() => void rotateCode()} disabled={rotating}>
                  {rotating ? "Меняем" : "Сменить код"}
                </button>
              )}
              <button type="button" className={ghost} onClick={() => setSheet(false)}>
                Закрыть
              </button>
              <button type="button" className={ghost} onClick={() => void signOut()}>
                Выйти из браузера
              </button>
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <p className="text-xs uppercase tracking-[0.14em] text-faint">Мои данные</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={ghost} onClick={() => void exportData()}>
                  Скачать всё
                </button>
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="inline-flex h-11 items-center justify-center rounded-lg border border-[#5b2a2a] px-4 text-sm text-[#e39a9a] hover:bg-[#241416]"
                      onClick={() => void deleteAccount()}
                    >
                      Да, удалить навсегда
                    </button>
                    <button type="button" className={ghost} onClick={() => setConfirmDelete(false)}>
                      Отмена
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="inline-flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm text-muted hover:bg-panel"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Удалить аккаунт
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs leading-5 text-faint">
                Удаление стирает переписку, контакты и профиль. Восстановить нельзя.
              </p>
            </div>
            <RestoreForm code={restoreCode} setCode={setRestoreCode} busy={restoring} onSubmit={restore} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RestoreForm({
  code,
  setCode,
  busy,
  onSubmit,
}: {
  code: string;
  setCode: (value: string) => void;
  busy: boolean;
  onSubmit: (event: React.FormEvent) => void;
}) {
  return (
    <form onSubmit={onSubmit} className="mt-6 border-t border-line pt-4">
      <label htmlFor="restore" className="text-sm text-muted">
        Уже есть код восстановления
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="restore"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 font-mono text-sm outline-none focus:border-[#3d5168]"
        />
        <button type="submit" className={ghost} disabled={busy || code.trim().length < 16}>
          Войти
        </button>
      </div>
    </form>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 6);
}

function ThreadList({
  threads,
  activeId,
  onOpen,
  limitNote,
  onUpgrade,
}: {
  threads: Contact[];
  activeId: string | null;
  onOpen: (id: string) => void;
  limitNote?: string | null;
  onUpgrade?: () => void;
}) {
  const saved = threads.filter((thread) => thread.saved);
  const recent = threads.filter((thread) => !thread.saved);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <ThreadGroup title="Контакты" threads={saved} activeId={activeId} onOpen={onOpen} empty="Пока никого не сохранил." />
      <ThreadGroup title="Недавние" threads={recent} activeId={activeId} onOpen={onOpen} empty="Здесь появятся разговоры, которые ты не закрепил." />
      {limitNote ? (
        <div className="border-t border-line px-4 py-3 text-xs text-faint">
          <p>{limitNote}</p>
          {onUpgrade ? (
            <button type="button" className="mt-2 text-accent hover:text-accent-hover" onClick={onUpgrade}>
              Открыть Plus
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ThreadGroup({
  title,
  threads,
  activeId,
  onOpen,
  empty,
}: {
  title: string;
  threads: Contact[];
  activeId: string | null;
  onOpen: (id: string) => void;
  empty: string;
}) {
  return (
    <section>
      <div className="px-4 pb-2 pt-4 text-xs text-faint">{title}</div>
      {threads.length === 0 ? <p className="px-4 pb-2 text-sm leading-6 text-faint">{empty}</p> : null}
      <ul>
        {threads.map((thread) => {
          const unread = Number(thread.unread) > 0;
          return (
            <li key={thread.conversation_id}>
              <button
                type="button"
                onClick={() => onOpen(thread.conversation_id)}
                className={`flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left hover:bg-panel ${
                  thread.conversation_id === activeId ? "bg-panel" : ""
                }`}
              >
                <Avatar path={thread.peer_avatar_path} name={thread.peer_nickname} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-sm">
                    <span className="truncate">{thread.peer_nickname || `незнакомец · ${thread.peer_code}`}</span>
                    {thread.peer_admin ? <CrownIcon className="size-3.5 shrink-0 text-[#ebc37c]" /> : null}
                  </span>
                  <span className="mt-1 block truncate text-xs text-faint">
                    {topicTitle(thread.topic_id) ?? "Свободный"} · {thread.last_body ?? "Нет сообщений"}
                  </span>
                </span>
                {unread ? <span className="mt-1 size-1.5 shrink-0 rounded-full bg-accent" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

