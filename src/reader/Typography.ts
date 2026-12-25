import type {ThemeName,FontName,PageMode} from '../store'
// 爱阅记 12 套主题配色，bg/fg 直取 IPA themes.ict 的 101/100 色号，sub 取 102。
// 旧 key（paper/sepia/pink）保留为同色别名，兼容历史存档。
export const THEMES: { key: ThemeName; label: string; bg: string; fg: string; sub: string }[] = [
  { key: 'white', label: '白色恋人', bg: '#FFFFFF', fg: '#0F1215', sub: '#767676' },
  { key: 'paper', label: '白灰', bg: '#F3F3F9', fg: '#414441', sub: '#72706B' },
  { key: 'sepia', label: '浅杏', bg: '#F7F1DF', fg: '#34322E', sub: '#82622C' },
  { key: 'orange', label: '橘色撩心', bg: '#F4EBD0', fg: '#685210', sub: '#CAB679' },
  { key: 'apricot', label: '阅-浅杏', bg: '#F7F1DF', fg: '#34322E', sub: '#FDE293' },
  { key: 'green', label: '阅-浅绿', bg: '#D4EDD0', fg: '#17500E', sub: '#37832B' },
  { key: 'teal', label: '阅-青绿', bg: '#B5EECD', fg: '#414C41', sub: '#266F45' },
  { key: 'brown', label: '阅-土棕', bg: '#D5C6AC', fg: '#494C49', sub: '#82622C' },
  { key: 'gray', label: '阅-白灰', bg: '#EAEAEF', fg: '#414441', sub: '#72706B' },
  { key: 'graywhite', label: '阅-灰白', bg: '#EBEBEB', fg: '#5A5A5A', sub: '#8A8A8A' },
  { key: 'blue', label: '蓝色传说', bg: '#FFF6EF', fg: '#415062', sub: '#3B8EDD' },
  { key: 'deepcyan', label: '阅-深青', bg: '#123340', fg: '#9AD6ED', sub: '#67AEC9' },
  { key: 'colorful', label: '流光溢彩', bg: '#1C1A18', fg: '#FFE2C7', sub: '#FFBA00' },
  { key: 'night', label: '黑夜琉璃', bg: '#181A1E', fg: '#B8B8B8', sub: '#65696D' },
  { key: 'pink', label: '浅杏粉', bg: '#F8F0D8', fg: '#59333F', sub: '#FDE293' }
]

// 爱阅记 6 套阅读布局（readLayouts.irl）：字号/行距/段距/标题字号/字间距/首行缩进。
// 数值按 iPhone 逻辑点映射到本项目 px 体系。
export interface LayoutPreset { name: string; fontSize: number; lineHeight: number; paraGap: number; titleSize: number; letterSpacing: number; padTop: number }
export const LAYOUT_PRESETS: LayoutPreset[] = [
  { name:'紧凑',fontSize:16,lineHeight:1.55,paraGap:6,titleSize:20,letterSpacing:0,padTop:8 },
  { name:'大字',fontSize:24,lineHeight:1.75,paraGap:18,titleSize:28,letterSpacing:.5,padTop:10 },
  { name: '超大', fontSize: 26, lineHeight: 1.75, paraGap: 14, titleSize: 30, letterSpacing: 1.2, padTop: 12 },
  { name: '常规', fontSize: 18, lineHeight: 1.7, paraGap: 12, titleSize: 24, letterSpacing: 0, padTop: 10 },
  { name: '简洁', fontSize: 16, lineHeight: 1.7, paraGap: 10, titleSize: 20, letterSpacing: 0, padTop: 8 },
  { name: '超紧凑', fontSize: 14, lineHeight: 1.5, paraGap: 3, titleSize: 16, letterSpacing: 0, padTop: 4 },
  { name: '宽松', fontSize: 20, lineHeight: 1.8, paraGap: 16, titleSize: 26, letterSpacing: 0.5, padTop: 10 }
]

// 字体名按 iOS / Android 双端系统字体族名排序，覆盖中文正文字形。
// 黑体=无衬线、宋体=衬线、楷体/仿宋用系统楷体族；缺失时回退到衬线，保证切换可见。
// 内置思源字体子集（GB2312 常用字 3755 个），@font-face 注册族名。
// 不再依赖系统字体名——Android/iOS WebView 中宋体/楷体/仿宋普遍缺失导致切换无变化。
export const FONTS: { key: FontName; label: string; css: string; test: string }[] = [
  { key: 'sans', label: '黑体', test: '黑体', css: 'ZYHei, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
  { key: 'serif', label: '宋体', test: '宋体', css: 'ZYSong, "Songti SC", "SimSun", serif' },
  { key: 'kai', label: '楷体', test: '楷体', css: 'ZYKai, "Kaiti SC", "KaiTi", serif' },
  { key: 'fangsong', label: '仿宋', test: '仿宋', css: 'ZYFangSong, "STFangsong", "FangSong", serif' }
]

// 与爱阅记「阅读翻页模式」九项一一对应
export const PAGE_MODES: { key: PageMode; label: string }[] = [
  { key: 'simulate', label: '仿真' },
  { key: 'scrollChapter', label: '上下滑动(分章)' },
  { key: 'scrollContinuous', label: '上下滑动(连续)' },
  { key: 'cover', label: '左右覆盖' },
  { key: 'slide', label: '左右平移' },
  { key: 'coverVertical', label: '上下覆盖' },
  { key: 'slideVertical', label: '上下平移' },
  { key: 'fade', label: '渐进淡出' },
  { key: 'none', label: '无动画' }
]
