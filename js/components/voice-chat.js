/**
 * WebRTC Mesh Voice Chat (No Camera) for ÔnThiHub Study Rooms
 * - Signaled via Supabase Realtime Broadcast (`study-voice:<roomId>`)
 * - Zero server/TURN cost using Google STUN servers (best for 2-8 peers)
 * - Discord-like controls: Mic Mute/Unmute, Deafen, Live Mic Device Switch, Speaking Ring
 * - Deterministic initiator rule (myId > peerId) prevents SDP glare
 */
import * as db from '../db.js';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

let activeIceConfig = { iceServers: DEFAULT_ICE_SERVERS };
let relayEnabled = false;
let relayProvider = 'stun-only';
let iceFetchedAt = 0;
let iceCacheTtlMs = 20 * 60 * 1000;

async function refreshIceServers(targetRoomId = 'study-room') {
  if (Date.now() - iceFetchedAt < iceCacheTtlMs && activeIceConfig.iceServers?.length) {
    return activeIceConfig;
  }
  try {
    const res = await db.getVoiceIceServers(targetRoomId);
    if (res && Array.isArray(res.iceServers) && res.iceServers.length > 0) {
      activeIceConfig = {
        iceServers: res.iceServers,
        iceCandidatePoolSize: 4,
      };
      relayEnabled = Boolean(res.relayEnabled);
      relayProvider = String(res.provider || (relayEnabled ? 'turn' : 'stun-only'));
      const ttlSec = Number(res.ttlSeconds || 1800);
      iceCacheTtlMs = Math.max(20_000, Math.min(30 * 60 * 1000, ttlSec * 700));
      iceFetchedAt = Date.now();
      return activeIceConfig;
    }
  } catch {
    // keep default STUN fallback
  }
  iceCacheTtlMs = 60 * 1000;
  iceFetchedAt = Date.now();
  return activeIceConfig;
}

export const MAX_VOICE_PEERS = 8;
const MIC_PREF_KEY = 'onthihub_voice_mic_device';
const SPEAK_THRESHOLD = 18; // RMS level (0..255) for speaking ring

let active = false;
let connecting = false;
let roomId = null;
let myUserId = null;
let myMeta = null;
let channel = null;
let localStream = null;
let muted = false;
let deafened = false;
let preDeafenMuted = false;
let selectedDeviceId = '';
let outputVolume = 1;
let devices = [];

/** Map<peerId, RTCPeerConnection> */
const peers = new Map();
/** Map<peerId, RTCIceCandidateInit[]> */
const pendingCandidates = new Map();
/** Map<peerId, HTMLAudioElement> */
const audioEls = new Map();
/** Map<peerId, { user_id, display_name, avatar_color, muted, deafened }> */
let voiceUsers = new Map();
/** Map<peerId, 'connecting' | 'connected' | 'failed'> */
const connStates = new Map();
/** Map<peerId, number> */
const disconnectTimers = new Map();
/** Map<peerId, number> */
const iceRestartCounts = new Map();

let audioCtx = null;
const analysers = new Map(); // key: 'local' or peerId -> { analyser, data, source }
let meterTimer = null;
let speakingIds = new Set();
let audioContainer = null;
let onChangeCb = null;
let onLimitCb = null;

try {
  selectedDeviceId = localStorage.getItem(MIC_PREF_KEY) || '';
} catch {
  selectedDeviceId = '';
}

function ensureAudioContainer() {
  if (audioContainer && document.body.contains(audioContainer)) return audioContainer;
  audioContainer = document.createElement('div');
  audioContainer.id = 'onthihub-voice-audio-sink';
  audioContainer.style.display = 'none';
  audioContainer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(audioContainer);
  return audioContainer;
}

function notify() {
  if (typeof onChangeCb === 'function') {
    onChangeCb(getVoiceState());
  }
}

export function onVoiceStateChange(cb) {
  onChangeCb = cb;
}

export function onVoiceLimitReached(cb) {
  onLimitCb = cb;
}

