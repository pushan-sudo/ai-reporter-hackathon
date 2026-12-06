const SAMPLE_RATE = 16000;
const MAX_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 16_000;
const PROCESSOR_NAME = "air-voice-capture";

// 同一份模块也加载到录音线程，那里只有音频采集逻辑。
if (typeof AudioWorkletProcessor !== "undefined") {
  registerProcessor(PROCESSOR_NAME, class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.remaining = Math.round(sampleRate * MAX_SECONDS);
      this.buffer = new Float32Array(2048);
      this.used = 0;
      this.finished = false;
      this.port.onmessage = ({ data }) => { if (data === "stop") this.finish(); };
    }

    flush() {
      if (!this.used) return;
      const samples = this.buffer.slice(0, this.used);
      this.port.postMessage({ samples }, [samples.buffer]);
      this.used = 0;
    }

    finish() {
      if (this.finished) return;
      this.finished = true;
      this.flush();
      this.port.postMessage({ done: true });
    }

    process(inputs) {
      if (this.finished) return false;
      const channel = inputs[0]?.[0];
      if (!channel) return true;
      const length = Math.min(channel.length, this.remaining);
      for (let offset = 0; offset < length;) {
        const count = Math.min(length - offset, this.buffer.length - this.used);
        this.buffer.set(channel.subarray(offset, offset + count), this.used);
        offset += count;
        this.used += count;
        if (this.used === this.buffer.length) this.flush();
      }
      this.remaining -= length;
      if (!this.remaining) this.finish();
      return !this.finished;
    }
  });
} else if (typeof document !== "undefined") {
  setupVoice();
}

function resample(samples, sourceRate) {
  if (sourceRate === SAMPLE_RATE) return samples;
  const ratio = sourceRate / SAMPLE_RATE;
  const output = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < output.length; i++) {
    const start = i * ratio;
    const first = Math.floor(start);
    if (ratio < 1) {
      const next = samples[Math.min(first + 1, samples.length - 1)];
      output[i] = samples[first] + (next - samples[first]) * (start - first);
    } else {
      // 降采样前把一段原始样本按覆盖时间平均，减少高频混叠。
      const end = Math.min((i + 1) * ratio, samples.length);
      let sum = 0;
      for (let j = first; j < end; j++) {
        sum += samples[j] * (Math.min(j + 1, end) - Math.max(j, start));
      }
      output[i] = sum / (end - start);
    }
  }
  return output;
}

