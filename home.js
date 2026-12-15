/**
 * HyNote 主页模块 (home.js)
 * 严格还原 Figma Tailwind 视觉参数与 5 张交互态截图：
 * - 图 1：主页默认态（顶栏、筛选栏、7 种类型卡片、星标/红点/待办标签、底栏三胶囊）
 * - 图 2：点击“全部笔记”一级下拉菜单（含半透明遮罩与胶囊上抬）
 * - 图 3：展开“文件夹”二级双栏菜单（搜索文件夹、选中勾选、+ 新建文件夹、管理文件夹）
 * - 图 4：选中文件夹后展开顶栏搜索框（“在 [文件夹] 搜索...” + 取消）
 * - 图 5：全部笔记下展开顶栏搜索框（“搜索全部文件” + 取消）
 */

const NOTE_TYPES = [
  { key: 'mic', label: '录音笔记' },
  { key: 'pdf', label: 'PDF 文档' },
  { key: 'text', label: '文本笔记' },
  { key: 'video', label: '视频笔记' },
  { key: 'audio', label: '导入音频' },
  { key: 'camera', label: '拍照扫描' },
  { key: 'link', label: '网页链接' }
];

// 保留主页局部 UI 状态，避免切换回主页时丢失筛选上下文
const homeState = {
  filterMode: 'all',        // 'all' | 'todo' | 'uncategorized' | 'folder' | 'type'
  selectedFolderId: null,
  selectedType: null,
  sortMode: 'updated_desc', // 'updated_desc' | 'updated_asc'
  dropdownOpen: false,
  dropdownSubMenu: null,    // null | 'folder' | 'type'
  folderSearchQuery: '',
  managingFolders: false,
  searchOpen: false,
  searchQuery: '',
  newNoteSheetOpen: false
};

// ==================== 严格取自 Figma 的 SVG 图标库 ====================

