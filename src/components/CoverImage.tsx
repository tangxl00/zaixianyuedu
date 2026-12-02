// 统一封面展示：多数小说站点的图片带 Referer 防盗链，WebView 直连会返回 403，
// 导致列表出现灰块。no-referrer 可绕开绝大多数此类校验。
// 加载失败时隐藏 <img>，露出底层的书名首字占位，避免出现破图图标。
export function CoverImage({ url, name, className }: { url: string; name: string; className?: string }) {
  if (!url) return <span className={className}>{String(name || '书').slice(0, 1)}</span>
  return (
    <img
      className={className}
      src={url}
      alt={name}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={e => { e.currentTarget.style.display = 'none' }}
    />
  )
}

export default CoverImage