function encodeWav(samples) {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const tag = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function setupVoice() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !AudioContext || !window.AudioWorkletNode ||
      !("audioWorklet" in AudioContext.prototype)) return;

  const screen = document.getElementById("screen-interview");
  const input = document.getElementById("answer-input");
  const send = document.getElementById("answer-send");
  const composer = input?.closest(".composer");
  if (!screen || !input || !send || !composer) return;

  const style = document.createElement("style");
  style.textContent = `
.voice-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.voice-controls .voice-button { min-height: 44px; max-width: 100%; padding: 6px 12px; }
.voice-controls .voice-button[aria-pressed="true"] { background: #fff0e8; border-color: #b95d36; color: #863717; }
.voice-controls .voice-status { min-width: 0; color: #626b79; font-size: 12px; overflow-wrap: anywhere; }
`;
  document.head.appendChild(style);

  const row = document.createElement("div");
  row.className = "voice-controls";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "voice-button secondary";
  const status = document.createElement("span");
  status.className = "voice-status";
  status.setAttribute("role", "status");
  row.append(button, status);
  input.after(row);

  let current = null;
  const available = () => !document.hidden && !screen.hidden && !composer.hidden && !send.disabled;
  const toast = message => window.app?.toast?.(message);

  function render() {
    const phase = current?.phase;
    let text = "🎙 麦克风";
    let action = "开始语音输入";
    let message = "停止录音后，音频会发送给 DeepSeek 转文字。";
    if (phase === "starting") {
      text = "正在打开麦克风…";
      action = "取消打开麦克风";
      message = "等待麦克风权限";
    } else if (phase === "recording") {
      const seconds = Math.min(MAX_SECONDS, Math.floor((performance.now() - current.started) / 1000));
      text = `正在听… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      action = "停止录音并识别";
      message = "再次按下结束录音";
    } else if (phase === "recognizing") {
      text = "正在识别…";
      action = "正在识别语音";
      message = "正在把录音转成文字";
    }
    if (button.textContent !== text) button.textContent = text;
    button.setAttribute("aria-label", action);
    button.setAttribute("aria-pressed", String(phase === "starting" || phase === "recording"));
    button.disabled = !available() || phase === "recognizing";
    if (status.textContent !== message) status.textContent = message;
  }

  function releaseCapture(session) {
    stopTracks(session.stream);
    session.stream = null;
    session.source?.disconnect();
    session.source = null;
    if (session.node) {
      session.node.port.onmessage = null;
      session.node.port.close();
      session.node.disconnect();
      session.node = null;
    }
    if (session.context) {
      session.context.close().catch(() => {});
      session.context = null;
    }
  }

  function closeSession(session) {
    if (current !== session) return;
    current = null;
    clearInterval(session.clock);
    clearTimeout(session.limit);
    clearTimeout(session.flushTimer);
    clearTimeout(session.requestTimer);
    session.controller?.abort();
    releaseCapture(session);
    session.parts.length = 0;
    render();
    if (session.phase !== "starting" && available()) {
      window.avatar?.setState?.(input.value ? "listening" : "idle");
    }
  }

  function syncAvailability() {
    if (current && !available()) closeSession(current);
    else render();
  }

  function markRecognizing(session) {
    if (session.phase === "recognizing") return;
    session.phase = "recognizing";
    clearInterval(session.clock);
    clearTimeout(session.limit);
    stopTracks(session.stream);
    session.stream = null;
    render();
  }

  function stopRecording(session) {
    if (current !== session || session.phase !== "recording") return;
    markRecognizing(session);
    session.node.port.postMessage("stop");
    session.flushTimer = setTimeout(() => recognize(session), 500);
  }

  async function recognize(session) {
    if (current !== session || session.uploading) return;
    if (!available()) { closeSession(session); return; }
    session.uploading = true;
    markRecognizing(session);
    clearTimeout(session.flushTimer);
    releaseCapture(session);

    try {
      if (!session.frames) throw new Error("没有录到音频，请检查麦克风后重试");
      const raw = new Float32Array(session.frames);
      let offset = 0;
      for (const part of session.parts) {
        raw.set(part, offset);
        offset += part.length;
      }
      session.parts.length = 0;
      const wav = encodeWav(resample(raw, session.sampleRate));
      session.controller = new AbortController();
      session.requestTimer = setTimeout(() => session.controller.abort(), REQUEST_TIMEOUT_MS);
      const response = await fetch("/api/asr", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav,
        signal: session.controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (session.controller.signal.aborted) throw new Error("语音识别超时，请缩短录音后重试");
      if (!response.ok) {
        const fallback = response.status === 504 ? "语音识别超时，请缩短录音后重试" : "语音识别请求失败，请稍后再试";
        throw new Error(result?.error?.message || fallback);
      }
      if (typeof result?.text !== "string") throw new Error("语音识别结果格式不正确，请重试");
      const text = result.text.trim();
      if (!text) throw new Error("没有识别到文字，请靠近麦克风再说一次");
      if (current !== session || !available()) return;

      // 中文直接接在后面，不另起一行（12/5 主力改：原来加换行，「那天」+「我在图书馆」会被拆成两行）
      input.value += text;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (error) {
      if (current === session && available()) {
        const message = session.controller?.signal.aborted ? "语音识别超时，请缩短录音后重试" :
          error instanceof TypeError ? "语音识别连接失败，请检查网络后重试" : error.message;
        toast(message);
      }
    } finally {
      closeSession(session);
    }
  }

  async function startRecording() {
    const session = { phase: "starting", parts: [], frames: 0 };
    current = session;
    render();
    try {
      const context = new AudioContext();
      session.context = context;
      const resumed = context.resume();
      resumed.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 } } });
      if (current !== session || !available()) { stopTracks(stream); closeSession(session); return; }
      session.stream = stream;
      for (const track of stream.getAudioTracks()) {
        track.addEventListener("ended", () => {
          if (current === session && session.phase !== "recognizing") {
            toast("麦克风已断开，请检查设备后重试");
            closeSession(session);
          }
        }, { once: true });
      }
      await resumed;
      if (current !== session || !available()) { closeSession(session); return; }
      await context.audioWorklet.addModule(import.meta.url);
      if (current !== session || !available()) { closeSession(session); return; }

      const node = new AudioWorkletNode(context, PROCESSOR_NAME, { channelCount: 1, channelCountMode: "explicit" });
      session.node = node;
      session.sampleRate = context.sampleRate;
      session.source = context.createMediaStreamSource(stream);
      node.addEventListener("processorerror", () => {
        if (current !== session) return;
        toast("录音中断了，请重新录音");
        closeSession(session);
      }, { once: true });
      node.port.onmessage = ({ data }) => {
        if (current !== session || session.uploading) return;
        if (data.samples) {
          session.parts.push(data.samples);
          session.frames += data.samples.length;
        } else if (data.done) {
          recognize(session);
        }
      };
      session.source.connect(node);
      node.connect(context.destination); // 采集线程不向输出写样本，所以不会回放麦克风。
      session.started = performance.now();
      session.phase = "recording";
      session.clock = setInterval(render, 250);
      session.limit = setTimeout(() => stopRecording(session), MAX_SECONDS * 1000);
      window.avatar?.setState?.("listening");
      render();
    } catch (error) {
      if (current !== session) return;
      let message = "无法开始录音，请检查麦克风后重试";
      if (["NotAllowedError", "SecurityError", "PermissionDeniedError"].includes(error.name)) {
        message = "请在浏览器的此网站权限设置中允许使用麦克风，再试一次";
      } else if (error.name === "NotFoundError" || error.name === "NotReadableError") {
        message = "找不到可用的麦克风，请检查设备是否连接或被其他应用占用";
      }
      toast(message);
      closeSession(session);
    }
  }

  button.addEventListener("click", () => {
    if (!available()) return;
    if (!current) startRecording();
    else if (current.phase === "starting") closeSession(current);
    else if (current.phase === "recording") stopRecording(current);
  });
  const observer = new MutationObserver(syncAvailability);
  for (const node of [screen, composer, send]) {
    observer.observe(node, { attributes: true, attributeFilter: ["hidden", "disabled"] });
  }
  document.addEventListener("visibilitychange", syncAvailability);
  window.addEventListener("pagehide", () => { if (current) closeSession(current); });
  render();
}
