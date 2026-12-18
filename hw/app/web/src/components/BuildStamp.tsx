// build-stamp ท้ายทุกหน้า (DESIGN.md หัวข้อ 8): STUDENT_TAG · AI_MODE · commit แบบสั้น · เวลา UTC ของเซิร์ฟเวอร์ · (gpu) AI_INSTANCE_ID
// commit: GIT_COMMIT จาก env ก่อน · ไม่มี → อ่านจาก .git ที่ mount แบบอ่านอย่างเดียว (GIT_DIR หรือ /repo/.git หรือ ../.git)
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";

function readGitCommit(): string {
  const dirs = [process.env.GIT_DIR, "/repo/.git", path.join(process.cwd(), ".git"), path.join(process.cwd(), "..", ".git")];
  for (const d of dirs) {
    if (!d) continue;
    try {
      const head = fs.readFileSync(path.join(d, "HEAD"), "utf8").trim();
      if (/^[0-9a-f]{7,40}$/i.test(head)) return head;
      const ref = head.startsWith("ref:") ? head.slice(4).trim() : "";
      if (!ref) continue;
      try {
        return fs.readFileSync(path.join(d, ref), "utf8").trim();
      } catch {
        const packed = fs.readFileSync(path.join(d, "packed-refs"), "utf8");
        const line = packed.split("\n").find((l) => l.endsWith(` ${ref}`));
        if (line) return line.split(" ")[0];
      }
    } catch {
      // ไม่มี .git ที่ตำแหน่งนี้
    }
  }
  return "";
}

export function shortCommit(): string {
  const env = config.gitCommit && config.gitCommit !== "dev" ? config.gitCommit : "";
  return (env || readGitCommit() || "dev").slice(0, 7);
}

export function buildStampText(now: Date = new Date()): string {
  const parts = [config.studentTag, config.aiMode, shortCommit(), now.toISOString()];
  if (config.aiMode === "gpu") parts.push(config.aiInstanceId || "-");
  return parts.join(" · ");
}

export default function BuildStamp() {
  return (
    <footer
      data-testid="build-stamp"
      data-tag={config.studentTag}
      data-ai-mode={config.aiMode}
      style={{ marginTop: 32, padding: "8px 0", borderTop: "1px solid #ddd", color: "#666", fontSize: 12 }}
    >
      {buildStampText()}
    </footer>
  );
}
