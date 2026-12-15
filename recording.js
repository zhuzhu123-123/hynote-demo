/**
 * HyNote 录音中模块 (recording.js) — V2 精修版
 * 工程契约入口：export async function renderRecording(container, ctx)
 *
 * 本版核心更新：
 * 1. 全页统一 20px (px-5) 左右对齐基准线：状态栏、顶栏、日期、开关条、四功能圆钮、字幕区严丝合缝对齐。
 * 2. 可控交互滚动条：隐藏系统粗滚动条，改用自研 iOS 风格悬浮细条（平时 3px，悬停或点中拖动时自动变宽至 8px，支持直接按住拉进度）。
 * 3. 红蓝点分工：新录制保存时 hasRedDot: false（红点仅代表待办），isUnread: true（蓝点代表未读新文件）。
 * 4. 笔记区修复：旗帜锚点改为行内元素，彻底修复插旗帜后按回车没反应的 Bug；锁定纵向滚动、禁止左右滑动。
 * 5. 后台录音胶囊全站统一：在录音页不显示；收起后无论在主页还是其他二级页，均固定在左下角与主页录音胶囊重合的位置，点击直达录音页。
 * 6. Notta 风格悬浮字幕：点录音条无框带字「悬浮字幕」按钮即刻弹出；尺寸严格固定（默认 230×126px，最小 180×96px，最大 356×260px），
 *    绝不随文字多少自行变形；支持底部左右双角拖拽缩放、拖到左右边缘自动贴边收起、悬停/轻点显示右上角关闭与正中返回录音页按钮。
 *
 * =========================================================================
 * 【备选方案 A 备忘：定时切片直连 Gemini / Groq（当 2B 浏览器语音识别在当前网络不可用时切换）】
 * -------------------------------------------------------------------------
 * 适用场景：Chrome/Edge 原生 SpeechRecognition 依赖 Google 语音服务；若无稳定代理或出现
 *           network / service-not-allowed 报错导致不出字，可启用本方案替代 2B。
 * 实现思路：
 *   1. 将下方 LIVE_TRANSCRIBE_MODE 改为 'chunk-api'，并启用 startChunkedApiTranscription()。
 *   2. 主 MediaRecorder 保持全程无损连续录制；另起一个 8~10 秒切片录制器，每段结束后生成独立
 *      WebM Blob 调 ctx.api.transcribeAudio(sliceBlob)，将文字写入 session.transcript 并异步翻译。
 * =========================================================================
 */

const LIVE_TRANSCRIBE_MODE = 'web-speech'; // 'web-speech' (2B) | 'chunk-api' (备选方案 A)

const FC_MIN_W = 180;
const FC_MIN_H = 96;
const FC_MAX_W = 356;
const FC_MAX_H = 260;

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

  // 实时音波（8 根紧凑短音波，给「悬浮字幕」留足空间）
  audioCtx: null,
  analyser: null,
  freqData: null,
  waveRafId: null,
  barHeights: [3, 6, 11, 15, 9, 13, 7, 4],

  // 2B 实时语音识别
  recognition: null,
  speechRestartTimer: null,
  speechErrorCount: 0,
  speechBlockedReason: '',

  // 顶部开关与语言配置
  liveTranscribe: true,
  translateEnabled: true,
  sourceLang: 'zh-CN',
  targetLang: '中文',

  // 字幕与笔记内容
  transcript: [],
  interimText: '',
  flags: [],
  attachments: [],
  noteHtml: '',
  notePlainText: '',

  // 界面状态
  notesOpen: false,
  notesHeight: 220,
  autoScroll: true,

  // Notta 风格悬浮字幕状态（固定尺寸，不随文字自变）
  floatingCaptionOpen: false,
  floatingCaptionDocked: null, // null | 'left' | 'right'
  floatingCaptionControlsVisible: false,
  floatingCaptionControlsTimer: null,
  floatingCaptionPos: { x: 138, y: 66 },
  floatingCaptionSize: { w: 230, h: 126 },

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

  ensureScopedStyles();
  ensurePortalMounted();
  bindGlobalHashWatcher();

  if (!session.active) {
    resetSessionData();
    session.active = true;
    session.noteId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    session.createdAt = Date.now();
    renderView(container);
    await startRealRecording();
  } else {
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
  session.notesHeight = 220;
  session.autoScroll = true;
  session.floatingCaptionOpen = false;
  session.floatingCaptionDocked = null;
  session.floatingCaptionPos = { x: 138, y: 66 };
  session.floatingCaptionSize = { w: 230, h: 126 };
  session.notifiedNoKeyForTranslate = false;
}

