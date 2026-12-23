// The latency strip's colour and depth, and which probes it shows (latency.ts). Run with `npm test`.
import { blockTier, pickProbes, recent, shortNames } from "./latency.ts"

let failed = 0
function eq(got: unknown, want: unknown, what: string) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) {
    failed++
    console.error(`✗ ${what}\n    得到 ${a}\n    期望 ${b}`)
  }
}

// A steady 105 ms line: one amber, at the line's normal depth, end to end.
for (const v of [100, 103, 105, 108, 111]) eq(blockTier(v, 105), { tone: "warn", depth: 0 }, `平稳 105 ms 线上的 ${v} ms`)
// Its slow stretches stand out in the same colour, deeper.
eq(blockTier(118, 105), { tone: "warn", depth: 1 }, "高出常态 12%、13 ms")
eq(blockTier(135, 105), { tone: "warn", depth: 2 }, "高出常态 28%、30 ms")
// Far enough above the usual, a colour up.
eq(blockTier(160, 105), { tone: "hot", depth: 2 }, "高出常态 52%、55 ms")
eq(blockTier(70, 35), { tone: "warn", depth: 2 }, "快线上翻倍的尖峰")
// A fast line's normal is green and faint; a feelable bump is deeper green.
eq(blockTier(40, 40), { tone: "ok", depth: 0 }, "快线常态")
eq(blockTier(46, 40), { tone: "ok", depth: 1 }, "快线小幅变慢")
eq(blockTier(52, 40), { tone: "ok", depth: 2 }, "快线明显变慢")
// Twice the usual on a 1 ms line is still nothing.
eq(blockTier(2, 1), { tone: "ok", depth: 0 }, "1 ms 线上的 2 ms")
// Outright slow, a timeout, no data.
eq(blockTier(260, 255), { tone: "hot", depth: 0 }, "常态就在 250 ms 以上")
eq(blockTier(null, 105), { tone: "timeout", depth: 2 }, "超时")
eq(blockTier(undefined, 105), { tone: "none", depth: 0 }, "无数据")
eq(blockTier(120, null), { tone: "warn", depth: 0 }, "没有常态可比")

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

if (failed) {
  console.error(`
${failed} 项不通过`)
  throw new Error("latency 校验未通过")
}
console.log("latency 校验通过")
