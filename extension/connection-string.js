// A connection string is pasted data, never a navigation target or fetch URL.
function isPrivateHostname(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split(".").map(Number);
    if (parts.some(part => part > 255)) return false;
    return parts[0] === 127 || parts[0] === 10
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 169 && parts[1] === 254);
  }
  if (!host.includes(":")) return false;
  const first = Number.parseInt(host.split(":", 1)[0], 16);
  return (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf);
}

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
