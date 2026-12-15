/**
 * HyNote IndexedDB 存储引擎 (db.js)
 * 设计要点：
 * 1. audioBlobs 与 notes 严格分表，主页查询绝不加载音频二进制大对象，保障 1h+ 长音频性能。
 * 2. 首次启动自动注入与 Figma 1x 截图一致的 7 张演示卡片、文件夹和关联待办。
 */

const DB_NAME = 'HyNoteDB';
const DB_VERSION = 1;

let dbInstance = null;

export function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('folders')) {
        const store = db.createObjectStore('folders', { keyPath: 'id' });
        store.createIndex('name', 'name', { unique: false });
      }

      if (!db.objectStoreNames.contains('notes')) {
        const store = db.createObjectStore('notes', { keyPath: 'id' });
        store.createIndex('folderId', 'folderId', { unique: false });
        store.createIndex('type', 'type', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains('audioBlobs')) {
        const store = db.createObjectStore('audioBlobs', { keyPath: 'id' });
        store.createIndex('noteId', 'noteId', { unique: false });
      }

      if (!db.objectStoreNames.contains('todos')) {
        const store = db.createObjectStore('todos', { keyPath: 'id' });
        store.createIndex('noteId', 'noteId', { unique: false });
        store.createIndex('isDone', 'isDone', { unique: false });
      }
    };

    req.onsuccess = () => {
      dbInstance = req.result;
      resolve(dbInstance);
    };

    req.onerror = () => reject(req.error);
  });
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ==================== 文件夹 CRUD ====================

export async function getAllFolders() {
  const db = await openDB();
  const tx = db.transaction('folders', 'readonly');
  const list = await reqPromise(tx.objectStore('folders').getAll());
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function createFolder(name) {
  const cleanName = (name || '').trim();
  if (!cleanName) throw new Error('文件夹名称不能为空');
  const db = await openDB();
  const now = Date.now();
  const folder = { id: uid('fld'), name: cleanName, createdAt: now, updatedAt: now };
  const tx = db.transaction('folders', 'readwrite');
  tx.objectStore('folders').put(folder);
  await txDone(tx);
  return folder;
}

export async function renameFolder(id, newName) {
  const cleanName = (newName || '').trim();
  if (!cleanName) throw new Error('文件夹名称不能为空');
  const db = await openDB();
  const tx = db.transaction('folders', 'readwrite');
  const store = tx.objectStore('folders');
  const existing = await reqPromise(store.get(id));
  if (!existing) throw new Error('文件夹不存在');
  existing.name = cleanName;
  existing.updatedAt = Date.now();
  store.put(existing);
  await txDone(tx);
  return existing;
}

export async function deleteFolder(id) {
  const db = await openDB();
  const tx = db.transaction(['folders', 'notes'], 'readwrite');
  tx.objectStore('folders').delete(id);
  const notesStore = tx.objectStore('notes');
  const notes = await reqPromise(notesStore.getAll());
  notes.forEach((n) => {
    if (n.folderId === id) {
      n.folderId = null;
      notesStore.put(n);
    }
  });
  await txDone(tx);
}

// ==================== 笔记 CRUD ====================

export async function getAllNotes() {
  const db = await openDB();
  const tx = db.transaction('notes', 'readonly');
  return reqPromise(tx.objectStore('notes').getAll());
}

export async function getNoteById(id) {
  const db = await openDB();
  const tx = db.transaction('notes', 'readonly');
  return reqPromise(tx.objectStore('notes').get(id));
}

export async function saveNote(note) {
  const db = await openDB();
  const now = Date.now();
  const record = {
    id: note.id || uid('note'),
    title: note.title || '未命名笔记',
    type: note.type || 'mic',
    folderId: note.folderId ?? null,
    isStarred: Boolean(note.isStarred),
    hasRedDot: Boolean(note.hasRedDot),
    isUnread: Boolean(note.isUnread),
    audioId: note.audioId ?? null,
    duration: note.duration ?? 0,
    transcript: note.transcript || [],
    flags: note.flags || [],
    userNotes: note.userNotes || '',
    attachments: note.attachments || [],
    summary: note.summary || '',
    perfMetrics: note.perfMetrics || null,
    createdAt: note.createdAt || now,
    updatedAt: note.updatedAt || now
  };
  const tx = db.transaction('notes', 'readwrite');
  tx.objectStore('notes').put(record);
  await txDone(tx);
  return record;
}

export async function toggleNoteStar(noteId) {
  const db = await openDB();
  const tx = db.transaction('notes', 'readwrite');
  const store = tx.objectStore('notes');
  const note = await reqPromise(store.get(noteId));
  if (!note) return null;
  note.isStarred = !note.isStarred;
  store.put(note);
  await txDone(tx);
  return note;
}

export async function deleteNote(noteId) {
  const db = await openDB();
  const tx = db.transaction(['notes', 'audioBlobs', 'todos'], 'readwrite');
  const note = await reqPromise(tx.objectStore('notes').get(noteId));
  tx.objectStore('notes').delete(noteId);

  if (note?.audioId) {
    tx.objectStore('audioBlobs').delete(note.audioId);
  }
  const todosStore = tx.objectStore('todos');
  const allTodos = await reqPromise(todosStore.getAll());
  allTodos.forEach((t) => {
    if (t.noteId === noteId) todosStore.delete(t.id);
  });
  await txDone(tx);
}

// ==================== 音频 Blob 独立存储 ====================

export async function saveAudioBlob({ noteId, blob, fileName, duration = 0 }) {
  const db = await openDB();
  const record = {
    id: uid('aud'),
    noteId,
    blob,
    fileName: fileName || 'recording.webm',
    mimeType: blob.type || 'audio/mpeg',
    size: blob.size || 0,
    duration,
    createdAt: Date.now()
  };
  const tx = db.transaction('audioBlobs', 'readwrite');
  tx.objectStore('audioBlobs').put(record);
  await txDone(tx);
  return record;
}

export async function getAudioBlob(audioId) {
  const db = await openDB();
  const tx = db.transaction('audioBlobs', 'readonly');
  return reqPromise(tx.objectStore('audioBlobs').get(audioId));
}

/**
 * 读取本地音频真实时长（带超时保护，不阻塞大文件写入）
 */
function probeAudioDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url);
      resolve(0);
    }, 4000);

    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      const sec = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
      URL.revokeObjectURL(url);
      resolve(sec);
    };
    audio.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(0);
    };
    audio.src = url;
  });
}