function ensureScopedStyles() {
  if (document.getElementById('hynote-rec-styles')) return;
  const style = document.createElement('style');
  style.id = 'hynote-rec-styles';
  style.textContent = `
    .hynote-hide-scrollbar {
      scrollbar-width: none;
      -ms-overflow-style: none;
    }
    .hynote-hide-scrollbar::-webkit-scrollbar {
      display: none;
    }
  `;
  document.head.appendChild(style);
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
    recorder.start(1000);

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
    if (session.status === 'error') startRealRecording();
    return;
  }

  if (session.status === 'recording') {
    if (session.mediaRecorder.state === 'recording') session.mediaRecorder.pause();
    session.elapsedMs += performance.now() - session.lastTickTs;
    session.status = 'paused';
    stopTimerLoop();
    stopLiveTranscription();
    session.barHeights = session.barHeights.map(() => 3);
    renderWaveformDOM();
  } else if (session.status === 'paused') {
    if (session.mediaRecorder.state === 'paused') session.mediaRecorder.resume();
    session.status = 'recording';
    session.lastTickTs = performance.now();
    startTimerLoop();
    if (session.liveTranscribe) startLiveTranscription();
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
      const next = [];
      for (let i = 0; i < 8; i++) {
        const val = session.freqData[i + 2] || 0;
        const h = Math.max(3, Math.min(18, Math.round((val / 255) * 18) + (val > 8 ? 2 : 0)));
        next.push(h);
      }
      session.barHeights = next;
      renderWaveformDOM();
    };
    tickWave();
  } catch {
    // ignore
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
        session.speechBlockedReason = '浏览器实时语音服务连接受阻（常见于无代理网络），后台真实录音不受影响；点击重试，或按代码顶部注释切换备选方案 A。';
      } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        session.speechBlockedReason = '实时语音识别权限被阻止，后台仍在正常录音。';
      } else {
        session.speechBlockedReason = `实时识别中断 (${event.error})，后台仍在正常录音。`;
      }
      renderTranscriptDOM();
    };

    rec.onend = () => {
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

function startChunkedApiTranscription() {
  /*
   * 备选方案 A（定时切片直连 Gemini / Groq）：
   * 1. 用 session.mediaStream 独立创建 sliceRecorder，每 9000ms stop 拿到完整小段 Blob 并重启；
   * 2. 调用 session.ctx.api.transcribeAudio(sliceBlob) 获取转写结果追加到 session.transcript；
   * 3. 刷新 renderTranscriptDOM() 与 renderFloatingCaptionContent()。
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
    // ignore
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
      hasRedDot: false,   // 红点严格只用于未完成待办
      isUnread: true,     // 蓝点代表新生成未读文件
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
  session.floatingCaptionDocked = null;
  updatePortalWidgets();
}

// ==================== 主界面渲染（全页统一 px-5 基准线） ====================

function renderView(container) {
  container.innerHTML = `
    <div id="rec-root" class="w-96 h-[874px] relative bg-neutral-100 flex flex-col overflow-hidden select-none font-['Noto_Sans_SC',system-ui,sans-serif]">
      <!-- 1. iOS 状态栏（左右 px-5 对齐基准） -->
      <div class="w-full h-11 px-5 pt-2 flex items-center justify-between shrink-0 bg-neutral-100">
        <span class="text-neutral-900 text-[15px] font-semibold tracking-tight">9:41</span>
        <div class="flex items-center gap-1.5 text-neutral-900">
          ${svgSignal()}
          ${svgWifi()}
          ${svgBattery()}
        </div>
      </div>

      <!-- 2. 顶栏（左右图标与 px-5 基准线齐平） -->
      <div id="rec-topbar" class="w-full h-10 px-5 flex items-center justify-between shrink-0 relative z-20">
        <button id="rec-btn-minimize" title="收起到后台录音" class="-ml-2 w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 active:scale-95 transition">
          ${svgMinimize()}
        </button>

        <!-- 折叠前：居中可编辑标题 -->
        <div id="rec-title-wrap" class="flex-1 flex items-center justify-center px-2">
          <input id="rec-title-input" type="text" value="${escapeAttr(session.title)}"
            class="w-44 text-center bg-transparent text-[16px] font-semibold text-neutral-900 focus:outline-none focus:bg-white/80 focus:ring-1 focus:ring-black/15 rounded-lg px-2 py-0.5 truncate" />
        </div>

        <!-- 展开笔记后：紧凑开关条上移至顶栏 -->
        <div id="rec-compact-toggles" class="hidden flex-1 items-center justify-center gap-1.5 px-1">
          ${renderToggleControlsHTML(true)}
        </div>

        <div class="relative -mr-2">
          <button id="rec-btn-more" title="更多操作" class="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 active:scale-95 transition">
            ${svgMoreDots()}
          </button>
          <div id="rec-more-menu" class="hidden absolute right-1 top-10 w-44 bg-white rounded-xl shadow-lg border border-black/10 py-1.5 z-50 text-xs text-neutral-800">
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

      <!-- 3. 默认态展开区：标题与日期居中，开关条居中收拢 -->
      <div id="rec-expanded-header" class="w-full shrink-0 flex flex-col items-center gap-2 px-5 pb-1">
        <div id="rec-date-text" class="w-full text-center text-xs text-neutral-500">${formatChineseDate(session.createdAt)}</div>
        <div id="rec-full-toggles" class="flex items-center justify-center gap-2">
          ${renderToggleControlsHTML(false)}
        </div>
      </div>

      <!-- 4. 四个功能圆钮（居中对齐，整体宽度略窄于上方开关条） -->
      <div class="w-[244px] mx-auto py-2.5 flex items-center justify-between shrink-0">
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

      <!-- 5. 实时转录字幕滚动区（左右 px-5 对齐 + 自研可点宽交互细滚动条 + 底部正中回底浮窗） -->
      <div class="flex-1 min-h-[84px] relative flex flex-col overflow-hidden">
<div id="rec-transcript-scroll" class="hynote-hide-scrollbar flex-1 overflow-y-auto overflow-x-hidden px-7 pt-1 pb-10 space-y-3.5">          <!-- 动态字幕内容 -->
        </div>

        <!-- 自研 iOS 风格交互滚动条：平时 3px 极细，悬停/点按拖动时变宽至 8px，右侧 20px 热区方便手势抓握 -->
        <div id="rec-scrollbar-zone" class="absolute right-0 top-1 bottom-2 w-5 z-10 touch-none cursor-pointer flex justify-end pr-[3px] select-none">
          <div id="rec-scrollbar-thumb" class="w-[3px] rounded-full bg-neutral-900/25 opacity-0 transition-[width,background-color,opacity] duration-150" style="height: 36px; transform: translateY(0px);"></div>
        </div>

        <!-- 回底箭头：严格浮窗在转录区最下面正中间，离开底部时出现 -->
        <button id="rec-btn-scroll-bottom" title="滑到最新录音字幕"
          class="hidden absolute bottom-2 left-1/2 -translate-x-1/2 z-10 h-7 px-3 rounded-full bg-white/95 border border-black/10 shadow-md text-neutral-800 text-[11px] font-medium flex items-center gap-1 hover:bg-white active:scale-95 transition">
          ${svgArrowDownSmall()}
          <span>最新字幕</span>
        </button>
      </div>

      <!-- 6. 可伸缩笔记面板（默认隐藏，点「笔」展开；仅纵向滚动，彻底禁止左右滑动） -->
      <div id="rec-notes-drawer" class="hidden w-full shrink-0 bg-white rounded-t-2xl border-t border-black/10 shadow-[0_-4px_18px_rgba(0,0,0,0.06)] flex flex-col overflow-hidden" style="height: ${session.notesHeight}px;">
        <div id="rec-notes-dragbar" class="w-full h-7 shrink-0 relative flex items-center justify-center cursor-ns-resize touch-none border-b border-neutral-100">
          <button id="rec-btn-close-notes" title="收起笔记" class="absolute left-2 top-0 h-7 w-8 flex items-center justify-center text-neutral-700 hover:text-black">
            ${svgChevronDown()}
          </button>
          <div class="w-16 h-1 rounded-full bg-neutral-400/60"></div>
          <span id="rec-notes-count" class="absolute right-3 text-[10px] text-neutral-400"></span>
        </div>

        <!-- 真实可打字/回车/插旗帜/插图笔记编辑区（禁横滚） -->
        <div id="rec-notes-scroll" class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 py-2.5 flex flex-col gap-2">
          <div id="rec-notes-editor" contenteditable="true"
            data-placeholder="边听边记关键点，点上方旗帜可插入时间戳锚点，按回车换行..."
            class="w-full flex-1 min-h-[84px] text-[13px] leading-6 text-neutral-900 focus:outline-none whitespace-pre-wrap break-all empty:before:content-[attr(data-placeholder)] empty:before:text-neutral-400 select-text"></div>
          <!-- 图片已直接融入上方正文编辑流 -->
        </div>
      </div>

      <!-- 7. 底部录音控制条（展开笔记时吸在虚拟键盘正上方；新增无框带字「悬浮字幕」按钮） -->
      <div id="rec-control-bar" class="w-full h-[58px] px-4 shrink-0 bg-neutral-100 border-t border-black/5 flex items-center justify-between gap-2 z-20">
        <!-- 精确计时 -->
        <div id="rec-timer" class="w-[66px] text-[15px] font-medium tabular-nums text-neutral-900 tracking-tight shrink-0">00:00.00</div>

        <!-- 紧凑实时音波 -->
        <div id="rec-waveform" class="w-[46px] h-6 flex items-center justify-center gap-[3px] shrink-0">
          ${session.barHeights.map((h, i) => `
            <span data-bar="${i}" class="w-[2.5px] rounded-full ${i < 2 ? 'bg-neutral-400' : 'bg-neutral-900'} transition-all duration-75" style="height:${h}px"></span>
          `).join('')}
        </div>

        <!-- 重做：无框放大图标 + 底部「悬浮字幕」文字 -->
        <button id="rec-btn-float-cc" title="开启/关闭悬浮字幕"
          class="px-1 py-0.5 flex flex-col items-center justify-center gap-0.5 text-neutral-700 hover:text-black active:scale-95 transition shrink-0">
          ${svgFloatingCaptionIcon()}
          <span class="text-[10px] leading-none font-medium whitespace-nowrap">悬浮字幕</span>
        </button>

        <!-- 暂停 / 继续 -->
        <button id="rec-btn-pause"
          class="h-8 px-3 rounded-xl bg-stone-300 hover:bg-stone-300/80 text-black text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0">
          暂停
        </button>

        <!-- 结束 -->
        <button id="rec-btn-stop"
          class="h-8 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0">
          结束
        </button>
      </div>

      <!-- 8. 手机虚拟键盘模拟区 -->
      <div id="rec-virtual-keyboard" class="hidden w-full shrink-0 bg-[#D1D5DB] pt-2 pb-1.5 px-1.5 select-none">
        ${renderVirtualKeyboardHTML()}
      </div>

      <!-- 9. 语言选择轻浮层 -->
      <div id="rec-lang-popover" class="hidden absolute right-5 top-[102px] w-48 bg-white rounded-xl shadow-xl border border-black/10 p-2.5 z-50 text-xs">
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

      <!-- 10. 结束录音二次确认弹窗 -->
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
    : 'h-7 px-2.5 bg-white rounded-xl border border-gray-200 inline-flex items-center gap-1.5 text-xs text-black shrink-0';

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

  // 1. 左上角斜向收起：录音不中断，回到主页并显示左下角动态录音胶囊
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

  // 3. 更多菜单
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
      if (session.liveTranscribe && session.status === 'recording') startLiveTranscription();
      syncAllDynamicUI();
    } else if (action === 'discard') {
      if (confirm('确定放弃本次录音吗？未保存的音频和笔记将会丢弃。')) {
        discardRecording();
      }
    }
  });

  // 4. 顶栏开关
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
      if (session.liveTranscribe && session.status === 'recording') startLiveTranscription();
      else stopLiveTranscription();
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

  langPopover.addEventListener('click', (e) => {
    const srcBtn = e.target.closest('[data-src-lang]');
    if (srcBtn) {
      session.sourceLang = srcBtn.dataset.srcLang;
      if (session.liveTranscribe && session.status === 'recording') startLiveTranscription();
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

  // 5. 旗帜打点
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

    flagBtn.classList.remove('bg-neutral-500/10', 'text-black');
    flagBtn.classList.add('bg-neutral-900', 'text-white', 'scale-95');
    setTimeout(() => {
      flagBtn.classList.remove('bg-neutral-900', 'text-white', 'scale-95');
      flagBtn.classList.add('bg-neutral-500/10', 'text-black');
    }, 220);

    insertFlagChipIntoNotes(timeLabel);
    session.ctx?.showToast?.(`已打点标记 ${timeLabel}`);
  });

  // 6. 上传图片 / 拍照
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
      const att = { id: `att_${Date.now()}`, timeLabel, dataUrl, name: file.name };
      session.attachments.push(att);
      if (!session.notesOpen) session.notesOpen = true;
      syncAllDynamicUI();
      insertImageBlockIntoNotes(att);
      session.ctx?.showToast?.(`已插入图片 (${timeLabel})`);
    } catch {
      session.ctx?.showToast?.('图片读取失败');
    }
  };
  imgInput.addEventListener('change', handleImagePick);
  camInput.addEventListener('change', handleImagePick);

  // 7. 笔记面板开关与高度拖拽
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

  const dragBar = root.querySelector('#rec-notes-dragbar');
  const notesDrawer = root.querySelector('#rec-notes-drawer');
  let dragStartY = 0;
  let startHeight = session.notesHeight;

  const onDragMove = (e) => {
    const dy = dragStartY - e.clientY;
    const nextH = Math.max(120, Math.min(390, startHeight + dy));
    session.notesHeight = nextH;
    notesDrawer.style.height = `${nextH}px`;
    updateCustomScrollbar();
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

  // 8. 笔记编辑区输入、回车与正文图片删除
  const editor = root.querySelector('#rec-notes-editor');
  editor.addEventListener('input', syncNotesFromDOM);
  editor.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('[data-remove-att]');
    if (!rmBtn) return;
    e.preventDefault();
    e.stopPropagation();
    const attId = rmBtn.dataset.removeAtt;
    rmBtn.closest('[data-att-block]')?.remove();
    session.attachments = session.attachments.filter((a) => a.id !== attId);
    syncNotesFromDOM();
  });

  // 9. 虚拟键盘点击输入
  root.querySelector('#rec-virtual-keyboard').addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  root.querySelector('#rec-virtual-keyboard').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vkey]');
    if (!btn) return;
    const key = btn.dataset.vkey;
    editor.focus();
    if (key === 'SPACE') {
      document.execCommand('insertText', false, ' ');
    } else if (key === 'ENTER') {
      insertNewLineAtCaret(editor);
    } else if (key === 'BACKSPACE') {
      document.execCommand('delete');
    } else if (key.length === 1) {
      document.execCommand('insertText', false, key.toLowerCase());
    }
    syncNotesFromDOM();
  });

  // 10. 字幕滚动监听 + 自研交互变宽滚动条 + 回底按钮
  const scrollBox = root.querySelector('#rec-transcript-scroll');
  const scrollBtn = root.querySelector('#rec-btn-scroll-bottom');
  const sbZone = root.querySelector('#rec-scrollbar-zone');
  const sbThumb = root.querySelector('#rec-scrollbar-thumb');

  scrollBox.addEventListener('scroll', () => {
    const distFromBottom = scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight;
    const isAtBottom = distFromBottom <= 28;
    session.autoScroll = isAtBottom;
    scrollBtn.classList.toggle('hidden', isAtBottom || session.transcript.length === 0);
    updateCustomScrollbar();
  });

  scrollBtn.addEventListener('click', () => {
    session.autoScroll = true;
    scrollBox.scrollTo({ top: scrollBox.scrollHeight, behavior: 'smooth' });
    scrollBtn.classList.add('hidden');
  });

  // 自研滚动条交互：平时 3px，悬停或点按变宽至 8px 并支持直接拖动
  let sbDragging = false;
  let sbStartY = 0;
  let sbStartScrollTop = 0;

  const setThumbWide = (wide) => {
    if (wide) {
      sbThumb.classList.remove('w-[3px]', 'bg-neutral-900/25');
      sbThumb.classList.add('w-[8px]', 'bg-neutral-900/55');
    } else {
      sbThumb.classList.remove('w-[8px]', 'bg-neutral-900/55');
      sbThumb.classList.add('w-[3px]', 'bg-neutral-900/25');
    }
  };

  sbZone.addEventListener('pointerenter', () => {
    if (scrollBox.scrollHeight > scrollBox.clientHeight + 2) setThumbWide(true);
  });
  sbZone.addEventListener('pointerleave', () => {
    if (!sbDragging) setThumbWide(false);
  });

  const onSbMove = (e) => {
    if (!sbDragging) return;
    const trackH = sbZone.clientHeight;
    const thumbH = sbThumb.offsetHeight;
    const maxThumbTravel = Math.max(1, trackH - thumbH);
    const maxScroll = Math.max(1, scrollBox.scrollHeight - scrollBox.clientHeight);
    const dy = e.clientY - sbStartY;
    scrollBox.scrollTop = sbStartScrollTop + (dy / maxThumbTravel) * maxScroll;
  };

  const onSbUp = () => {
    sbDragging = false;
    setThumbWide(false);
    window.removeEventListener('pointermove', onSbMove);
    window.removeEventListener('pointerup', onSbUp);
    window.removeEventListener('pointercancel', onSbUp);
  };

  sbZone.addEventListener('pointerdown', (e) => {
    const maxScroll = scrollBox.scrollHeight - scrollBox.clientHeight;
    if (maxScroll <= 2) return;
    e.preventDefault();
    sbDragging = true;
    setThumbWide(true);

    // 若点在滑块外的轨道上，先直接跳到该比例位置再允许继续拖
    const zoneRect = sbZone.getBoundingClientRect();
    const thumbRect = sbThumb.getBoundingClientRect();
    if (e.clientY < thumbRect.top || e.clientY > thumbRect.bottom) {
      const clickRatio = Math.max(0, Math.min(1, (e.clientY - zoneRect.top - sbThumb.offsetHeight / 2) / Math.max(1, zoneRect.height - sbThumb.offsetHeight)));
      scrollBox.scrollTop = clickRatio * maxScroll;
    }

    sbStartY = e.clientY;
    sbStartScrollTop = scrollBox.scrollTop;
    window.addEventListener('pointermove', onSbMove);
    window.addEventListener('pointerup', onSbUp);
    window.addEventListener('pointercancel', onSbUp);
  });

  // 11. 底部控制条：悬浮字幕 / 暂停 / 结束
  root.querySelector('#rec-btn-float-cc').addEventListener('click', () => {
    session.floatingCaptionOpen = !session.floatingCaptionOpen;
    if (session.floatingCaptionOpen) {
      session.floatingCaptionDocked = null;
      flashFloatingCaptionControls();
    }
    syncAllDynamicUI();
    updatePortalWidgets();
  });

  root.querySelector('#rec-btn-pause').addEventListener('click', togglePauseResume);

  const stopModal = root.querySelector('#rec-stop-modal');
  root.querySelector('#rec-btn-stop').addEventListener('click', () => stopModal.classList.remove('hidden'));
  root.querySelector('#rec-modal-cancel').addEventListener('click', () => stopModal.classList.add('hidden'));
  root.querySelector('#rec-modal-confirm').addEventListener('click', () => {
    stopModal.classList.add('hidden');
    finishAndSaveRecording();
  });
}

// ==================== UI 局部刷新、自定义滚动条与笔记插锚点 ====================

function updateCustomScrollbar() {
  const scrollBox = session.viewEl?.querySelector('#rec-transcript-scroll');
  const sbZone = session.viewEl?.querySelector('#rec-scrollbar-zone');
  const sbThumb = session.viewEl?.querySelector('#rec-scrollbar-thumb');
  if (!scrollBox || !sbZone || !sbThumb) return;

  const { scrollTop, scrollHeight, clientHeight } = scrollBox;
  const maxScroll = scrollHeight - clientHeight;

  if (maxScroll <= 2) {
    sbThumb.style.opacity = '0';
    sbZone.style.pointerEvents = 'none';
    return;
  }

  sbZone.style.pointerEvents = 'auto';
  sbThumb.style.opacity = '1';

  const trackH = sbZone.clientHeight || clientHeight;
  const thumbH = Math.max(30, Math.round((clientHeight / scrollHeight) * trackH));
  const maxTravel = Math.max(1, trackH - thumbH);
  const thumbTop = Math.round((scrollTop / maxScroll) * maxTravel);

  sbThumb.style.height = `${thumbH}px`;
  sbThumb.style.transform = `translateY(${thumbTop}px)`;
}

function syncAllDynamicUI() {
  const root = session.viewEl;
  if (!root) return;

  root.querySelector('#rec-title-wrap').classList.toggle('hidden', session.notesOpen);
  root.querySelector('#rec-expanded-header').classList.toggle('hidden', session.notesOpen);

  const compactToggles = root.querySelector('#rec-compact-toggles');
  compactToggles.classList.toggle('hidden', !session.notesOpen);
  compactToggles.classList.toggle('flex', session.notesOpen);

  root.querySelector('#rec-notes-drawer').classList.toggle('hidden', !session.notesOpen);
  root.querySelector('#rec-virtual-keyboard').classList.toggle('hidden', !session.notesOpen);

  root.querySelector('#rec-compact-toggles').innerHTML = renderToggleControlsHTML(true);
  root.querySelector('#rec-full-toggles').innerHTML = renderToggleControlsHTML(false);

  const moreSrc = root.querySelector('#rec-more-src-lang');
  if (moreSrc) moreSrc.textContent = session.sourceLang === 'zh-CN' ? '中文' : '英文';

  // 「笔」按钮激活态
  const penBtn = root.querySelector('#rec-btn-notes');
  penBtn.className = session.notesOpen
    ? 'w-10 h-10 rounded-full bg-neutral-900 text-white shadow-sm flex items-center justify-center active:scale-95 transition'
    : 'w-10 h-10 rounded-full bg-neutral-500/10 hover:bg-neutral-500/20 text-black flex items-center justify-center active:scale-95 transition';

  // 无框「悬浮字幕」按钮激活态
  const ccBtn = root.querySelector('#rec-btn-float-cc');
  ccBtn.className = session.floatingCaptionOpen
    ? 'px-1 py-0.5 flex flex-col items-center justify-center gap-0.5 text-blue-600 active:scale-95 transition shrink-0'
    : 'px-1 py-0.5 flex flex-col items-center justify-center gap-0.5 text-neutral-700 hover:text-black active:scale-95 transition shrink-0';

  // 暂停 / 继续
  const pauseBtn = root.querySelector('#rec-btn-pause');
  if (session.status === 'paused') {
    pauseBtn.textContent = '继续';
    pauseBtn.className = 'h-8 px-3 rounded-xl bg-neutral-900 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  } else if (session.status === 'error') {
    pauseBtn.textContent = '重试';
    pauseBtn.className = 'h-8 px-3 rounded-xl bg-amber-500 text-white text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  } else {
    pauseBtn.textContent = '暂停';
    pauseBtn.className = 'h-8 px-3 rounded-xl bg-stone-300 hover:bg-stone-300/80 text-black text-[13px] font-bold flex items-center justify-center active:scale-95 transition shrink-0';
  }

  updateTimerTextDOM();
  renderWaveformDOM();
  renderTranscriptDOM();
  renderAttachmentsDOM();
  updateNotesCounterDOM();
  requestAnimationFrame(updateCustomScrollbar);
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

  if (session.status === 'error' && session.errorMsg) {
    parts.push(`
      <div class="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex flex-col gap-2">
        <div>${escapeHtml(session.errorMsg)}</div>
        <button id="rec-inline-retry-mic" class="self-start px-3 py-1 rounded-lg bg-red-600 text-white font-medium">重新授权录音</button>
      </div>
    `);
  }

  if (session.speechBlockedReason && session.liveTranscribe) {
    parts.push(`
      <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 leading-relaxed flex items-start justify-between gap-2">
        <span>${escapeHtml(session.speechBlockedReason)}</span>
        <button id="rec-inline-retry-speech" class="shrink-0 px-2 py-0.5 rounded bg-amber-200/80 text-amber-900 font-medium">重试</button>
      </div>
    `);
  }

  session.transcript.forEach((seg) => {
    parts.push(`
      <div class="text-xs text-neutral-900 leading-5 break-words">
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

  if (session.interimText) {
    parts.push(`
      <div class="text-xs text-neutral-500 italic leading-5 break-words">
        <span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1.5 align-middle"></span>
        ${escapeHtml(session.interimText)}
      </div>
    `);
  }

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
  requestAnimationFrame(updateCustomScrollbar);
}

/**
 * 修复后的打点插入：采用纯行内 <span contenteditable="false"> + 尾随普通空格节点，
 * 避免 flex 容器锁死光标，确保按物理 Enter 或虚拟 return 均能顺畅换行。
 */
function insertFlagChipIntoNotes(timeLabel) {
  const editor = session.viewEl?.querySelector('#rec-notes-editor');
  const notesScroll = session.viewEl?.querySelector('#rec-notes-scroll');

  const chipHTML = `<span contenteditable="false" data-flag-chip="1" class="inline-flex items-center gap-0.5 px-1.5 h-[18px] leading-none mr-1 rounded bg-zinc-200/90 text-neutral-800 text-[11px] font-medium align-middle select-none">${svgFlag(10)}<span>${timeLabel}</span></span>`;
  if (editor) {
    // 若编辑区已有文字且末尾不是换行，先自动另起一行放旗帜
    const hasContent = (editor.innerText || '').trim().length > 0;
    const lineDiv = document.createElement('div');
    lineDiv.innerHTML = chipHTML;
    const spaceNode = document.createTextNode('\u00A0');
    lineDiv.appendChild(spaceNode);

    if (!hasContent) {
      editor.innerHTML = '';
    }
    editor.appendChild(lineDiv);

    // 将光标稳稳落到旗帜后面的空格之后，方便立刻打字或按回车换行
    if (session.notesOpen) {
      editor.focus();
      const range = document.createRange();
      range.setStart(spaceNode, spaceNode.length);
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }

    syncNotesFromDOM();
    if (notesScroll) notesScroll.scrollTop = notesScroll.scrollHeight;
  } else {
    session.noteHtml += `<div>${chipHTML}&nbsp;</div>`;
    session.notePlainText = `${session.notePlainText}\n[🚩 ${timeLabel}] `.trim();
  }
  updateNotesCounterDOM();
}

function insertNewLineAtCaret(editor) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    const div = document.createElement('div');
    div.innerHTML = '<br>';
    editor.appendChild(div);
    return;
  }
  // 使用 insertParagraph / insertLineBreak 兼容不同光标位置
  const ok = document.execCommand('insertParagraph', false);
  if (!ok) {
    document.execCommand('insertHTML', false, '<div><br></div>');
  }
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

function insertImageBlockIntoNotes(att) {
  const editor = session.viewEl?.querySelector('#rec-notes-editor');
  const notesScroll = session.viewEl?.querySelector('#rec-notes-scroll');
  const blockHtml = `
    <div contenteditable="false" data-att-block="${att.id}" class="my-1.5 inline-block relative w-28 h-20 rounded-lg overflow-hidden border border-black/10 bg-neutral-100 select-none align-top">
      <img src="${att.dataUrl}" alt="${escapeAttr(att.name)}" class="w-full h-full object-cover block" />
      <span class="absolute left-1 bottom-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] leading-none">${att.timeLabel}</span>
      <button type="button" data-remove-att="${att.id}" class="absolute right-1 top-1 w-5 h-5 rounded-full bg-black/70 hover:bg-black text-white text-xs leading-none flex items-center justify-center">×</button>
    </div>
  `.trim();

  if (editor) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = blockHtml;
    const nextLine = document.createElement('div');
    nextLine.innerHTML = '<br>';

    // 若光标在编辑区内，就在当前行之后另起一行插入；否则追加到末尾
    let insertAfterNode = null;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
      let node = sel.anchorNode;
      while (node && node.parentNode !== editor) {
        node = node.parentNode;
      }
      if (node && node.parentNode === editor) insertAfterNode = node;
    }

    if (insertAfterNode) {
      insertAfterNode.after(wrapper, nextLine);
    } else {
      editor.appendChild(wrapper);
      editor.appendChild(nextLine);
    }

    // 光标自动落到图片下方的新行，继续打字自然往下走
    editor.focus();
    const range = document.createRange();
    range.setStart(nextLine, 0);
    range.collapse(true);
    const selAfter = window.getSelection();
    selAfter.removeAllRanges();
    selAfter.addRange(range);

    syncNotesFromDOM();
    if (notesScroll) notesScroll.scrollTop = notesScroll.scrollHeight;
  } else {
    session.noteHtml += `<div>${blockHtml}</div><div><br></div>`;
  }
  updateNotesCounterDOM();
}