export function getVoiceState() {
  return {
    active,
    connecting,
    roomId,
    muted,
    deafened,
    outputVolume,
    selectedDeviceId,
    devices: [...devices],
    peers: Array.from(voiceUsers.values()),
    speakingIds: new Set(speakingIds),
    connStates: Object.fromEntries(connStates.entries()),
    relayEnabled,
    relayProvider,
  };
}

async function ensureAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx || audioCtx.state === 'closed') {
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    try {
      await audioCtx.resume();
    } catch {
      // ignore autoplay block
    }
  }
  return audioCtx;
}

function detachAnalyser(key) {
  const entry = analysers.get(key);
  if (!entry) return;
  try {
    entry.source.disconnect();
  } catch {
    // ignore
  }
  analysers.delete(key);
}

async function attachAnalyser(key, stream) {
  detachAnalyser(key);
  if (!stream || stream.getAudioTracks().length === 0) return;
  const ctx = await ensureAudioContext();
  if (!ctx) return;
  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.5;
    source.connect(analyser);
    analysers.set(key, {
      source,
      analyser,
      data: new Uint8Array(analyser.frequencyBinCount),
    });
  } catch {
    // ignore audio graph error
  }
}

function startSpeakingMonitor() {
  if (meterTimer) return;
  meterTimer = setInterval(() => {
    const next = new Set();
    for (const [key, entry] of analysers.entries()) {
      if (key === 'local' && (muted || deafened)) continue;
      entry.analyser.getByteFrequencyData(entry.data);
      let sum = 0;
      for (let i = 0; i < entry.data.length; i += 1) sum += entry.data[i];
      const avg = sum / entry.data.length;
      if (avg > SPEAK_THRESHOLD) {
        next.add(key === 'local' ? myUserId : key);
      }
    }
    let changed = next.size !== speakingIds.size;
    if (!changed) {
      for (const id of next) {
        if (!speakingIds.has(id)) {
          changed = true;
          break;
        }
      }
    }
    if (changed) {
      speakingIds = next;
      notify();
    }
  }, 110);
}

function stopSpeakingMonitor() {
  if (meterTimer) {
    clearInterval(meterTimer);
    meterTimer = null;
  }
  for (const key of Array.from(analysers.keys())) detachAnalyser(key);
  speakingIds = new Set();
}

export async function listMicrophones() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    devices = all
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
      }));
  } catch {
    devices = [];
  }
  return devices;
}

async function acquireMic(deviceId = '') {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Trình duyệt không hỗ trợ micro (cần HTTPS hoặc Chrome/Edge/Safari mới).');
  }
  const constraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
    video: false,
  };
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    // Fallback if saved deviceId was unplugged
    if (deviceId && err?.name === 'OverconstrainedError') {
      selectedDeviceId = '';
      return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    }
    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      throw new Error('Bạn đã chặn quyền micro. Hãy cấp quyền micro trên thanh địa chỉ trình duyệt rồi thử lại.');
    }
    if (err?.name === 'NotFoundError') {
      throw new Error('Không tìm thấy microphone nào được kết nối.');
    }
    throw new Error(err?.message || 'Không thể mở microphone.');
  }
}

function getPresencePayload() {
  return {
    user_id: myUserId,
    display_name: myMeta?.display_name || 'Học sinh',
    avatar_color: myMeta?.avatar_color || '#4F46E5',
    muted,
    deafened,
    joined_at: myMeta?.joined_at || new Date().toISOString(),
  };
}

function syncPresenceMeta() {
  if (channel && active) {
    channel.trackState(getPresencePayload());
  }
}

function serializeSdp(desc) {
  if (!desc) return null;
  return { type: desc.type, sdp: desc.sdp };
}

function clearDisconnectTimer(peerId) {
  const t = disconnectTimers.get(peerId);
  if (t) {
    clearTimeout(t);
    disconnectTimers.delete(peerId);
  }
}

function removePeer(peerId) {
  clearDisconnectTimer(peerId);
  iceRestartCounts.delete(peerId);
  const pc = peers.get(peerId);
  if (pc) {
    try {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
    } catch {
      // ignore
    }
    peers.delete(peerId);
  }
  pendingCandidates.delete(peerId);
  connStates.delete(peerId);
  detachAnalyser(peerId);
  const el = audioEls.get(peerId);
  if (el) {
    el.srcObject = null;
    el.remove();
    audioEls.delete(peerId);
  }
}

