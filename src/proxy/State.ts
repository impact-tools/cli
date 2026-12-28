import { Effect, Schema } from "effect";
import { createPrivateKey, createPublicKey, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import { loopbackCertificate } from "../clients/codex/Tls.ts";
import { configDirectory } from "../config/Credentials.ts";
import { CliError } from "../Errors.ts";

export const proxyPaths = () => {
  const directory = join(configDirectory(), "proxy");
  return {
    directory,
    config: join(directory, "config.json"),
    log: join(directory, "proxy.log"),
    codexCa: join(directory, "codex-ca.pem"),
    codexCertificate: join(directory, "codex.pem"),
    codexKey: join(directory, "codex.key"),
  };
};
export type ProxyPaths = ReturnType<typeof proxyPaths>;

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }));
const Endpoint = Schema.Struct({ port: Port, prefix: Schema.String.check(Schema.isPattern(/^\/[a-zA-Z0-9_-]+$/u)) });
const Credentials = { username: Schema.String, password: Schema.String };
const Config = Schema.Union([
  Schema.Struct({ version: Schema.Literal(2), ...Credentials, codex: Endpoint }),
  // Older daemons have a separate HTTP control port. Keep it until the daemon stops.
  Schema.Struct({ version: Schema.Literal(1), ...Credentials, port: Port, codex: Schema.optional(Endpoint) }),
]);
const readConfig = Schema.decodeUnknownSync(Schema.fromJsonString(Config));
export type ProxyConfig = typeof Config.Type;

export interface CodexSetup {
  readonly port: number;
  readonly prefix: string;
  readonly baseUrl: string;
  readonly tls: { readonly key: string; readonly cert: string };
  readonly ca: X509Certificate;
  readonly certificate: X509Certificate;
}

export interface ProxySetup {
  readonly paths: ProxyPaths;
  readonly config: ProxyConfig;
  readonly codex?: CodexSetup;
}

const der = (key: ReturnType<typeof createPublicKey>) => key.export({ type: "spki", format: "der" });

/** A server certificate with its key, checked against the CA that issued it. */
const loadPair = async (caPath: string, certificatePath: string, keyPath: string) => {
  const [caText, cert, key] = await Promise.all([
    readFile(caPath, "utf8"),
    readFile(certificatePath, "utf8"),
    readFile(keyPath, "utf8"),
  ]);
  const ca = new X509Certificate(caText);
  const certificate = new X509Certificate(cert);
  if (!certificate.verify(ca.publicKey)) throw new Error("A server certificate was not issued by its stored CA.");
  if (!der(createPublicKey(createPrivateKey(key))).equals(der(certificate.publicKey)))
    throw new Error("A server key does not match its certificate.");
  return { ca, certificate, cert, key };
};

const load = async (paths: ProxyPaths): Promise<ProxySetup | undefined> => {
  if (!existsSync(paths.config)) return undefined;
  const config = readConfig(await readFile(paths.config, "utf8"));
  if (!config.codex) return { paths, config };
  const { ca, certificate, key, cert } = await loadPair(paths.codexCa, paths.codexCertificate, paths.codexKey);
  return {
    paths,
    config,
    codex: {
      ...config.codex,
      baseUrl: `https://127.0.0.1:${config.codex.port}${config.codex.prefix}`,
      tls: { key, cert },
      ca,
      certificate,
    },
  };
};

export const readProxySetup = Effect.suspend(() => {
  const paths = proxyPaths();
  return Effect.tryPromise({
    try: () => load(paths),
    catch: () =>
      new CliError({
        message: `The Impact proxy files in ${paths.directory} are damaged. Run impact proxy setup --force.`,
      }),
  });
});

export const requireSetup = readProxySetup.pipe(
  Effect.flatMap((setup) =>
    setup
      ? Effect.succeed(setup)
      : Effect.fail(
          new CliError({ message: "The Impact proxy is not set up. Run impact proxy setup, then impact proxy start." }),
        ),
  ),
);

const available = (port: number) =>
  new Promise<number | undefined>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(undefined));
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address && typeof address !== "string" ? address.port : undefined));
    });
  });

/** Writes with owner-only permissions, replacing existing files on every platform. */
const writePrivate = async (path: string, text: string) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600 });
    try {
      await rename(temporary, path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || !["EEXIST", "EPERM", "ENOTEMPTY"].includes(code ?? "")) throw error;
      // Windows does not replace an existing destination through rename(). The
      // temporary file still prevents a partial write; remove only our old file
      // before completing the swap.
      await unlink(path);
      await rename(temporary, path);
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
};

/** Below every platform's ephemeral range, so outgoing connections never take the port. */
const DEFAULT_PORTS = Array.from({ length: 20 }, (_, index) => 17_420 + index);

const freePort = async (requested: number | undefined) => {
  for (const candidate of requested === undefined ? DEFAULT_PORTS : [requested]) {
    const port = await available(candidate);
    if (port !== undefined) return port;
  }
  throw new CliError({
    message:
      requested === undefined
        ? "Ports 17420-17439 are in use. Choose one with --port."
        : `Port ${requested} is in use. Choose another with --port.`,
  });
};

/** Only a fresh setup needs a new CA, server certificate and secret route. */
const writeCodex = async (paths: ProxyPaths, requestedPort?: number) => {
  const port = await freePort(requestedPort);
  const material = await loopbackCertificate(10 * 365);
  await writePrivate(paths.codexKey, material.key);
  await writePrivate(paths.codexCertificate, material.cert);
  await writePrivate(paths.codexCa, material.ca);
  return { port, prefix: `/${randomUUID()}` };
};

const writeSetup = (paths: ProxyPaths, requestedPort?: number, existing?: typeof Endpoint.Type) =>
  Effect.tryPromise({
    try: async () => {
      await mkdir(paths.directory, { recursive: true, mode: 0o700 });
      await chmod(paths.directory, 0o700);
      const config: ProxyConfig = {
        version: 2,
        username: randomBytes(18).toString("hex"),
        password: randomBytes(32).toString("hex"),
        codex: existing ?? (await writeCodex(paths, requestedPort)),
      };
      // The settings file is written last to mark a complete setup.
      await writePrivate(paths.config, `${JSON.stringify(config, null, 2)}\n`);
      const setup = await load(paths);
      if (!setup?.codex) throw new Error("The proxy setup was not saved.");
      return setup;
    },
    catch: (error) =>
      error instanceof CliError
        ? error
        : new CliError({ message: `Cannot write the Impact proxy files to ${paths.directory}.` }),
  });

export const createProxySetup = (port?: number) => Effect.suspend(() => writeSetup(proxyPaths(), port));

/** After stopping an older daemon, keep Codex's URL and TLS identity and replace its control credentials. */
export const upgradeProxySetup = (setup: ProxySetup) =>
  setup.config.version === 1 ? writeSetup(setup.paths, undefined, setup.config.codex) : Effect.succeed(setup);