function renderAttachmentsDOM() {
  // 图片已融入正文流并随 session.noteHtml 恢复，保留空函数兼容旧调用
}

// ==================== 全局悬浮层（Notta 风格悬浮字幕 + 全站统一左下角录音胶囊） ====================
/*
 * 【跨端架构备忘：当前为桌面网页 (PC Web) 模拟 vs 未来手机原生 App (iOS / Android) 实现方案】
 * -------------------------------------------------------------------------
 * 1. 悬浮字幕窗（应用内 -> 跨应用系统级悬浮）：
 *    - 当前桌面网页模拟：使用固定定位 Portal 浮在 384×874 手机画布内；交互采用「三区物理隔离」防冲突：
 *      ① 顶部细横条 (#hynote-fc-drag-handle)：鼠标按住拖动移动位置，拖至左右边缘自动贴边收起；
 *      ② 中间字幕区 (#hynote-fc-body)：鼠标滚轮或触控单指上下滑，纯滚动历史字幕（控制层始终 pointer-events-none 不拦截滚动）；
 *      ③ 底部左右双角 (#hynote-fc-resize-bl / br)：鼠标拖拽自由缩放宽高（锁定在 MIN/MAX 范围内，绝不随字数自行变形）。
 *    - 未来手机原生 App 落地：
 *      · Android：申请 SYSTEM_ALERT_WINDOW 悬浮窗权限，使用 WindowManager 挂载跨应用浮窗；
 *        支持「双指捏合 (ScaleGestureDetector)」+ 底部双角缩放、顶部抓手拖移与贴边吸顶、中间区域单指纵向滚动。
 *      · iOS：因系统限制无法直接叠在其他 App 上方，需采用 Picture-in-Picture (画中画 AVPictureInPictureController)
 *        将实时字幕渲染为视频帧实现跨应用悬浮；App 内部仍沿用本套三区手势隔离浮窗。
 *
 * 2. 后台录音保活与状态指示（应用内胶囊 -> 系统级常驻通知/灵动岛）：
 *    - 当前桌面网页模拟：通过模块级单例 session 保持 MediaRecorder 不断流；离开录音页后在左下角（left-8 bottom-[9px]，
 *      宽 96px 高 30px 圆角矩形，1:1 重合主页「录音」按钮位置）全站常驻显示，并区分「录音中(粉底红点闪烁)」与「已暂停(灰底双竖线)」。
 *    - 未来手机原生 App 落地：
 *      · Android：开启 Foreground Service (麦克风类型前台服务) + 顶部常驻通知栏显示实时计时与暂停/结束快捷操作；
 *      · iOS：开启 Audio Background Mode + Live Activities (灵动岛 / 锁屏实时活动) 展示录音状态与波形，切去微信/浏览器或锁屏均不中断。
 * =========================================================================
 */