function handlePeerStateChange(peerId, pc) {
  const st = pc.connectionState || pc.iceConnectionState;
  const iceSt = pc.iceConnectionState;

  if (st === 'connected' || iceSt === 'connected' || iceSt === 'completed') {
    clearDisconnectTimer(peerId);
    iceRestartCounts.delete(peerId);
    if (connStates.get(peerId) !== 'connected') {
      connStates.set(peerId, 'connected');
      notify();
    }
    return;
  }

  if (st === 'failed' || iceSt === 'failed') {
    clearDisconnectTimer(peerId);
    const tries = iceRestartCounts.get(peerId) || 0;
    if (String(myUserId) > peerId && tries < 1) {
      iceRestartCounts.set(peerId, tries + 1);
      connStates.set(peerId, 'connecting');
      notify();
      makeOffer(peerId, { iceRestart: true });
      return;
    }
    if (connStates.get(peerId) !== 'failed') {
      connStates.set(peerId, 'failed');
      console.warn('[VoiceChat] P2P ICE failed with peer', peerId, '— likely symmetric NAT / CGNAT (TURN server needed).');
      notify();
    }
    return;
  }

  if (st === 'disconnected' || iceSt === 'disconnected') {
    if (!disconnectTimers.has(peerId)) {
      const tid = setTimeout(() => {
        disconnectTimers.delete(peerId);
        if (!peers.has(peerId)) return;
        const cur = peers.get(peerId);
        if (cur.connectionState !== 'connected' && cur.iceConnectionState !== 'connected' && cur.iceConnectionState !== 'completed') {
          connStates.set(peerId, 'failed');
          notify();
        }
      }, 4500);
      disconnectTimers.set(peerId, tid);
    }
    return;
  }

  if (connStates.get(peerId) !== 'connecting') {
    connStates.set(peerId, 'connecting');
    notify();
  }
}

function getOrCreatePeer(peerId) {
  if (peers.has(peerId)) return peers.get(peerId);

  const pc = new RTCPeerConnection(activeIceConfig);
  peers.set(peerId, pc);
  connStates.set(peerId, 'connecting');

  if (localStream) {
    for (const track of localStream.getAudioTracks()) {
      pc.addTrack(track, localStream);
    }
  }

  pc.onicecandidate = (ev) => {
    if (ev.candidate && channel) {
      const cand = ev.candidate.toJSON
        ? ev.candidate.toJSON()
        : {
            candidate: ev.candidate.candidate,
            sdpMid: ev.candidate.sdpMid,
            sdpMLineIndex: ev.candidate.sdpMLineIndex,
          };
      channel.sendSignal({
        type: 'ice-candidate',
        from: myUserId,
        to: peerId,
        candidate: cand,
      });
    }
  };

  pc.ontrack = (ev) => {
    const stream = ev.streams?.[0] || new MediaStream([ev.track]);
    let el = audioEls.get(peerId);
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.playsInline = true;
      el.dataset.peerId = peerId;
      ensureAudioContainer().appendChild(el);
      audioEls.set(peerId, el);
    }
    el.srcObject = stream;
    el.muted = deafened;
    el.volume = outputVolume;
    el.play?.().catch(() => {});
    attachAnalyser(peerId, stream);
  };

  pc.onconnectionstatechange = () => handlePeerStateChange(peerId, pc);
  pc.oniceconnectionstatechange = () => handlePeerStateChange(peerId, pc);

  return pc;
}

async function flushPendingCandidates(peerId, pc) {
  const queue = pendingCandidates.get(peerId);
  if (!queue || !queue.length) return;
  pendingCandidates.delete(peerId);
  for (const cand of queue) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch {
      // ignore stale candidate
    }
  }
}

