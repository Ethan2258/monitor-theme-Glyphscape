// The hub offers a release as an update for as long as its tag differs from the
// installed theme.json version, so the three files carrying the version must
// agree; release.yml then holds the tag to the same value. Run by CI and by
// `npm run check`.
import { readFileSync } from "node:fs";

const version = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/^\uFEFF/, "")).version;
const want = version("theme.json");
const wrong = ["package.json", "package-lock.json"].filter((file) => version(file) !== want);
for (const file of wrong) console.error(`::error file=${file}::version ${version(file)} differs from theme.json ${want}`);
process.exitCode = wrong.length ? 1 : 0;
