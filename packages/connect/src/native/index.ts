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

export { createReaderMdbase, sdkApplicationEnvironment } from "./application.js";
export type { SdkApplicationEnvironment } from "./application.js";
