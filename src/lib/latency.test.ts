// The latency strip's colour and depth, and which probes it shows (latency.ts). Run with `npm test`.
import { banded, blockTier, pickProbes, recent, shortNames, usual } from "./latency.ts"

let failed = 0
function eq(got: unknown, want: unknown, what: string) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) {
    failed++
    console.error(`✗ ${what}\n    得到 ${a}\n    期望 ${b}`)
  }
}

// Against the line's own usual, never outright: a line that is always slow is
// as green as one that is always fast, and the figure beside it says which.
for (const usual of [4, 40, 105, 253, 321]) eq(blockTier(usual, usual), { tone: "ok", depth: 0 }, `一直是 ${usual} ms 的线`)
eq(blockTier(260, 253), { tone: "ok", depth: 0 }, "慢线上的小波动")
eq(blockTier(75, 77), { tone: "ok", depth: 0 }, "比平时还快")
// Slower by degrees: deeper, then amber, then red.
eq(blockTier(118, 105), { tone: "ok", depth: 2 }, "慢 12%、13 ms")
eq(blockTier(130, 105), { tone: "warn", depth: 0 }, "慢 24%、25 ms")
eq(blockTier(150, 105), { tone: "warn", depth: 2 }, "慢 43%、45 ms")
eq(blockTier(205, 106), { tone: "hot", depth: 0 }, "换到慢一倍的路由")
eq(blockTier(407, 191), { tone: "hot", depth: 0 }, "慢线再慢一倍")
// By a margin a person would feel as well as by share.
eq(blockTier(8, 4), { tone: "ok", depth: 0 }, "4 ms 线上的 8 ms")
eq(blockTier(25, 4), { tone: "warn", depth: 0 }, "4 ms 线上的 25 ms")
eq(blockTier(340, 321), { tone: "ok", depth: 0 }, "321 ms 线上多 19 ms 是 6%")
// Never a step back as the reading climbs.
{
  const rank = (v: number, usual: number) => {
    const { tone, depth } = blockTier(v, usual)
    return ["ok", "warn", "hot"].indexOf(tone) * 3 + depth
  }
  for (const usual of [1, 5, 40, 106, 250, 325]) {
    let last = 0
    for (let v = 1; v <= 1000; v++) {
      const now = rank(v, usual)
      if (now < last) eq([usual, v, now], [usual, v, last], "读数变大颜色却退回")
      last = now
    }
    eq(last >= 6, true, `${usual} ms 的线慢到 1000 ms 是红的`)
  }
}
eq(blockTier(null, 105), { tone: "timeout", depth: 2 }, "超时")
eq(blockTier(null, undefined), { tone: "timeout", depth: 2 }, "超时不用比")
eq(blockTier(undefined, 105), { tone: "none", depth: 0 }, "无数据")
// Before the day is known there is nothing to call it by.
eq(blockTier(120, undefined), { tone: "plain", depth: 0 }, "还不知道顺畅时是多少")
eq(blockTier(120, null), { tone: "plain", depth: 0 }, "一整天没有应答过")

// The usual is what the line does when clear: the edge of its fastest tenth. A
// line on its slow route most of the day still has the fast one for its usual,
// where the middle reading would have hidden that it slowed.
{
  const day = [...Array(29).fill(108), ...Array(37).fill(205), ...Array(30).fill(212)]
  eq(usual(day), 108, "大半天走慢路由，顺畅时仍是快的那条")
  eq(blockTier(210, usual(day)).tone, "hot", "慢路由那段标红")
  eq(usual([90, ...Array(95).fill(205)]), 205, "一次偶然的快不算顺畅时")
  eq(usual([null, 120, null, 118]), 118, "超时不算在内")
  eq(usual([null, null]), null, "全是超时就没有顺畅时")
  eq(usual([]), null, "没有样本")
  const given = [3, 1, 2]
  usual(given)
  eq(given, [3, 1, 2], "不改动传入的数组")
}

// Probes by name: the exact name before one that merely contains it, each probe once.
const probes = { 1: "上海电信", 2: "电信", 3: "北京联通", 4: "广州移动" }
eq(pickProbes(probes, "电信"), [[2, "电信"]], "同名优先于包含")
eq(pickProbes(probes, "上海电信, 电信"), [[1, "上海电信"], [2, "电信"]], "两个名字各取各的")
eq(pickProbes(probes, "电信，电信"), [[2, "电信"]], "重复的名字只显示一次")
eq(pickProbes(probes, "联通,不存在"), [[3, "北京联通"]], "找不到的名字略过")
// No list: one of each carrier, in carrier order, never the same probe twice.
eq(pickProbes({ 5: "CMCC", 6: "CT", 7: "CU" }, ""), [[6, "CT"], [7, "CU"], [5, "CMCC"]], "三网按电信、联通、移动排")
eq(pickProbes({ 1: "电信移动", 2: "移动" }, ""), [[1, "电信移动"], [2, "移动"]], "一个探测点只占一个运营商")
eq(pickProbes({ 1: "a", 2: "b", 3: "c", 4: "d" }, ""), [[1, "a"], [2, "b"], [3, "c"]], "没有三网时取前三个")