async function makeOffer(peerId, { iceRestart = false } = {}) {
  const pc = getOrCreatePeer(peerId);
  try {
    const offer = await pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: false,
      ...(iceRestart ? { iceRestart: true } : {}),
    });
    await pc.setLocalDescription(offer);
    channel?.sendSignal({
      type: 'offer',
      from: myUserId,
      to: peerId,
      sdp: serializeSdp(pc.localDescription),
    });
  } catch {
    connStates.set(peerId, 'failed');
    notify();
  }
}

async function handleSignal(payload) {
  if (!active || !payload || payload.to !== myUserId || !payload.from || payload.from === myUserId) return;
  const fromId = String(payload.from);

  if (payload.type === 'offer' && payload.sdp) {
    const pc = getOrCreatePeer(fromId);
    const isPolite = String(myUserId) < fromId;
    try {
      if (pc.signalingState !== 'stable') {
        if (!isPolite) return; // impolite peer ignores glare offer
        await pc.setLocalDescription({ type: 'rollback' });
      }
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      await flushPendingCandidates(fromId, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      channel?.sendSignal({
        type: 'answer',
        from: myUserId,
        to: fromId,
        sdp: serializeSdp(pc.localDescription),
      });
    } catch {
      connStates.set(fromId, 'failed');
      notify();
    }
    return;
  }

  if (payload.type === 'answer' && payload.sdp) {
    const pc = peers.get(fromId);
    if (!pc) return;
    try {
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingCandidates(fromId, pc);
      }
    } catch {
      // ignore out-of-order answer
    }
    return;
  }

  if (payload.type === 'ice-candidate' && payload.candidate) {
    const pc = getOrCreatePeer(fromId);
    if (pc.remoteDescription && pc.remoteDescription.type) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore invalid candidate
      }
    } else {
      const q = pendingCandidates.get(fromId) || [];
      q.push(payload.candidate);
      pendingCandidates.set(fromId, q);
    }
  }
}

function handlePresenceSync(list) {
  if (!active) return;
  const nextMap = new Map();
  for (const p of list) {
    if (!p?.user_id) continue;
    nextMap.set(String(p.user_id), p);
  }
  voiceUsers = nextMap;

  // Disconnect peers who left voice
  for (const existingPeerId of Array.from(peers.keys())) {
    if (!nextMap.has(existingPeerId)) removePeer(existingPeerId);
  }

  // Deterministic initiator: peer with lexicographically greater ID creates SDP offer
  for (const peerId of nextMap.keys()) {
    if (peerId === myUserId) continue;
    if (!peers.has(peerId) && String(myUserId) > peerId) {
      makeOffer(peerId);
    }
  }

  notify();
}

export async function joinVoice(targetRoomId, userMeta, { startMuted = false } = {}) {
  if (active && roomId === targetRoomId) return getVoiceState();
  if (connecting) return getVoiceState();
  if (!targetRoomId || !userMeta?.user_id) {
    throw new Error('Không xác định được phòng học hoặc tài khoản.');
  }

  // Clean up any prior room voice session
  leaveVoice({ silent: true });

  connecting = true;
  notify();

  try {
    // Open audio sink inside click gesture for Safari/Chrome autoplay policies
    ensureAudioContainer();
    await ensureAudioContext();

    localStream = await acquireMic(selectedDeviceId);
    // Fetch ephemeral TURN relay credentials from Supabase Edge Function (falls back cleanly to STUN)
    await refreshIceServers(targetRoomId);
    muted = Boolean(startMuted);
    deafened = false;
    preDeafenMuted = muted;
    for (const t of localStream.getAudioTracks()) t.enabled = !muted;

    await listMicrophones();
    const activeTrack = localStream.getAudioTracks()[0];
    const usedId = activeTrack?.getSettings?.()?.deviceId;
    if (usedId) {
      selectedDeviceId = usedId;
      try { localStorage.setItem(MIC_PREF_KEY, usedId); } catch { /* ignore */ }
    }

    roomId = targetRoomId;
    myUserId = String(userMeta.user_id);
    myMeta = { ...userMeta };
    active = true;

    await attachAnalyser('local', localStream);
    startSpeakingMonitor();

    const ch = db.createVoiceSignalChannel(targetRoomId, myUserId, {
      onSignal: handleSignal,
      onPresenceSync: (list) => {
        if (list.length > MAX_VOICE_PEERS) {
          const ordered = [...list].sort((a, b) => String(a.joined_at || '').localeCompare(String(b.joined_at || '')));
          const myIdx = ordered.findIndex((p) => String(p.user_id) === myUserId);
          if (myIdx === -1 || myIdx >= MAX_VOICE_PEERS) {
            leaveVoice();
            if (typeof onLimitCb === 'function') onLimitCb(MAX_VOICE_PEERS);
            return;
          }
          handlePresenceSync(ordered.slice(0, MAX_VOICE_PEERS));
          return;
        }
        handlePresenceSync(list);
      },
      onSubscribed: () => {
        if (active && channel === ch) {
          ch.trackState(getPresencePayload());
        }
      },
    });
    channel = ch;

    // Seed self immediately so UI responds instantaneously
    voiceUsers.set(myUserId, getPresencePayload());

    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    }
  } catch (err) {
    leaveVoice({ silent: true });
    throw err;
  } finally {
    connecting = false;
    notify();
  }

  return getVoiceState();
}

