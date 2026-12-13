import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IGNORE_DIRS = new Set(["node_modules", ".git", "data", ".claude", "dist", "build"]);

function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) collectFiles(path.join(dir, entry.name), out);
    } else if (/\.(mjs|js)$/.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const files = collectFiles(rootDir).sort();
for (const file of files) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit", windowsHide: true });
}
console.log(`Syntax check passed: ${files.length} files.`);
