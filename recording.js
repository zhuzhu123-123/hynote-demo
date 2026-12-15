/**
 * HyNote 录音中模块 (recording.js)
 * 工程契约入口：export async function renderRecording(container, ctx)
 *
 * 已落地核心能力：
 * 1. 进页即录：调用 MediaRecorder 真实采集麦克风音频 + Web Audio API 实时音波跳动 + 精确计时 (MM:SS.cc)。
 * 2. 1A 布局防误触：展开笔记面板时，自动折叠标题与日期、将转录/翻译开关移至顶栏；笔记抽屉支持拖拽调高；
 *    录音控制条固定吸在虚拟键盘正上方；回底箭头「↓」悬浮在字幕区底部正中（上翻历史时才出现）。
 * 3. 2B 实时转录 + 实时翻译：默认采用浏览器原生 Web Speech API 逐字识别，开启「翻译」且配置 Gemini Key 后异步出译文。
 * 4. 跨页后台录音：模块级单例持有 MediaRecorder，点左上角「收起」不中断录音；
 *    - 回到 #home 时，左下角呈现「正在录音」动态胶囊；
 *    - 切至其他二级页面时，自动切换为可拖拽的「悬浮红点计时球」，点击随时返回本页。
 * 5. 悬浮字幕：录音条新增「悬浮字幕」开关，可开启深色半透明可拖拽字幕浮窗，跨页看笔记时持续滚动最新字幕。
 * 6. 打点与插图：点击旗帜即时插入「🚩 MM:SS」锚点到笔记流；支持本地传图与拍照插图（自动压缩防 IndexedDB 膨胀）。
 *
 * =========================================================================
 * 【备选方案 A 备忘：定时切片直连 Gemini / Groq（当 2B 浏览器语音识别在当前网络不可用时切换）】
 * -------------------------------------------------------------------------
 * 适用场景：Chrome/Edge 原生 SpeechRecognition 依赖 Google 语音服务；若无稳定代理或出现
 *           network / service-not-allowed 报错导致不出字，可启用本方案替代 2B。
 * 实现思路：
 *   1. 在下方 LIVE_TRANSCRIBE_MODE 常量中将 'web-speech' 改为 'chunk-api'（并取消下方
 *      startChunkedApiTranscription 的注释接入）。
 *   2. 保持主 MediaRecorder 全程连续录制完整音频（保障最终落盘音频无拼接缝隙）。
 *   3. 额外创建一个轻量轮询定时器（每 8~10 秒）或独立切片 MediaRecorder，每次将最近 8~10 秒的
 *      独立音频小段（独立 WebM Header）调用 ctx.api.transcribeAudio(sliceBlob) 获取文本。
 *   4. 将返回的 segments 追加至 session.transcript，并复用 translateSegmentWithGemini() 生成译文。
 *   5. 优点：100% 复用已配置好的 Gemini / Groq Key，不挑浏览器与系统语音服务；
 *      代价：延迟约 8~10 秒（一段一段出字），且会消耗少量免费 API 调用配额。
 * =========================================================================
 */

const LIVE_TRANSCRIBE_MODE = 'web-speech'; // 可选：'web-speech' (当前2B) | 'chunk-api' (备选方案A)

// ==================== 全局后台录音单例（跨页面保活） ====================

const session = {
  active: false,
  status: 'idle', // 'idle' | 'recording' | 'paused' | 'error'
  errorMsg: '',
  isFinalizing: false,

  noteId: null,
  title: '新录音',
  createdAt: 0,

  // 计时
  elapsedMs: 0,
  lastTickTs: 0,
  timerId: null,

  // 真实录音引擎
  mediaStream: null,
  mediaRecorder: null,
  chunks: [],
  mimeType: 'audio/webm',

  // 实时音波
  audioCtx: null,
  analyser: null,
  freqData: null,
  waveRafId: null,
  barHeights: [3, 6, 10, 14, 9, 13, 7, 11, 5, 3],

  // 2B 实时语音识别
  recognition: null,
  speechRestartTimer: null,
  speechErrorCount: 0,
  speechBlockedReason: '',

  // 顶部开关与语言配置
  liveTranscribe: true,
  translateEnabled: true,
  sourceLang: 'zh-CN', // 'zh-CN' | 'en-US'
  targetLang: '中文',  // '中文' | 'English' | '日本語' | '한국어'

  // 字幕与笔记内容
  transcript: [],      // [{ id, start, speaker, text, translation, translating }]
  interimText: '',
  flags: [],           // [{ id, timeSec, timeLabel, createdAt }]
  attachments: [],     // [{ id, timeLabel, dataUrl, name }]
  noteHtml: '',
  notePlainText: '',

  // 交互状态
  notesOpen: false,
  notesHeight: 224,
  autoScroll: true,
  floatingCaptionOpen: false,
  floatingCaptionExpanded: false,
  floatingCaptionPos: { x: 16, y: 74 },
  floatingOrbPos: { x: 288, y: 748 },
  notifiedNoKeyForTranslate: false,

  // 宿主引用
  ctx: null,
  shellEl: null,
  portalRoot: null,
  viewEl: null,
  hashListenerBound: false
};

// ==================== 模块导出入口 ====================

export async function renderRecording(container, ctx) {
  session.ctx = ctx;
  session.shellEl = container.closest('.w-96') || container;

  ensurePortalMounted();
  bindGlobalHashWatcher();

  // 若尚未开启录音，进页即直接开录（零前置确认弹窗）
  if (!session.active) {
    resetSessionData();
    session.active = true;
    session.noteId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    session.createdAt = Date.now();
    renderView(container);
    await startRealRecording();
  } else {
    // 从主页胶囊或跨页悬浮红点返回，无缝恢复原录音界面
    renderView(container);
    syncAllDynamicUI();
  }

  updatePortalWidgets();
}

function resetSessionData() {
  session.status = 'idle';
  session.errorMsg = '';
  session.isFinalizing = false;
  session.title = '新录音';
  session.elapsedMs = 0;
  session.lastTickTs = 0;
  session.chunks = [];
  session.speechErrorCount = 0;
  session.speechBlockedReason = '';
  session.transcript = [];
  session.interimText = '';
  session.flags = [];
  session.attachments = [];
  session.noteHtml = '';
  session.notePlainText = '';
  session.notesOpen = false;
  session.notesHeight = 224;
  session.autoScroll = true;
  session.floatingCaptionOpen = false;
  session.floatingCaptionExpanded = false;
  session.notifiedNoKeyForTranslate = false;
}

// ==================== 真实麦克风录音引擎 (MediaRecorder) ====================

async function startRealRecording() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    session.status = 'error';
    session.errorMsg = '当前浏览器不支持麦克风录制（请使用 Chrome / Edge 并通过 localhost 或 HTTPS 访问）';
    syncAllDynamicUI();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    session.mediaStream = stream;
    const preferredTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ];
    const supported = preferredTypes.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    session.mimeType = supported || 'audio/webm';

    const recorder = supported
      ? new MediaRecorder(stream, { mimeType: supported })
      : new MediaRecorder(stream);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        session.chunks.push(e.data);
      }
    };

    recorder.onerror = (e) => {
      session.errorMsg = `录音流异常：${e.error?.message || '未知错误'}`;
      session.ctx?.showToast?.(session.errorMsg);
    };

    session.mediaRecorder = recorder;
    recorder.start(1000); // 每秒刷一次分片，保障长录音内存平稳

    session.status = 'recording';
    session.errorMsg = '';
    session.lastTickTs = performance.now();

    startTimerLoop();
    startWaveformAnalyser(stream);

    if (session.liveTranscribe) {
      startLiveTranscription();
    }

    syncAllDynamicUI();
    updatePortalWidgets();
  } catch (err) {
    session.status = 'error';
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      session.errorMsg = '未获得麦克风权限，请在浏览器地址栏允许麦克风访问后点击重试';
    } else if (err.name === 'NotFoundError') {
      session.errorMsg = '未检测到可用麦克风设备，请检查电脑音频输入';
    } else {
      session.errorMsg = `无法开启麦克风：${err.message || err.name}`;
    }
    syncAllDynamicUI();
    updatePortalWidgets();
  }
}

function togglePauseResume() {
  if (!session.mediaRecorder) {
    if (session.status === 'error') {
      startRealRecording();
    }
    return;
  }

  if (session.status === 'recording') {
    if (session.mediaRecorder.state === 'recording') {
      session.mediaRecorder.pause();
    }
    session.elapsedMs += performance.now() - session.lastTickTs;
    session.status = 'paused';
    stopTimerLoop();
    stopLiveTranscription();
    session.barHeights = session.barHeights.map(() => 3);
    renderWaveformDOM();
  } else if (session.status === 'paused') {
    if (session.mediaRecorder.state === 'paused') {
      session.mediaRecorder.resume();
    }
    session.status = 'recording';
    session.lastTickTs = performance.now();
    startTimerLoop();
    if (session.liveTranscribe) {
      startLiveTranscription();
    }
  }

  syncAllDynamicUI();
  updatePortalWidgets();
}

