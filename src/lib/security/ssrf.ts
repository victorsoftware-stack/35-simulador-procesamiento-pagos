import dns from "dns/promises";
import net from "net";

/**
 * Anti-SSRF Webhook URL Validator.
 * Allows ONLY public HTTPS URLs. Blocks loopback, RFC1918 private networks,
 * link-local / cloud metadata (169.254.169.254), IPv6 ULA/link-local, and local hostnames.
 */

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
  "0.0.0.0",
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const octets = ip.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n))) return true;
    const [a, b] = octets;

    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & AWS/GCP metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
    }
    return false;
  }

  return true;
}

export interface SsrfValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateWebhookUrlStatic(rawUrl: string): SsrfValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "Invalid URL format" };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Only HTTPS webhook URLs are allowed" };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "Embedded credentials in URL are forbidden" };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    return { valid: false, reason: "Local or internal hostnames are forbidden" };
  }

  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    return { valid: false, reason: "Private, loopback, or reserved IP addresses are forbidden" };
  }

  return { valid: true };
}

export async function validateWebhookUrlWithDns(
  rawUrl: string
): Promise<SsrfValidationResult> {
  const staticCheck = validateWebhookUrlStatic(rawUrl);
  if (!staticCheck.valid) return staticCheck;

  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (net.isIP(hostname)) {
    return { valid: true };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      return { valid: false, reason: "Hostname could not be resolved" };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          valid: false,
          reason: "Resolved IP address is private or reserved (SSRF blocked)",
        };
      }
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: "DNS lookup failed for webhook host" };
  }
}