function ensurePortalMounted() {
  if (!session.portalRoot) {
    const portal = document.createElement('div');
    portal.id = 'hynote-recording-portal';
    portal.style.cssText = 'position:fixed;pointer-events:none;z-index:9999;overflow:hidden;';
    portal.innerHTML = `
      <!-- A1. Notta 风格固定尺寸悬浮字幕窗（三区手势隔离：顶条拖移、中间纯滚字幕、底双角缩放） -->
      <div id="hynote-float-caption" class="hidden absolute pointer-events-auto rounded-2xl text-white shadow-2xl border border-white/15 overflow-hidden select-none flex flex-col" style="width:230px;height:126px;background-color:#0B0B0D;">
        <!-- 顶部专用拖拽条（按住这里移动位置或拖到边缘收起） -->
        <div id="hynote-fc-drag-handle" title="按住拖动位置，拖至左右边缘自动收起" class="w-full h-5 shrink-0 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none">
          <span class="w-9 h-1 rounded-full bg-white/30"></span>
        </div>

        <!-- 中间字幕区（支持滚轮与单指上下滑动，绝不被拖动或遮罩拦截） -->
        <div id="hynote-fc-body" class="hynote-hide-scrollbar flex-1 min-h-0 px-3.5 pt-0.5 pb-3 text-[12px] leading-5 overflow-y-auto break-words cursor-default space-y-1.5"></div>

        <!-- 极简控制层：外框永远 pointer-events-none 不拦截滚轮，仅显示时放开两个按钮的点击 -->
        <div id="hynote-fc-overlay" class="opacity-0 pointer-events-none transition-opacity duration-150 absolute inset-0 flex items-center justify-center">
          <button id="hynote-fc-return" title="返回录音界面" class="pointer-events-none w-9 h-9 rounded-full bg-black/65 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center shadow-lg active:scale-95 transition">
            ${svgFourCornerReturn()}
          </button>
          <button id="hynote-fc-close" title="关闭悬浮字幕" class="pointer-events-none absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center text-sm leading-none active:scale-95 transition">×</button>
        </div>

        <!-- 底部左下角缩放手柄 -->
        <div id="hynote-fc-resize-bl" title="拖拽调整大小" class="absolute left-0 bottom-0 w-6 h-6 cursor-nesw-resize touch-none flex items-end justify-start p-1.5 opacity-65 hover:opacity-100">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.5 2V6.5C1.5 7.6 2.4 8.5 3.5 8.5H8" stroke="white" stroke-width="1.6" stroke-linecap="round"/></svg>
        </div>

        <!-- 底部右下角缩放手柄 -->
        <div id="hynote-fc-resize-br" title="拖拽调整大小" class="absolute right-0 bottom-0 w-6 h-6 cursor-nwse-resize touch-none flex items-end justify-end p-1.5 opacity-65 hover:opacity-100">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M8.5 2V6.5C8.5 7.6 7.6 8.5 6.5 8.5H2" stroke="white" stroke-width="1.6" stroke-linecap="round"/></svg>
        </div>
      </div>

      <!-- A2. 贴边收起态小黑条（点击弹回原位） -->
      <button id="hynote-fc-docked-tab" title="点击展开悬浮字幕" class="hidden absolute pointer-events-auto text-white shadow-xl border border-white/15 flex flex-col items-center justify-center gap-1 active:scale-95 transition" style="width:26px;height:68px;background-color:#0B0B0D;">
        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
        <span class="w-[3px] h-6 rounded-full bg-white/60"></span>
      </button>

      <!-- B. 全站统一左下角后台录音胶囊（1:1 精准重合主页「录音」按钮位置与尺寸，区分录音中/已暂停双形态） -->
      <button id="hynote-bg-rec-pill" title="点击返回录音界面" class="hidden absolute left-8 bottom-[9px] w-24 h-[30px] pointer-events-auto cursor-pointer rounded-xl flex items-center justify-center gap-1.5 active:scale-95 transition">
        <span id="hynote-bg-rec-icon" class="shrink-0 flex items-center justify-center"></span>
        <span id="hynote-bg-rec-time" class="text-xs font-bold tabular-nums leading-none">00:00</span>
      </button>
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

function flashFloatingCaptionControls(persist = false) {
  const p = session.portalRoot;
  const overlay = p?.querySelector('#hynote-fc-overlay');
  const btnReturn = p?.querySelector('#hynote-fc-return');
  const btnClose = p?.querySelector('#hynote-fc-close');
  if (!overlay) return;

  clearTimeout(session.floatingCaptionControlsTimer);
  session.floatingCaptionControlsVisible = true;
  // 保持外层 overlay 永远为 pointer-events-none，确保鼠标滚轮与触控滚动畅通无阻
  overlay.classList.remove('opacity-0');
  overlay.classList.add('opacity-100');
  btnReturn?.classList.replace('pointer-events-none', 'pointer-events-auto');
  btnClose?.classList.replace('pointer-events-none', 'pointer-events-auto');

  if (!persist) {
    session.floatingCaptionControlsTimer = setTimeout(() => {
      hideFloatingCaptionControls();
    }, 2600);
  }
}

function hideFloatingCaptionControls() {
  const p = session.portalRoot;
  const overlay = p?.querySelector('#hynote-fc-overlay');
  const btnReturn = p?.querySelector('#hynote-fc-return');
  const btnClose = p?.querySelector('#hynote-fc-close');
  if (!overlay) return;

  session.floatingCaptionControlsVisible = false;
  overlay.classList.add('opacity-0');
  overlay.classList.remove('opacity-100');
  btnReturn?.classList.replace('pointer-events-auto', 'pointer-events-none');
  btnClose?.classList.replace('pointer-events-auto', 'pointer-events-none');
}

function bindPortalEvents() {
  const p = session.portalRoot;
  if (!p) return;

  const fcBox = p.querySelector('#hynote-float-caption');
  const fcDragHandle = p.querySelector('#hynote-fc-drag-handle');
  const fcBody = p.querySelector('#hynote-fc-body');
  const fcDocked = p.querySelector('#hynote-fc-docked-tab');
  const resizeBL = p.querySelector('#hynote-fc-resize-bl');
  const resizeBR = p.querySelector('#hynote-fc-resize-br');

  // 鼠标移入显示控制按钮，移出隐藏；轻点字幕区也可切换控制按钮（方便手机触控）
  fcBox.addEventListener('pointerenter', () => flashFloatingCaptionControls(true));
  fcBox.addEventListener('pointerleave', () => hideFloatingCaptionControls());
  fcBody.addEventListener('click', () => {
    if (session.floatingCaptionControlsVisible) hideFloatingCaptionControls();
    else flashFloatingCaptionControls();
  });

  // 正中四角返回按钮 & 右上角关闭按钮
  p.querySelector('#hynote-fc-return').addEventListener('click', (e) => {
    e.stopPropagation();
    session.ctx?.navigate?.('recording');
  });

  p.querySelector('#hynote-fc-close').addEventListener('click', (e) => {
    e.stopPropagation();
    session.floatingCaptionOpen = false;
    session.floatingCaptionDocked = null;
    syncAllDynamicUI();
    updatePortalWidgets();
  });

  // 贴边小黑条点击弹回
  fcDocked.addEventListener('click', () => {
    const shellW = session.portalRoot?.clientWidth || 384;
    if (session.floatingCaptionDocked === 'left') {
      session.floatingCaptionPos.x = 12;
    } else if (session.floatingCaptionDocked === 'right') {
      session.floatingCaptionPos.x = Math.max(8, shellW - session.floatingCaptionSize.w - 12);
    }
    session.floatingCaptionDocked = null;
    updatePortalWidgets();
    flashFloatingCaptionControls();
  });

  // 仅按住顶部拖拽条时触发窗口移动 + 贴边收起（与中间字幕滚动彻底隔离）
  let dragStartX = 0;
  let dragStartY = 0;
  let origX = 0;
  let origY = 0;

  const onFcMove = (e) => {
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    const shellW = session.portalRoot?.clientWidth || 384;
    const shellH = session.portalRoot?.clientHeight || 874;
    session.floatingCaptionPos.x = Math.max(-56, Math.min(shellW - session.floatingCaptionSize.w + 56, origX + dx));
    session.floatingCaptionPos.y = Math.max(46, Math.min(shellH - session.floatingCaptionSize.h - 12, origY + dy));
    fcBox.style.left = `${session.floatingCaptionPos.x}px`;
    fcBox.style.top = `${session.floatingCaptionPos.y}px`;
  };

  const onFcUp = () => {
    window.removeEventListener('pointermove', onFcMove);
    window.removeEventListener('pointerup', onFcUp);
    window.removeEventListener('pointercancel', onFcUp);

    const shellW = session.portalRoot?.clientWidth || 384;
    if (session.floatingCaptionPos.x <= 4) {
      session.floatingCaptionDocked = 'left';
      updatePortalWidgets();
    } else if (session.floatingCaptionPos.x + session.floatingCaptionSize.w >= shellW - 4) {
      session.floatingCaptionDocked = 'right';
      updatePortalWidgets();
    }
  };

  fcDragHandle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    origX = session.floatingCaptionPos.x;
    origY = session.floatingCaptionPos.y;
    window.addEventListener('pointermove', onFcMove);
    window.addEventListener('pointerup', onFcUp);
    window.addEventListener('pointercancel', onFcUp);
  });

  // 底部双角缩放
  const bindCornerResize = (handleEl, corner) => {
    let rStartX = 0;
    let rStartY = 0;
    let startW = 0;
    let startH = 0;
    let startX = 0;
    let startRight = 0;

    const onRMove = (e) => {
      const dx = e.clientX - rStartX;
      const dy = e.clientY - rStartY;
      const shellW = session.portalRoot?.clientWidth || 384;
      const shellH = session.portalRoot?.clientHeight || 874;

      const maxHAllowed = Math.min(FC_MAX_H, shellH - session.floatingCaptionPos.y - 12);
      const nextH = Math.max(FC_MIN_H, Math.min(maxHAllowed, startH + dy));
      session.floatingCaptionSize.h = nextH;

      if (corner === 'br') {
        const maxWAllowed = Math.min(FC_MAX_W, shellW - startX - 8);
        session.floatingCaptionSize.w = Math.max(FC_MIN_W, Math.min(maxWAllowed, startW + dx));
      } else {
        const maxWAllowed = Math.min(FC_MAX_W, startRight - 8);
        const nextW = Math.max(FC_MIN_W, Math.min(maxWAllowed, startW - dx));
        session.floatingCaptionSize.w = nextW;
        session.floatingCaptionPos.x = startRight - nextW;
      }

      fcBox.style.left = `${session.floatingCaptionPos.x}px`;
      fcBox.style.width = `${session.floatingCaptionSize.w}px`;
      fcBox.style.height = `${session.floatingCaptionSize.h}px`;
    };

    const onRUp = () => {
      window.removeEventListener('pointermove', onRMove);
      window.removeEventListener('pointerup', onRUp);
      window.removeEventListener('pointercancel', onRUp);
    };

    handleEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      rStartX = e.clientX;
      rStartY = e.clientY;
      startW = session.floatingCaptionSize.w;
      startH = session.floatingCaptionSize.h;
      startX = session.floatingCaptionPos.x;
      startRight = startX + startW;
      window.addEventListener('pointermove', onRMove);
      window.addEventListener('pointerup', onRUp);
      window.addEventListener('pointercancel', onRUp);
    });
  };

  bindCornerResize(resizeBL, 'bl');
  bindCornerResize(resizeBR, 'br');

  // 全站统一左下角后台录音胶囊：点击回到录音页
  p.querySelector('#hynote-bg-rec-pill').addEventListener('click', () => {
    session.ctx?.navigate?.('recording');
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
  return Boolean(document.getElementById('rec-root'));
}

function updatePortalWidgets() {
  if (!session.portalRoot) return;
  syncPortalBounds();

  const fcBox = session.portalRoot.querySelector('#hynote-float-caption');
  const fcDocked = session.portalRoot.querySelector('#hynote-fc-docked-tab');
  const bgPill = session.portalRoot.querySelector('#hynote-bg-rec-pill');
  const bgIcon = session.portalRoot.querySelector('#hynote-bg-rec-icon');

  // 1. 悬浮字幕窗
  const showFC = session.active && session.floatingCaptionOpen;
  if (showFC && session.floatingCaptionDocked) {
    fcBox.classList.add('hidden');
    fcDocked.classList.remove('hidden');
    fcDocked.style.top = `${Math.max(60, session.floatingCaptionPos.y + 18)}px`;
    if (session.floatingCaptionDocked === 'left') {
      fcDocked.style.left = '0px';
      fcDocked.style.right = 'auto';
      fcDocked.style.borderRadius = '0 12px 12px 0';
    } else {
      fcDocked.style.left = 'auto';
      fcDocked.style.right = '0px';
      fcDocked.style.borderRadius = '12px 0 0 12px';
    }
  } else if (showFC) {
    fcDocked.classList.add('hidden');
    fcBox.classList.remove('hidden');
    fcBox.style.left = `${session.floatingCaptionPos.x}px`;
    fcBox.style.top = `${session.floatingCaptionPos.y}px`;
    fcBox.style.width = `${session.floatingCaptionSize.w}px`;
    fcBox.style.height = `${session.floatingCaptionSize.h}px`;
    renderFloatingCaptionContent();
  } else {
    fcBox.classList.add('hidden');
    fcDocked.classList.add('hidden');
  }

  // 2. 全站统一左下角后台录音胶囊（仅离开录音页时显示；录音中 vs 已暂停 双形态强区分）
  const showBgPill = session.active && !isOnRecordingRoute();
  bgPill.classList.toggle('hidden', !showBgPill);

  if (showBgPill) {
    const isPaused = session.status === 'paused';
    if (isPaused) {
      bgPill.className = 'absolute left-8 bottom-[9px] w-24 h-[30px] pointer-events-auto cursor-pointer rounded-xl bg-neutral-200 border border-neutral-300 text-neutral-700 shadow-[0px_2px_8px_0px_rgba(0,0,0,0.08)] flex items-center justify-center gap-1.5 hover:bg-neutral-300/80 active:scale-95 transition';
      bgIcon.innerHTML = `<svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1.5" width="3" height="9" rx="0.8"/><rect x="7" y="1.5" width="3" height="9" rx="0.8"/></svg>`;
    } else {
      bgPill.className = 'absolute left-8 bottom-[9px] w-24 h-[30px] pointer-events-auto cursor-pointer rounded-xl bg-rose-100 border border-rose-200 text-rose-600 shadow-[0px_2px_8px_0px_rgba(225,29,72,0.16)] flex items-center justify-center gap-1.5 hover:bg-rose-200/80 active:scale-95 transition';
      bgIcon.innerHTML = `<span class="w-2 h-2 rounded-full bg-red-600 animate-pulse"></span>`;
    }
  }

  updatePortalTimerText();
}