async function handleDeviceChange() {
  if (!active) return;
  await listMicrophones();
  notify();
}

export function leaveVoice({ silent = false } = {}) {
  active = false;
  connecting = false;
  roomId = null;

  if (navigator.mediaDevices?.removeEventListener) {
    navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
  }

  if (channel) {
    channel.close();
    channel = null;
  }
  for (const peerId of Array.from(peers.keys())) {
    removePeer(peerId);
  }
  voiceUsers.clear();
  stopSpeakingMonitor();

  if (localStream) {
    for (const t of localStream.getTracks()) t.stop();
    localStream = null;
  }
  muted = false;
  deafened = false;
  if (!silent) notify();
}

export function toggleMute() {
  if (!active || !localStream) return false;
  // Unmuting while deafened also un-deafens (Discord UX)
  if (deafened && muted) {
    deafened = false;
    muted = false;
    for (const el of audioEls.values()) el.muted = false;
  } else {
    muted = !muted;
  }
  for (const t of localStream.getAudioTracks()) t.enabled = !muted;
  syncPresenceMeta();
  notify();
  return muted;
}

export function toggleDeafen() {
  if (!active || !localStream) return false;
  deafened = !deafened;
  if (deafened) {
    preDeafenMuted = muted;
    muted = true;
  } else {
    muted = preDeafenMuted;
  }
  for (const t of localStream.getAudioTracks()) t.enabled = !muted;
  for (const el of audioEls.values()) el.muted = deafened;
  syncPresenceMeta();
  notify();
  return deafened;
}

export function setOutputVolume(vol) {
  outputVolume = Math.min(1, Math.max(0, Number(vol)));
  for (const el of audioEls.values()) el.volume = outputVolume;
  notify();
}

export async function switchMicrophone(deviceId) {
  if (!active) {
    selectedDeviceId = deviceId || '';
    try { localStorage.setItem(MIC_PREF_KEY, selectedDeviceId); } catch { /* ignore */ }
    notify();
    return;
  }
  const newStream = await acquireMic(deviceId);
  const newTrack = newStream.getAudioTracks()[0];
  if (!newTrack) {
    newStream.getTracks().forEach((t) => t.stop());
    throw new Error('Thiết bị đã chọn không cung cấp luồng âm thanh.');
  }
  newTrack.enabled = !muted;

  for (const pc of peers.values()) {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
    if (sender) {
      await sender.replaceTrack(newTrack);
    } else {
      pc.addTrack(newTrack, newStream);
    }
  }

  if (localStream) {
    for (const old of localStream.getTracks()) old.stop();
  }
  localStream = newStream;
  selectedDeviceId = newTrack.getSettings?.()?.deviceId || deviceId || '';
  try { localStorage.setItem(MIC_PREF_KEY, selectedDeviceId); } catch { /* ignore */ }

  await attachAnalyser('local', localStream);
  await listMicrophones();
  notify();
}

export function isVoiceActiveInRoom(targetRoomId) {
  return Boolean(active && roomId && roomId === targetRoomId);
}