function startTimerLoop() {
  stopTimerLoop();
  session.timerId = setInterval(() => {
    if (session.status !== 'recording') return;
    const now = performance.now();
    session.elapsedMs += now - session.lastTickTs;
    session.lastTickTs = now;
    updateTimerTextDOM();
    updatePortalTimerText();
  }, 50);
}

function stopTimerLoop() {
  if (session.timerId) {
    clearInterval(session.timerId);
    session.timerId = null;
  }
}

function startWaveformAnalyser(stream) {
  stopWaveformAnalyser();
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.75;
    source.connect(analyser);

    session.audioCtx = audioCtx;
    session.analyser = analyser;
    session.freqData = new Uint8Array(analyser.frequencyBinCount);

    const tickWave = () => {
      session.waveRafId = requestAnimationFrame(tickWave);
      if (session.status !== 'recording' || !session.analyser) return;
      session.analyser.getByteFrequencyData(session.freqData);
      // 采样 10 根短音波柱（给录音条留出悬浮字幕按钮空间）
      const next = [];
      for (let i = 0; i < 10; i++) {
        const val = session.freqData[i + 2] || 0;
        const h = Math.max(3, Math.min(18, Math.round((val / 255) * 18) + (val > 8 ? 2 : 0)));
        next.push(h);
      }
      session.barHeights = next;
      renderWaveformDOM();
    };
    tickWave();
  } catch {
    // 浏览器不支持 AudioContext 时静默降级
  }
}

function stopWaveformAnalyser() {
  if (session.waveRafId) {
    cancelAnimationFrame(session.waveRafId);
    session.waveRafId = null;
  }
  if (session.audioCtx) {
    session.audioCtx.close().catch(() => {});
    session.audioCtx = null;
  }
  session.analyser = null;
}

// ==================== 2B 实时语音转录 (Web Speech API) + 异步翻译 ====================

function startLiveTranscription() {
  if (LIVE_TRANSCRIBE_MODE === 'chunk-api') {
    // 备选方案 A 入口（详见文件顶部注释及下方预留函数）
    startChunkedApiTranscription();
    return;
  }

  stopLiveTranscription();
  if (!session.liveTranscribe || session.status !== 'recording') return;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    session.speechBlockedReason = '当前浏览器不支持 Web Speech API，后台仍在无损录音（结束后可由 Gemini/Groq 完整转录）';
    renderTranscriptDOM();
    return;
  }

  try {
    const rec = new SpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = session.sourceLang;

    rec.onstart = () => {
      session.speechErrorCount = 0;
      session.speechBlockedReason = '';
      renderTranscriptDOM();
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = (res[0]?.transcript || '').trim();
        if (!txt) continue;

        if (res.isFinal) {
          const seg = {
            id: `seg_${Date.now()}_${i}`,
            start: formatShortTime(Math.floor(session.elapsedMs / 1000)),
            speaker: 'Speaker 1',
            text: txt,
            translation: '',
            translating: false
          };
          session.transcript.push(seg);
          session.interimText = '';

          if (session.translateEnabled) {
            translateSegmentAsync(seg);
          }
        } else {
          interim += txt;
        }
      }

      session.interimText = interim;
      renderTranscriptDOM();
      renderFloatingCaptionContent();
    };

    rec.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      session.speechErrorCount += 1;

      if (event.error === 'network') {
        session.speechBlockedReason = '浏览器实时语音服务连接受阻（常见于无代理网络），后台真实录音不受影响；点击此处重试，或按代码顶部注释切换备选方案 A。';
      } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        session.speechBlockedReason = '实时语音识别权限被阻止，后台仍在正常录音。';
      } else {
        session.speechBlockedReason = `实时识别中断 (${event.error})，后台仍在正常录音。`;
      }
      renderTranscriptDOM();
    };

    rec.onend = () => {
      // 录音进行中且未超错误阈值时自动无缝续连
      if (
        session.active &&
        session.status === 'recording' &&
        session.liveTranscribe &&
        session.speechErrorCount < 3
      ) {
        session.speechRestartTimer = setTimeout(() => {
          if (session.active && session.status === 'recording' && session.liveTranscribe) {
            startLiveTranscription();
          }
        }, 450);
      }
    };

    session.recognition = rec;
    rec.start();
  } catch (e) {
    session.speechBlockedReason = `实时识别启动失败：${e.message}`;
    renderTranscriptDOM();
  }
}

function stopLiveTranscription() {
  if (session.speechRestartTimer) {
    clearTimeout(session.speechRestartTimer);
    session.speechRestartTimer = null;
  }
  if (session.recognition) {
    try {
      session.recognition.onend = null;
      session.recognition.onerror = null;
      session.recognition.stop();
    } catch {
      // ignore
    }
    session.recognition = null;
  }
  session.interimText = '';
}

/**
 * 备选方案 A 预留接口：定时切片直连 Gemini / Groq API
 * 当 2B (Web Speech API) 在实际网络环境中跑不通时，可将 LIVE_TRANSCRIBE_MODE 设为 'chunk-api' 并完善以下轮询逻辑：
 */
function startChunkedApiTranscription() {
  /*
  // 参考落地骨架（约 8~10 秒切片一次，与主 MediaRecorder 解耦）：
  // 1. 使用 session.mediaStream 单独启一个 sliceRecorder，每 9000ms stop -> 拿到独立完整 WebM Blob -> 立即重启下一个 sliceRecorder
  // 2. 调用 session.ctx.api.transcribeAudio(sliceBlob) 获取转写文本
  // 3. 将转写结果写入 session.transcript，按需调用 translateSegmentAsync(seg)
  // 4. 调用 renderTranscriptDOM() 与 renderFloatingCaptionContent() 刷新界面
  */
  session.speechBlockedReason = '已切换至备选方案 A 占位，请按注释启用切片轮询逻辑。';
  renderTranscriptDOM();
}

async function translateSegmentAsync(seg) {
  const api = session.ctx?.api;
  const cfg = api?.getApiConfig?.();
  if (!cfg?.geminiKey) {
    if (!session.notifiedNoKeyForTranslate) {
      session.notifiedNoKeyForTranslate = true;
      session.ctx?.showToast?.('未配置 Gemini API Key，实时翻译已跳过（可在主页侧边栏填写）');
    }
    return;
  }

  seg.translating = true;
  renderTranscriptDOM();
  renderFloatingCaptionContent();

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel || 'gemini-2.5-flash')}:generateContent?key=${encodeURIComponent(cfg.geminiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `请将下面这句话自然、准确地翻译为${session.targetLang}。若原文已是${session.targetLang}，请直接润色输出。只输出译文，不要任何解释或引号：\n${seg.text}`
          }]
        }],
        generationConfig: { temperature: 0.1 }
      })
    });

    if (res.ok) {
      const data = await res.json();
      seg.translation = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    }
  } catch {
    // 翻译偶发超时静默失败，不打断主录音流程
  } finally {
    seg.translating = false;
    renderTranscriptDOM();
    renderFloatingCaptionContent();
  }
}

// ==================== 结束保存 / 放弃录音 ====================

async function finishAndSaveRecording() {
  if (session.isFinalizing) return;
  session.isFinalizing = true;

  syncNotesFromDOM();
  stopTimerLoop();
  stopLiveTranscription();
  stopWaveformAnalyser();

  // 收集最终音频 Blob
  const audioBlob = await stopMediaRecorderAndCollectBlob();
  releaseMediaStream();

  const durationSec = Math.max(1, Math.round(session.elapsedMs / 1000));
  const { db, navigate, showToast } = session.ctx;

  try {
    let audioId = null;
    if (audioBlob && audioBlob.size > 0) {
      const ext = session.mimeType.includes('mp4') ? 'm4a' : 'webm';
      const audioRec = await db.saveAudioBlob({
        noteId: session.noteId,
        blob: audioBlob,
        fileName: `${session.title || '新录音'}_${Date.now()}.${ext}`,
        duration: durationSec
      });
      audioId = audioRec.id;
    }

    const savedNote = await db.saveNote({
      id: session.noteId,
      title: (session.title || '新录音').trim(),
      type: 'mic',
      folderId: null,
      isStarred: false,
      hasRedDot: true,
      audioId,
      duration: durationSec,
      transcript: session.transcript.map((s) => ({
        id: s.id,
        start: s.start,
        end: '',
        speaker: s.speaker,
        text: s.text,
        translation: s.translation || ''
      })),
      flags: session.flags,
      userNotes: session.notePlainText,
      attachments: session.attachments,
      createdAt: session.createdAt || Date.now(),
      updatedAt: Date.now()
    });

    const targetNoteId = savedNote.id;
    cleanupAfterSessionEnd();
    showToast?.(audioId ? '录音已保存，正在前往录音结果页' : '已保存笔记（未捕获到麦克风音频）');
    navigate('recording-result', { noteId: targetNoteId });
  } catch (err) {
    session.isFinalizing = false;
    showToast?.(`保存失败：${err.message}`);
  }
}