/**
 * 一键导入本地音频并创建对应笔记（供 <20min / >1h 性能测试）
 */
export async function importLocalAudioFile(file, folderId = null) {
  const duration = await probeAudioDuration(file);
  const noteId = uid('note');
  const audioRecord = await saveAudioBlob({
    noteId,
    blob: file,
    fileName: file.name,
    duration
  });

  const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
  const now = Date.now();
  return saveNote({
    id: noteId,
    title: cleanTitle || '导入音频',
    type: 'audio',
    folderId,
    isStarred: false,
    hasRedDot: true,
    audioId: audioRecord.id,
    duration,
    createdAt: now,
    updatedAt: now
  });
}

// ==================== 待办 CRUD ====================

export async function getAllTodos() {
  const db = await openDB();
  const tx = db.transaction('todos', 'readonly');
  return reqPromise(tx.objectStore('todos').getAll());
}

export async function saveTodo(todo) {
  const db = await openDB();
  const now = Date.now();
  const record = {
    id: todo.id || uid('todo'),
    noteId: todo.noteId ?? null,
    title: todo.title || '未命名待办',
    dueDate: todo.dueDate || '',
    dueTime: todo.dueTime || '',
    isDone: Boolean(todo.isDone),
    calendarSynced: Boolean(todo.calendarSynced),
    createdAt: todo.createdAt || now,
    updatedAt: now
  };
  const tx = db.transaction('todos', 'readwrite');
  tx.objectStore('todos').put(record);
  await txDone(tx);
  return record;
}

// ==================== 聚合查询与统计 ====================

export async function getHomeFeedData() {
  const [folders, notes, todos] = await Promise.all([
    getAllFolders(),
    getAllNotes(),
    getAllTodos()
  ]);

  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const pendingByNote = new Map();
  let totalPendingTodos = 0;

  todos.forEach((t) => {
    if (!t.isDone) {
      totalPendingTodos += 1;
      if (t.noteId) {
        pendingByNote.set(t.noteId, (pendingByNote.get(t.noteId) || 0) + 1);
      }
    }
  });

  const enrichedNotes = notes.map((n) => ({
    ...n,
    folderName: n.folderId ? (folderMap.get(n.folderId)?.name || '') : '',
    pendingTodoCount: pendingByNote.get(n.id) || 0
  }));

  return {
    folders,
    notes: enrichedNotes,
    totalPendingTodos
  };
}

export async function getStorageStats() {
  const db = await openDB();
  const tx = db.transaction(['folders', 'notes', 'todos', 'audioBlobs'], 'readonly');
  const [folders, notes, todos, audios] = await Promise.all([
    reqPromise(tx.objectStore('folders').getAll()),
    reqPromise(tx.objectStore('notes').getAll()),
    reqPromise(tx.objectStore('todos').getAll()),
    reqPromise(tx.objectStore('audioBlobs').getAll())
  ]);

  const totalBytes = audios.reduce((sum, a) => sum + (a.size || 0), 0);
  return {
    foldersCount: folders.length,
    notesCount: notes.length,
    todosCount: todos.length,
    audioCount: audios.length,
    audioTotalMB: (totalBytes / (1024 * 1024)).toFixed(2)
  };
}

