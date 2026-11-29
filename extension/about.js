import { BUILD_INFO } from "./build-info.js";

const version = chrome.runtime.getManifest().version;
document.querySelector("#installed-version").textContent = `Vibink ${version}`;
const labels = { "source-checkout": "Development source checkout", "local-build": "Local build", "release-package": "Release package (publication not verified)" };
const label = labels[BUILD_INFO.kind] || "Unknown build origin";
document.querySelector("#build-origin").textContent = label;
const fingerprint = document.querySelector("#build-fingerprint");
if (/^[a-f0-9]{64}$/.test(BUILD_INFO.sourceSha256 || "")) {
  fingerprint.textContent = `Source fingerprint: ${BUILD_INFO.sourceSha256.slice(0, 12)}`;
  fingerprint.title = BUILD_INFO.sourceSha256;
} else fingerprint.textContent = "Live checkout files; no packaged build fingerprint.";