async function discardRecording() {
  stopTimerLoop();
  stopLiveTranscription();
  stopWaveformAnalyser();
  await stopMediaRecorderAndCollectBlob();
  releaseMediaStream();
  cleanupAfterSessionEnd();
  session.ctx?.showToast?.('已放弃本次录音');
  session.ctx?.navigate?.('home');
}

function stopMediaRecorderAndCollectBlob() {
  return new Promise((resolve) => {
    const rec = session.mediaRecorder;
    if (!rec || rec.state === 'inactive') {
      const blob = session.chunks.length
        ? new Blob(session.chunks, { type: session.mimeType || 'audio/webm' })
        : null;
      resolve(blob);
      return;
    }

    const timeout = setTimeout(() => {
      const blob = session.chunks.length
        ? new Blob(session.chunks, { type: session.mimeType || 'audio/webm' })
        : null;
      resolve(blob);
    }, 2000);

    rec.onstop = () => {
      clearTimeout(timeout);
      const blob = session.chunks.length
        ? new Blob(session.chunks, { type: session.mimeType || 'audio/webm' })
        : null;
      resolve(blob);
    };

    try {
      rec.stop();
    } catch {
      clearTimeout(timeout);
      resolve(null);
    }
  });
}

function releaseMediaStream() {
  if (session.mediaStream) {
    session.mediaStream.getTracks().forEach((t) => t.stop());
    session.mediaStream = null;
  }
  session.mediaRecorder = null;
}

function cleanupAfterSessionEnd() {
  session.active = false;
  session.status = 'idle';
  session.isFinalizing = false;
  session.floatingCaptionOpen = false;
  updatePortalWidgets();
}

// ==================== 主界面渲染（严格锁定 w-96 h-[874px]） ====================

function renderView(container) {
  container.innerHTML = `
    <div id="rec-root" class="w-96 h-[874px] relative bg-neutral-100 flex flex-col overflow-hidden select-none font-['Noto_Sans_SC',system-ui,sans-serif]">
      <!-- 1. iOS 状态栏（Windows 清晰 SVG 替代 SF Symbols） -->
      <div class="w-full h-11 px-5 pt-2 flex items-center justify-between shrink-0 bg-neutral-100">
        <span class="text-neutral-900 text-[15px] font-semibold tracking-tight">9:41</span>
        <div class="flex items-center gap-1.5 text-neutral-900">
          ${svgSignal()}
          ${svgWifi()}
          ${svgBattery()}
        </div>
      </div>

      <!-- 2. 顶栏（展开笔记时自动收起标题/日期，将开关条上移至顶栏中间） -->
      <div id="rec-topbar" class="w-full h-10 px-3 flex items-center justify-between shrink-0 relative z-20">
        <button id="rec-btn-minimize" title="收起到后台浮窗" class="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 active:scale-95 transition">
          ${svgMinimize()}
        </button>

        <!-- 折叠前：居中可编辑标题 -->
        <div id="rec-title-wrap" class="flex-1 flex items-center justify-center px-2">
          <input id="rec-title-input" type="text" value="${escapeAttr(session.title)}"
            class="w-44 text-center bg-transparent text-[16px] font-semibold text-neutral-900 focus:outline-none focus:bg-white/80 focus:ring-1 focus:ring-black/15 rounded-lg px-2 py-0.5 truncate" />
        </div>

        <!-- 展开笔记后：紧凑开关条上移至顶栏 -->
        <div id="rec-compact-toggles" class="hidden flex-1 items-center justify-center gap-1.5 px-0.5">
          ${renderToggleControlsHTML(true)}
        </div>

        <div class="relative">
          <button id="rec-btn-more" title="更多操作" class="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 active:scale-95 transition">
            ${svgMoreDots()}
          </button>
          <!-- 更多菜单 -->
          <div id="rec-more-menu" class="hidden absolute right-0 top-10 w-44 bg-white rounded-xl shadow-lg border border-black/10 py-1.5 z-50 text-xs text-neutral-800">
            <button data-more="retry-mic" class="w-full px-3.5 py-2 text-left hover:bg-neutral-100 flex items-center justify-between">
              <span>重新连接麦克风</span>
            </button>
            <button data-more="toggle-src-lang" class="w-full px-3.5 py-2 text-left hover:bg-neutral-100 flex items-center justify-between">
              <span>原声识别语言</span>
              <span id="rec-more-src-lang" class="text-[11px] font-semibold text-neutral-500">${session.sourceLang === 'zh-CN' ? '中文' : '英文'}</span>
            </button>
            <div class="my-1 border-t border-neutral-100"></div>
            <button data-more="discard" class="w-full px-3.5 py-2 text-left text-red-600 hover:bg-red-50">
              放弃本次录音
            </button>
          </div>
        </div>
      </div>

      <!-- 3. 默认态展开区：日期 + 实时转录/翻译开关条（打开笔记后折叠隐藏） -->
      <div id="rec-expanded-header" class="w-full shrink-0 flex flex-col gap-2 px-5 pb-1">
        <div id="rec-date-text" class="text-xs text-neutral-600 pl-1">${formatChineseDate(session.createdAt)}</div>
        <div id="rec-full-toggles" class="flex items-center justify-center gap-2.5">
          ${renderToggleControlsHTML(false)}
        </div>
      </div>

      <!-- 4. 四个功能圆钮（旗帜 / 传图 / 拍照 / 我的笔记） -->
      <div class="w-full py-2 px-10 flex items-center justify-between shrink-0">
        <button id="rec-btn-flag" title="打点标记当前时间戳" class="w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center transition-all duration-150">
          ${svgFlag(20)}
        </button>
        <button id="rec-btn-upload-img" title="上传图片到笔记" class="w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center active:scale-95 transition">
          ${svgUploadImage()}
        </button>
        <button id="rec-btn-camera" title="拍照插入笔记" class="w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center active:scale-95 transition">
          ${svgCamera()}
        </button>
        <button id="rec-btn-notes" title="打开/收起我的笔记" class="w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center active:scale-95 transition">
          ${svgPen()}
        </button>
        <input id="rec-input-img" type="file" accept="image/*" class="hidden" />
        <input id="rec-input-camera" type="file" accept="image/*" capture="environment" class="hidden" />
      </div>

      <!-- 5. 实时转录字幕滚动区（含底部正中回底浮窗箭头） -->
      <div class="flex-1 min-h-[84px] relative flex flex-col overflow-hidden">
        <div id="rec-transcript-scroll" class="flex-1 overflow-y-auto px-6 pt-1 pb-9 space-y-3.5 scroll-smooth">
          <!-- 动态字幕内容 -->
        </div>

        <!-- 回底箭头：严格浮窗在转录区最下面正中间，离开底部时淡入 -->
        <button id="rec-btn-scroll-bottom" title="滑到最新录音字幕"
          class="hidden absolute bottom-2 left-1/2 -translate-x-1/2 z-10 h-7 px-3 rounded-full bg-white/95 border border-black/10 shadow-md text-neutral-800 text-[11px] font-medium flex items-center gap-1 hover:bg-white active:scale-95 transition">
          ${svgArrowDownSmall()}
          <span>最新字幕</span>
        </button>
      </div>

      <!-- 6. 可伸缩笔记面板（默认隐藏，点「笔」展开，位于字幕与底部录音条之间） -->
      <div id="rec-notes-drawer" class="hidden w-full shrink-0 bg-white rounded-t-2xl border-t border-black/10 shadow-[0_-4px_18px_rgba(0,0,0,0.06)] flex flex-col overflow-hidden" style="height: ${session.notesHeight}px;">
        <!-- 拖拽手柄 + 收起箭头 -->
        <div id="rec-notes-dragbar" class="w-full h-7 shrink-0 relative flex items-center justify-center cursor-ns-resize touch-none border-b border-neutral-100">
          <button id="rec-btn-close-notes" title="收起笔记" class="absolute left-2 top-0 h-7 w-8 flex items-center justify-center text-neutral-700 hover:text-black">
            ${svgChevronDown()}
          </button>
          <div class="w-16 h-1 rounded-full bg-neutral-400/60"></div>
          <span id="rec-notes-count" class="absolute right-3 text-[10px] text-neutral-400"></span>
        </div>

        <!-- 真实可打字/插旗帜/插图笔记编辑区 -->
        <div class="flex-1 min-h-0 overflow-y-auto px-4 py-2.5 flex flex-col gap-2">
          <div id="rec-notes-editor" contenteditable="true"
            data-placeholder="边听边记关键点，点上方旗帜可插入时间戳锚点..."
            class="flex-1 min-h-[80px] text-[13px] leading-relaxed text-neutral-900 focus:outline-none whitespace-pre-wrap break-words empty:before:content-[attr(data-placeholder)] empty:before:text-neutral-400"></div>
          <!-- 插入的图片缩略图列表 -->
          <div id="rec-attachments-row" class="hidden flex-wrap gap-2 pt-1 pb-1"></div>
        </div>
      </div>

      <!-- 7. 底部录音控制条（1A：始终固定在最下方 / 展开笔记时紧贴虚拟键盘正上方，防误触） -->
      <div id="rec-control-bar" class="w-full h-[54px] px-4 shrink-0 bg-neutral-100 border-t border-black/5 flex items-center justify-between gap-2 z-20">
        <!-- 精确计时 -->
        <div id="rec-timer" class="w-[68px] text-[15px] font-medium tabular-nums text-neutral-900 tracking-tight">00:00.00</div>

        <!-- 缩短版实时音波 -->
        <div id="rec-waveform" class="w-[60px] h-6 flex items-center justify-center gap-[3px]">
          ${session.barHeights.map((h, i) => `
            <span data-bar="${i}" class="w-[2.5px] rounded-full ${i < 2 ? 'bg-neutral-400' : 'bg-neutral-900'} transition-all duration-75" style="height:${h}px"></span>
          `).join('')}
        </div>

        <!-- 新增：悬浮字幕开关按钮 -->
        <button id="rec-btn-float-cc" title="开启/关闭悬浮字幕"
          class="w-8 h-8 rounded-lg bg-neutral-200/80 text-neutral-800 hover:bg-neutral-300/80 flex items-center justify-center active:scale-95 transition shrink-0">
          ${svgFloatingCaptionIcon()}
        </button>

        <!-- 暂停 / 继续 -->
        <button id="rec-btn-pause"
          class="h-8 px-3.5 rounded-xl bg-stone-300 hover:bg-stone-300/80 text-black text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0">
          暂停
        </button>

        <!-- 结束 -->
        <button id="rec-btn-stop"
          class="h-8 px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0">
          结束
        </button>
      </div>

      <!-- 8. 手机虚拟键盘模拟区（展开笔记时显示，保留手机 App 演示沉浸感，且按键真实可输入） -->
      <div id="rec-virtual-keyboard" class="hidden w-full shrink-0 bg-[#D1D5DB] pt-2 pb-1.5 px-1.5 select-none">
        ${renderVirtualKeyboardHTML()}
      </div>

      <!-- 9. 语言选择轻浮层（同时支持设置“原声语言”与“翻译目标语言”） -->
      <div id="rec-lang-popover" class="hidden absolute right-4 top-[102px] w-48 bg-white rounded-xl shadow-xl border border-black/10 p-2.5 z-50 text-xs">
        <div class="text-[11px] text-neutral-400 mb-1.5 px-1">原声识别语言 (实时转录)</div>
        <div class="grid grid-cols-2 gap-1.5 mb-2.5">
          <button data-src-lang="zh-CN" class="py-1 rounded-lg border text-center transition">中文</button>
          <button data-src-lang="en-US" class="py-1 rounded-lg border text-center transition">English</button>
        </div>
        <div class="text-[11px] text-neutral-400 mb-1.5 px-1 border-t border-neutral-100 pt-2">翻译目标语言</div>
        <div class="grid grid-cols-2 gap-1.5">
          ${['中文', 'English', '日本語', '한국어'].map((lang) => `
            <button data-target-lang="${lang}" class="py-1 rounded-lg border text-center transition">${lang}</button>
          `).join('')}
        </div>
      </div>

      <!-- 10. 结束录音二次确认弹窗（1:1 对齐截图） -->
      <div id="rec-stop-modal" class="hidden absolute inset-0 bg-black/40 z-50 flex items-center justify-center px-8">
        <div class="w-full max-w-[268px] bg-white rounded-2xl shadow-2xl overflow-hidden text-center">
          <div class="px-5 pt-6 pb-5">
            <div class="text-[15px] font-semibold text-neutral-900">确定结束当前录音吗？</div>
            <div class="text-[11px] text-neutral-500 mt-1.5">音频与笔记将自动保存至本地</div>
          </div>
          <div class="grid grid-cols-2 border-t border-neutral-200 text-[14px]">
            <button id="rec-modal-cancel" class="py-3 text-neutral-700 hover:bg-neutral-50 active:bg-neutral-100 border-r border-neutral-200 font-normal">取消</button>
            <button id="rec-modal-confirm" class="py-3 text-red-600 hover:bg-red-50 active:bg-red-100 font-semibold">确定结束</button>
          </div>
        </div>
      </div>
    </div>
  `;

  session.viewEl = container.querySelector('#rec-root');

  // 恢复已编辑的笔记内容
  const editor = session.viewEl.querySelector('#rec-notes-editor');
  if (session.noteHtml) {
    editor.innerHTML = session.noteHtml;
  }

  bindViewEvents();
  syncAllDynamicUI();
}

