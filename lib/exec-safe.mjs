import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** 在 PATH 中查找命令完整路径（跨平台） */
export function which(command) {
  if (!command) return null;
  if (path.isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return fs.existsSync(command) ? command : null;
  }
  const pathEnv = process.env.PATH || "";
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

/**
 * 解析 Windows npm/CLI 生成的 .cmd 包装脚本，提取底层真实 .js 或 .exe，
 * 避免使用 shell: true 导致命令注入、空格路径断裂与 DEP0190 警告。
 */
function resolveWindowsShim(cmdPath) {
  if (process.platform !== "win32" || !/\.(cmd|bat)$/i.test(cmdPath)) {
    return { file: cmdPath, prefixArgs: [] };
  }
  try {
    const dir = path.dirname(cmdPath);
    const text = fs.readFileSync(cmdPath, "utf8");
    const m = /"%(?:~)?dp0%[\\/]([^"\r\n]+\.(?:[cm]?js|exe))"/i.exec(text)
      || /"%(?:~)?dp0%[\\/](node_modules[\\/][^"\r\n]+)"/i.exec(text);
    if (m) {
      const target = path.resolve(dir, m[1].replace(/[\\/]+/g, path.sep));
      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        if (/\.exe$/i.test(target)) return { file: target, prefixArgs: [] };
        const localNode = path.join(dir, "node.exe");
        const nodeBin = fs.existsSync(localNode) ? localNode : process.execPath;
        return { file: nodeBin, prefixArgs: [target] };
      }
    }
  } catch {
    /* 读取失败走兜底 */
  }
  return { file: cmdPath, prefixArgs: [], fallbackCmd: true };
}

/** 跨平台可靠终止子进程树（防止超时后底层进程残留僵尸） */
export function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  } catch {
    /* 进程已退出 */
  }
}

/** 跨平台按 TCP 监听端口终止进程（供小红书多账号停服/重启使用） */
export function stopProcessOnPort(port) {
  const p = String(port || "").trim();
  if (!/^\d+$/.test(p)) return false;
  try {
    if (process.platform === "win32") {
      const out = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8", windowsHide: true });
      const pids = new Set(
        out
          .split(/\r?\n/)
          .map((l) => l.trim().split(/\s+/))
          .filter((c) => c[1] && c[1].endsWith(`:${p}`) && c[3] === "LISTENING" && /^\d+$/.test(c[4] || ""))
          .map((c) => Number(c[4])),
      );
      for (const pid of pids) killProcessTree(pid);
      return pids.size > 0;
    }
    const out = execFileSync("lsof", ["-ti", `tcp:${p}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    const pids = new Set(out.split(/\r?\n/).map((s) => Number(s.trim())).filter(Boolean));
    for (const pid of pids) killProcessTree(pid);
    return pids.size > 0;
  } catch {
    return false;
  }
}

/**
 * 安全启动外部命令：默认 shell: false（零命令注入、不弹黑框），自动解析 Windows .cmd shim。
 */
export function spawnSafe(command, args = [], options = {}) {
  const resolvedPath = which(command) || command;
  const { file, prefixArgs, fallbackCmd } = resolveWindowsShim(resolvedPath);
  const finalArgs = [...prefixArgs, ...args.map((a) => String(a))];
  const spawnOpts = {
    windowsHide: true,
    env: options.env || process.env,
    cwd: options.cwd,
    stdio: options.stdio || ["pipe", "pipe", "pipe"],
    shell: Boolean(fallbackCmd),
  };
  return spawn(file, finalArgs, spawnOpts);
}

/** 运行 CLI 命令并收集 stdout/stderr，带超时与进程树清理 */
export function runCliSafe(command, args = [], { input = "", timeout = 180_000, env, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnSafe(command, args, { env, cwd });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child.pid);
      reject(new Error(`${command} 超过 ${Math.round(timeout / 1000)} 秒没返回，已停掉。`));
    }, timeout);

    child.stdout?.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr?.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (child.stdin) {
      if (input) child.stdin.write(input);
      child.stdin.end();
    }
  });
}