function updatePortalTimerText() {
  if (!session.portalRoot || !session.active) return;
  const label = formatShortTime(Math.floor(session.elapsedMs / 1000));
  const el = session.portalRoot.querySelector('#hynote-bg-rec-time');
  if (el) el.textContent = label;
}

function renderFloatingCaptionContent() {
  const body = session.portalRoot?.querySelector('#hynote-fc-body');
  if (!body || !session.floatingCaptionOpen) return;

  // 若用户正在往上翻看历史字幕，不强行拉回底部；贴近底部时自动跟随最新字幕
  const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight <= 28;

  const rows = session.transcript.map((s) => `
    <div>
      <div class="text-white/95">${escapeHtml(s.text)}</div>
      ${session.translateEnabled && s.translation ? `<div class="text-emerald-300/90 text-[11px]">${escapeHtml(s.translation)}</div>` : ''}
    </div>
  `);

  if (session.interimText) {
    rows.push(`<div class="text-white/60 italic">${escapeHtml(session.interimText)}</div>`);
  }

  if (rows.length === 0) {
    rows.push(`<div class="text-white/50 text-[11px]">正在聆听实时语音...</div>`);
  }

  body.innerHTML = rows.join('');
  if (nearBottom) {
    body.scrollTop = body.scrollHeight;
  }
}

// ==================== 工具函数与 SVG ====================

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
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none"><rect width="${w}" height="${h}" rx="${h / 2}" fill="${bg}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="white"/></svg>`;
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
  return `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M6.5 10.5h4.5M13.5 10.5h4M6.5 14.5h6.5M15.5 14.5h2"/></svg>`;
}

function svgFourCornerReturn() {
  return `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5"/></svg>`;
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