function renderToggleControlsHTML(compact) {
  const pillCls = compact
    ? 'h-6 px-1.5 bg-white rounded-xl border border-gray-200 inline-flex items-center gap-1 text-[11px] text-black shrink-0'
    : 'h-7 px-2 bg-white rounded-xl border border-gray-200 inline-flex items-center gap-1.5 text-xs text-black shrink-0';

  return `
    <button data-toggle="live" class="${pillCls}">
      <span>实时转录</span>
      ${svgSwitch(session.liveTranscribe, compact)}
    </button>
    <button data-toggle="translate" class="${pillCls}">
      <span>翻译</span>
      ${svgSwitch(session.translateEnabled, compact)}
    </button>
    <button data-toggle="lang-menu" class="${pillCls}">
      <span>翻译为</span>
      <span data-label="target-lang" class="font-bold">${session.targetLang}</span>
      <svg width="6" height="6" viewBox="0 0 6 6" fill="none"><path d="M3 5.5L0.5 1H5.5L3 5.5Z" fill="#111"/></svg>
    </button>
  `;
}

function renderVirtualKeyboardHTML() {
  const row1 = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
  const row2 = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'];
  const row3 = ['Z', 'X', 'C', 'V', 'B', 'N', 'M'];

  const keyBtn = (k) => `
    <button data-vkey="${k}" class="flex-1 h-9 bg-white rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] text-[17px] text-black font-normal flex items-center justify-center active:bg-neutral-200">${k}</button>
  `;

  return `
    <div class="flex flex-col gap-2">
      <div class="flex gap-1.5 px-0.5">${row1.map(keyBtn).join('')}</div>
      <div class="flex gap-1.5 px-4">${row2.map(keyBtn).join('')}</div>
      <div class="flex gap-1.5 px-0.5 items-center">
        <button data-vkey="SHIFT" class="w-10 h-9 bg-[#FCFCFE] rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] flex items-center justify-center active:bg-neutral-200">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>
        </button>
        <div class="flex-1 flex gap-1.5">${row3.map(keyBtn).join('')}</div>
        <button data-vkey="BACKSPACE" class="w-10 h-9 bg-[#AAB0BB] rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] flex items-center justify-center active:bg-neutral-400">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 6H9l-6 6 6 6h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z"/><path d="M16 10l-4 4m0-4l4 4"/></svg>
        </button>
      </div>
      <div class="flex gap-1.5 px-0.5 items-center">
        <button data-vkey="123" class="w-11 h-9 bg-[#AAB0BB] rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] text-[13px] text-black flex items-center justify-center">123</button>
        <button data-vkey="EMOJI" class="w-10 h-9 bg-[#AAB0BB] rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] flex items-center justify-center">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2" stroke-linecap="round"/><circle cx="9" cy="10" r="1" fill="#111"/><circle cx="15" cy="10" r="1" fill="#111"/></svg>
        </button>
        <button data-vkey="SPACE" class="flex-1 h-9 bg-white rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] text-[13px] text-black flex items-center justify-center active:bg-neutral-200">space</button>
        <button data-vkey="ENTER" class="w-20 h-9 bg-[#AAB0BB] rounded-[5px] shadow-[0_1px_0_rgba(0,0,0,0.3)] text-[13px] text-black flex items-center justify-center active:bg-neutral-400">return</button>
      </div>
      <div class="flex items-center justify-between px-5 pt-1 pb-0.5 text-neutral-600">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>
        <div class="w-28 h-1 bg-black/80 rounded-full"></div>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>
      </div>
    </div>
  `;
}

