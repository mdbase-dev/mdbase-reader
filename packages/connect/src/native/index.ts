import {
  createMdbase,
  type Mdbase,
  type MdbaseApplicationDeclaration,
  type MdbaseSignInOpener,
} from "@mdbase-dev/sdk";

export { createMdbase, describeError, isMdbaseError } from "@mdbase-dev/sdk";

export { nativeReaderCollection } from "./native-collection.js";
export type { NativeReaderCollection } from "./native-collection.js";
export type {
  MdbaseApplicationConnection,
  MdbaseApplicationDeclaration,
  MdbaseApplicationSelectionSnapshot,
  MdbaseErrorDescription,
  MdbaseOptions,
  MdbaseSignInOpener,
  MdbaseSetupPlan,
  Mdbase,
  MdbaseSnapshot,
} from "@mdbase-dev/sdk";

/** The exact first-party build environments Reader ships for. */
export type SdkApplicationEnvironment = "lab" | "staging" | "production";

/** Exact pass-through to the authenticated target SDK environment type.
 * The a3023aee staging intake includes PR #941; no cast or LAB retarget. */
export function sdkApplicationEnvironment(
  environment: SdkApplicationEnvironment,
): MdbaseApplicationDeclaration["environment"] {
  return environment;
}

/** Reader's mdbase entry (`createMdbase`) from the unchanged canonical manifest
 * (logical ID, name, homepage origin) and the deployment environment. The SDK
 * registers the manifest and rebinds to the actual registered application ID before
 * any storage; sign-in, consent, selection and setup belong to the SDK. No storage,
 * runtime or trust overrides are passed. Construction performs no IO. */
export function createReaderMdbase(input: {
  readonly environment: SdkApplicationEnvironment;
  readonly manifest: { readonly id: string; readonly name: string; readonly homepage: string };
  /** A native shell's page origin when it differs from the homepage origin: the
   * iOS shell runs on `capacitor://<homepage host>`, a declared mobile origin. */
  readonly origin?: string;
  /** Native shells sign in through the system browser, not a popup. */
  readonly signIn?: MdbaseSignInOpener;
}): Mdbase {
  return createMdbase(
    {
      id: input.manifest.id,
      name: input.manifest.name,
      origin: input.origin ?? new URL(input.manifest.homepage).origin,
      environment: sdkApplicationEnvironment(input.environment),
      manifest: input.manifest,
    },
    { followVisibility: true, ...(input.signIn ? { signIn: input.signIn } : {}) },
  );
}