// Under a table's figures there is room for two characters or so: what tells the names apart.
eq(shortNames(["北京电信", "北京联通", "北京移动"]), ["电信", "联通", "移动"], "同城三网只写运营商")
eq(shortNames(["上海电信", "北京联通", "CMCC-GZ"]), ["电信", "联通", "CMCC"], "运营商各不相同就只写运营商")
eq(shortNames(["上海电信", "广州电信"]), ["上海电信", "广州电信"], "同一运营商要留城市")
eq(shortNames(["edge-hk", "edge-jp"]), ["hk", "jp"], "去掉相同的前段")
eq(shortNames(["hk edge", "jp edge"]), ["hk", "jp"], "去掉相同的后段")
eq(shortNames(["node1", "node2"]), ["node1", "node2"], "不从词中间切")
eq(shortNames(["北京电信", "北京教育网"]), ["电信", "教育网"], "汉字地名没有分隔符也去掉")
eq(shortNames(["北京电信", "北京电视台"]), ["电信", "电视台"], "剩下的至少两个字")
eq(shortNames(["东京一", "东京二"]), ["东京一", "东京二"], "只剩一个字就不切")
eq(shortNames(["a-b", "a-b"]), ["a-b", "a-b"], "切完是空的就不切")
eq(shortNames(["北京电信", "北京联通", "上海电信"]), ["北京电信", "北京联通", "上海电信"], "两条同一运营商时留全名")
eq(shortNames(["上海电信CN2", "上海电信163", "上海联通"]), ["电信CN2", "电信163", "联通"], "同城两条电信去掉城市")
eq(shortNames(["Shanghai Telecom", "Shanghai Unicom", "Shanghai Mobile"]), ["电信", "联通", "移动"], "英文运营商名太长，写中文")
eq(shortNames(["电信(北京)", "电信(上海)"]), ["北京", "上海"], "括号一并去掉")
for (const whole of [
  ["电信(北京)", "电信(上海)", "联通(北京)"],
  ["Google DNS (8.8.8.8)", "Cloudflare DNS (1.1.1.1)"],
  ["Tokyo (NTT)", "Osaka (KDDI)", "Seoul (KT)"],
  ["(HK) CN2", "(JP) CMI"],
  ["HK (CN2) a", "HK (CMI) b"],
]) eq(shortNames(whole), whole, "不留下半边括号")
eq(shortNames(["HK (CN2)", "HK (CMI)"]), ["CN2", "CMI"], "整对括号可以去掉")
eq(shortNames(["北京电信1", "北京电信2"]), ["电信1", "电信2"], "不从运营商名中间切")
eq(shortNames(["深圳联通一", "深圳联通二"]), ["联通一", "联通二"], "不从运营商名中间切（汉字尾）")
eq(shortNames(["SK Telecom", "China Unicom", "HK Mobile"]), ["SK Telecom", "China Unicom", "HK Mobile"], "境外运营商不写成三网")
eq(shortNames(["a-b-c", "a-c"]), ["a-b-c", "a-c"], "相同的前后段重叠时不切")
eq(shortNames(["北京电信"]), ["北京电信"], "只有一个就用全名")
eq(shortNames([]), [], "没有探测点")

// The current reading only while it is recent: an hour's strip has 2-minute
// blocks, so 5 minutes; a day's has 48-minute blocks, so 96.
const end = 1_800_000_000
eq(recent({ ts: end - 120 }, end, 120)?.ts, end - 120, "两分钟前的读数算当前")
eq(recent({ ts: end - 3000 }, end, 120), undefined, "离线 50 分钟不算当前")
eq(recent({ ts: end - 3000 }, end, 2880)?.ts, end - 3000, "一天的窗口里 50 分钟前仍算当前")
eq(recent(undefined, end, 120), undefined, "没有样本")

// A strip's blocks as one background: each block in its colour, and nine stops at least, however few the
// colours. Up to four, up to eight and more are each drawn by a program of their own, which the browser makes
// when the first such strip scrolls into view: the page stood still for 80 ms. Each stop further on than the
// last: of those at one place, as at the very end, the browser drops what it can.
const day = (of: (i: number) => string) => Array.from({ length: 30 }, (_, i) => of(i))
for (const colours of [day(() => "a"), day((i) => (i < 29 ? "a" : "b")), day((i) => (i < 3 ? "a" : i < 9 ? "b" : i < 20 ? "c" : "a")), day((i) => "abc"[i % 3])]) {
  const stops = (/^linear-gradient\(to right, (.*)\)$/.exec(banded(colours))?.[1] ?? "").split(",").map((s) => /^(\w) 0 ([\d.]+)%$/.exec(s))
  const what = colours.join("")
  eq(colours.map((_, i) => stops.find((s) => Number(s?.[2]) > ((i + 0.5) * 100) / colours.length)?.[1]).join(""), what, `${what} 每格的颜色`)
  eq(stops.at(-1)?.[2], "100", `${what} 画到头`)
  // Each of these is two stops, where a piece begins and where it ends.
  eq(new Set(stops.map((s) => s?.[2])).size >= 5, true, `${what} 至少五段`)
  eq(stops.every((s, i) => !i || Number(s?.[2]) > Number(stops[i - 1]?.[2])), true, `${what} 一段接一段`)
}

if (failed) {
  console.error(`
${failed} 项不通过`)
  throw new Error("latency 校验未通过")
}
console.log("latency 校验通过")