// ==================== 事件绑定 ====================

function bindViewEvents() {
  const root = session.viewEl;
  if (!root) return;

  // 1. 左上角斜向收起：录音不中断，回到主页并显示状态胶囊
  root.querySelector('#rec-btn-minimize').addEventListener('click', () => {
    syncNotesFromDOM();
    session.viewEl = null;
    session.ctx?.navigate?.('home');
    setTimeout(updatePortalWidgets, 60);
  });

  // 2. 标题修改
  const titleInput = root.querySelector('#rec-title-input');
  titleInput.addEventListener('input', () => {
    session.title = titleInput.value;
  });

  // 3. 顶栏更多菜单
  const moreBtn = root.querySelector('#rec-btn-more');
  const moreMenu = root.querySelector('#rec-more-menu');
  const langPopover = root.querySelector('#rec-lang-popover');

  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    langPopover.classList.add('hidden');
    moreMenu.classList.toggle('hidden');
  });

  moreMenu.addEventListener('click', (e) => {
    const action = e.target.closest('[data-more]')?.dataset.more;
    if (!action) return;
    moreMenu.classList.add('hidden');
    if (action === 'retry-mic') {
      startRealRecording();
    } else if (action === 'toggle-src-lang') {
      session.sourceLang = session.sourceLang === 'zh-CN' ? 'en-US' : 'zh-CN';
      session.ctx?.showToast?.(`原声识别已切换为：${session.sourceLang === 'zh-CN' ? '中文' : 'English'}`);
      if (session.liveTranscribe && session.status === 'recording') {
        startLiveTranscription();
      }
      syncAllDynamicUI();
    } else if (action === 'discard') {
      if (confirm('确定放弃本次录音吗？未保存的音频和笔记将会丢弃。')) {
        discardRecording();
      }
    }
  });

  // 4. 实时转录 / 翻译 / 语言切换（事件委托，兼容展开与紧凑两套顶栏）
  root.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-toggle]');
    if (!toggleBtn) {
      if (!e.target.closest('#rec-lang-popover') && !e.target.closest('#rec-more-menu')) {
        langPopover.classList.add('hidden');
        moreMenu.classList.add('hidden');
      }
      return;
    }

    const kind = toggleBtn.dataset.toggle;
    if (kind === 'live') {
      session.liveTranscribe = !session.liveTranscribe;
      if (session.liveTranscribe && session.status === 'recording') {
        startLiveTranscription();
      } else {
        stopLiveTranscription();
      }
      syncAllDynamicUI();
    } else if (kind === 'translate') {
      session.translateEnabled = !session.translateEnabled;
      syncAllDynamicUI();
      renderFloatingCaptionContent();
    } else if (kind === 'lang-menu') {
      e.stopPropagation();
      moreMenu.classList.add('hidden');
      langPopover.classList.toggle('hidden');
      syncLangPopoverUI();
    }
  });

  // 语言浮层选择
  langPopover.addEventListener('click', (e) => {
    const srcBtn = e.target.closest('[data-src-lang]');
    if (srcBtn) {
      session.sourceLang = srcBtn.dataset.srcLang;
      if (session.liveTranscribe && session.status === 'recording') {
        startLiveTranscription();
      }
      syncAllDynamicUI();
      syncLangPopoverUI();
      return;
    }
    const tgtBtn = e.target.closest('[data-target-lang]');
    if (tgtBtn) {
      session.targetLang = tgtBtn.dataset.targetLang;
      langPopover.classList.add('hidden');
      syncAllDynamicUI();
    }
  });

  // 5. 旗帜打点：按压反馈 -> 恢复，同时向笔记区插入带时间戳的 🚩 胶囊
  const flagBtn = root.querySelector('#rec-btn-flag');
  flagBtn.addEventListener('click', () => {
    const timeSec = Math.floor(session.elapsedMs / 1000);
    const timeLabel = formatShortTime(timeSec);
    session.flags.push({
      id: `flg_${Date.now()}`,
      timeSec,
      timeLabel,
      createdAt: Date.now()
    });

    // 短暂按压高亮反馈后弹回
    flagBtn.classList.remove('bg-neutral-500/10', 'text-black');
    flagBtn.classList.add('bg-neutral-900', 'text-white', 'scale-95');
    setTimeout(() => {
      flagBtn.classList.remove('bg-neutral-900', 'text-white', 'scale-95');
      flagBtn.classList.add('bg-neutral-500/10', 'text-black');
    }, 220);

    insertFlagChipIntoNotes(timeLabel);
    session.ctx?.showToast?.(`已打点标记 ${timeLabel}`);
  });

  // 6. 上传图片 / 拍照插图
  const imgInput = root.querySelector('#rec-input-img');
  const camInput = root.querySelector('#rec-input-camera');
  root.querySelector('#rec-btn-upload-img').addEventListener('click', () => imgInput.click());
  root.querySelector('#rec-btn-camera').addEventListener('click', () => camInput.click());

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      const timeLabel = formatShortTime(Math.floor(session.elapsedMs / 1000));
      session.attachments.push({
        id: `att_${Date.now()}`,
        timeLabel,
        dataUrl,
        name: file.name
      });
      if (!session.notesOpen) {
        session.notesOpen = true;
      }
      syncAllDynamicUI();
      session.ctx?.showToast?.(`已插入图片 (${timeLabel})`);
    } catch {
      session.ctx?.showToast?.('图片读取失败');
    }
  };
  imgInput.addEventListener('change', handleImagePick);
  camInput.addEventListener('change', handleImagePick);

  // 7. 打开 / 收起我的笔记
  root.querySelector('#rec-btn-notes').addEventListener('click', () => {
    session.notesOpen = !session.notesOpen;
    syncAllDynamicUI();
    if (session.notesOpen) {
      setTimeout(() => root.querySelector('#rec-notes-editor')?.focus(), 50);
    }
  });
  root.querySelector('#rec-btn-close-notes').addEventListener('click', () => {
    session.notesOpen = false;
    syncAllDynamicUI();
  });

  // 8. 笔记抽屉上下拖拽伸缩高度
  const dragBar = root.querySelector('#rec-notes-dragbar');
  const notesDrawer = root.querySelector('#rec-notes-drawer');
  let dragStartY = 0;
  let startHeight = session.notesHeight;

  const onDragMove = (e) => {
    const dy = dragStartY - e.clientY;
    const nextH = Math.max(120, Math.min(390, startHeight + dy));
    session.notesHeight = nextH;
    notesDrawer.style.height = `${nextH}px`;
  };
  const onDragEnd = () => {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
  };
  dragBar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#rec-btn-close-notes')) return;
    dragStartY = e.clientY;
    startHeight = session.notesHeight;
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
  });

  // 9. 笔记编辑区实时同步
  const editor = root.querySelector('#rec-notes-editor');
  editor.addEventListener('input', syncNotesFromDOM);

  // 10. 虚拟键盘点击也可真实打字（同时完全兼容实体键盘输入）
  root.querySelector('#rec-virtual-keyboard').addEventListener('mousedown', (e) => {
    e.preventDefault(); // 防止抢走编辑区焦点
  });
  root.querySelector('#rec-virtual-keyboard').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vkey]');
    if (!btn) return;
    const key = btn.dataset.vkey;
    editor.focus();
    if (key === 'SPACE') {
      document.execCommand('insertText', false, ' ');
    } else if (key === 'ENTER') {
      document.execCommand('insertLineBreak');
    } else if (key === 'BACKSPACE') {
      document.execCommand('delete');
    } else if (key.length === 1) {
      document.execCommand('insertText', false, key.toLowerCase());
    }
    syncNotesFromDOM();
  });

  // 11. 字幕滚动监听 & 底部正中回底箭头
  const scrollBox = root.querySelector('#rec-transcript-scroll');
  const scrollBtn = root.querySelector('#rec-btn-scroll-bottom');

  scrollBox.addEventListener('scroll', () => {
    const distFromBottom = scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight;
    const isAtBottom = distFromBottom <= 28;
    session.autoScroll = isAtBottom;
    scrollBtn.classList.toggle('hidden', isAtBottom || session.transcript.length === 0);
  });

  scrollBtn.addEventListener('click', () => {
    session.autoScroll = true;
    scrollBox.scrollTo({ top: scrollBox.scrollHeight, behavior: 'smooth' });
    scrollBtn.classList.add('hidden');
  });

  // 12. 录音控制条：悬浮字幕 / 暂停继续 / 结束
  root.querySelector('#rec-btn-float-cc').addEventListener('click', () => {
    session.floatingCaptionOpen = !session.floatingCaptionOpen;
    syncAllDynamicUI();
    updatePortalWidgets();
  });

  root.querySelector('#rec-btn-pause').addEventListener('click', togglePauseResume);

  const stopModal = root.querySelector('#rec-stop-modal');
  root.querySelector('#rec-btn-stop').addEventListener('click', () => {
    stopModal.classList.remove('hidden');
  });
  root.querySelector('#rec-modal-cancel').addEventListener('click', () => {
    stopModal.classList.add('hidden');
  });
  root.querySelector('#rec-modal-confirm').addEventListener('click', () => {
    stopModal.classList.add('hidden');
    finishAndSaveRecording();
  });
}

