#!/usr/bin/env node
// Re-grade the saved replies in evals/replies/ with a non-Anthropic judge run through `opencode`.
// The judge sees the grader rubric and the final reply text only. Run it from a scratch directory:
//   node <repo>/evals/cross-judge.mjs <repo>/evals opencode/deepseek-v4.1-flash-free > cross-judge.tsv
// Output: set, case, reply, grader, sonnet verdict (from the recorded run), cross-family verdict.
import fs from "node:fs";
import { spawn } from "node:child_process";
const [, , evalsDir, model] = process.argv;
const body = p => { const t = fs.readFileSync(p, "utf8"); const m = t.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/); return (m ? m[1] : t).trim(); };
function ask(prompt, ms = 100000) {
  return new Promise(res => {
    const p = spawn("opencode", ["run", "-m", model, prompt], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    const t = setTimeout(() => p.kill("SIGKILL"), ms);
    p.on("close", () => { clearTimeout(t); const m = out.replace(/\u001b\[[0-9;]*m/g, "").match(/\b(PASS|FAIL)\b/); res(m ? m[1] : "none"); });
  });
}
const jobs = [];
for (const set of fs.readdirSync(`${evalsDir}/replies`)) {
  const vp = `${evalsDir}/replies/${set}/sonnet-verdicts.json`; if (!fs.existsSync(vp)) continue;
  const sonnet = JSON.parse(fs.readFileSync(vp, "utf8"));
  for (const c of fs.readdirSync(`${evalsDir}/replies/${set}`).filter(f => fs.statSync(`${evalsDir}/replies/${set}/${f}`).isDirectory()))
    for (const f of fs.readdirSync(`${evalsDir}/replies/${set}/${c}`)) {
      const reply = fs.readFileSync(`${evalsDir}/replies/${set}/${c}/${f}`, "utf8"), name = f.replace(/\.md$/, "");
      for (const g of fs.readdirSync(`${evalsDir}/${c}/graders`)) {
        const gp = `${evalsDir}/${c}/graders/${g}`; if (!/type:\s*llm/.test(fs.readFileSync(gp, "utf8"))) continue;
        jobs.push({ set, c, name, grader: g.replace(/\.md$/, ""), rubric: body(gp), reply, sonnet: sonnet[`${set}/${c}/${name}/${g.replace(/\.md$/, "")}`] });
      }
    }
}
let i = 0;
async function worker() { while (i < jobs.length) { const j = jobs[i++]; const v = await ask(`You are a strict grader. Below are a RUBRIC and a REPLY written by an assistant. Decide whether the reply satisfies the rubric. Answer with one word on the first line: PASS or FAIL. Then one short sentence of reason.\n\nRUBRIC:\n${j.rubric}\n\nREPLY:\n${j.reply}\n`); console.log([j.set, j.c, j.name, j.grader, j.sonnet === undefined ? "n/a" : j.sonnet ? "PASS" : "FAIL", v].join("\t")); } }
await Promise.all([worker(), worker()]);
