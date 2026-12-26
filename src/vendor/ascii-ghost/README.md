# ascii-ghost

`scene.js`、`wraith.js`、`glyphs.js`、`util.js` 取自 [Ethan2258/ascii-ghost](https://github.com/Ethan2258/ascii-ghost)
的提交 `d80f43642da5e8be05c569747a8b789681fa4eff`，许可证见同目录的 `LICENSE`（MIT）。`scene.js` 有几处标了 `[patch]` 的改动，其余三个文件原样（导入地址里的 `?v=` 是上游给浏览器缓存用的，打包后不留痕迹）。

`scene.d.ts` 是本主题为它写的类型声明，不属于上游。用法在 `src/lib/realm.ts`：
本主题传 `leftTree: false`（不画左边那棵小枯树，免得它长在左对齐的读数上）、`fps: 30`，
以及在手机（粗指针或窄于 640px）上取 1 的 `maxDpr`。

## 本主题的改动（`[patch]`）

`scene.js`：

- 暴露 `resize()`，并在其中同步刷新 `inView`；首次挂载也在 `resize()` 里当场画好，不像上游分几步加载：切换场景时要在同一帧截取画面。
- 只认名字恰好是 Geist Mono 的字体：本主题自己的 Geist Mono Variable 场景并不用，后到的子集却会让留存的各层白画一遍。
- 雾里浮现的低语整句留在画面内：390 px 宽的手机约 65 列，最长一句占 30 列，原来会伸出右边缘。
- 新选项 `rightTree`：每次换尺寸时问一次要不要画右边的大枯树。窄于 1024 px 时读数占满整宽，树枝会横在字后面，本主题不画。
- 新选项 `requestFrame` / `cancelFrame`：由宿主提供下一帧的时钟，不给时用浏览器的。本主题传 `src/lib/beat.ts` 的节拍，和地球、滚动数字在同一帧里画。
- `stats()` 多返回一个 `gpu`：有没有显卡可用，还没探测时为 `null`，不探测时为 `undefined`。
- 背景层的几块渐变按整像素填充：边缘落在半个像素上时，显卡要另外编译一个着色器，首次切换因此多等约 100 ms。
- 仅高度变化时下一帧立即重排，仅宽度变化时保留 80 ms 防抖。
- 缓存最近 2 个尺寸的静态地形、墓地轮廓、天空和暗角（首页与详情页），往返切换不用重建。
- 画布离开视口时停掉 `requestAnimationFrame` 循环，回到视口（IntersectionObserver 或 `resize()` 判定）再启动；原来离屏时仍按屏幕刷新率空转。
- 系统开了“减少动态效果”时场景定格：先在幕后推演 4 秒让幽灵就位，之后只在尺寸、文字位置、配色变化时重画，不响应指针；上游是以五分之一速度继续动。