// ==================== UI 局部刷新与笔记插锚点 ====================

function syncAllDynamicUI() {
  const root = session.viewEl;
  if (!root) return;

  // 1. 笔记展开 / 收起时的顶部折叠联动
  root.querySelector('#rec-title-wrap').classList.toggle('hidden', session.notesOpen);
  root.querySelector('#rec-expanded-header').classList.toggle('hidden', session.notesOpen);

  const compactToggles = root.querySelector('#rec-compact-toggles');
  compactToggles.classList.toggle('hidden', !session.notesOpen);
  compactToggles.classList.toggle('flex', session.notesOpen);

  root.querySelector('#rec-notes-drawer').classList.toggle('hidden', !session.notesOpen);
  root.querySelector('#rec-virtual-keyboard').classList.toggle('hidden', !session.notesOpen);

  // 2. 重绘顶栏开关视觉态（保持双份开关同步）
  root.querySelector('#rec-compact-toggles').innerHTML = renderToggleControlsHTML(true);
  root.querySelector('#rec-full-toggles').innerHTML = renderToggleControlsHTML(false);

  const moreSrc = root.querySelector('#rec-more-src-lang');
  if (moreSrc) moreSrc.textContent = session.sourceLang === 'zh-CN' ? '中文' : '英文';

  // 3. 「笔」按钮高亮态（笔记面板打开时保持深色按住态）
  const penBtn = root.querySelector('#rec-btn-notes');
  if (session.notesOpen) {
    penBtn.className = 'w-10 h-10 rounded-full bg-neutral-900 text-white shadow-sm flex items-center justify-center active:scale-95 transition';
  } else {
    penBtn.className = 'w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center active:scale-95 transition';
  }

  // 4. 悬浮字幕按钮高亮态
  const ccBtn = root.querySelector('#rec-btn-float-cc');
  if (session.floatingCaptionOpen) {
    ccBtn.className = 'w-8 h-8 rounded-lg bg-neutral-900 text-white flex items-center justify-center active:scale-95 transition shrink-0';
  } else {
    ccBtn.className = 'w-8 h-8 rounded-lg bg-neutral-200/80 text-neutral-800 hover:bg-neutral-300/80 flex items-center justify-center active:scale-95 transition shrink-0';
  }

  // 5. 暂停 / 继续按钮文案
  const pauseBtn = root.querySelector('#rec-btn-pause');
  if (session.status === 'paused') {
    pauseBtn.textContent = '继续';
    pauseBtn.className = 'h-8 px-3.5 rounded-xl bg-neutral-900 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  } else if (session.status === 'error') {
    pauseBtn.textContent = '重试';
    pauseBtn.className = 'h-8 px-3.5 rounded-xl bg-amber-500 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  } else {
    pauseBtn.textContent = '暂停';
    pauseBtn.className = 'h-8 px-3.5 rounded-xl bg-stone-300 hover:bg-stone-300/80 text-black text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  }

  updateTimerTextDOM();
  renderWaveformDOM();
  renderTranscriptDOM();
  renderAttachmentsDOM();
  updateNotesCounterDOM();
}

function syncLangPopoverUI() {
  const root = session.viewEl;
  if (!root) return;
  root.querySelectorAll('[data-src-lang]').forEach((btn) => {
    const active = btn.dataset.srcLang === session.sourceLang;
    btn.className = active
      ? 'py-1 rounded-lg border border-neutral-900 bg-neutral-900 text-white font-medium text-center'
      : 'py-1 rounded-lg border border-neutral-200 text-neutral-700 hover:bg-neutral-50 text-center';
  });
  root.querySelectorAll('[data-target-lang]').forEach((btn) => {
    const active = btn.dataset.targetLang === session.targetLang;
    btn.className = active
      ? 'py-1 rounded-lg border border-neutral-900 bg-neutral-900 text-white font-medium text-center'
      : 'py-1 rounded-lg border border-neutral-200 text-neutral-700 hover:bg-neutral-50 text-center';
  });
}

function updateTimerTextDOM() {
  const el = session.viewEl?.querySelector('#rec-timer');
  if (el) el.textContent = formatTimer(session.elapsedMs);
}

function renderWaveformDOM() {
  const wrap = session.viewEl?.querySelector('#rec-waveform');
  if (!wrap) return;
  const bars = wrap.querySelectorAll('[data-bar]');
  bars.forEach((bar, i) => {
    const h = session.status === 'recording' ? (session.barHeights[i] || 3) : 3;
    bar.style.height = `${h}px`;
    bar.className = `w-[2.5px] rounded-full transition-all duration-75 ${
      session.status === 'recording'
        ? (i < 2 ? 'bg-neutral-400' : 'bg-neutral-900')
        : 'bg-neutral-400/60'
    }`;
  });
}

function renderTranscriptDOM() {
  const scrollBox = session.viewEl?.querySelector('#rec-transcript-scroll');
  if (!scrollBox) return;

  const parts = [];

  // 麦克风权限或硬件异常提示卡
  if (session.status === 'error' && session.errorMsg) {
    parts.push(`
      <div class="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex flex-col gap-2">
        <div>${escapeHtml(session.errorMsg)}</div>
        <button id="rec-inline-retry-mic" class="self-start px-3 py-1 rounded-lg bg-red-600 text-white font-medium">重新授权录音</button>
      </div>
    `);
  }

  // 实时语音识别网络提示（后台仍在无损录音）
  if (session.speechBlockedReason && session.liveTranscribe) {
    parts.push(`
      <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 leading-relaxed flex items-start justify-between gap-2">
        <span>${escapeHtml(session.speechBlockedReason)}</span>
        <button id="rec-inline-retry-speech" class="shrink-0 px-2 py-0.5 rounded bg-amber-200/80 text-amber-900 font-medium">重试</button>
      </div>
    `);
  }

  // 已识别的逐字稿段落
  session.transcript.forEach((seg) => {
    parts.push(`
      <div class="text-xs text-neutral-900 leading-5">
        <div class="text-[11px] text-neutral-500 mb-0.5">[${escapeHtml(seg.start)}] ${escapeHtml(seg.speaker)}</div>
        <div class="text-neutral-900">${escapeHtml(seg.text)}</div>
        ${session.translateEnabled ? (
          seg.translation
            ? `<div class="text-neutral-600 mt-0.5">${escapeHtml(seg.translation)}</div>`
            : (seg.translating ? `<div class="text-neutral-400 text-[11px] mt-0.5">翻译中...</div>` : '')
        ) : ''}
      </div>
    `);
  });

  // 正在说话的实时流式临时句
  if (session.interimText) {
    parts.push(`
      <div class="text-xs text-neutral-500 italic leading-5">
        <span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1.5 align-middle"></span>
        ${escapeHtml(session.interimText)}
      </div>
    `);
  }

  // 刚进页暂无字幕时的轻量聆听提示
  if (parts.length === 0) {
    if (!session.liveTranscribe) {
      parts.push(`<div class="pt-10 text-center text-xs text-neutral-400">实时转录已关闭，正在后台静默录音...</div>`);
    } else if (session.status === 'paused') {
      parts.push(`<div class="pt-10 text-center text-xs text-neutral-400">录音已暂停，点击下方「继续」恢复录制</div>`);
    } else {
      parts.push(`
        <div class="pt-10 flex flex-col items-center gap-2 text-xs text-neutral-400">
          <span class="inline-flex items-center gap-1.5 text-neutral-600">
            <span class="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span>
            正在录音并聆听（当前识别：${session.sourceLang === 'zh-CN' ? '中文' : 'English'}）
          </span>
          <span class="text-[11px] text-neutral-400">开始说话后，实时逐字稿将显示在这里</span>
        </div>
      `);
    }
  }

  scrollBox.innerHTML = parts.join('');

  scrollBox.querySelector('#rec-inline-retry-mic')?.addEventListener('click', startRealRecording);
  scrollBox.querySelector('#rec-inline-retry-speech')?.addEventListener('click', () => {
    session.speechErrorCount = 0;
    session.speechBlockedReason = '';
    startLiveTranscription();
  });

  if (session.autoScroll) {
    scrollBox.scrollTop = scrollBox.scrollHeight;
  }
}

function insertFlagChipIntoNotes(timeLabel) {
  const chipHtml = `<div class="my-1 flex items-center gap-1.5"><span contenteditable="false" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200 text-neutral-900 text-[11px] font-medium select-none">${svgFlag(11)}<span>${timeLabel}</span></span><span>&nbsp;</span></div>`;

  const editor = session.viewEl?.querySelector('#rec-notes-editor');
  if (editor) {
    editor.insertAdjacentHTML('beforeend', chipHtml);
    syncNotesFromDOM();
    // 滚动到最新插入的旗帜处
    editor.parentElement.scrollTop = editor.parentElement.scrollHeight;
  } else {
    session.noteHtml += chipHtml;
    session.notePlainText = `${session.notePlainText}\n[🚩 ${timeLabel}] `.trim();
  }
  updateNotesCounterDOM();
}

function syncNotesFromDOM() {
  const editor = session.viewEl?.querySelector('#rec-notes-editor');
  if (!editor) return;
  session.noteHtml = editor.innerHTML;
  session.notePlainText = (editor.innerText || '').trim();
  updateNotesCounterDOM();
}

function updateNotesCounterDOM() {
  const badge = session.viewEl?.querySelector('#rec-notes-count');
  if (!badge) return;
  const fCount = session.flags.length;
  const aCount = session.attachments.length;
  const labels = [];
  if (fCount) labels.push(`${fCount} 标记`);
  if (aCount) labels.push(`${aCount} 图片`);
  badge.textContent = labels.join(' · ');
}

function renderAttachmentsDOM() {
  const row = session.viewEl?.querySelector('#rec-attachments-row');
  if (!row) return;
  if (session.attachments.length === 0) {
    row.classList.add('hidden');
    row.classList.remove('flex');
    row.innerHTML = '';
    return;
  }

  row.classList.remove('hidden');
  row.classList.add('flex');
  row.innerHTML = session.attachments.map((att) => `
    <div class="relative w-16 h-16 rounded-lg overflow-hidden border border-black/10 shrink-0 group">
      <img src="${att.dataUrl}" alt="${escapeAttr(att.name)}" class="w-full h-full object-cover" />
      <span class="absolute left-0.5 bottom-0.5 px-1 rounded bg-black/65 text-white text-[9px]">${att.timeLabel}</span>
      <button data-remove-att="${att.id}" class="absolute right-0.5 top-0.5 w-4 h-4 rounded-full bg-black/70 text-white text-[10px] leading-none flex items-center justify-center">×</button>
    </div>
  `).join('');

  row.querySelectorAll('[data-remove-att]').forEach((btn) => {
    btn.addEventListener('click', () => {
      session.attachments = session.attachments.filter((a) => a.id !== btn.dataset.removeAtt);
      renderAttachmentsDOM();
      updateNotesCounterDOM();
    });
  });
}

// ==================== 全局悬浮层（悬浮字幕 + 跨页录音指示器） ====================

function ensurePortalMounted() {
  if (!session.portalRoot) {
    const portal = document.createElement('div');
    portal.id = 'hynote-recording-portal';
    portal.style.cssText = 'position:fixed;pointer-events:none;z-index:9999;overflow:hidden;';
    portal.innerHTML = `
      <!-- A. 可拖拽深色悬浮字幕窗（参考 Notta，跨页常驻） -->
      <div id="hynote-float-caption" class="hidden absolute pointer-events-auto rounded-2xl bg-neutral-950/85 backdrop-blur-md text-white shadow-2xl border border-white/15 flex flex-col overflow-hidden" style="width:248px;">
        <div id="hynote-fc-drag" class="h-7 px-2.5 flex items-center justify-between bg-white/5 cursor-grab active:cursor-grabbing touch-none shrink-0">
          <div class="flex items-center gap-1.5 text-[10px] text-white/75">
            <span class="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
            <span>悬浮字幕</span>
          </div>
          <div class="flex items-center gap-1">
            <button id="hynote-fc-size" title="切换大小" class="w-5 h-5 rounded hover:bg-white/15 flex items-center justify-center text-white/80">
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5"/></svg>
            </button>
            <button id="hynote-fc-close" title="关闭悬浮字幕" class="w-5 h-5 rounded hover:bg-white/15 flex items-center justify-center text-white/80 text-xs">×</button>
          </div>
        </div>
        <div id="hynote-fc-body" class="px-3 py-2 text-[12px] leading-5 max-h-[112px] overflow-y-auto space-y-1.5"></div>
      </div>

      <!-- B. 跨页后台录音指示器（在主页时：左下角录音中胶囊；在其他页面时：可拖拽悬浮红点计时球） -->
      <div id="hynote-bg-home-pill" class="hidden absolute left-4 bottom-[22px] pointer-events-auto cursor-pointer h-11 px-4 rounded-full bg-rose-50 border border-rose-200 shadow-lg flex items-center gap-2 text-rose-600 hover:bg-rose-100 active:scale-95 transition">
        <span class="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse"></span>
        <span id="hynote-bg-home-time" class="text-[13px] font-bold tabular-nums">00:00</span>
        <span class="text-[11px] font-medium text-rose-500">录音中</span>
      </div>

      <div id="hynote-bg-float-orb" class="hidden absolute pointer-events-auto cursor-grab active:cursor-grabbing touch-none h-10 px-3 rounded-full bg-red-600 text-white shadow-[0_6px_20px_rgba(220,38,38,0.45)] border-2 border-white flex items-center gap-1.5 select-none">
        <span class="w-2 h-2 rounded-full bg-white animate-pulse"></span>
        <span id="hynote-bg-orb-time" class="text-xs font-bold tabular-nums">00:00</span>
      </div>
    `;
    document.body.appendChild(portal);
    session.portalRoot = portal;

    bindPortalEvents();
    window.addEventListener('resize', syncPortalBounds);
    window.addEventListener('scroll', syncPortalBounds, true);
  }
  syncPortalBounds();
}

function syncPortalBounds() {
  if (!session.portalRoot || !session.shellEl) return;
  const rect = session.shellEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  session.portalRoot.style.left = `${rect.left}px`;
  session.portalRoot.style.top = `${rect.top}px`;
  session.portalRoot.style.width = `${rect.width}px`;
  session.portalRoot.style.height = `${rect.height}px`;
}

function bindPortalEvents() {
  const p = session.portalRoot;
  if (!p) return;

  // 1. 悬浮字幕窗拖拽 & 大小切换 & 关闭
  const fcBox = p.querySelector('#hynote-float-caption');
  const fcDrag = p.querySelector('#hynote-fc-drag');
  const fcBody = p.querySelector('#hynote-fc-body');

  makeElementDraggable(fcBox, fcDrag, session.floatingCaptionPos);

  p.querySelector('#hynote-fc-size').addEventListener('click', () => {
    session.floatingCaptionExpanded = !session.floatingCaptionExpanded;
    fcBox.style.width = session.floatingCaptionExpanded ? '340px' : '248px';
    fcBody.style.maxHeight = session.floatingCaptionExpanded ? '200px' : '112px';
  });

  p.querySelector('#hynote-fc-close').addEventListener('click', () => {
    session.floatingCaptionOpen = false;
    syncAllDynamicUI();
    updatePortalWidgets();
  });

  // 2. 主页左下角「正在录音」胶囊：点击回到录音页
  p.querySelector('#hynote-bg-home-pill').addEventListener('click', () => {
    session.ctx?.navigate?.('recording');
  });

  // 3. 其他页面的悬浮红点球：支持拖拽，轻点回到录音页
  const orb = p.querySelector('#hynote-bg-float-orb');
  makeElementDraggable(orb, orb, session.floatingOrbPos, () => {
    session.ctx?.navigate?.('recording');
  });
}

function makeElementDraggable(targetEl, handleEl, posObj, onPureClick = null) {
  let startX = 0;
  let startY = 0;
  let origX = 0;
  let origY = 0;
  let moved = false;

  const onMove = (e) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const maxW = (session.portalRoot?.clientWidth || 384) - targetEl.offsetWidth - 8;
    const maxH = (session.portalRoot?.clientHeight || 874) - targetEl.offsetHeight - 8;
    posObj.x = Math.max(8, Math.min(maxW, origX + dx));
    posObj.y = Math.max(46, Math.min(maxH, origY + dy));
    targetEl.style.left = `${posObj.x}px`;
    targetEl.style.top = `${posObj.y}px`;
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (!moved && onPureClick) onPureClick();
  };

  handleEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    origX = posObj.x;
    origY = posObj.y;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}

