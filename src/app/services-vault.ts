/**
 * Every login of an owner in one S3 file, with this machine's copy and its unsent changes
 * (credvault designs/2026-12-27-one-login-file-in-s3.md). The bucket: deploy/terraform/logins.tf.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  aesGcmCipher,
  type Cipher,
  keychainKey,
  LoginClash,
  plainCipher,
  s3LoginRemote,
  type VaultCredentials,
  vaultCredentials,
} from "credvault";
import { keychainOf } from "../auth/keep.js";
import { expandHome } from "../google/auth.js";
import { ownerKeys } from "../owner.js";
import { bad } from "../style.js";
import type { Settings } from "./config.js";
import { notifyOn } from "./notify.js";
import { awsFor } from "./owner.js";

export const loginCipher = (settings: Settings): Cipher =>
  settings.credentialsCipher === "keychain"
    ? aesGcmCipher(keychainKey(keychainOf(settings.owner)))
    : plainCipher;

/** This machine's copy: a folder of sealed states, the highest number is the one that counts. */
export const vaultFolderOf = (settings: Settings) =>
  `${expandHome(settings.credentialsFile).replace(/\.json$/, "")}.vault`;

/** `owners/<owner>/logins/` for an owner: the policy in owners.tf fences it there. */
export const loginKeyOf = (settings: Settings) => `${ownerKeys(settings.owner).logins}v1.json.gz`;

const vaults = new Map<string, VaultCredentials>();

/** One per process and file, so a list of every login is one request. */
export function vaultFor(settings: Settings): VaultCredentials {
  const bucket = settings.loginsBucket;
  if (settings.credentialsShared !== "s3" || !bucket)
    throw new Error(
      "the logins are on this machine only: CREDENTIALS_SHARED=s3 and LOGINS_BUCKET keep them in S3",
    );
  const file = vaultFolderOf(settings);
  const id = `${bucket}|${file}|${settings.owner}|${settings.credentialsCipher}`;
  const made = vaults.get(id);
  if (made) return made;
  const vault = vaultCredentials({
    file,
    cipher: loginCipher(settings),
    remote: s3LoginRemote({
      // William's own session, never the static S3 key: the bucket's policy admits no other.
      client: async () => new (await import("@aws-sdk/client-s3")).S3Client(awsFor(settings)),
      bucket,
      key: loginKeyOf(settings),
    }),
    busyAbove: settings.loginsBusyAbove,
    onBusy: (saves) => tellBusy(settings, saves),
    onSharedError: (site, err, during) => {
      if (during === "read") return;
      const why = err instanceof Error ? err.message : String(err);
      console.error(
        err instanceof LoginClash
          ? `${site}: not sent, another machine changed it too. Keep this one: autobrowse creds push ${site}. Take that one: autobrowse creds pull ${site} --overwrite`
          : `${site}: kept here, not yet in S3 (${why}); the next stored login sends it, or autobrowse creds push`,
      );
    },
  });
  vaults.set(id, vault);
  return vault;
}

/** Many saves in an hour: a loop that writes, most likely. A line here, a Mac banner, a note to him. */
function tellBusy(settings: Settings, saves: number): void {
  const text = `Stored logins were saved ${saves} times in the last hour (usual: under ${settings.loginsBusyAbove}). Something may be writing in a loop. "autobrowse creds rollback" lists the saves.`;
  console.error(bad(text));
  if (process.platform === "darwin" && notifyOn())
    execFile(
      "osascript",
      [
        ...["-e", "on run argv"],
        ...["-e", 'display notification (item 1 of argv) with title "autobrowse"'],
        ...["-e", "end run"],
        text,
      ],
      () => undefined,
    );
  if (settings.notify === "off") return;
  const note = fileURLToPath(new URL("./busy-note.js", import.meta.url));
  const file = existsSync(note) ? note : note.replace(/\.js$/, ".ts");
  spawn(process.execPath, [...process.execArgv, file, text], {
    detached: true,
    stdio: "ignore",
  }).unref();
}
