# ascii-ghost

`scene.js`、`wraith.js`、`util.js` 取自 [Ethan2258/ascii-ghost](https://github.com/Ethan2258/ascii-ghost)
的提交 `5faad1ce52d0febdfd09c4dcc737f3cd799a4c08`，许可证见同目录的 `LICENSE`（MIT）。`scene.js` 有几处标了 `[patch]` 的改动，其余两个文件原样。

`scene.d.ts` 是本主题为它写的类型声明，不属于上游。用法在 `src/lib/realm.ts`：
本主题传 `leftTree: false`（不画左边那棵小枯树，免得它长在左对齐的读数上）、`fps: 30`，
以及在手机（粗指针或窄于 640px）上取 1 的 `maxDpr`。

## 本主题的改动（`[patch]`）

`scene.js`：

- 暴露 `resize()` 并在每次 `resize()` 后立刻 `drawScene(time)`、同步刷新 `inView`：路由切换或高度变化时不再先拉伸 80 ms、清空变白再重绘。
- 仅高度变化时下一帧立即重排，仅宽度变化时保留 80 ms 防抖。
- 缓存最近 2 个尺寸的静态地形/天空/暗角层（首页与详情页），往返切换无需反复重建。
- 画布离开视口时停掉 `requestAnimationFrame` 循环，回到视口（IntersectionObserver 或 `resize()` 判定）再启动；原来离屏时仍按屏幕刷新率空转。
- 系统开了“减少动态效果”时场景定格：先在幕后推演 4 秒让幽灵就位，之后只在尺寸、文字位置、配色变化时重画，不响应指针；上游是以五分之一速度继续动。
