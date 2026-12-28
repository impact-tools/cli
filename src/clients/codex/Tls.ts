import { Effect, FileSystem } from "effect";
import { randomUUID } from "node:crypto";
import * as tls from "node:tls";
import selfsigned from "selfsigned";

import { mapPlatformError } from "@/Errors.ts";

/** The CA signs one certificate for 127.0.0.1. Only the server keeps its private key. */
export const loopbackCertificate = async (days: number) => {
  const now = Date.now();
  const options = {
    keyType: "ec",
    algorithm: "sha256",
    notBeforeDate: new Date(now - 60_000),
    notAfterDate: new Date(now + days * 86_400_000),
  } as const;
  // Unique issuers keep TLS from selecting an obsolete key when bundles from several setups meet.
  const ca = await selfsigned.generate([{ name: "commonName", value: `Impact local proxy ${randomUUID()}` }], {
    ...options,
    extensions: [
      { name: "basicConstraints", cA: true },
      { name: "keyUsage", keyCertSign: true, cRLSign: true },
    ],
  });
  const leaf = await selfsigned.generate([{ name: "commonName", value: "localhost" }], {
    ...options,
    ca: { key: ca.private, cert: ca.cert },
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: [{ type: 7, ip: "127.0.0.1" }] },
    ],
  });
  return { ca: ca.cert, key: leaf.private, cert: leaf.cert };
};

/**
 * Codex replaces its roots with `CODEX_CA_CERTIFICATE`. This launch's bundle is the inherited custom bundle,
 * or the usual roots, plus `ca`; it is removed when the launch ends.
 */
export const codexCaBundle = Effect.fn("codexCaBundle")(function* (ca: string) {
  const fs = yield* FileSystem.FileSystem;
  const certificateFile = yield* fs.makeTempFileScoped({ prefix: "impact-ca-", suffix: ".pem" });
  const custom = process.env.CODEX_CA_CERTIFICATE ?? process.env.SSL_CERT_FILE;
  const roots = custom
    ? yield* fs.readFileString(custom)
    : [
        ...tls.rootCertificates,
        ...(typeof tls.getCACertificates === "function" ? tls.getCACertificates("system") : []),
      ].join("\n");
  yield* fs.writeFileString(certificateFile, `${roots}\n${ca}`);
  return certificateFile;
}, mapPlatformError("Cannot write the Codex CA bundle"));