function bindGlobalHashWatcher() {
  if (session.hashListenerBound) return;
  session.hashListenerBound = true;
  window.addEventListener('hashchange', () => {
    if (!isOnRecordingRoute()) {
      session.viewEl = null;
    }
    setTimeout(updatePortalWidgets, 40);
  });
}

function isOnRecordingRoute() {
  const hash = (window.location.hash || '').split('?')[0];
  return hash === '#recording';
}

function isOnHomeRoute() {
  const hash = (window.location.hash || '').split('?')[0];
  return hash === '' || hash === '#' || hash === '#home';
}

function updatePortalWidgets() {
  if (!session.portalRoot) return;
  syncPortalBounds();

  const fcBox = session.portalRoot.querySelector('#hynote-float-caption');
  const homePill = session.portalRoot.querySelector('#hynote-bg-home-pill');
  const floatOrb = session.portalRoot.querySelector('#hynote-bg-float-orb');

  // 1. 悬浮字幕窗（开启即跨页常驻）
  const showFC = session.active && session.floatingCaptionOpen;
  fcBox.classList.toggle('hidden', !showFC);
  if (showFC) {
    fcBox.style.left = `${session.floatingCaptionPos.x}px`;
    fcBox.style.top = `${session.floatingCaptionPos.y}px`;
    renderFloatingCaptionContent();
  }

  // 2. 跨页录音指示器（仅在离开 #recording 时显示）
  const showBg = session.active && !isOnRecordingRoute();
  const onHome = isOnHomeRoute();

  homePill.classList.toggle('hidden', !(showBg && onHome));
  floatOrb.classList.toggle('hidden', !(showBg && !onHome));

  if (showBg && !onHome) {
    floatOrb.style.left = `${session.floatingOrbPos.x}px`;
    floatOrb.style.top = `${session.floatingOrbPos.y}px`;
  }

  updatePortalTimerText();
}

