// 书源网络配置。
// 当前站点 www.sudugu520.com 直连稳定，默认直连；
// 旧站 suduguu.com 在部分运营商网络下 TLS 握手会被重置，作为兜底保留服务端中转。
export const RELAY_BASE = 'https://suduguu-relay.app.workbuddy.host'
export const RELAY_CODE = '4IPYOT3MKX'

export function relayRawUrl(url: string, charset: string): string {
  return (
    RELAY_BASE +
    '/api/raw?sharecode=' +
    encodeURIComponent(RELAY_CODE) +
    '&url=' +
    encodeURIComponent(url) +
    '&charset=' +
    encodeURIComponent(charset)
  )
}

export function relayProbeUrl(url: string): string {
  return (
    RELAY_BASE +
    '/api/probe?sharecode=' +
    encodeURIComponent(RELAY_CODE) +
    '&url=' +
    encodeURIComponent(url)
  )
}
