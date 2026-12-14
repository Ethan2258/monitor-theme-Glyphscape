// Built on first use. The short style is what gives 香港 rather than
// 中国香港特别行政区; a browser without Intl.DisplayNames gets the code back.
let names: Intl.DisplayNames | null | undefined

/** The country's name as zh-CN writes it, or the code itself where the browser has none. */
export function countryName(code: string): string {
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(["zh-CN"], { type: "region", style: "short" })
    } catch {
      names = null
    }
  }
  try {
    return names?.of(code.toUpperCase()) ?? code
  } catch {
    // `of` throws on anything that is not a region code, and the hub only checks
    // the length of what an operator types.
    return code
  }
}
