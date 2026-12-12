// A connection string is pasted data, never a navigation target or fetch URL.
import { isPrivateHostname } from "./shared-network.js";

export function parseConnectionString(input) {
  const value = String(input || "").trim();
  if (!value || value.length > 512 || /[\s\\]/.test(value)) {
    throw new Error("Paste the complete connection string from your agent.");
  }
  let url;
  try { url = new URL(value); } catch {
    throw new Error("Use http://IP:port?pin=123456 with the PIN from your agent.");
  }
  if (url.protocol !== "http:" || !isPrivateHostname(url.hostname)) {
    throw new Error("Use a localhost or private-network HTTP address from your agent.");
  }
  if (url.username || url.password || url.hash || url.pathname !== "/"
    || [...url.searchParams.keys()].some(key => key !== "pin")) {
    throw new Error("The connection string must contain only the address, port and pin parameter.");
  }
  if (!url.port || Number(url.port) < 1) throw new Error("Include the bridge port reported by your agent.");
  const pins = url.searchParams.getAll("pin");
  if (pins.length !== 1 || !/^[0-9]{6}$/.test(pins[0])) {
    throw new Error("Include one six-digit pin parameter. Ask your agent for a fresh connection string.");
  }
  return { baseUrl: url.origin, originPattern: `${url.origin}/*`, pin: pins[0] };
}
