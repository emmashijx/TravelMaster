import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Apply the shared TripForm to the 2026-11-29 release, for which only the
// compiled web assets are available. Build locally from a copy of the release.
const originalScript = "index-DH3FqDFJ.js";
const scriptDigest = "a576d54d08edc4fcb9246e91eba73557953f69932a087b574aa20b35f1a5f0c1";
const digest = value => createHash("sha256").update(value).digest("hex");
const [release, destination] = process.argv.slice(2).map(path => resolve(path));
if (!release || !destination || release === destination) {
  throw new Error("Usage: node scripts/patch-live-trip-form.mjs <existing-release-dir> <new-output-dir>");
}

const [script, html] = await Promise.all([
  readFile(join(release, "assets", originalScript), "utf8"),
  readFile(join(release, "index.html"), "utf8"),
]);
if (digest(script) !== scriptDigest) throw new Error("Unrecognized production JavaScript.");

const formStart = script.indexOf("function uu({initial:e,onSave:t})");
const formEnd = script.indexOf("var du={owner:", formStart);
const mountStart = script.lastIndexOf("{let e=nu();(0,Ml.createRoot)");
const originalPath = `/travelmaster/assets/${originalScript}`;
if (formStart < 0 || formEnd <= formStart || mountStart <= formEnd ||
    html.split(originalPath).length !== 2 || html.split("</head>").length !== 2) {
  throw new Error("Unrecognized production entry point.");
}

// Reuse the original release's React, renderer and JSX runtime. Hooks and
// portals must use the same React instance as the rest of the application.
const globals = {
  react: "ReleaseReact",
  "react-dom": "ReleaseReactDOM",
  "react/jsx-runtime": "ReleaseReactJSX",
};
const [bundle] = await build({
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  logLevel: "error",
  build: {
    write: false,
    lib: {
      entry: fileURLToPath(new URL("../src/trip-form.tsx", import.meta.url)),
      name: "TravelMasterTripForm",
      formats: ["iife"],
    },
    rolldownOptions: { external: Object.keys(globals), output: { globals } },
  },
});
const chunk = bundle.output.find(item => item.type === "chunk");
const stylesheet = bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
if (!chunk || !stylesheet) throw new Error("Trip form build did not emit JavaScript and CSS.");

const replacement = 'function uu(props){return (0,W.jsx)(releaseTripForm.TripForm,{...props,defaultTimeZone:"Asia/Shanghai"})}';
const adapter = `
const releaseTripForm = (function(ReleaseReact, ReleaseReactDOM, ReleaseReactJSX) {
  const require = name => {
    if (name === "react") return ReleaseReact;
    throw new Error("Unexpected trip form dependency: " + name);
  };
  ${chunk.code}
  return TravelMasterTripForm;
})(U, c(), W);
`;
const patched = script.slice(0, formStart) + replacement + script.slice(formEnd, mountStart) +
  adapter + script.slice(mountStart);
const patchedScript = `index-trip-form-${digest(patched).slice(0, 12)}.js`;
const patchedStyle = `trip-form-${digest(stylesheet.source).slice(0, 12)}.css`;
const patchedHtml = html.replace(originalPath, `/travelmaster/assets/${patchedScript}`)
  .replace("</head>", `  <link rel="stylesheet" href="/travelmaster/assets/${patchedStyle}">\n  </head>`);

await mkdir(join(destination, "assets"), { recursive: true });
await Promise.all([
  writeFile(join(destination, "assets", patchedScript), patched),
  writeFile(join(destination, "assets", patchedStyle), stylesheet.source),
  writeFile(join(destination, "index.html"), patchedHtml),
]);
