import { voiceChannels } from './constants.mjs';
import { micIcon, micMutedIcon, node, setRelayBlocked, volumeIcon, volumeMutedIcon } from './dom.mjs';

export function createVoice({
  root,
  get,
  roomView,
  narrow,
  signal,
  getActive,
  profile,
  report,
  pushToast,
  drawPeople,
  drawDirectHeader
}) {
  function isVoiceBlockedByRelay(current) {
    if (!current?.peers.size) return false;
    if (current.direct) {
      const peer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
      return peer?.mode === 'relay';
    }
    return [...current.peers.values()].every(peer => peer.mode === 'relay');
  }

  function showRelayCallToast() {
    const msg = 'Voice and video calls are unavailable in chat-only relay mode because live media streams require direct peer-to-peer WebRTC. Put devices on different networks or enable router NAT loopback to restore direct P2P.';
    if (pushToast) pushToast(msg, { id: 'relay-feature-calls', tone: 'info' });
    else report(msg);
  }
  let audioContext;

  function unlockChime() {
    if (!get('chime').checked) return;
    try {
      audioContext ??= new AudioContext();
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
    } catch {}
  }

  function chime() {
    if (!get('chime').checked || audioContext?.state !== 'running') return;
    const at = audioContext.currentTime;
    const gain = audioContext.createGain();
    const tone = audioContext.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(740, at);
    tone.frequency.setValueAtTime(980, at + .07);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(.07, at + .025);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .19);
    tone.connect(gain).connect(audioContext.destination);
    tone.start(at);
    tone.stop(at + .2);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
  }

  root.addEventListener('pointerdown', unlockChime, { signal });
  root.addEventListener('keydown', unlockChime, { signal });

  function closeAudioContext() {
    if (audioContext) void audioContext.close().catch(() => {});
  }

  function createVoiceMeter(stream) {
    try {
      audioContext ??= new AudioContext();
      void audioContext.resume().catch(() => {});
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      return {
        read() {
          analyser.getFloatTimeDomainData(samples);
          return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        },
        disconnect() { source.disconnect(); analyser.disconnect(); }
      };
    } catch {
      return null;
    }
  }

  function clearAudio(peer) {
    peer.remoteMeter?.disconnect();
    peer.remoteMeter = null;
    peer.audioLevel = 0;
    if (peer.audio) {
      peer.audio.srcObject = null;
      peer.audio.remove();
      peer.audio = null;
    }
  }

  function updateCallBar(current) {
    if (current.direct) {
      get('voice-strip').hidden = !current.call;
      return;
    }
    const view = roomView.dataset.mobileView;
    const showingVoice = narrow.matches ? view === 'voice' || view === 'call' : Boolean(current.voiceView);
    get('voice-strip').hidden = !current.call || showingVoice;
  }

  function updateCallTimer(current) {
    if (!current.callStarted) return;
    const seconds = Math.floor((performance.now() - current.callStarted) / 1000);
    const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
    const clock = `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    get('call-timer').textContent = clock;
    if (current.direct && current.call) {
      const peer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
      const prefix = peer?.call ? 'On call' : 'Calling';
      const state = peer?.call ? (peer.muted ? ` · ${peer.name} muted` : peer.speaking ? ` · ${peer.name} speaking` : '') : '';
      get('voice-current-label').textContent = `${prefix} · ${clock}${state}`;
    }
  }

  function drawDirectVideo(current) {
    const peer = current.peers.get(current.directPeer);
    const activeCall = current.direct && Boolean(current.call);
    const local = activeCall ? current.camera?.stream : null;
    const remote = activeCall && peer?.call && peer.camera
      ? [peer.video, peer.pendingVideo].find(video => video?.call === peer.call && video.camera === peer.camera &&
          video.stream.getVideoTracks().some(track => track.readyState === 'live'))?.stream
      : null;
    for (const [side, stream] of [['local', local], ['remote', remote]]) {
      const video = get(`${side}-video`);
      if (video.srcObject !== (stream || null)) video.srcObject = stream || null;
      get(`${side}-video-frame`).hidden = !stream;
    }
    get('video-stage').hidden = !local && !remote;
    if (remote) get('remote-video-name').textContent = peer.name;
    const toggle = get('strip-camera');
    toggle.hidden = !activeCall;
    toggle.disabled = Boolean(current.cameraRequest);
    toggle.setAttribute('aria-pressed', String(Boolean(local)));
    toggle.title = local ? 'Turn camera off' : 'Turn camera on';
  }

  function drawVoice(current) {
    const selected = current.voiceView || current.voice || voiceChannels[0];
    const connected = Boolean(current.call && current.voice === selected);
    const inChannel = [...current.peers.values()].filter(peer => peer.call && peer.voice === selected);
    const count = inChannel.length + Number(connected);
    get('voice-title').textContent = selected;
    get('voice-count').textContent = `Voice · ${count} in channel`;
    const callButton = get('call');
    setRelayBlocked(callButton, !connected && isVoiceBlockedByRelay(current), !current.transport || current.startingVoice,
      'Voice calls require direct P2P (unavailable in chat-only relay mode)');
    callButton.textContent = current.stream ? 'Switch to this channel' : 'Join voice';
    callButton.hidden = connected;
    get('call-leave').hidden = !connected;
    get('mic-note').hidden = connected;
    get('voice-count').hidden = connected;
    get('call-timer').hidden = !connected;
    get('call-route').hidden = !connected;
    get('voice-view').dataset.connected = String(connected);
    updateCallTimer(current);
    const muteButton = get('mute');
    const deafenButton = get('deafen');
    muteButton.hidden = deafenButton.hidden = !connected;
    muteButton.setAttribute('aria-pressed', String(Boolean(current.muted)));
    deafenButton.setAttribute('aria-pressed', String(Boolean(current.deafened)));

    updateCallBar(current);
    if (current.direct) {
      if (!current.call) get('voice-current-label').textContent = 'Call';
      const stripDeafen = get('strip-deafen');
      stripDeafen.hidden = false;
      stripDeafen.innerHTML = current.deafened ? volumeMutedIcon : volumeIcon;
      stripDeafen.setAttribute('aria-pressed', String(Boolean(current.deafened)));
      stripDeafen.setAttribute('aria-label', current.deafened ? 'Undeafen audio' : 'Deafen audio');
      get('strip-leave').textContent = 'End';
    } else {
      get('strip-deafen').hidden = true;
      get('strip-play').hidden = true;
      get('voice-current-label').textContent = `Voice · ${current.voice ?? ''}`;
      get('strip-leave').textContent = 'Leave';
    }
    const stripMute = get('strip-mute');
    stripMute.innerHTML = current.muted ? micMutedIcon : micIcon;
    stripMute.setAttribute('aria-label', current.muted ? 'Unmute microphone' : 'Mute microphone');
    stripMute.setAttribute('aria-pressed', String(Boolean(current.muted)));
    drawDirectVideo(current);
    const levelBar = get('voice-level');
    if (levelBar) {
      const pct = current.muted ? 0 : Math.max(18, Math.min(100, Math.round((current.audioLevel || 0) * 100)));
      levelBar.style.width = `${pct}%`;
      levelBar.dataset.muted = String(Boolean(current.muted));
    }

    const cards = [...inChannel.map(peer => [peer, false]), [current, true]].map(([person, self]) => {
      const present = self ? connected : true;
      const card = node('article', 'relay-chat-voice-card');
      card.dataset.state = !present ? 'away' : person.muted ? 'muted' : person.speaking ? 'speaking' : 'connected';
      const display = person.name || 'Guest';
      card.append(
        node('span', 'relay-chat-avatar', Array.from(display)[0].toUpperCase()),
        node('h3', '', self ? `${display} · you` : display),
        node('span', 'relay-chat-voice-badge', !present ? 'Not in voice' : person.muted ? 'Muted' : person.speaking ? 'Speaking' : 'Connected')
      );
      if (present) {
        const meter = node('meter', 'relay-chat-participant-level');
        meter.max = 1;
        meter.value = person.muted ? 0 : (person.audioLevel || 0);
        meter.setAttribute('aria-label', `Microphone level for ${self ? 'you' : display}`);
        person.levelMeter = meter;
        card.append(meter);
      } else {
        person.levelMeter = null;
      }
      return card;
    });
    get('voice-cards').replaceChildren(...cards);
  }

  function syncCamera(current, id, peer) {
    const target = current.call && peer.call ? current.camera : undefined;
    if (target === peer.cameraTarget) return;
    peer.cameraTarget = target;
    const transport = current.transport;
    const call = current.call;
    // Remove the previous stream before adding its replacement, even during renegotiation.
    peer.cameraSync = (peer.cameraSync || Promise.resolve()).then(async () => {
      if (target !== peer.cameraTarget) return;
      if (peer.sentCamera) {
        const previous = peer.sentCamera;
        peer.sentCamera = undefined;
        await transport.removeCamera(previous.stream, id);
      }
      if (!target || target !== peer.cameraTarget || current !== getActive() ||
          transport !== current.transport || call !== current.call || current.peers.get(id) !== peer) return;
      await transport.addCamera(target.stream, id, call, target.id);
      peer.sentCamera = target;
    }).catch(() => {
      if (target && target === peer.cameraTarget && current === getActive() && call === current.call) {
        report('Video could not connect to your peer.');
      }
    });
  }

  function useCamera(current, stream) {
    current.camera = { stream, id: crypto.randomUUID() };
    current.videoSession = true;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (getActive() === current && current.camera?.stream === stream) turnOffCamera(current);
    }, { once: true });
  }

  function turnOffCamera(current, announce = true) {
    current.cameraRequest = undefined;
    current.camera?.stream.getTracks().forEach(track => track.stop());
    current.camera = undefined;
    const peer = current.peers.get(current.directPeer);
    if (peer && current.transport) syncCamera(current, current.directPeer, peer);
    if (announce) {
      profile(current);
      drawDirectVideo(current);
    }
  }

  async function toggleCamera(current) {
    if (!current?.direct || !current.call || current.cameraRequest) return;
    if (current.camera) {
      turnOffCamera(current);
      return;
    }
    const request = {};
    current.cameraRequest = request;
    drawDirectVideo(current);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (getActive() !== current || current.cameraRequest !== request) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      useCamera(current, stream);
      const peer = current.peers.get(current.directPeer);
      profile(current);
      if (peer) syncCamera(current, current.directPeer, peer);
    } catch {
      if (getActive() === current && current.cameraRequest === request) report('Could not access your camera. Check browser permissions.');
    } finally {
      if (getActive() === current && current.cameraRequest === request) {
        current.cameraRequest = undefined;
        drawDirectVideo(current);
      }
    }
  }

  function syncVoice(current, id, peer) {
    if (!current.transport) return;
    const stream = current.stream;
    const call = current.call;
    const remoteCall = peer.voice === current.voice ? peer.call : null;
    if (stream && remoteCall && peer.sentTo !== remoteCall) {
      peer.sentTo = remoteCall;
      void current.transport.addAudio(stream, id, call).catch(() => {
        if (getActive() !== current || current.call !== call || peer.sentTo !== remoteCall) return;
        peer.sentTo = null;
        report('Audio could not connect to a peer.');
      });
    } else if (stream && !remoteCall && peer.sentTo) {
      current.transport.removeAudio(stream, id);
      peer.sentTo = null;
    }
    if (current.direct && id === current.directPeer) syncCamera(current, id, peer);
    if (!call || !remoteCall || peer.streamCall !== remoteCall) {
      clearAudio(peer);
      return;
    }
    if (!peer.audio) {
      const audio = node('audio');
      audio.autoplay = true;
      audio.muted = current.deafened;
      audio.srcObject = peer.remoteStream;
      get('audio').append(audio);
      peer.audio = audio;
      peer.remoteMeter = createVoiceMeter(peer.remoteStream);
      void audio.play().catch(() => {
        if (getActive() !== current || peer.audio !== audio) return;
        get('play').hidden = false;
        if (current.direct) get('strip-play').hidden = false;
      });
    }
  }

  function stopVoice(current, announce = true) {
    turnOffCamera(current, false);
    current.videoSession = false;
    const stream = current.stream;
    current.stream = null;
    current.call = null;
    current.callStarted = null;
    clearInterval(current.callClock);
    current.voice = null;
    current.speaking = false;
    current.audioLevel = 0;
    current.muted = false;
    current.deafened = false;
    current.startingVoice = false;
    current.stopMeter?.();
    current.stopMeter = undefined;
    for (const [id, peer] of current.peers) {
      if (stream && peer.sentTo) current.transport?.removeAudio(stream, id);
      peer.sentTo = null;
      clearAudio(peer);
    }
    stream?.getTracks().forEach(track => track.stop());
    drawDirectVideo(current);
    get('mute').hidden = get('deafen').hidden = get('play').hidden = get('strip-play').hidden = true;
    if (announce && current.transport) {
      profile(current);
      drawPeople(current);
    } else {
      drawVoice(current);
    }
  }

  function meterVoice(current, stream) {
    const mic = createVoiceMeter(stream);
    let lastVoice = 0;
    const timer = setInterval(() => {
      if (current !== getActive() || !current.stream) return;
      const level = mic?.read() || 0;
      current.audioLevel = current.muted ? 0 : Math.min(1, level * 5);
      if (level > .025) lastVoice = performance.now();
      const speaking = !current.muted && lastVoice > 0 && performance.now() - lastVoice < 350;
      get('voice-level').style.width = `${Math.round(current.audioLevel * 100)}%`;
      if (current.levelMeter) current.levelMeter.value = current.audioLevel;
      for (const peer of current.peers.values()) {
        peer.audioLevel = peer.muted ? 0 : Math.min(1, (peer.remoteMeter?.read() || 0) * 5);
        if (peer.levelMeter) peer.levelMeter.value = peer.audioLevel;
      }
      if (speaking !== current.speaking) {
        current.speaking = speaking;
        profile(current);
        drawVoice(current);
      }
    }, 120);
    current.stopMeter = () => { clearInterval(timer); mic?.disconnect(); };
  }

  function toggleMute(current) {
    if (!current?.stream) return;
    current.muted = !current.muted;
    if (current.muted) {
      current.speaking = false;
      current.audioLevel = 0;
    }
    for (const track of current.stream.getAudioTracks()) track.enabled = !current.muted;
    profile(current);
    drawPeople(current);
  }

  function toggleDeafen() {
    const active = getActive();
    if (!active?.stream) return;
    active.deafened = !active.deafened;
    for (const peer of active.peers.values()) if (peer.audio) peer.audio.muted = active.deafened;
    drawVoice(active);
  }

  async function enableRemoteAudio() {
    const audio = [...get('audio').querySelectorAll('audio')];
    const results = await Promise.allSettled(audio.map(element => element.play()));
    const hidden = results.every(result => result.status === 'fulfilled');
    get('play').hidden = hidden;
    get('strip-play').hidden = hidden;
  }

  async function joinVoice(current, selected, video = false) {
    if (!current?.transport || current.startingVoice) return;
    if (!current.stream && isVoiceBlockedByRelay(current)) {
      showRelayCallToast();
      return;
    }
    if (current.transport.mediaAvailable === false) {
      report('This browser does not support protected audio or video calls.');
      return;
    }
    if (current.stream && current.voice === selected) {
      stopVoice(current);
      return;
    }
    if (current.stream && current.voice !== selected) {
      current.voice = selected;
      current.call = crypto.randomUUID();
      current.callStarted = performance.now();
      profile(current);
      for (const [id, peer] of current.peers) syncVoice(current, id, peer);
      drawPeople(current);
      report('');
      return;
    }
    const request = {};
    current.startingVoice = request;
    drawVoice(current);
    drawDirectHeader(current);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video });
      if (current !== getActive() || current.startingVoice !== request) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      const stream = video ? new MediaStream(media.getAudioTracks()) : media;
      if (video) useCamera(current, new MediaStream(media.getVideoTracks()));
      else current.videoSession = Boolean(current.direct && current.peers.get(current.directPeer)?.camera);
      current.stream = stream;
      current.call = crypto.randomUUID();
      current.callStarted = performance.now();
      current.callClock = setInterval(() => updateCallTimer(current), 1000);
      current.voice = selected;
      current.muted = false;
      current.deafened = false;
      current.speaking = false;
      current.audioLevel = 0;
      current.startingVoice = false;
      meterVoice(current, stream);
      profile(current);
      for (const [id, peer] of current.peers) syncVoice(current, id, peer);
      drawPeople(current);
      report('');
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        if (getActive() === current && current.stream === stream) stopVoice(current);
      }, { once: true });
    } catch {
      if (current === getActive() && current.startingVoice === request) {
        current.startingVoice = false;
        drawVoice(current);
        drawDirectHeader(current);
        report(video ? 'Could not access your camera or microphone. Check browser permissions.'
          : 'Could not access your microphone. Check browser permissions.');
      }
    }
  }

  get('strip-mute').addEventListener('click', () => toggleMute(getActive()), { signal });
  get('strip-camera').addEventListener('click', () => void toggleCamera(getActive()), { signal });
  get('strip-leave').addEventListener('click', () => {
    const active = getActive();
    if (!active) return;
    const direct = active.direct;
    stopVoice(active);
    if (direct && !get('direct-call').disabled) get('direct-call').focus({ preventScroll: true });
  }, { signal });
  get('call').addEventListener('click', () => {
    const active = getActive();
    if (active) void joinVoice(active, active.voiceView || active.voice || voiceChannels[0]);
  }, { signal });
  get('call-leave').addEventListener('click', () => {
    const active = getActive();
    if (!active) return;
    stopVoice(active);
    get('call').focus({ preventScroll: true });
  }, { signal });
  get('mute').addEventListener('click', () => toggleMute(getActive()), { signal });
  get('deafen').addEventListener('click', toggleDeafen, { signal });
  get('strip-deafen').addEventListener('click', toggleDeafen, { signal });
  get('play').addEventListener('click', enableRemoteAudio, { signal });
  get('strip-play').addEventListener('click', enableRemoteAudio, { signal });
  for (const control of ['direct-call', 'direct-video']) {
    get(control).addEventListener('click', () => {
      const active = getActive();
      if (active?.direct && active.directPeer && active.peers.has(active.directPeer)) {
        if (isVoiceBlockedByRelay(active)) {
          showRelayCallToast();
          return;
        }
        void joinVoice(active, voiceChannels[0], control === 'direct-video');
      }
    }, { signal });
  }

  return {
    chime,
    clearAudio,
    updateCallBar,
    drawDirectVideo,
    drawVoice,
    syncVoice,
    stopVoice,
    joinVoice,
    closeAudioContext
  };
}
