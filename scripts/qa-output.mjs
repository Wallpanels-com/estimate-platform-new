import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Only a directory created by this process may be removed. An explicit
// destination belongs to the caller, even when a test fails.
export function qaOutput(destination = process.env.QA_OUT) {
  if (destination) {
    mkdirSync(destination, { recursive: true });
    return destination;
  }
  const folder = mkdtempSync(join(tmpdir(), "estimate-qa-"));
  const cleanup = () => rmSync(folder, { recursive: true, force: true });
  process.once("exit", cleanup);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      cleanup();
      // Preserve Playwright's own shutdown handlers, or the OS default.
      if (!process.listenerCount(signal)) process.kill(process.pid, signal);
    });
  }
  return folder;
}
