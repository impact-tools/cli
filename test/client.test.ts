import { describe, expect, it } from "vitest";

import { desktopExecutables } from "../src/clients/Client.ts";

describe("desktop client locations", () => {
  it("looks for Cursor where its Windows setups install it, the per-user one first", () => {
    expect(
      desktopExecutables("cursor", "win32", {
        LOCALAPPDATA: "C:\\Users\\adm\\AppData\\Local",
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
      }),
    ).toEqual([
      "C:\\Users\\adm\\AppData\\Local\\Programs\\cursor\\Cursor.exe",
      "C:\\Program Files\\cursor\\Cursor.exe",
      "C:\\Program Files (x86)\\cursor\\Cursor.exe",
    ]);
  });
  it("skips Windows folders the environment does not name", () => {
    expect(desktopExecutables("cursor", "win32", { ProgramFiles: "D:\\Apps" })).toEqual([
      "D:\\Apps\\cursor\\Cursor.exe",
    ]);
    expect(desktopExecutables("cursor", "win32", {})).toEqual([]);
  });
  it("keeps the macOS application bundles and leaves the other clients to PATH", () => {
    expect(desktopExecutables("cursor", "darwin", {})).toEqual(["/Applications/Cursor.app/Contents/MacOS/Cursor"]);
    expect(desktopExecutables("antigravity", "darwin", {})).toHaveLength(2);
    expect(desktopExecutables("antigravity", "win32", { LOCALAPPDATA: "C:\\L" })).toEqual([]);
    expect(desktopExecutables("claude", "darwin", {})).toEqual([]);
    expect(desktopExecutables("cursor", "linux", {})).toEqual([]);
  });
});