function updatePortalTimerText() {
  if (!session.portalRoot || !session.active) return;
  const label = formatShortTime(Math.floor(session.elapsedMs / 1000));
  const hTime = session.portalRoot.querySelector('#hynote-bg-home-time');
  const oTime = session.portalRoot.querySelector('#hynote-bg-orb-time');
  if (hTime) hTime.textContent = label;
  if (oTime) oTime.textContent = label;
}

function renderFloatingCaptionContent() {
  const body = session.portalRoot?.querySelector('#hynote-fc-body');
  if (!body || !session.floatingCaptionOpen) return;

  const recent = session.transcript.slice(-3);
  const rows = recent.map((s) => `
    <div>
      <div class="text-white/95">${escapeHtml(s.text)}</div>
      ${session.translateEnabled && s.translation ? `<div class="text-emerald-300/90 text-[11px]">${escapeHtml(s.translation)}</div>` : ''}
    </div>
  `);

  if (session.interimText) {
    rows.push(`<div class="text-white/60 italic">${escapeHtml(session.interimText)}</div>`);
  }

  if (rows.length === 0) {
    rows.push(`<div class="text-white/50 text-[11px]">等待语音输入中...</div>`);
  }

  body.innerHTML = rows.join('');
  body.scrollTop = body.scrollHeight;
}

// ==================== 工具函数与图标 SVG ====================

function formatTimer(ms) {
  const totalMs = Math.max(0, Math.floor(ms || 0));
  const mins = String(Math.floor(totalMs / 60000)).padStart(2, '0');
  const secs = String(Math.floor((totalMs % 60000) / 1000)).padStart(2, '0');
  const cs = String(Math.floor((totalMs % 1000) / 10)).padStart(2, '0');
  return `${mins}:${secs}.${cs}`;
}

function formatShortTime(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec || 0));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatChineseDate(ts) {
  const d = new Date(ts || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}

function compressImageToDataUrl(file, maxW = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx2d = canvas.getContext('2d');
        ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function svgSwitch(on, compact) {
  const w = compact ? 26 : 30;
  const h = compact ? 15 : 17;
  const r = compact ? 6 : 6.8;
  const cx = on ? w - r - 1.5 : r + 1.5;
  const cy = h / 2;
  const bg = on ? '#34C759' : '#D1D5DB';
  return `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">
      <rect width="${w}" height="${h}" rx="${h / 2}" fill="${bg}"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="white"/>
    </svg>
  `;
}

function svgMinimize() {
  return `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 7.5L15.75 2.25"/><path d="M15 7.5H10.5V3"/><path d="M2.25 15.75L7.5 10.5"/><path d="M3 10.5H7.5V15"/></svg>`;
}

function svgMoreDots() {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
}

function svgFlag(size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 23 23" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20.5V3.8c0-.5.2-.9.6-1.1 1-.7 2.2-1 3.4-1 2.8 0 4.6 1.9 6.8 1.9 1.2 0 2.1-.2 2.8-.8.7-.5 1.5 0 1.5.9v9.5c0 .4-.2.8-.5 1.1-1 .7-2.2 1-3.4 1-2.8 0-4.6-1.9-7.4-1.9-1.4 0-2.7.5-3.8 1.4"/></svg>`;
}

function svgUploadImage() {
  return `<svg width="20" height="20" viewBox="0 0 23 23" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10 20H4.8A2 2 0 0 1 2.9 18V4.8a2 2 0 0 1 1.9-1.9H18a2 2 0 0 1 2 1.9V14.2l-3-3a2 2 0 0 0-2.8 0L5.8 20"/><path d="M13.5 18.5l2.7-2.7 2.8 2.7M16.2 21v-5.2"/><circle cx="8.6" cy="8.6" r="1.9"/></svg>`;
}

function svgCamera() {
  return `<svg width="20" height="20" viewBox="0 0 23 23" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.3 3.8c.7 0 1.3.4 1.7 1l.5.9c.3.6 1 1 1.7 1H19a2 2 0 0 1 2 1.9v8.6a2 2 0 0 1-2 1.9H3.8a2 2 0 0 1-1.9-1.9V8.6a2 2 0 0 1 1.9-1.9h1.9c.7 0 1.4-.4 1.7-1l.5-.9c.4-.6 1-1 1.7-1h3.7z"/><circle cx="11.4" cy="12.4" r="2.9"/></svg>`;
}

function svgPen() {
  return `<svg width="19" height="19" viewBox="0 0 23 23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12.4 20H20"/><path d="M14.3 4.8l3.8 3.8"/><path d="M20.2 6.5a2.7 2.7 0 0 0-3.8-3.8L3.7 15.4c-.3.3-.5.7-.6 1.1L1.9 20.4a.5.5 0 0 0 .6.6l4-1.3c.4-.1.8-.3 1.1-.6L20.2 6.5z"/></svg>`;
}

function svgFloatingCaptionIcon() {
  return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 11h4M13 11h4M7 15h6M15 15h2"/></svg>`;
}

function svgArrowDownSmall() {
  return `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v10M4 9l4 4 4-4"/></svg>`;
}

function svgChevronDown() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
}

function svgSignal() {
  return `<svg width="16" height="11" viewBox="0 0 18 11" fill="currentColor"><rect x="0" y="6.5" width="3" height="4.5" rx="1"/><rect x="4.8" y="4.5" width="3" height="6.5" rx="1"/><rect x="9.5" y="2.3" width="3" height="8.7" rx="1"/><rect x="14.2" y="0" width="3" height="11" rx="1"/></svg>`;
}

function svgWifi() {
  return `<svg width="15" height="11" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M1.5 4.2a9.5 9.5 0 0 1 13 0"/><path d="M4.2 7a5.8 5.8 0 0 1 7.6 0"/><circle cx="8" cy="10.2" r="1.1" fill="currentColor" stroke="none"/></svg>`;
}

function svgBattery() {
  return `<svg width="24" height="12" viewBox="0 0 25 12" fill="none"><rect x="0.8" y="1" width="20.5" height="10" rx="2.5" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><rect x="2.6" y="2.8" width="16.8" height="6.4" rx="1.2" fill="currentColor"/><path d="M22.8 4.2v3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.5"/></svg>`;
}