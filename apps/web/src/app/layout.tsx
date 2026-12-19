import './style.css'
import type { ReactNode } from 'react'
export const metadata = { title: '远帆工作台 · 中国出海业务中心' }
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}
