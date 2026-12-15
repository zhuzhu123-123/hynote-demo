# HyNote Pure Frontend Web App — Technical Specification (SPEC.md)

## 1. 技术底座（锁定，禁止变更）
- **形态**：纯前端原生 HTML + ES Modules JS + Tailwind CSS CDN，无构建工具，直接由 VS Code Live Server 启动。
- **视口容器**：固定 1x 移动端设计画布 `w-96 h-[874px]`（384 × 874px），`bg-neutral-100`，字族 `Noto Sans SC` + 系统无衬线回退。
- **持久化**：浏览器原生 `IndexedDB`（`HyNoteDB` v1），真实落盘音频 `Blob`、笔记、文件夹、待办。
- **AI 接口层**：`api.js` 采用可插拔 Provider 架构：
  - 默认模式：仅填 **Gemini 免费 API Key** 跑通「转录 + 总结 + 问答」全流程。
  - 预留模式：一键切换 **Groq Whisper**（`whisper-large-v3-turbo`）负责 ASR 转录，Gemini 负责结构化总结。

## 2. 模块清单与路由约定
| 路由 Hash | 页面模块 | 对应文件 | 状态 |
| :--- | :--- | :--- | :--- |
| `#home` | 主页（笔记列表、多维筛选、顶栏搜索、文件夹管理） | `home.js` | 第 1 轮已完成 |
| `#recording` | 录音中（麦克风实时录制 + 标记 Flag + 本地音频导入） | `recording.js` | 第 2 轮待开发（当前占位） |
| `#recording-result` | 录音结果（音频播放、AI 转录进度与性能耗时面板） | `recording-result.js` | 第 3 轮待开发（当前占位） |
| `#note-detail` | 笔记详情（声文同步、多级折叠大纲、查找替换、说话人修改） | `note-detail.js` | 第 4 轮待开发（当前占位） |
| `#todo-schedule` | 待办日程（待办勾选、日历视图、提醒配置） | `todo-schedule.js` | 第 5 轮待开发（当前占位） |
| `#search-filter` | 搜索筛选（全局高亮检索、历史记录、空态处理） | `search-filter.js` | 第 6 轮待开发（当前占位） |

## 3. IndexedDB 数据结构（`db.js`）
> **性能核心原则**：音频二进制大对象与笔记元数据**严格分表存储**（`audioBlobs` 与 `notes` 分离），避免主页列表加载时把 1 小时以上音频的几十~上百 MB Blob 读入内存。

- **`folders`**：`{ id, name, createdAt, updatedAt }`
- **`notes`**：`{ id, title, type, folderId, isStarred, hasRedDot, audioId, duration, transcript, flags, summary, perfMetrics, createdAt, updatedAt }`
  - `type` 枚举（对应主页 7 种图标）：`'mic' | 'pdf' | 'text' | 'video' | 'audio' | 'camera' | 'link'`
- **`audioBlobs`**：`{ id, noteId, blob, fileName, mimeType, size, duration, createdAt }`
- **`todos`**：`{ id, noteId, title, dueDate, dueTime, isDone, calendarSynced, createdAt, updatedAt }`

## 4. 长/短音频性能测试策略（< 20 分钟 & > 1 小时）
- **短音频（≤ 15MB，通常 < 20 分钟压缩音频）**：
  - Gemini 模式：支持 Inline Base64 直传 `generateContent`（省去上传握手，延迟最低）。
  - Groq 模式：单次 `multipart/form-data` 直传 Whisper。
- **长音频（> 15MB，通常 1 小时以上录音/课程视频音轨）**：
  - Gemini 模式：自动切换 **Gemini Files API（Resumable Upload，上限 2GB / ~9.5 小时音频）**，上传完成后轮询 `ACTIVE` 状态再发起带时间戳转录，避免浏览器 Base64 膨胀导致 OOM。
  - Groq 模式：单请求硬上限 25MB；`api.js` 已预留 `chunkAudioBlob()` 切片接口，在后续轮次接入 Web Audio / 字节分片并行转录。
- **性能埋点**：每次转录均返回 `perfMetrics = { provider, model, strategy, fileSizeMB, durationSec, uploadMs, transcribeMs, totalMs }` 以便对比短/长音频实测耗时。

## 5. 主页与全局交互约定（锁定）
- **顶栏左侧 `右划` 图标**：唤出侧边工作台抽屉（API Key 配置、导入本地音频测试、模块路由跳转、IndexedDB 容量查看与演示数据重置）。
- **顶栏 `添加设备` 胶囊**：唤出「连接附近的硬件」弹层，仅负责 HyNote 自家录音硬件连接（不混入录音或 API 设置）。
- **顶栏 `search` 图标**：点击原地展开顶栏搜索框，当前展开态即搜索视图；点击最右侧「取消」或**再次点击搜索图标**均收起并回到默认主页态。
- **卡片时间与星星置顶规则**：
  - 卡片时间仅代表**最后实质修改时间（`updatedAt`）**，点星星置顶绝不改动该时间；初始创建时间（`createdAt`）留待笔记详情页展示。
  - 星星 = 置顶，**永远排在列表最上方**；切换「最新更改 / 最早更改」仅在置顶区内部与未置顶区内部各自生效。
- **二级页面返回按钮规范**：待办、日历及后续所有二级页面左上角统一使用小号向左 v 字形箭头（`<`），不使用文字胶囊按钮。
- - **底栏三入口分工（锁定）**：左 `录音`（一键直达 `#recording`，满足紧急秒录）、中 `+ 新笔记`（弹出多模态导入半屏面板：拍照、上传 PDF、文本、YouTube 视频、上传图像、上传音频、URL 上传，其中上传音频已直连 IndexedDB 导入）、右 `AI 问答`（后续接入全局/单笔记问答）。AI 模板与添加待办均收归笔记详情页内。
- **延后打磨项（主线跑通后统一补齐）**：正式侧边栏菜单拆分为独立 `sidebar.js`；主页笔记卡片的左滑/右滑/长按手势在核心 6 模块跑通后统一接入。