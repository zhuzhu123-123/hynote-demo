/**
 * HyNote 可插拔 AI 引擎骨架 (api.js)
 * 架构特性：
 * 1. 默认仅填 Gemini 免费 API Key 即可跑通「音频转录 + 结构化总结 + 问答」全流程。
 * 2. 自动按音频体积分流策略：
 *    - <= 15MB（典型 < 20 分钟）：Inline Base64 直传 Gemini（低延迟）
 *    - > 15MB（典型 1 小时以上长音频）：Gemini Resumable File API 上传（上限 2GB），避免浏览器 Base64 OOM
 * 3. 预留 Groq Whisper 转录 Provider（含 > 24.5MB 切片钩子），支持一键切换。
 * 4. 所有转录任务均输出 perfMetrics，用于对比短/长音频真实性能。
 */

const CONFIG_STORAGE_KEY = 'hynote_api_config_v1';
const GEMINI_INLINE_LIMIT_BYTES = 15 * 1024 * 1024; // 15MB 阈值
const GROQ_SINGLE_LIMIT_BYTES = 24.5 * 1024 * 1024; // Groq 25MB 单次上限留余量

const DEFAULT_CONFIG = {
  provider: 'gemini', // 'gemini' | 'groq'
  geminiKey: '',
  geminiModel: 'gemini-2.5-flash',
  groqKey: '',
  groqModel: 'whisper-large-v3-turbo'
};

export function getApiConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveApiConfig(partial) {
  const merged = { ...getApiConfig(), ...partial };
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

// ==================== 连通性检测 ====================

export async function testApiConnection() {
  const cfg = getApiConfig();
  if (!cfg.geminiKey) {
    return { ok: false, message: '请先填写 Gemini API Key' };
  }
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}?key=${encodeURIComponent(cfg.geminiKey)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { ok: false, message: err?.error?.message || `HTTP ${res.status}` };
    }
    return { ok: true, message: `Gemini (${cfg.geminiModel}) 连通正常` };
  } catch (e) {
    return { ok: false, message: `网络异常：${e.message}` };
  }
}

// ==================== 统一转录入口（可插拔 Provider） ====================

/**
 * @param {Blob|File} audioBlob
 * @param {{ onProgress?: (stage: string, pct?: number) => void, language?: string }} options
 */
export async function transcribeAudio(audioBlob, options = {}) {
  const cfg = getApiConfig();
  if (cfg.provider === 'groq') {
    return transcribeWithGroq(audioBlob, cfg, options);
  }
  return transcribeWithGemini(audioBlob, cfg, options);
}

// ---------- Provider A: Gemini（自动适配 <20m 短音频 & >1h 长音频） ----------

async function transcribeWithGemini(audioBlob, cfg, { onProgress = () => {} } = {}) {
  if (!cfg.geminiKey) throw new Error('未配置 Gemini API Key，请点击左上角侧边栏填写');

  const tStart = performance.now();
  const mimeType = audioBlob.type || 'audio/mpeg';
  const fileSizeMB = Number((audioBlob.size / (1024 * 1024)).toFixed(2));
  const useFileApi = audioBlob.size > GEMINI_INLINE_LIMIT_BYTES;

  let mediaPart = null;
  let uploadedFileName = null;
  let uploadMs = 0;

  if (useFileApi) {
    onProgress('长音频检测：使用 Gemini File API 上传中...', 15);
    const tUpload0 = performance.now();
    const uploaded = await uploadToGeminiFileApi(audioBlob, mimeType, cfg.geminiKey, onProgress);
    uploadMs = Math.round(performance.now() - tUpload0);
    uploadedFileName = uploaded.name;
    mediaPart = { file_data: { mime_type: uploaded.mimeType || mimeType, file_uri: uploaded.uri } };
  } else {
    onProgress('短音频检测：Inline Base64 编码中...', 20);
    const tEnc0 = performance.now();
    const base64Data = await blobToBase64(audioBlob);
    uploadMs = Math.round(performance.now() - tEnc0);
    mediaPart = { inline_data: { mime_type: mimeType, data: base64Data } };
  }

  onProgress('Gemini 正在生成带时间戳逐字稿...', 65);
  const tTrans0 = performance.now();

  const prompt = [
    '请准确转录这段音频内容，并按说话人或自然语义分段输出严格 JSON 数组。',
    '格式要求：[{"start":"00:00","end":"00:15","speaker":"Speaker 1","text":"逐字稿文本"}]',
    '不要输出 Markdown 代码块标记，只输出合法 JSON 数组。保留原始语言（中英文混合请原样保留）。'
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.geminiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [mediaPart, { text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini 转录失败 (HTTP ${res.status})`);
  }

  const data = await res.json();
  const transcribeMs = Math.round(performance.now() - tTrans0);
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';

  // 清理远端临时文件（异步不阻塞）
  if (uploadedFileName) {
    deleteGeminiFile(uploadedFileName, cfg.geminiKey).catch(() => {});
  }

  const segments = parseTranscriptJson(rawText);
  const totalMs = Math.round(performance.now() - tStart);
  onProgress('转录完成', 100);

  return {
    segments,
    rawText,
    perfMetrics: {
      provider: 'gemini',
      model: cfg.geminiModel,
      strategy: useFileApi ? 'gemini-file-api' : 'gemini-inline-base64',
      fileSizeMB,
      uploadMs,
      transcribeMs,
      totalMs
    }
  };
}

async function uploadToGeminiFileApi(blob, mimeType, apiKey, onProgress) {
  // Step 1: 发起 Resumable Upload 会话
  const startUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`;
  const initRes = await fetch(startUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: blob.name || `hynote_${Date.now()}` } })
  });

  if (!initRes.ok) {
    throw new Error(`File API 初始化失败 (HTTP ${initRes.status})`);
  }

  const uploadUrl = initRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('未获取到 Gemini File API 上传地址（请检查 CORS/Key 权限）');
  }

  // Step 2: 上传二进制音频流
  onProgress('正在上传大音频至 Gemini File API...', 35);
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(blob.size),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize'
    },
    body: blob
  });

  if (!uploadRes.ok) {
    throw new Error(`大音频上传失败 (HTTP ${uploadRes.status})`);
  }

  const uploadJson = await uploadRes.json();
  let fileInfo = uploadJson.file || uploadJson;

  // Step 3: 若仍在 PROCESSING，轮询直至 ACTIVE
  let retries = 0;
  while (fileInfo.state === 'PROCESSING' && retries < 40) {
    onProgress('云端解析长音频中...', 50);
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileInfo.name}?key=${encodeURIComponent(apiKey)}`);
    if (pollRes.ok) {
      fileInfo = await pollRes.json();
    }
    retries += 1;
  }

  if (fileInfo.state === 'FAILED') {
    throw new Error('Gemini 云端解析该音频失败');
  }
  return fileInfo;
}

async function deleteGeminiFile(fileName, apiKey) {
  await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`, {
    method: 'DELETE'
  });
}

