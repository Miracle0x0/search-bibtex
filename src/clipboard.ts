import { spawn } from "node:child_process";

export interface ClipboardResult {
  copied: boolean;
  message: string;
}

export async function copyTextToClipboard(text: string): Promise<ClipboardResult> {
  const failures: string[] = [];
  for (const { command, args } of clipboardCommands()) {
    try {
      await new Promise<void>((resolve, reject) => {
        // X11 clipboard owners can stay alive after the launcher exits.
        const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
        let inputError: Error | undefined;
        child.stdin.on("error", (error) => { inputError = error; });
        child.once("error", reject);
        child.once("close", (code, signal) => {
          if (inputError) reject(inputError);
          else if (code !== 0) reject(new Error(signal ?? `exit code ${code}`));
          else resolve();
        });
        child.stdin.end(text);
      });
      return { copied: true, message: `copied via ${command}` };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        failures.push(`${command}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { copied: false, message: failures.join(", ") || "clipboard unavailable" };
}

function clipboardCommands(): Array<{ command: string; args: string[] }> {
  if (process.platform === "darwin") {
    return [{ command: "pbcopy", args: [] }];
  }

  if (process.platform === "win32") {
    return [{ command: "clip", args: [] }];
  }

  return [
    { command: "wl-copy", args: [] },
    { command: "xclip", args: ["-selection", "clipboard"] },
    { command: "xsel", args: ["--clipboard", "--input"] }
  ];
}
