import { Redacted } from "effect";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import which from "which";

import type { Connection } from "../config/Connection.ts";

export interface LaunchOptions {
  readonly executable: string;
  readonly args: readonly string[];
  readonly connection: Connection;
}

export const executableVariable = (name: string) => `IMPACT_${name.toUpperCase()}_BIN`;

/**
 * Where a desktop client's own installer puts it. These are tried before `PATH`, which the installers
 * do not always extend: Cursor's per-user Windows setup leaves no `cursor` command for a new terminal.
 */
export const desktopExecutables = (
  name: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): ReadonlyArray<string> => {
  if (platform === "darwin")
    return name === "cursor"
      ? ["/Applications/Cursor.app/Contents/MacOS/Cursor"]
      : name === "antigravity"
        ? [
            "/Applications/Antigravity IDE.app/Contents/MacOS/Electron",
            "/Applications/Antigravity.app/Contents/MacOS/Antigravity",
          ]
        : [];
  if (platform === "win32" && name === "cursor")
    // The per-user setup first, then the system one in either Program Files.
    return [
      env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, "Programs", "cursor", "Cursor.exe"),
      env.ProgramFiles && win32.join(env.ProgramFiles, "cursor", "Cursor.exe"),
      env["ProgramFiles(x86)"] && win32.join(env["ProgramFiles(x86)"], "cursor", "Cursor.exe"),
    ].filter((path): path is string => Boolean(path));
  return [];
};

export const findExecutable = (name: string): string | null => {
  const fallback = desktopExecutables(name).find((path) => existsSync(path)) ?? name;
  return which.sync(process.env[executableVariable(name)] ?? fallback, { nothrow: true });
};

export const clientEnvironment = (connection: Connection): NodeJS.ProcessEnv => ({
  ...process.env,
  IMPACT_API_KEY: Redacted.value(connection.apiKey),
  IMPACT_BASE_URL: connection.baseUrl,
});
