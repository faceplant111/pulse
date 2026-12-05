import { getSupabase } from "@/lib/supabase/client";

export type VoiceStatus = "idle" | "waiting" | "connecting" | "active" | "error";

type Signal = {
  id: number;
  sender_id: string;
  kind: "offer" | "answer" | "ice" | "ring" | "accept" | "decline" | "bye";
  payload: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
};

type Handlers = {
  onStatus: (status: VoiceStatus, note?: string) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onPeerPresence: (inVoice: boolean) => void;
  onStats?: (info: { path: "direct" | "relay" | "unknown"; rtt: number | null }) => void;
};

function buildIce(): RTCConfiguration {
  const servers: RTCIceServer[] = [
    {
      urls: [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
        "stun:stun.cloudflare.com:3478",
        "stun:stun.nextcloud.com:443",
      ],
    },
  ];

  const turnUrls = (process.env.NEXT_PUBLIC_TURN_URLS ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);

  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls,
      username: process.env.NEXT_PUBLIC_TURN_USERNAME ?? "",
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL ?? "",
    });
  }

  return { iceServers: servers, iceCandidatePoolSize: 4 };
}

let iceCache: RTCConfiguration | null = null;
let iceCacheAt = 0;

async function loadIce(): Promise<RTCConfiguration> {
  if (iceCache && Date.now() - iceCacheAt < 10 * 60 * 1000) return iceCache;
  try {
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (base) {
      const response = await fetch(`${base}/functions/v1/turn`, { method: "POST" });
      if (response.ok) {
        const data = (await response.json()) as { iceServers?: RTCIceServer[] };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceCache = { iceServers: data.iceServers, bundlePolicy: "max-bundle", iceCandidatePoolSize: 0 };
          iceCacheAt = Date.now();
          return iceCache;
        }
      }
    }
  } catch {
    /* ниже вернём встроенные STUN */
  }
  return buildIce();
}

export class VoiceRoom {
  private conversationId: string;
  private userId: string;
  private handlers: Handlers;
  private pc: RTCPeerConnection | null = null;
  private local: MediaStream | null = null;
  private channel: ReturnType<ReturnType<typeof getSupabase>["channel"]> | null = null;
  private remoteSet = false;
  private queuedIce: RTCIceCandidateInit[] = [];
  private status: VoiceStatus = "idle";
  private joined = false;
  private closed = false;
  private pending: { sdp: RTCSessionDescriptionInit; senderId: string } | null = null;
  private retry: number | null = null;
  private ringTimer: number | null = null;
  private watchdog: number | null = null;
  private poll: number | null = null;
  private statsTimer: number | null = null;
  private restartAttempts = 0;
  private disconnectTimer: number | null = null;

  constructor(conversationId: string, userId: string, handlers: Handlers) {
    this.conversationId = conversationId;
    this.userId = userId;
    this.handlers = handlers;
    if (typeof window !== "undefined") {
      (window as unknown as { __pulseVoice?: VoiceRoom }).__pulseVoice = this;
    }
    this.subscribe();
  }

  debugState() {
    return {
      status: this.status,
      joined: this.joined,
      connection: this.pc?.connectionState ?? null,
      ice: this.pc?.iceConnectionState ?? null,
      remoteSet: this.remoteSet,
      queuedIce: this.queuedIce.length,
    };
  }

  private set(status: VoiceStatus, note?: string) {
    if (this.status === "active" && status === "connecting") return;
    this.status = status;
    this.handlers.onStatus(status, note);
  }