// ==================== 初始演示数据（1:1 对齐 Figma 截图） ====================

export async function seedInitialDataIfEmpty() {
  const existingNotes = await getAllNotes();
  if (existingNotes.length > 0) return;

  const db = await openDB();
  const today1420 = new Date();
  today1420.setHours(14, 20, 0, 0);
  const baseTs = today1420.getTime();

  const folders = [
    { id: 'fld_cs61a', name: 'CS 61A', createdAt: baseTs - 80000, updatedAt: baseTs - 80000 },
    { id: 'fld_math54', name: 'Math 54', createdAt: baseTs - 70000, updatedAt: baseTs - 70000 },
    { id: 'fld_econ1', name: 'Econ 1', createdAt: baseTs - 60000, updatedAt: baseTs - 60000 }
  ];

  const seedNotes = [
    { id: 'note_1', title: 'CS 61A Lecture 12', type: 'mic', folderId: 'fld_cs61a', isStarred: true, hasRedDot: true, updatedAt: baseTs + 7000 },
    { id: 'note_2', title: 'CS 61A Lecture 12', type: 'pdf', folderId: 'fld_cs61a', isStarred: true, hasRedDot: true, updatedAt: baseTs + 6000 },
    { id: 'note_3', title: 'CS 61A Lecture 12', type: 'text', folderId: 'fld_cs61a', isStarred: false, hasRedDot: false, updatedAt: baseTs + 5000 },
    { id: 'note_4', title: 'CS 61A Lecture 12', type: 'video', folderId: 'fld_cs61a', isStarred: false, hasRedDot: false, updatedAt: baseTs + 4000 },
    { id: 'note_5', title: 'CS 61A Lecture 12', type: 'audio', folderId: 'fld_cs61a', isStarred: false, hasRedDot: false, updatedAt: baseTs + 3000 },
    { id: 'note_6', title: 'CS 61A Lecture 12', type: 'camera', folderId: 'fld_cs61a', isStarred: false, hasRedDot: false, updatedAt: baseTs + 2000 },
    { id: 'note_7', title: 'CS 61A Lecture 12', type: 'link', folderId: 'fld_cs61a', isStarred: false, hasRedDot: false, updatedAt: baseTs + 1000 }
  ];

  const seedTodos = [
    { id: 'todo_1', noteId: 'note_1', title: '复盘 Recursion Tree 课后例题', dueDate: '', dueTime: '', isDone: false, calendarSynced: false, createdAt: baseTs, updatedAt: baseTs },
    { id: 'todo_2', noteId: 'note_2', title: '整理 Lab 05 错题', dueDate: '', dueTime: '', isDone: false, calendarSynced: false, createdAt: baseTs, updatedAt: baseTs },
    { id: 'todo_3', noteId: 'note_2', title: '完成 HW 04 提交', dueDate: '', dueTime: '', isDone: false, calendarSynced: false, createdAt: baseTs, updatedAt: baseTs },
    { id: 'todo_4', noteId: 'note_2', title: '预约 TA Office Hour', dueDate: '', dueTime: '', isDone: false, calendarSynced: false, createdAt: baseTs, updatedAt: baseTs }
  ];

  const tx = db.transaction(['folders', 'notes', 'todos'], 'readwrite');
  folders.forEach((f) => tx.objectStore('folders').put(f));
  seedNotes.forEach((n) => tx.objectStore('notes').put({
    ...n,
    audioId: null,
    duration: 0,
    transcript: [],
    flags: [],
    summary: '',
    perfMetrics: null,
    createdAt: n.updatedAt
  }));
  seedTodos.forEach((t) => tx.objectStore('todos').put(t));
  await txDone(tx);
}

export async function resetToSeedData() {
  const db = await openDB();
  const tx = db.transaction(['folders', 'notes', 'todos', 'audioBlobs'], 'readwrite');
  tx.objectStore('folders').clear();
  tx.objectStore('notes').clear();
  tx.objectStore('todos').clear();
  tx.objectStore('audioBlobs').clear();
  await txDone(tx);
  await seedInitialDataIfEmpty();
}

// ==================== 时间格式化工具 ====================

export function formatCardTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  const isSameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (isSameDay) return `今天 ${hm}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();

  if (isYesterday) return `昨天 ${hm}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}