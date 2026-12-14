/**
 * 统一将浏览器/Node.js/第三方接口的英文底层错误翻译成大白话中文，
 * 避免前端提示条或对话气泡直接把 "Failed to fetch"、"ECONNREFUSED" 等英文甩给用户。
 */

const INLINE_REPLACEMENTS = [
  [/\bFailed to fetch\b/gi, "连不上本地服务，请检查获客雷达后台是否已启动"],
  [/\bLoad failed\b/gi, "连不上本地服务，请检查获客雷达后台是否已启动"],
  [/NetworkError when attempting to fetch resource\.?/gi, "连不上本地服务，请检查获客雷达后台是否已启动"],
  [/\bfetch failed\b/gi, "网络连接失败，请检查目标服务是否已启动或网络是否畅通"],
  [/\bERR_CONNECTION_REFUSED\b/gi, "连接被拒绝，服务可能未启动"],
  [/\bECONNREFUSED\b/gi, "连接被拒绝，目标服务可能未启动"],
  [/\bECONNRESET\b|socket hang up|other side closed/gi, "连接意外中断，请重试"],
  [/\bETIMEDOUT\b|\bUND_ERR_CONNECT_TIMEOUT\b|\bUND_ERR_HEADERS_TIMEOUT\b|signal timed out|The operation was aborted due to timeout/gi, "请求超时，请稍后再试"],
  [/\bENOTFOUND\b|\bEAI_AGAIN\b/gi, "找不到服务器地址，请检查网络或接口地址"],
  [/The user aborted a request\.?|This operation was aborted|signal is aborted(?: without reason)?/gi, "请求已取消"],
  [/Unexpected end of JSON input|Unexpected token .+ in JSON|is not valid JSON/gi, "返回数据格式有误，无法解析"],
  [/\bSQLITE_BUSY\b|database is locked/gi, "本地数据库正忙，请稍后再试"],
  [/\bEADDRINUSE\b/gi, "端口已被其他程序占用"],
  [/\bENOENT\b/gi, "找不到对应的文件或程序"],
  [/\bEACCES\b|\bEPERM\b/gi, "没有权限访问该文件或目录"],
  [/Expected one user profile header,\s*found 0/gi, "抖音主页加载偏慢，未识别到主页头部，请重试"],
  [/Current work identity is missing,\s*ambiguous or different/gi, "抖音页面还没切到目标视频，请重试"],
  [/Filled text differs from requested text|The composer still holds text after clearing|The editor does not hold the requested text/gi, "抖音输入框残留草稿或文本校验不一致，已拦截防错发，请重试"],
];

function extractRawText(input) {
  if (!input) return "";
  if (typeof input === "string") return input.trim();
  const msg = typeof input.message === "string" ? input.message.trim() : "";
  const code = input.code || input.cause?.code || "";
  const name = input.name || "";
  if (name === "AbortError" && !msg) return "AbortError";
  if (name === "TimeoutError" && !msg) return "TimeoutError";
  if (msg && code && !msg.includes(code)) return `${msg} (${code})`;
  return msg || String(code || name || "").trim();
}

export function humanizeError(input, options = {}) {
  const {
    context = "server", // "client" | "server"
    fallback = "操作失败，请稍后重试",
  } = typeof options === "string" ? { fallback: options } : options;

  const raw = extractRawText(input);
  if (!raw) return fallback;

  const code = typeof input === "object" && input ? String(input.code || input.cause?.code || "") : "";
  const name = typeof input === "object" && input ? String(input.name || "") : "";
  const combined = `${name} ${code} ${raw}`;

  // 1. 若消息本身已有中文前缀（例如「刷新失败：Failed to fetch」），先把内嵌英文子句翻成中文并去重
  if (/[\u4e00-\u9fa5]/.test(raw)) {
    let text = raw;
    for (const [pattern, zh] of INLINE_REPLACEMENTS) {
      const replacement =
        context === "server" && zh.includes("本地服务") ? "网络连接失败，请检查目标服务是否已启动" : zh;
      text = text.replace(pattern, replacement);
    }
    // 清理常见括号里残留的英文错误码（如 "（ECONNREFUSED）"）
    text = text.replace(/\s*[（(]\s*(?:ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|AbortError)\s*[）)]/gi, "");
    // 避免「连不上本地服务：连不上本地服务，…」重复前缀
    text = text.replace(/(连不上本地服务)[：:]\s*\1[，,]?\s*/g, "$1，");
    return text.trim() || fallback;
  }

  // 2. 纯英文错误按语义精准映射
  if (/Failed to fetch|Load failed|NetworkError/i.test(combined)) {
    return context === "client"
      ? "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"
      : "网络连接失败，请检查目标服务是否已启动";
  }
  if (/ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(combined)) {
    return context === "client"
      ? "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"
      : "连接被拒绝，目标服务可能没启动";
  }
  if (/fetch failed/i.test(combined)) {
    return "网络连接失败，请检查目标服务地址或网络状态";
  }
  if (/TimeoutError|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|timed out|timeout/i.test(combined)) {
    return "请求超时，请稍后再试";
  }
  if (/AbortError|aborted/i.test(combined)) {
    return "请求已取消";
  }
  if (/ECONNRESET|socket hang up|other side closed|EPIPE/i.test(combined)) {
    return "连接意外中断，请重试";
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(combined)) {
    return "找不到服务器地址，请检查网络或接口地址";
  }
  if (/Unexpected token|Unexpected end of JSON|not valid JSON|JSON\.parse/i.test(combined)) {
    return "返回数据格式有误，无法解析";
  }
  if (/SQLITE_BUSY|database is locked/i.test(combined)) {
    return "本地数据库正忙，请稍后再试";
  }
  if (/EADDRINUSE/i.test(combined)) {
    return "端口已被其他程序占用";
  }
  if (/ENOENT/i.test(combined)) {
    return "找不到对应的文件或程序";
  }
  if (/EACCES|EPERM/i.test(combined)) {
    return "没有权限访问该文件或目录";
  }
  if (/401|Unauthorized/i.test(combined)) {
    return "身份认证失败，请检查密钥或重新登录";
  }
  if (/403|Forbidden/i.test(combined)) {
    return "没有访问权限，请检查密钥或账号状态";
  }
  if (/404|Not Found/i.test(combined)) {
    return "请求的接口或资源不存在";
  }
  if (/429|Too Many Requests|rate limit/i.test(combined)) {
    return "请求太频繁，触发限流，请稍后再试";
  }
  if (/\b50[0234]\b|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout/i.test(combined)) {
    return "服务暂时不可用，请稍后再试";
  }

  return fallback;
}
