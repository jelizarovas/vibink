import { BUILD_INFO } from "./build-info.js";

const version = chrome.runtime.getManifest().version;
document.querySelector("#installed-version").textContent = version;
const labels = { "source-checkout": "Development source checkout", "local-build": "Local build", "release-package": "Release package (publication not verified)" };
const label = labels[BUILD_INFO.kind] || "Unknown build origin";
// Keep provenance available on hover without a separate build panel.
document.querySelector("#installed-version").title = label;