// ---------- Provider B: Groq Whisper（预留切换接口） ----------

async function transcribeWithGroq(audioBlob, cfg, { onProgress = () => {} } = {}) {
  if (!cfg.groqKey) throw new Error('已选择 Groq 引擎，但尚未填写 Groq API Key');

  const tStart = performance.now();
  const fileSizeMB = Number((audioBlob.size / (1024 * 1024)).toFixed(2));

  if (audioBlob.size > GROQ_SINGLE_LIMIT_BYTES) {
    // 预留长音频客户端分片钩子（将在录音结果模块实测时按需启用）
    throw new Error(`当前音频 ${fileSizeMB}MB 超过 Groq 单次 25MB 上限；请先切换 Gemini 引擎测试 1h+ 长音频，或在后续轮次启用 Groq 自动分片`);
  }

  onProgress('正在上传至 Groq Whisper...', 35);
  const form = new FormData();
  form.append('file', audioBlob, audioBlob.name || 'audio.webm');
  form.append('model', cfg.groqModel || 'whisper-large-v3-turbo');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.groqKey}` },
    body: form
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Groq Whisper 失败 (HTTP ${res.status})`);
  }

  const data = await res.json();
  const totalMs = Math.round(performance.now() - tStart);
  const segments = (data.segments || []).map((s, idx) => ({
    id: `seg_${idx}`,
    start: formatSec(s.start),
    end: formatSec(s.end),
    speaker: 'Speaker 1',
    text: (s.text || '').trim()
  }));

  onProgress('Groq 转录完成', 100);
  return {
    segments,
    rawText: data.text || '',
    perfMetrics: {
      provider: 'groq',
      model: cfg.groqModel,
      strategy: 'groq-direct',
      fileSizeMB,
      uploadMs: 0,
      transcribeMs: totalMs,
      totalMs
    }
  };
}

// ==================== AI 总结与问答骨架（Gemini） ====================

export async function generateSummary(transcriptText, templateName = '课堂笔记') {
  const cfg = getApiConfig();
  if (!cfg.geminiKey) throw new Error('请先配置 Gemini API Key');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.geminiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [{
          text: `请基于以下逐字稿，按照【${templateName}】模板输出多级结构化 Markdown 总结（附关键时间戳与待办建议）：\n\n${transcriptText}`
        }]
      }]
    })
  });

  if (!res.ok) throw new Error(`总结生成失败 (HTTP ${res.status})`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

export async function askNoteAI(question, contextText) {
  const cfg = getApiConfig();
  if (!cfg.geminiKey) throw new Error('请先配置 Gemini API Key');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.geminiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [{ text: `基于以下笔记内容回答问题：\n${contextText}\n\n问题：${question}` }]
      }]
    })
  });

  if (!res.ok) throw new Error(`AI 问答失败 (HTTP ${res.status})`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

// ==================== 内部工具 ====================

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function parseTranscriptJson(rawText) {
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const arr = JSON.parse(cleaned);
    if (!Array.isArray(arr)) return [];
    return arr.map((item, idx) => ({
      id: `seg_${idx}`,
      start: item.start || '00:00',
      end: item.end || '',
      speaker: item.speaker || 'Speaker 1',
      text: String(item.text || '').trim()
    }));
  } catch {
    return [{ id: 'seg_0', start: '00:00', end: '', speaker: 'Speaker 1', text: rawText }];
  }
}

function formatSec(sec) {
  const total = Math.max(0, Math.floor(sec || 0));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}