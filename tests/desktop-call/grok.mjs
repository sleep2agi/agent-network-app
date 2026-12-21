// Added to the existing isolated Hub fixture. Never dial a remote WebSocket.
// The microphone, gate, app transport, Web Audio output and controls are real.
export function grokFixture(mode) {
  const stats = window.callTest;
  Object.assign(stats, { grants: 0, standardStreams: 0, frames: 0, turns: 0, buffers: 0, answers: [], tools: [], closed: 0 });
  const route = window.__routeOverride;
  window.__routeOverride = (url, body, method) => {
    if (url.pathname === '/api/voice/config') {
      const config = route(url, body, method);
      config.voice_realtime_v1 = true;
      config.speech.grok = { available: true, label: 'Grok Voice', host: 'api.grok.com',
        model: 'grok-voice-3.0', revision: 'live-rev' };
      if (mode === 'alone') config.speech.asr = null;
      return config;
    }
    if (method === 'POST' && url.pathname === '/api/voice/realtime') {
      stats.standardStreams++;
      return { __status: 503, ok: false, error: 'unexpected_standard_stream' };
    }
    if (method === 'POST' && url.pathname === '/api/voice/models' && JSON.parse(body).channel === 'grok') {
      stats.grants++;
      if (mode === 'limited') return { __status: 429, ok: false, error: 'rate_limited' };
      return { ok: true, network_id: 'net-sweep', channel: 'grok', revision: 'live-rev',
        expires_at: Math.floor(Date.now() / 1000) + 60, client_secret: 'sample-connection-only' };
    }
    return route(url, body, method);
  };
  const create = AudioContext.prototype.createBufferSource;
  AudioContext.prototype.createBufferSource = function () {
    const source = create.call(this);
    source.addEventListener('ended', () => { stats.buffers++; });
    return source;
  };
  const pcm = new Int16Array(4800);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 640 * Math.sin(i * 0.105);
  const delta = btoa(Array.from(new Uint8Array(pcm.buffer), n => String.fromCharCode(n)).join(''));
  let serial = 0, tool = false;
  window.WebSocket = class {
    bufferedAmount = 0;
    constructor(url, protocols) {
      if (url !== 'wss://api.grok.com/v1/realtime?model=grok-voice-3.0' ||
          protocols?.[0] !== 'xai-client-secret.sample-connection-only') throw Error('unexpected_socket');
      queueMicrotask(() => this.onopen?.());
      window.dropCall = () => this.onclose?.();
    }
    emit(msg) { queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(msg) })); }
    close() { stats.closed++; }
    send(wire) {
      const { type, item, audio } = JSON.parse(wire);
      if (type === 'session.update') this.emit({ type: 'session.updated', session: { turn_detection: null } });
      if (type === 'input_audio_buffer.append' && audio?.length) stats.frames++;
      if (type === 'input_audio_buffer.commit') { stats.turns++; tool = true; }
      if (item?.type === 'function_call_output') stats.tools.push(JSON.parse(item.output).status);
      if (type !== 'response.create' && item?.type !== 'force_message') return;
      const response_id = String(++serial);
      this.emit({ type: 'response.created', response: { id: response_id } });
      if (tool) {
        tool = false;
        const status = stats.turns === 2;
        this.emit({ type: 'response.function_call_arguments.done', response_id, call_id: 'c' + serial,
          name: status ? 'task_status' : 'draft_instruction',
          arguments: status ? '{}' : JSON.stringify({ text: stats.turns === 1
            ? '检查最新一次 Mac 构建的日志。' : '只看签名错误，先别发布。' }) });
      } else {
        if (item) stats.answers.push(item.content[0].text);
        else this.emit({ type: 'response.output_audio_transcript.delta', response_id,
          delta: stats.turns === 2 ? '已经接手，正在使用工具。' : '已整理好，请核对后发送。' });
        this.emit({ type: 'response.output_audio.delta', response_id, delta });
      }
      this.emit({ type: 'response.done', response: { id: response_id, status: 'completed' } });
    }
  };
}