  private subscribe() {
    const supabase = getSupabase();
    this.channel = supabase
      .channel(`voice:${this.conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "call_signals",
          filter: `conversation_id=eq.${this.conversationId}`,
        },
        (payload) => void this.handle(payload.new as Signal),
      )
      .subscribe();
  }

  private async send(kind: Signal["kind"], payload: Signal["payload"] = {}) {
    await getSupabase().from("call_signals").insert({
      conversation_id: this.conversationId,
      sender_id: this.userId,
      kind,
      payload,
    });
  }

  private async handle(signal: Signal) {
    if (this.closed || signal.sender_id === this.userId) return;

    if (signal.kind === "ring") {
      if (!this.joined) this.handlers.onPeerPresence(true);
      return;
    }

    if (signal.kind === "bye" || signal.kind === "decline") {
      this.handlers.onPeerPresence(false);
      if (this.joined) {
        this.shutdownPeer();
        this.set("waiting");
        this.startRings();
      }
      return;
    }

    if (signal.kind === "offer" && signal.payload.sdp) {
      const offer = { sdp: signal.payload.sdp, senderId: signal.sender_id };
      if (!this.joined) {
        this.pending = offer;
        this.handlers.onPeerPresence(true);
        return;
      }
      if (this.status === "active") {
        if (this.pc) await this.reanswer(offer.sdp);
        return;
      }

      if (this.status === "waiting" && this.pc?.localDescription) {
        if (this.userId > signal.sender_id) {
          this.shutdownPeer();
          this.clearRetry();
          await this.answer(offer.sdp);
        } else {
          this.pending = offer;
        }
        return;
      }

      this.pending = offer;
      this.clearRetry();
      await this.answer(offer.sdp);
      return;
    }

    if (signal.kind === "answer" && signal.payload.sdp && this.pc) {
      try {
        await this.pc.setRemoteDescription(signal.payload.sdp);
        this.remoteSet = true;
        await this.flushIce();
        if (this.pc.connectionState !== "connected") this.set("connecting");
      } catch {
        this.set("error", "Не удалось соединиться");
      }
      return;
    }

    if (signal.kind === "ice" && signal.payload.candidate) {
      if (this.pc && this.remoteSet) {
        try {
          await this.pc.addIceCandidate(signal.payload.candidate);
        } catch {
          /* устаревший кандидат */
        }
      } else {
        this.queuedIce.push(signal.payload.candidate);
      }
    }
  }

  private async flushIce() {
    if (!this.pc) return;
    for (const candidate of this.queuedIce.splice(0)) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch {
        /* пропускаем */
      }
    }
  }

  private async mic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    this.local = stream;
    return stream;
  }

  private buildPeer(stream: MediaStream, config: RTCConfiguration) {
    const pc = new RTCPeerConnection(config);
    stream.getTracks().forEach((track) => {
      const sender = pc.addTrack(track, stream);
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
        params.encodings[0].maxBitrate = 32000;
        void sender.setParameters(params);
      } catch {
        /* не все браузеры поддерживают */
      }
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) void this.send("ice", { candidate: event.candidate.toJSON() });
    };

    pc.ontrack = (event) => {
      const [remote] = event.streams;
      if (remote) this.handlers.onRemoteStream(remote);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        this.clearWatchdog();
        this.clearRetry();
        this.stopRings();
        this.restartAttempts = 0;
        this.set("active");
        this.startStats();
      }
      if (pc.connectionState === "disconnected") {
        if (this.disconnectTimer) window.clearTimeout(this.disconnectTimer);
        this.disconnectTimer = window.setTimeout(() => {
          if (this.pc?.connectionState === "disconnected") void this.tryRestart();
        }, 5000);
      }
      if (pc.connectionState === "failed") {
        void this.tryRestart();
      }
    };

    this.pc = pc;
    this.poll = window.setInterval(() => {
      if (!this.pc) return;
      if (this.pc.connectionState === "connected" && this.status !== "active") {
        this.clearWatchdog();
        this.clearRetry();
        this.stopRings();
        this.set("active");
      }
    }, 700);

    return pc;
  }

  private startRings() {
    this.stopRings();
    void this.send("ring");
    this.ringTimer = window.setInterval(() => void this.send("ring"), 8000);
  }

  private stopRings() {
    if (this.ringTimer) {
      window.clearInterval(this.ringTimer);
      this.ringTimer = null;
    }
  }

  private armWatchdog() {
    this.clearWatchdog();
    this.watchdog = window.setTimeout(() => {
      if (this.status === "connecting") {
        this.shutdownPeer();
        if (this.joined) {
          this.set("error", "Сеть не пропустила голос: нужен релей.");
          this.startRings();
        }
      }
    }, 25000);
  }

  private clearWatchdog() {
    if (this.watchdog) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  private armRetry() {
    this.clearRetry();
    this.retry = window.setTimeout(() => {
      if (this.joined && this.status === "waiting") {
        this.shutdownPeer();
        void this.offer();
      }
    }, 11000);
  }

  private clearRetry() {
    if (this.retry) {
      window.clearTimeout(this.retry);
      this.retry = null;
    }
  }

  private async offer() {
    try {
      const stream = await this.mic();
      const config = await loadIce();
      const pc = this.buildPeer(stream, config);
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      await this.send("offer", { sdp: offer });
      this.armRetry();
    } catch {
      this.set("error", "Нет доступа к микрофону");
    }
  }

  /** Войти в голосовой чат: включаем микрофон и зовём собеседника. */
  async join() {
    if (this.joined) return;
    this.joined = true;
    this.set("waiting");
    this.startRings();
    void getSupabase().rpc("prune_call_signals", { p_conversation: this.conversationId });

    if (this.pending && this.userId > this.pending.senderId) {
      const offer = this.pending;
      this.pending = null;
      await this.answer(offer.sdp);
      return;
    }

    await this.offer();
  }

  private async answer(sdp: RTCSessionDescriptionInit) {
    this.armWatchdog();
    this.clearRetry();
    this.set("connecting");
    try {
      const stream = await this.mic();
      const config = await loadIce();
      const pc = this.buildPeer(stream, config);
      await pc.setRemoteDescription(sdp);
      this.remoteSet = true;
      await this.flushIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.send("answer", { sdp: answer });
    } catch {
      this.set("error", "Нет доступа к микрофону");
    }
  }

  private async reanswer(sdp: RTCSessionDescriptionInit) {
    if (!this.pc) return;
    try {
      await this.pc.setRemoteDescription(sdp);
      this.remoteSet = true;
      await this.flushIce();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.send("answer", { sdp: answer });
    } catch {
      /* renegotiation не удалась — остаёмся как были */
    }
  }

  private async tryRestart() {
    if (!this.pc || !this.joined) return;
    if (this.restartAttempts >= 2) {
      this.clearWatchdog();
      this.shutdownPeer();
      if (this.joined) {
        this.set("error", "Сеть не пропустила голос: нужен релей (TURN).");
        this.startRings();
      }
      return;
    }
    this.restartAttempts += 1;
    this.set("connecting", "Перезапускаем соединение");
    try {
      this.pc.restartIce?.();
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      await this.send("offer", { sdp: offer });
      this.armWatchdog();
    } catch {
      /* ниже сработает watchdog */
    }
  }

  private startStats() {
    this.stopStats();
    this.statsTimer = window.setInterval(() => void this.readStats(), 2500);
    void this.readStats();
  }

  private stopStats() {
    if (this.statsTimer) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async readStats() {
    const pc = this.pc;
    if (!pc || !this.handlers.onStats) return;
    type Basic = {
      id: string;
      type: string;
      candidateType?: string;
      nominated?: boolean;
      localCandidateId?: string;
      remoteCandidateId?: string;
      currentRoundTripTime?: number;
    };
    try {
      const report = await pc.getStats();
      const candidates = new Map<string, Basic>();
      let pair: Basic | null = null;
      report.forEach((entry) => {
        const item = entry as unknown as Basic;
        if (item.type === "local-candidate" || item.type === "remote-candidate") {
          candidates.set(item.id, item);
        }
        if (item.type === "candidate-pair" && item.nominated) {
          pair = item;
        }
      });
      if (!pair) return;
      const pairInfo = pair as Basic;
      const local = pairInfo.localCandidateId ? candidates.get(pairInfo.localCandidateId) : undefined;
      const remote = pairInfo.remoteCandidateId ? candidates.get(pairInfo.remoteCandidateId) : undefined;
      const relay = local?.candidateType === "relay" || remote?.candidateType === "relay";
      const rtt =
        typeof pairInfo.currentRoundTripTime === "number" ? Math.round(pairInfo.currentRoundTripTime * 1000) : null;
      this.handlers.onStats({ path: relay ? "relay" : "direct", rtt });
    } catch {
      /* статистика не критична */
    }
  }

  getLocalStream() {
    return this.local;
  }

  async setDevice(deviceId: string) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: deviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      const track = stream.getAudioTracks()[0];
      const sender = this.pc?.getSenders().find((item) => item.track?.kind === "audio");
      if (sender && track) await sender.replaceTrack(track);
      this.local?.getTracks().forEach((item) => item.stop());
      this.local = stream;
      if (this.mutedNow) stream.getAudioTracks().forEach((item) => (item.enabled = false));
    } catch {
      this.handlers.onStatus(this.status, "Не удалось переключить микрофон");
    }
  }

  private mutedNow = false;

  setMuted(muted: boolean) {
    this.mutedNow = muted;
    this.local?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }

  private shutdownPeer() {
    this.stopStats();
    if (this.disconnectTimer) {
      window.clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (this.poll) {
      window.clearInterval(this.poll);
      this.poll = null;
    }
    this.local?.getTracks().forEach((track) => track.stop());
    this.local = null;
    this.pc?.close();
    this.pc = null;
    this.remoteSet = false;
    this.queuedIce = [];
    this.handlers.onRemoteStream(null);
  }

  /** Выйти из голосового чата обратно в текст. */
  async leave() {
    if (!this.joined) return;
    this.joined = false;
    this.stopRings();
    this.clearWatchdog();
    this.clearRetry();
    await this.send("bye");
    this.shutdownPeer();
    this.set("idle");
  }

  destroy() {
    this.closed = true;
    this.stopRings();
    this.clearWatchdog();
    this.clearRetry();
    this.shutdownPeer();
    if (this.channel) void getSupabase().removeChannel(this.channel);
    this.channel = null;
  }
}
