import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The native shells load the bundled Reader build from the same host as its
 * web deployment. Android serves it from https://reader.mdbase.dev, the origin
 * the manifest already declares for the web app; iOS serves it from
 * capacitor://reader.mdbase.dev (WKWebView cannot serve bundled assets through
 * an https scheme handler), which the manifest declares as a mobile origin.
 * A LAB build (MDBASE_READER_NATIVE_ENV=lab) uses the LAB Pages host instead.
 */
const hosts = {
  lab: "lab.mdbase-reader.pages.dev",
  staging: "staging.mdbase-reader.pages.dev",
  production: "reader.mdbase.dev",
} as const;

const environment = process.env["MDBASE_READER_NATIVE_ENV"] ?? "production";
if (!Object.hasOwn(hosts, environment)) {
  throw new Error(`Unsupported MDBASE_READER_NATIVE_ENV: ${environment}`);
}

const config: CapacitorConfig = {
  appId: "dev.mdbase.reader",
  appName: "mdbase Reader",
  webDir: "www",
  backgroundColor: "#f7f4f0",
  server: {
    hostname: hosts[environment as keyof typeof hosts],
    androidScheme: "https",
    iosScheme: "capacitor",
  },
  android: {
    backgroundColor: "#f7f4f0",
  },
  ios: {
    backgroundColor: "#f7f4f0",
    contentInset: "never",
    // Sign-in hand-offs carry one-time codes; keep them out of the device log.
    loggingBehavior: "none",
  },
};

export default config;
