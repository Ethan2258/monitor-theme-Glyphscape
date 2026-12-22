import { Component, type ReactNode } from "react"

import { EmptyState } from "@/components/EmptyState"

/** What a visitor sees when drawing the page fails, in place of a blank one. */
export class Fallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="grid min-h-svh place-items-center p-6">
        <EmptyState alert title="页面出错了" action={{ label: "刷新页面", onClick: () => location.reload() }}>
          刷新后通常会恢复。
        </EmptyState>
      </div>
    )
  }
}