const ICONS = {
  signal: `<svg width="18" height="11" viewBox="0 0 18 11" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.5 6.7002C1.77879 6.7002 1.91826 6.6996 2.03418 6.72266C2.51021 6.81734 2.88187 7.18999 2.97656 7.66602C2.99961 7.78193 3 7.92144 3 8.2002V9.2002C3 9.47886 2.99961 9.61848 2.97656 9.73438C2.88178 10.2102 2.51005 10.5821 2.03418 10.6768C1.91826 10.6998 1.77879 10.7002 1.5 10.7002C1.22121 10.7002 1.08174 10.6998 0.96582 10.6768C0.48995 10.5821 0.118223 10.2102 0.0234375 9.73438C0.000385105 9.61848 1.19764e-09 9.47886 0 9.2002V8.2002C0 7.92144 0.000388227 7.78193 0.0234375 7.66602C0.118125 7.18999 0.489792 6.81734 0.96582 6.72266C1.08174 6.6996 1.22121 6.7002 1.5 6.7002ZM6.2998 4.7002C6.57845 4.7002 6.7181 4.69964 6.83398 4.72266C7.31001 4.81734 7.68266 5.18999 7.77734 5.66602C7.80036 5.7819 7.7998 5.92156 7.7998 6.2002V9.2002C7.7998 9.47886 7.8004 9.61848 7.77734 9.73438C7.6826 10.2103 7.30996 10.5821 6.83398 10.6768C6.71808 10.6998 6.57854 10.7002 6.2998 10.7002C6.02113 10.7002 5.88152 10.6998 5.76562 10.6768C5.28983 10.582 4.918 10.2102 4.82324 9.73438C4.80019 9.61848 4.7998 9.47886 4.7998 9.2002V6.2002C4.7998 5.92146 4.8002 5.78192 4.82324 5.66602C4.91792 5.19004 5.28968 4.8174 5.76562 4.72266C5.88152 4.6996 6.02113 4.7002 6.2998 4.7002ZM10.9004 2.40039C11.1789 2.40039 11.3187 2.3998 11.4346 2.42285C11.9104 2.51767 12.2823 2.89032 12.377 3.36621C12.3999 3.48207 12.4004 3.62185 12.4004 3.90039V9.2002C12.4004 9.47886 12.4 9.61848 12.377 9.73438C12.2822 10.2101 11.9103 10.5819 11.4346 10.6768C11.3187 10.6998 11.1789 10.7002 10.9004 10.7002C10.6218 10.7002 10.4821 10.6998 10.3662 10.6768C9.89025 10.5821 9.51761 10.2103 9.42285 9.73438C9.3998 9.61848 9.40039 9.47886 9.40039 9.2002V3.90039C9.40039 3.62187 9.39986 3.48206 9.42285 3.36621C9.51754 2.89018 9.89018 2.51754 10.3662 2.42285C10.4821 2.39986 10.6219 2.40039 10.9004 2.40039ZM15.5996 0C15.8782 0 16.0179 0.000424711 16.1338 0.0234375C16.6098 0.118124 16.9825 0.489805 17.0771 0.96582C17.1002 1.08174 17.0996 1.22121 17.0996 1.5V9.2002C17.0996 9.47886 17.1002 9.61848 17.0771 9.73438C16.9824 10.2103 16.6097 10.5821 16.1338 10.6768C16.0179 10.6998 15.8782 10.7002 15.5996 10.7002C15.3211 10.7002 15.1813 10.6998 15.0654 10.6768C14.5897 10.5819 14.2178 10.2101 14.123 9.73438C14.1 9.61848 14.0996 9.47886 14.0996 9.2002V1.5C14.0996 1.22121 14.1 1.08174 14.123 0.96582C14.2177 0.489994 14.5897 0.118285 15.0654 0.0234375C15.1813 0.000390368 15.3211 4.79655e-09 15.5996 0Z" fill="#1F2024"/></svg>`,
  // Windows 下替代 SF Symbols 私有字符的等比例 iOS Wi-Fi / Battery 矢量
  wifi: `<svg width="16" height="12" viewBox="0 0 16 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 9.2C8.66 9.2 9.2 9.74 9.2 10.4C9.2 11.06 8.66 11.6 8 11.6C7.34 11.6 6.8 11.06 6.8 10.4C6.8 9.74 7.34 9.2 8 9.2ZM8 5.9C9.68 5.9 11.2 6.58 12.3 7.68L11.08 8.9C10.29 8.11 9.2 7.62 8 7.62C6.8 7.62 5.71 8.11 4.92 8.9L3.7 7.68C4.8 6.58 6.32 5.9 8 5.9ZM8 2.6C10.6 2.6 12.95 3.65 14.66 5.36L13.44 6.58C12.05 5.19 10.12 4.32 8 4.32C5.88 4.32 3.95 5.19 2.56 6.58L1.34 5.36C3.05 3.65 5.4 2.6 8 2.6Z" fill="#1F2024"/></svg>`,
  battery: `<svg width="25" height="12" viewBox="0 0 25 12" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="0.75" y="0.75" width="20.5" height="10.5" rx="2.8" stroke="#1F2024" stroke-width="1.2"/><rect x="2.5" y="2.5" width="17" height="7" rx="1.4" fill="#1F2024"/><path d="M22.8 4.2V7.8C23.5 7.5 24 6.8 24 6C24 5.2 23.5 4.5 22.8 4.2Z" fill="#1F2024"/></svg>`,
  sidebar: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 3H19C20.1046 3 21 3.89543 21 5V19C21 20.1046 20.1046 21 19 21H5C3.89543 21 3 20.1046 3 19V5C3 3.89543 3.89543 3 5 3Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M9 3V21" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M14 9L17 12L14 15" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/></svg>`,
  searchDoc: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M11.1 22H6C5.46957 22 4.96086 21.7893 4.58579 21.4142C4.21071 21.0391 4 20.5304 4 20V4.00001C4 3.46957 4.21071 2.96087 4.58579 2.58579C4.96086 2.21072 5.46957 2.00001 6 2.00001H14C14.3169 1.99923 14.6308 2.06122 14.9236 2.18239C15.2164 2.30357 15.4823 2.48153 15.706 2.70601L19.295 6.29401C19.5193 6.51776 19.6971 6.78371 19.8181 7.07652C19.9391 7.36932 20.0009 7.68319 20 8.00001V11.25" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M14 2V7C14 7.26522 14.1054 7.51957 14.2929 7.70711C14.4804 7.89464 14.7348 8 15 8H20" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M21 22L18.12 19.12" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M19 17C19 18.6569 17.6569 20 16 20C14.3431 20 13 18.6569 13 17C13 15.3431 14.3431 14 16 14C17.6569 14 19 15.3431 19 17Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/></svg>`,
  circlePlus: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.6666 8.00004C14.6666 11.6819 11.6819 14.6667 7.99998 14.6667C4.31808 14.6667 1.33331 11.6819 1.33331 8.00004C1.33331 4.31814 4.31808 1.33337 7.99998 1.33337C11.6819 1.33337 14.6666 4.31814 14.6666 8.00004Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M5.33331 8H10.6666" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M8 5.33337V10.6667" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/></svg>`,
  checkBox: `<svg width="22" height="20" viewBox="0 0 22 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.44444 14.6667L17.2778 6.83333L15.7222 5.27778L9.44444 11.5556L6.27778 8.38889L4.72222 9.94444L9.44444 14.6667ZM3.22222 20C2.61111 20 2.08796 19.7824 1.65278 19.3472C1.21759 18.912 1 18.3889 1 17.7778V2.22222C1 1.61111 1.21759 1.08796 1.65278 0.652778C2.08796 0.217593 2.61111 0 3.22222 0H18.7778C19.3889 0 19.912 0.217593 20.3472 0.652778C20.7824 1.08796 21 1.61111 21 2.22222V17.7778C21 18.3889 20.7824 18.912 20.3472 19.3472C19.912 19.7824 19.3889 20 18.7778 20H3.22222ZM3.22222 17.7778H18.7778V2.22222H3.22222V17.7778Z" fill="black"/></svg>`,
  redDotSmall: `<svg width="8" height="8" viewBox="0 0 8 8" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="4" cy="4" r="3.96" fill="#FF383C" stroke-width="0.08" stroke="white"/></svg>`,
  calendar: `<svg width="25" height="25" viewBox="0 0 25 25" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8.05963 2.01489V5.03726" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M16.1193 2.01489V5.03726" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M5.03725 3.02234H19.1416C20.2544 3.02234 21.1565 3.92445 21.1565 5.03725V19.1416C21.1565 20.2544 20.2544 21.1565 19.1416 21.1565H5.03725C3.92445 21.1565 3.02234 20.2544 3.02234 19.1416V5.03725C3.02234 3.92445 3.92445 3.02234 5.03725 3.02234Z" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M3.02234 9.06714H21.1565" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M8.05963 13.0969H8.06971" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M12.0895 13.0969H12.0996" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M16.1193 13.0969H16.1293" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M8.05963 17.1267H8.06971" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M12.0895 17.1267H12.0996" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/><path d="M16.1193 17.1267H16.1293" stroke-width="1.64856" stroke-linecap="round" stroke-linejoin="round" stroke="black"/></svg>`,
  chevronDown: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 6L8 10L12 6" stroke-width="1.66667" stroke-linecap="round" stroke-linejoin="round" stroke="#1E1E1E"/></svg>`,
  sortArrows: `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12.25 9.33337L9.91665 11.6667L7.58331 9.33337" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#6B7280"/><path d="M9.91669 11.6667V2.33337" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#6B7280"/><path d="M1.75 4.66671L4.08333 2.33337L6.41667 4.66671" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#6B7280"/><path d="M4.08331 2.33337V11.6667" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#6B7280"/></svg>`,
  cardRedDot: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="6" cy="6" r="5" fill="#FF383C"/></svg>`,
  cardBlueDot: `<svg width="8" height="8" viewBox="0 0 8 8" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="4" cy="4" r="3.5" fill="#3B82F6"/></svg>`,  starFilled: `<svg width="19" height="18" viewBox="0 0 19 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.22943 1.33765L11.668 6.27794L17.1213 7.07501L13.1753 10.9183L14.1066 16.3479L9.22943 13.7831L4.35227 16.3479L5.28351 10.9183L1.33759 7.07501L6.79085 6.27794L9.22943 1.33765Z" fill="#FFCC00" stroke-width="1.9824" stroke-linecap="round" stroke-linejoin="round" stroke="#FFCC00"/></svg>`,
  starOutline: `<svg width="19" height="18" viewBox="0 0 19 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.22943 1.33765L11.668 6.27794L17.1213 7.07501L13.1753 10.9183L14.1066 16.3479L9.22943 13.7831L4.35227 16.3479L5.28351 10.9183L1.33759 7.07501L6.79085 6.27794L9.22943 1.33765Z" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" stroke="#D1D5DB"/></svg>`,
  todoSquare: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2.5 1.5H9.5C10.0523 1.5 10.5 1.94772 10.5 2.5V9.5C10.5 10.0523 10.0523 10.5 9.5 10.5H2.5C1.94772 10.5 1.5 10.0523 1.5 9.5V2.5C1.5 1.94772 1.94772 1.5 2.5 1.5Z" stroke-width="1.18" stroke-linecap="round" stroke-linejoin="round" stroke="#FF383C"/></svg>`,
  folderIcon: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 4.5C2 3.67157 2.67157 3 3.5 3H6.2C6.59782 3 6.97936 3.15804 7.26066 3.43934L8.32132 4.5H12.5C13.3284 4.5 14 5.17157 14 6V11.5C14 12.3284 13.3284 13 12.5 13H3.5C2.67157 13 2 12.3284 2 11.5V4.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M2 7H14" stroke="currentColor" stroke-width="1.3"/></svg>`,
  bottomRecord: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 2C10.3431 2 9 3.34315 9 5V12C9 13.6569 10.3431 15 12 15C13.6569 15 15 13.6569 15 12V5C15 3.34315 13.6569 2 12 2Z" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 10V12C19 15.866 15.866 19 12 19C8.13401 19 5 15.866 5 12V10" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 19V22" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 22H16" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`, 
  bottomNewNote: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 3V13M3 8H13" stroke="black" stroke-width="1.8" stroke-linecap="round"/></svg>`,  bottomQA: `<svg width="13" height="13" viewBox="0 0 13 13" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M11.9166 9.20833C11.9166 9.49565 11.8025 9.7712 11.5993 9.97437C11.3962 10.1775 11.1206 10.2917 10.8333 10.2917H3.69848C3.41119 10.2917 3.13568 10.4059 2.93256 10.6091L1.73981 11.8018C1.68603 11.8556 1.61751 11.8922 1.54291 11.9071C1.46832 11.9219 1.391 11.9143 1.32073 11.8852C1.25046 11.8561 1.1904 11.8068 1.14814 11.7436C1.10588 11.6803 1.08332 11.606 1.08331 11.5299V2.70833C1.08331 2.42102 1.19745 2.14547 1.40061 1.9423C1.60378 1.73914 1.87933 1.625 2.16665 1.625H10.8333C11.1206 1.625 11.3962 1.73914 11.5993 1.9423C11.8025 2.14547 11.9166 2.42102 11.9166 2.70833V9.20833Z" fill="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="black"/></svg>`,
  // 7 种笔记卡片类型图标（完全取自 Figma）
  type_mic: `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8.5 13.4584V15.5834" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M13.4584 7.08337V8.50004C13.4584 9.81507 12.936 11.0762 12.0061 12.0061C11.0762 12.936 9.81505 13.4584 8.50002 13.4584C7.18499 13.4584 5.92382 12.936 4.99395 12.0061C4.06408 11.0762 3.54169 9.81507 3.54169 8.50004V7.08337" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M8.5 1.41663C9.67361 1.41663 10.625 2.36802 10.625 3.54163V8.49996C10.625 9.67356 9.67361 10.625 8.5 10.625C7.32639 10.625 6.375 9.67356 6.375 8.49996V3.54163C6.375 2.36802 7.32639 1.41663 8.5 1.41663Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_pdf: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4.00002 14.6667C3.6464 14.6667 3.30726 14.5262 3.05721 14.2762C2.80716 14.0261 2.66669 13.687 2.66669 13.3334V2.66671C2.66669 2.31309 2.80716 1.97395 3.05721 1.7239C3.30726 1.47385 3.6464 1.33338 4.00002 1.33338H9.33335C9.54439 1.33303 9.75341 1.37444 9.94837 1.45522C10.1433 1.536 10.3204 1.65455 10.4694 1.80404L12.8614 4.19604C13.0112 4.34505 13.1301 4.52227 13.2111 4.71748C13.2922 4.91269 13.3337 5.12202 13.3334 5.33338V13.3334C13.3334 13.687 13.1929 14.0261 12.9428 14.2762C12.6928 14.5262 12.3536 14.6667 12 14.6667H4.00002Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M9.33331 1.33337V4.66671C9.33331 4.84352 9.40355 5.01309 9.52858 5.13811C9.6536 5.26314 9.82317 5.33337 9.99998 5.33337H13.3333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M8 8V12" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M10 10L8 8L6 10" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_text: `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.20831 14.875H14.875" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M10.625 3.54163L13.4583 6.37496" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M14.9982 4.82515C15.3727 4.45074 15.5832 3.9429 15.5832 3.41334C15.5833 2.88378 15.373 2.37588 14.9986 2.00138C14.6242 1.62688 14.1163 1.41645 13.5868 1.41638C13.0572 1.41632 12.5493 1.62662 12.1748 2.00103L2.72139 11.4566C2.55693 11.6205 2.4353 11.8224 2.36722 12.0445L1.43152 15.1272C1.41321 15.1884 1.41183 15.2535 1.42751 15.3155C1.4432 15.3774 1.47538 15.434 1.52062 15.4792C1.56587 15.5244 1.6225 15.5565 1.6845 15.572C1.74651 15.5876 1.81158 15.5861 1.87281 15.5677L4.95618 14.6327C5.17801 14.5653 5.37989 14.4444 5.5441 14.2807L14.9982 4.82515Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_video: `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M10.6484 8.10339C10.7174 8.14407 10.7746 8.20206 10.8144 8.27162C10.8541 8.34119 10.875 8.41993 10.875 8.50006C10.875 8.58018 10.8541 8.65892 10.8144 8.72849C10.7746 8.79805 10.7174 8.85604 10.6484 8.89672L7.76898 10.5627C7.69927 10.6018 7.62059 10.6221 7.54067 10.6216C7.46074 10.6211 7.38233 10.5997 7.31315 10.5597C7.24397 10.5197 7.18639 10.4623 7.14609 10.3933C7.1058 10.3243 7.08416 10.246 7.08331 10.1661V6.83406C7.08423 6.75424 7.10588 6.67603 7.14614 6.6071C7.1864 6.53817 7.24389 6.4809 7.31297 6.44089C7.38204 6.40089 7.46033 6.37953 7.54015 6.37892C7.61998 6.37831 7.69859 6.39845 7.76827 6.43739L10.6484 8.10339Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M2.83335 3.54163H14.1667C14.9491 3.54163 15.5834 4.17589 15.5834 4.95829V12.0416C15.5834 12.824 14.9491 13.4583 14.1667 13.4583H2.83335C2.05095 13.4583 1.41669 12.824 1.41669 12.0416V4.95829C1.41669 4.17589 2.05095 3.54163 2.83335 3.54163Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_audio: `<svg width="17" height="16" viewBox="0 0 17 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.41669 6.66663V8.66663" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M4.25 4V11.3333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M7.08331 2V14" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M9.91669 5.33337V10" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M12.75 3.33337V12" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M15.5833 6.66663V8.66663" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_camera: `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.91456 2.83337C10.1701 2.83337 10.4209 2.9025 10.6404 3.03343C10.8599 3.16437 11.0398 3.35223 11.1612 3.57712L11.5055 4.21462C11.6269 4.43951 11.8068 4.62738 12.0263 4.75832C12.2458 4.88925 12.4966 4.95838 12.7521 4.95837H14.1667C14.5424 4.95837 14.9027 5.10763 15.1684 5.37331C15.4341 5.63898 15.5834 5.99932 15.5834 6.37504V12.75C15.5834 13.1258 15.4341 13.4861 15.1684 13.7518C14.9027 14.0175 14.5424 14.1667 14.1667 14.1667H2.83335C2.45763 14.1667 2.0973 14.0175 1.83162 13.7518C1.56594 13.4861 1.41669 13.1258 1.41669 12.75V6.37504C1.41669 5.99932 1.56594 5.63898 1.83162 5.37331C2.0973 5.10763 2.45763 4.95837 2.83335 4.95837H4.2479C4.50319 4.95839 4.75375 4.88941 4.97307 4.75874C5.1924 4.62807 5.37233 4.44056 5.49385 4.21604L5.84023 3.57571C5.96175 3.35119 6.14169 3.16368 6.36101 3.03301C6.58033 2.90234 6.83089 2.83336 7.08619 2.83337H9.91456Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M10.625 9.20837C10.625 10.382 9.67361 11.3334 8.5 11.3334C7.32639 11.3334 6.375 10.382 6.375 9.20837C6.375 8.03477 7.32639 7.08337 8.5 7.08337C9.67361 7.08337 10.625 8.03477 10.625 9.20837Z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`,
  type_link: `<svg width="17" height="16" viewBox="0 0 17 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.08331 8.66668C7.38751 9.04944 7.77561 9.36614 8.22129 9.59531C8.66696 9.82448 9.1598 9.96076 9.66636 9.99491C10.1729 10.0291 10.6814 9.96026 11.1572 9.7932C11.633 9.62615 12.0651 9.36473 12.4241 9.02668L13.8408 7.69335C14.486 7.06468 14.8429 6.22267 14.8349 5.34868C14.8268 4.47469 14.4543 3.63865 13.7977 3.02062C13.141 2.4026 12.2527 2.05203 11.3241 2.04444C10.3955 2.03684 9.50086 2.37282 8.8329 2.98002L8.3229 3.45335" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/><path d="M9.91667 7.33332C9.61247 6.95057 9.22437 6.63387 8.77869 6.40469C8.33301 6.17552 7.84018 6.03924 7.33362 6.0051C6.82706 5.97095 6.31863 6.03974 5.8428 6.2068C5.36697 6.37386 4.93488 6.63527 4.57583 6.97332L3.15917 8.30665C2.51402 8.93533 2.15704 9.77734 2.16511 10.6513C2.17318 11.5253 2.54565 12.3614 3.20231 12.9794C3.85896 13.5974 4.74726 13.948 5.67587 13.9556C6.60448 13.9632 7.49912 13.6272 8.16708 13.02L8.67 12.5467" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#9CA3AF"/></svg>`
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFilterLabel(folders) {
  if (homeState.filterMode === 'todo') return { icon: '', text: '含 To-Do' };
  if (homeState.filterMode === 'uncategorized') return { icon: '', text: '未分类' };
  if (homeState.filterMode === 'folder') {
    const f = folders.find((x) => x.id === homeState.selectedFolderId);
    return { icon: ICONS.folderIcon, text: f ? f.name : '全部笔记' };
  }
  if (homeState.filterMode === 'type') {
    const t = NOTE_TYPES.find((x) => x.key === homeState.selectedType);
    return { icon: '', text: t ? t.label : '全部笔记' };
  }
  return { icon: '', text: '全部笔记' };
}

function applyFiltersAndSort(notes) {
  let result = [...notes];

  if (homeState.filterMode === 'todo') {
    result = result.filter((n) => n.pendingTodoCount > 0);
  } else if (homeState.filterMode === 'uncategorized') {
    result = result.filter((n) => !n.folderId);
  } else if (homeState.filterMode === 'folder' && homeState.selectedFolderId) {
    result = result.filter((n) => n.folderId === homeState.selectedFolderId);
  } else if (homeState.filterMode === 'type' && homeState.selectedType) {
    result = result.filter((n) => n.type === homeState.selectedType);
  }

  const q = homeState.searchQuery.trim().toLowerCase();
  if (q) {
    result = result.filter((n) =>
      n.title.toLowerCase().includes(q) ||
      (n.folderName && n.folderName.toLowerCase().includes(q))
    );
  }

  result.sort((a, b) => {
    const starDiff = Number(Boolean(b.isStarred)) - Number(Boolean(a.isStarred));
    if (starDiff !== 0) return starDiff;
    return homeState.sortMode === 'updated_desc'
      ? b.updatedAt - a.updatedAt
      : a.updatedAt - b.updatedAt;
  });
  return result;
}

// ==================== 主页渲染入口 ====================

export async function renderHome(container, ctx) {
  const { db, navigate, showToast, openDrawer, openDeviceModal } = ctx;
  const { folders, notes, totalPendingTodos } = await db.getHomeFeedData();
  const visibleNotes = applyFiltersAndSort(notes);
  const filterPill = getFilterLabel(folders);
  const selectedFolder = folders.find((f) => f.id === homeState.selectedFolderId);

  container.innerHTML = `
    <div data-layer="主页" class="w-96 h-[874px] relative bg-neutral-100 overflow-hidden flex flex-col justify-start items-start">

      <!-- 顶栏 -->
      <div data-layer="顶栏" class="w-96 flex flex-col justify-start items-start shrink-0">
        <!-- iOS Status Bar -->
        <div data-layer="iOS / Status Bar顶部电量网络时间" class="w-96 h-16 relative">
          <div class="w-14 h-6 left-[21.33px] top-[19.41px] absolute overflow-hidden">
            <div class="w-14 left-0 top-[3px] absolute text-center text-neutral-800 text-base font-semibold font-['SF_Pro_Text',sans-serif]">9:41</div>
          </div>
          <div class="right-5 top-[25px] absolute flex items-center gap-1.5">
            <span>${ICONS.signal}</span>
            <span>${ICONS.wifi}</span>
            <span>${ICONS.battery}</span>
          </div>
        </div>

        <!-- 顶部功能区 -->
        <div data-layer="顶部功能区" class="w-96 flex flex-col justify-start items-start gap-px">
          ${homeState.searchOpen ? `
            <!-- 顶栏搜索展开态（严格对齐图 4 / 图 5） -->
            <div data-layer="顶栏搜索态" class="self-stretch h-11 px-4 flex justify-between items-center gap-2.5">
              <div class="flex items-center gap-3 shrink-0">
                <button id="btn-sidebar" class="cursor-pointer active:opacity-60" title="打开工作台">${ICONS.sidebar}</button>
                <button id="btn-search-toggle" class="cursor-pointer active:opacity-60" title="高级搜索页">${ICONS.searchDoc}</button>
              </div>
              <div class="flex-1 h-8 px-3 bg-neutral-200/75 rounded-[999px] flex items-center gap-1.5 min-w-0">
                ${homeState.filterMode === 'folder' && selectedFolder && !homeState.searchQuery ? `
                  <span class="text-gray-400 text-xs flex items-center gap-1 pointer-events-none truncate">
                    <span>在</span>
                    <span class="inline-flex text-gray-400">${ICONS.folderIcon}</span>
                    <span>${escapeHtml(selectedFolder.name)} 搜索...</span>
                  </span>
                ` : ''}
                <input
                  id="home-search-input"
                  type="text"
                  value="${escapeHtml(homeState.searchQuery)}"
                  placeholder="${homeState.filterMode === 'folder' && selectedFolder ? '' : '搜索全部文件'}"
                  class="flex-1 min-w-0 bg-transparent text-xs text-gray-900 placeholder:text-gray-400 outline-none ${homeState.filterMode === 'folder' && selectedFolder && !homeState.searchQuery ? 'w-1' : ''}"
                />
                <button id="btn-voice-search" class="shrink-0 opacity-80 active:opacity-50" title="开始录音">${ICONS.type_mic}</button>
              </div>
              <button id="btn-search-cancel" class="h-8 px-3 bg-white rounded-[999px] shadow-[0px_1px_3px_rgba(0,0,0,0.06)] text-xs font-medium text-neutral-900 whitespace-nowrap shrink-0">取消</button>
            </div>
          ` : `
            <!-- 顶栏初始态（严格对齐图 1） -->
            <div data-layer="顶栏初始状态" class="self-stretch h-11 px-4 flex justify-between items-center">
              <div data-layer="左边" class="flex justify-start items-center gap-3">
                <button id="btn-sidebar" class="cursor-pointer active:opacity-60" title="工作台 / API配置 / 导入音频">${ICONS.sidebar}</button>
                <button id="btn-search-toggle" class="cursor-pointer active:opacity-60" title="搜索笔记">${ICONS.searchDoc}</button>
              </div>
              <div data-layer="右边" class="flex justify-start items-center gap-3">
                <button id="btn-add-device" data-layer="添加设备" class="h-7 px-2.5 py-1.5 bg-white rounded-[99px] outline outline-1 outline-offset-[-1px] outline-gray-300 inline-flex justify-center items-center active:scale-95 transition-transform">
                  <div class="inline-flex justify-start items-center gap-1 whitespace-nowrap">
                    <span>${ICONS.circlePlus}</span>
                    <span class="text-gray-900 text-xs font-bold font-['Noto_Sans_SC']">添加设备</span>
                  </div>
                </button>
                <button id="btn-top-todo" class="w-5 h-5 relative cursor-pointer active:opacity-60" title="待办列表">
                  <div class="left-0 top-0 absolute">${ICONS.checkBox}</div>
                  ${totalPendingTodos > 0 ? `<div class="left-[15px] top-[-4px] absolute">${ICONS.redDotSmall}</div>` : ''}
                </button>
                <button id="btn-top-calendar" class="relative cursor-pointer active:opacity-60" title="日程视图">${ICONS.calendar}</button>
              </div>
            </div>
          `}

          <!-- 筛选区 -->
          <div data-layer="筛选区" class="w-96 h-11 px-4 flex justify-between items-center relative">
            <button
              id="btn-filter-pill"
              data-layer="全部笔记"
              class="pl-2.5 pr-1.5 py-1.5 bg-white rounded-[999px] outline outline-1 outline-offset-[-1px] outline-gray-200 flex justify-center items-center gap-1.5 ${homeState.dropdownOpen ? 'relative z-30 shadow-sm' : ''}"
            >
              <div class="flex justify-start items-center gap-1">
                ${filterPill.icon ? `<span class="text-neutral-900 inline-flex">${filterPill.icon}</span>` : ''}
                <span class="text-neutral-900 text-xs font-bold font-['Noto_Sans_SC'] whitespace-nowrap max-w-[140px] truncate">${escapeHtml(filterPill.text)}</span>
                <span class="transition-transform duration-150 ${homeState.dropdownOpen ? 'rotate-180' : ''}">${ICONS.chevronDown}</span>
              </div>
            </button>

            <div data-layer="搜索筛选区" class="h-11 flex justify-center items-center gap-2">
              <button
                id="btn-sort-pill"
                data-layer="list"
                class="px-3 py-1.5 bg-white rounded-[999px] outline outline-1 outline-offset-[-1px] outline-gray-200 flex justify-center items-center gap-1.5 active:scale-95 transition-transform"
              >
                <div class="flex justify-start items-center gap-[5px] whitespace-nowrap">
                  <span class="text-stone-900 text-xs font-bold font-['Noto_Sans_SC']">${homeState.sortMode === 'updated_desc' ? '最新更改' : '最早更改'}</span>
                  <span>${ICONS.sortArrows}</span>
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 笔记卡片列表（严格还原 px-4 py-2 gap-4 与卡片 80px / rounded-xl / shadow） -->
      <div data-layer="笔记卡片" class="w-96 flex-1 px-4 py-2 flex flex-col justify-start items-start gap-4 overflow-y-auto no-scrollbar">
        ${visibleNotes.length === 0 ? `
          <div class="w-full py-20 flex flex-col items-center justify-center text-center gap-2">
            <div class="text-sm font-bold text-gray-500">暂无匹配的笔记</div>
            <div class="text-xs text-gray-400">可点击左上角“添加设备”导入音频或切换筛选条件</div>
          </div>
        ` : visibleNotes.map((note) => renderNoteCard(note, db)).join('')}
      </div>

      <!-- 下面功能区（严格还原 h-12 px-7 py-3 border-t border-neutral-500/30 gap-4） -->
      <div data-layer="下面功能区" class="w-96 h-12 px-7 py-3 bg-neutral-100 border-t border-neutral-500/30 flex justify-center items-center gap-4 shrink-0">
        <button id="btn-bottom-record" class="w-24 px-2.5 py-[5px] bg-white rounded-xl shadow-[0px_2px_8px_0px_rgba(0,0,0,0.08)] flex justify-center items-center gap-1.5 whitespace-nowrap active:scale-95 transition-transform">
          <span class="shrink-0 flex items-center">${ICONS.bottomRecord}</span>
          <span class="text-black text-xs font-medium font-['Noto_Sans_SC'] leading-5">录音</span>
        </button>
        <button id="btn-bottom-new-note" class="w-24 px-2.5 py-[5px] bg-white rounded-xl shadow-[0px_2px_8px_0px_rgba(0,0,0,0.08)] flex justify-center items-center gap-1.5 whitespace-nowrap active:scale-95 transition-transform">
          <span class="shrink-0 flex items-center">${ICONS.bottomNewNote}</span>
          <span class="text-stone-900 text-xs font-medium font-['Noto_Sans_SC'] leading-5">新笔记</span>
        </button>
        <button id="btn-bottom-qa" class="w-24 px-2.5 py-[5px] bg-white rounded-xl shadow-[0px_2px_8px_0px_rgba(0,0,0,0.08)] flex justify-center items-center gap-1.5 whitespace-nowrap active:scale-95 transition-transform">
          <span class="shrink-0">${ICONS.bottomQA}</span>
          <span class="text-black text-xs font-medium font-['Noto_Sans_SC'] leading-5">AI 问答</span>
        </button>
      </div>

      <!-- 筛选下拉遮罩 + 一级/二级菜单（严格对齐图 2 & 图 3） -->
      ${homeState.dropdownOpen ? renderFilterDropdown(folders) : ''}
      ${homeState.newNoteSheetOpen ? renderNewNoteSheet() : ''}
    </div>
  `;

  bindHomeEvents(container, ctx, folders);
}

function renderNoteCard(note, db) {
  const typeIcon = ICONS[`type_${note.type}`] || ICONS.type_mic;
  const timeLabel = db.formatCardTime(note.updatedAt);

  return `
    <div
      data-note-id="${escapeHtml(note.id)}"
      data-layer="卡片"
      class="note-card group self-stretch h-20 px-4 py-3.5 bg-white rounded-xl shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] outline outline-1 outline-offset-[-1px] outline-gray-200 flex flex-col justify-center items-start gap-2 cursor-pointer active:scale-[0.99] transition-transform shrink-0"
    >
      <div data-layer="第一行" class="w-full h-5 flex justify-between items-center gap-2">
        <div class="flex justify-start items-center gap-2 min-w-0">
          <div class="flex justify-start items-center gap-2 min-w-0">
            <span class="w-4 h-4 shrink-0 flex items-center justify-center">${typeIcon}</span>
            ${note.isUnread ? `<span class="shrink-0 flex items-center" title="未读">${ICONS.cardBlueDot}</span>` : ''}
            <div class="text-gray-900 text-base font-bold font-['Noto_Sans_SC'] truncate">${escapeHtml(note.title)}</div>
          </div>
          ${note.pendingTodoCount > 0 ? `<span class="shrink-0 flex items-center">${ICONS.cardRedDot}</span>` : ''}
        </div>
        <button
          data-star-id="${escapeHtml(note.id)}"
          class="btn-star shrink-0 p-0.5 ${note.isStarred ? 'opacity-100' : 'opacity-0 group-hover:opacity-60'} transition-opacity"
          title="收藏/取消收藏"
        >
          ${note.isStarred ? ICONS.starFilled : ICONS.starOutline}
        </button>
      </div>

      <div data-layer="第二" class="inline-flex justify-start items-center gap-2">
        ${note.folderName ? `
          <div class="min-w-[48px] h-5 px-1.5 py-0.5 bg-gray-100 rounded flex justify-center items-center overflow-hidden">
            <div class="text-black text-xs font-bold font-['Noto_Sans_SC'] whitespace-nowrap">${escapeHtml(note.folderName)}</div>
          </div>
        ` : ''}
        ${note.pendingTodoCount > 0 ? `
          <div class="h-5 px-1.5 py-0.5 bg-red-500/20 rounded flex justify-center items-center overflow-hidden">
            <div class="flex items-center gap-1 whitespace-nowrap">
              <span>${ICONS.todoSquare}</span>
              <span class="text-red-500 text-xs font-bold font-['Noto_Sans_SC']">待办·${note.pendingTodoCount}</span>
            </div>
          </div>
        ` : ''}
        <div class="text-gray-400 text-xs font-bold font-['Noto_Sans_SC'] whitespace-nowrap">${escapeHtml(timeLabel)}</div>
      </div>
    </div>
  `;
}

function renderFilterDropdown(folders) {
  const isTwoCol = homeState.dropdownSubMenu === 'folder' || homeState.dropdownSubMenu === 'type';
  const filteredFolders = folders.filter((f) =>
    f.name.toLowerCase().includes(homeState.folderSearchQuery.trim().toLowerCase())
  );

    const leftItemClass = (active) =>
    `w-full px-2.5 py-2 rounded-xl text-left text-[13px] whitespace-nowrap flex items-center justify-between transition-colors ${
      active ? 'bg-neutral-100 text-neutral-900 font-medium' : 'text-neutral-800 hover:bg-neutral-50'
    }`;

  return `
    <!-- 半透明暗化遮罩 -->
    <div id="dropdown-backdrop" class="absolute inset-0 bg-black/20 z-20"></div>

    <!-- 浮层菜单面板（图 2 一级 / 图 3 二级双栏） -->
    <div
      id="dropdown-panel"
      class="absolute top-[154px] left-4 ${isTwoCol ? 'right-4' : 'w-[116px]'} bg-white rounded-2xl shadow-[0px_8px_24px_rgba(0,0,0,0.12)] z-30 overflow-hidden flex"
    >
      <!-- 左侧一级菜单 -->
      <div class="${isTwoCol ? 'w-[104px] border-r border-gray-100 shrink-0' : 'w-full'} p-1.5 flex flex-col gap-0.5">
        <button data-filter-item="all" class="${leftItemClass(homeState.filterMode === 'all' && !homeState.dropdownSubMenu)}">
          <span>全部笔记</span>
        </button>
        <button data-filter-item="todo" class="${leftItemClass(homeState.filterMode === 'todo' && !homeState.dropdownSubMenu)}">
          <span>含 To-Do</span>
        </button>
        <button data-filter-item="uncategorized" class="${leftItemClass(homeState.filterMode === 'uncategorized' && !homeState.dropdownSubMenu)}">
          <span>未分类</span>
        </button>
        <button data-filter-item="folder" class="${leftItemClass(homeState.dropdownSubMenu === 'folder' || (homeState.filterMode === 'folder' && !homeState.dropdownSubMenu))}">
          <span>文件夹</span>
          <span class="text-xs text-gray-500 ${homeState.dropdownSubMenu === 'folder' ? 'opacity-100' : 'opacity-60'}">&gt;</span>
        </button>
        <button data-filter-item="type" class="${leftItemClass(homeState.dropdownSubMenu === 'type' || (homeState.filterMode === 'type' && !homeState.dropdownSubMenu))}">
          <span>类型</span>
          <span class="text-xs text-gray-500">&gt;</span>
        </button>
      </div>

      <!-- 右侧二级菜单：文件夹（对齐图 3） -->
      ${homeState.dropdownSubMenu === 'folder' ? `
        <div class="flex-1 p-2.5 flex flex-col min-w-0 max-h-[360px]">
          <div class="h-8 px-2.5 bg-neutral-100 rounded-full flex items-center gap-1.5 mb-2 shrink-0">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="4.8" stroke="#9CA3AF" stroke-width="1.6"/><path d="M10.8 10.8L14 14" stroke="#9CA3AF" stroke-width="1.6" stroke-linecap="round"/></svg>
            <input
              id="folder-search-input"
              type="text"
              value="${escapeHtml(homeState.folderSearchQuery)}"
              placeholder="搜索文件夹..."
              class="flex-1 min-w-0 bg-transparent text-xs text-gray-900 placeholder:text-gray-400 outline-none"
            />
          </div>

          <div class="flex-1 overflow-y-auto no-scrollbar space-y-0.5 min-h-[140px]">
            ${filteredFolders.length === 0 ? `
              <div class="py-6 text-center text-xs text-gray-400">无匹配文件夹</div>
            ` : filteredFolders.map((f) => {
              const isSelected = homeState.filterMode === 'folder' && homeState.selectedFolderId === f.id;
              return `
                <div class="flex items-center justify-between px-2.5 py-2 rounded-lg ${isSelected ? 'bg-neutral-100' : 'hover:bg-neutral-50'}">
                  <button data-select-folder="${escapeHtml(f.id)}" class="flex-1 text-left text-xs text-neutral-900 truncate pr-2">
                    ${escapeHtml(f.name)}
                  </button>
                  ${homeState.managingFolders ? `
                    <div class="flex items-center gap-1.5 shrink-0">
                      <button data-rename-folder="${escapeHtml(f.id)}" class="text-[11px] text-gray-500 hover:text-gray-900">改名</button>
                      <button data-delete-folder="${escapeHtml(f.id)}" class="text-[11px] text-red-500">删</button>
                    </div>
                  ` : (isSelected ? `<span class="text-neutral-900 text-xs font-bold shrink-0">✓</span>` : '')}
                </div>
              `;
            }).join('')}
          </div>

          <div class="pt-2.5 mt-2 border-t border-gray-100 flex items-center gap-2 shrink-0">
            <button id="btn-new-folder" class="flex-1 h-8 px-2 bg-neutral-100 hover:bg-neutral-200/70 rounded-full text-xs font-medium text-neutral-900 flex items-center justify-center gap-1 whitespace-nowrap">
              <span>+</span>
              <span>新建文件夹</span>
            </button>
            <button id="btn-manage-folder" class="flex-1 h-8 px-2 ${homeState.managingFolders ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-900'} rounded-full text-xs font-medium flex items-center justify-center gap-1 whitespace-nowrap">
              <span class="inline-flex">${ICONS.folderIcon}</span>
              <span>${homeState.managingFolders ? '完成管理' : '管理文件夹'}</span>
            </button>
          </div>
        </div>
      ` : ''}

      <!-- 右侧二级菜单：类型筛选 -->
      ${homeState.dropdownSubMenu === 'type' ? `
        <div class="flex-1 p-2.5 flex flex-col min-w-0 max-h-[320px] overflow-y-auto no-scrollbar space-y-0.5">
          ${NOTE_TYPES.map((t) => {
            const isSelected = homeState.filterMode === 'type' && homeState.selectedType === t.key;
            return `
              <button data-select-type="${t.key}" class="w-full px-2.5 py-2 rounded-lg flex items-center justify-between text-xs ${isSelected ? 'bg-neutral-100 font-medium text-neutral-900' : 'text-neutral-800 hover:bg-neutral-50'}">
                <span class="flex items-center gap-2">
                  <span class="w-4 h-4 flex items-center justify-center">${ICONS[`type_${t.key}`]}</span>
                  <span>${t.label}</span>
                </span>
                ${isSelected ? '<span class="font-bold">✓</span>' : ''}
              </button>
            `;
          }).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

// ==================== 事件绑定 ====================

function renderNewNoteSheet() {
  const imageIcon = `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2.5" width="13" height="12" rx="2" stroke="#171717" stroke-width="1.6"/><circle cx="6" cy="6.2" r="1.2" fill="#171717"/><path d="M2.5 12L6.2 8.8L9.2 11.4L11.5 9.3L14.5 12" stroke="#171717" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const items = [
    { key: 'camera', title: '拍照', desc: '使用相机添加照片', icon: ICONS.type_camera },
    { key: 'pdf', title: '上传 PDF', desc: '从文件中附加文档', icon: ICONS.type_pdf },
    { key: 'text', title: '文本', desc: '输入或粘贴文本以创建笔记', icon: ICONS.type_text },
    { key: 'video', title: '使用 YouTube 视频', desc: '总结、转录 YouTube 视频', icon: ICONS.type_video },
    { key: 'image', title: '上传图像', desc: '从照片库中选择', icon: imageIcon },
    { key: 'audio', title: '上传音频', desc: '从您的设备添加音频文件', icon: ICONS.type_audio },
    { key: 'link', title: '通过 URL 上传', desc: '网站、录音、PDF、图像文件', icon: ICONS.type_link }
  ];

  return `
    <div id="new-note-backdrop" class="absolute inset-0 bg-black/25 z-40"></div>
    <div class="absolute left-0 right-0 bottom-0 bg-white rounded-t-3xl pt-2.5 pb-6 px-5 z-50 shadow-2xl max-h-[78%] flex flex-col">
      <div class="w-10 h-1 bg-neutral-300 rounded-full mx-auto mb-3 shrink-0"></div>
      <div class="overflow-y-auto no-scrollbar divide-y divide-neutral-100">
        ${items.map((item) => `
          <button data-new-note-action="${item.key}" class="w-full py-3.5 flex items-center gap-3.5 text-left active:bg-neutral-50 transition-colors">
            <span class="w-6 h-6 shrink-0 flex items-center justify-center opacity-85">${item.icon}</span>
            <div class="flex-1 min-w-0">
              <div class="text-sm font-bold text-neutral-900 leading-5">${item.title}</div>
              <div class="text-xs text-neutral-400 mt-0.5 truncate">${item.desc}</div>
            </div>
          </button>
        `).join('')}
      </div>
    </div>
  `;
}
function bindHomeEvents(container, ctx, folders) {
  const { db, navigate, showToast, openDrawer, openDeviceModal } = ctx;
  const rerender = () => renderHome(container, ctx);

  // 顶栏按钮
  container.querySelector('#btn-sidebar')?.addEventListener('click', openDrawer);
  container.querySelector('#btn-add-device')?.addEventListener('click', openDeviceModal);
  container.querySelector('#btn-top-todo')?.addEventListener('click', () => navigate('todo-schedule', { tab: 'todo' }));
  container.querySelector('#btn-top-calendar')?.addEventListener('click', () => navigate('todo-schedule', { tab: 'calendar' }));

// 顶栏搜索态切换（再次点击搜索图标或点击取消均收起回默认态）
  container.querySelector('#btn-search-toggle')?.addEventListener('click', () => {
    if (homeState.searchOpen) {
      homeState.searchOpen = false;
      homeState.searchQuery = '';
      rerender();
      return;
    }
    homeState.searchOpen = true;
    homeState.dropdownOpen = false;
    rerender().then(() => {
      container.querySelector('#home-search-input')?.focus();
    });
  });

  container.querySelector('#btn-search-cancel')?.addEventListener('click', () => {
    homeState.searchOpen = false;
    homeState.searchQuery = '';
    rerender();
  });

  container.querySelector('#btn-voice-search')?.addEventListener('click', () => {
    navigate('recording');
  });

  const searchInput = container.querySelector('#home-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      homeState.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      rerender().then(() => {
        const nextInput = container.querySelector('#home-search-input');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') searchInput.blur();
    });
  }

  // 筛选胶囊 & 排序胶囊
  container.querySelector('#btn-filter-pill')?.addEventListener('click', () => {
    homeState.dropdownOpen = !homeState.dropdownOpen;
    if (!homeState.dropdownOpen) {
      homeState.dropdownSubMenu = null;
      homeState.managingFolders = false;
    }
    rerender();
  });

  container.querySelector('#btn-sort-pill')?.addEventListener('click', () => {
    homeState.sortMode = homeState.sortMode === 'updated_desc' ? 'updated_asc' : 'updated_desc';
    rerender();
  });

  // 下拉菜单交互
  container.querySelector('#dropdown-backdrop')?.addEventListener('click', () => {
    homeState.dropdownOpen = false;
    homeState.dropdownSubMenu = null;
    homeState.managingFolders = false;
    rerender();
  });

  container.querySelectorAll('[data-filter-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.filterItem;
      if (key === 'folder' || key === 'type') {
        homeState.dropdownSubMenu = key;
        rerender();
        return;
      }
      homeState.filterMode = key;
      homeState.selectedFolderId = null;
      homeState.selectedType = null;
      homeState.dropdownOpen = false;
      homeState.dropdownSubMenu = null;
      rerender();
    });
  });

  const folderSearchInput = container.querySelector('#folder-search-input');
  if (folderSearchInput) {
    folderSearchInput.addEventListener('input', (e) => {
      homeState.folderSearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      rerender().then(() => {
        const next = container.querySelector('#folder-search-input');
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    });
  }

  container.querySelectorAll('[data-select-folder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      homeState.filterMode = 'folder';
      homeState.selectedFolderId = btn.dataset.selectFolder;
      homeState.selectedType = null;
      homeState.dropdownOpen = false;
      homeState.dropdownSubMenu = null;
      homeState.managingFolders = false;
      rerender();
    });
  });

  container.querySelectorAll('[data-select-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      homeState.filterMode = 'type';
      homeState.selectedType = btn.dataset.selectType;
      homeState.selectedFolderId = null;
      homeState.dropdownOpen = false;
      homeState.dropdownSubMenu = null;
      rerender();
    });
  });

  container.querySelector('#btn-new-folder')?.addEventListener('click', async () => {
    const name = prompt('输入新文件夹名称（例如：CS 61B）：');
    if (!name || !name.trim()) return;
    try {
      const created = await db.createFolder(name.trim());
      homeState.filterMode = 'folder';
      homeState.selectedFolderId = created.id;
      showToast(`已创建文件夹「${created.name}」`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  container.querySelector('#btn-manage-folder')?.addEventListener('click', () => {
    homeState.managingFolders = !homeState.managingFolders;
    rerender();
  });

  container.querySelectorAll('[data-rename-folder]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.renameFolder;
      const target = folders.find((f) => f.id === id);
      const nextName = prompt('重命名文件夹：', target?.name || '');
      if (!nextName || !nextName.trim()) return;
      await db.renameFolder(id, nextName.trim());
      showToast('文件夹已重命名');
      rerender();
    });
  });

  container.querySelectorAll('[data-delete-folder]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteFolder;
      if (!confirm('删除该文件夹？内部笔记将保留并归入“未分类”。')) return;
      await db.deleteFolder(id);
      if (homeState.selectedFolderId === id) {
        homeState.filterMode = 'all';
        homeState.selectedFolderId = null;
      }
      showToast('已删除文件夹');
      rerender();
    });
  });

  // 笔记卡片点击 & 星标切换
  container.querySelectorAll('.btn-star').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await db.toggleNoteStar(btn.dataset.starId);
      rerender();
    });
  });

  container.querySelectorAll('.note-card').forEach((card) => {
    card.addEventListener('click', async () => {
      const noteId = card.dataset.noteId;
      const existing = await db.getNoteById(noteId);
      if (existing && existing.isUnread) {
        await db.saveNote({ ...existing, isUnread: false, updatedAt: existing.updatedAt });
      }
      navigate('note-detail', { noteId });
    });
  });

  // 底部三按钮
  container.querySelector('#btn-bottom-record')?.addEventListener('click', () => {
    navigate('recording');
  });
  container.querySelector('#btn-bottom-new-note')?.addEventListener('click', () => {
    homeState.newNoteSheetOpen = true;
    homeState.dropdownOpen = false;
    rerender();
  });

  container.querySelector('#new-note-backdrop')?.addEventListener('click', () => {
    homeState.newNoteSheetOpen = false;
    rerender();
  });

  container.querySelectorAll('[data-new-note-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.newNoteAction;
      homeState.newNoteSheetOpen = false;
      await rerender();

      if (action === 'audio') {
        ctx.triggerAudioImport();
        return;
      }
      if (action === 'text') {
        const title = prompt('新建文本笔记标题：');
        if (!title || !title.trim()) return;
        const folderId = homeState.filterMode === 'folder' ? homeState.selectedFolderId : null;
        await db.saveNote({ title: title.trim(), type: 'text', folderId });
        showToast('已创建文本笔记');
        rerender();
        return;
      }
      const labelMap = {
        camera: '拍照扫描',
        pdf: '上传 PDF',
        video: 'YouTube 视频导入',
        image: '上传图像',
        link: 'URL 导入'
      };
      showToast(`${labelMap[action] || '该导入方式'}将在后续轮次接入`);
    });
  });
  container.querySelector('#btn-bottom-qa')?.addEventListener('click', () => {
    showToast('AI 问答将在笔记详情模块联动');
  });
}