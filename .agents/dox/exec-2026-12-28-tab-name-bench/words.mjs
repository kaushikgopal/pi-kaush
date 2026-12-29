// Prints candidate words per prompt, using the extension's own rules.
import { readFileSync } from "node:fs";
import { candidateWords, promptText } from "../../../extensions/pi-tab-name/src/naming.ts";
const prompts = JSON.parse(readFileSync(process.argv[2], "utf8"));
console.log(JSON.stringify(prompts.map((p) => { const t = promptText(p); return { prompt: t, words: candidateWords(t).map((w) => w.text) }; })));
