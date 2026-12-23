import axios from "axios";
import { JSDOM } from "jsdom";
import dns from "dns";
import { AIError } from "../../utils/aiError.js";

export type SourceTrustTier =
  | "official_docs"
  | "academic"
  | "government"
  | "reputable_publication"
  | "known_org"
  | "community"
  | "unknown";

export interface WebSearchRequest {
  query: string;
  recency?: number; // In days or 0
  domains?: string[];
  maxResults?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  sourceDomain: string;
  publishedAt?: string;
  relevance?: number;
  retrievedAt: string;
  trustTier: SourceTrustTier;
}

export interface WebSearchProvider {
  name: string;
  search(request: WebSearchRequest): Promise<WebSearchResult[]>;
}

// -----------------------------------------------------------------------------
// SSRF & Network Security Validator
// -----------------------------------------------------------------------------

/**
 * Checks whether an IP address (IPv4 or IPv6) falls into private, loopback,
 * link-local, carrier-grade NAT, documentation, multicast, or cloud metadata ranges.
 */
export function isPrivateOrInternalIp(ip: string): boolean {
  if (!ip || typeof ip !== "string") return true;
  const cleanIp = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");

  // Reject zone identifiers (e.g. fe80::1%eth0)
  if (cleanIp.includes("%")) return true;

  // Check IPv4
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = cleanIp.match(ipv4Regex);
  if (match) {
    const oct1 = parseInt(match[1], 10);
    const oct2 = parseInt(match[2], 10);
    const oct3 = parseInt(match[3], 10);
    const oct4 = parseInt(match[4], 10);

    if (oct1 > 255 || oct2 > 255 || oct3 > 255 || oct4 > 255) return true;

    // 0.0.0.0/8 (Current network)
    if (oct1 === 0) return true;
    // 127.0.0.0/8 (Loopback)
    if (oct1 === 127) return true;
    // 10.0.0.0/8 (Private Class A)
    if (oct1 === 10) return true;
    // 172.16.0.0/12 (Private Class B: 172.16.0.0 – 172.31.255.255)
    if (oct1 === 172 && oct2 >= 16 && oct2 <= 31) return true;
    // 192.0.0.0/24 (IETF Protocol Assignments) & 192.0.2.0/24 (TEST-NET-1)
    if (oct1 === 192 && oct2 === 0 && (oct3 === 0 || oct3 === 2)) return true;
    // 192.168.0.0/16 (Private Class C)
    if (oct1 === 192 && oct2 === 168) return true;
    // 169.254.0.0/16 (Link-Local & Cloud Metadata)
    if (oct1 === 169 && oct2 === 254) return true;
    // 100.64.0.0/10 (Carrier-grade NAT & Alibaba metadata 100.100.100.200)
    if (oct1 === 100 && oct2 >= 64 && oct2 <= 127) return true;
    // 198.18.0.0/15 (Benchmarking) & 198.51.100.0/24 (TEST-NET-2)
    if (oct1 === 198 && (oct2 === 18 || oct2 === 19 || (oct2 === 51 && oct3 === 100))) return true;
    // 203.0.113.0/24 (TEST-NET-3)
    if (oct1 === 203 && oct2 === 0 && oct3 === 113) return true;
    // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved/Broadcast)
    if (oct1 >= 224) return true;

    return false;
  }

  // Check IPv6
  if (cleanIp === "::1" || cleanIp === "::") return true;
  if (/^0{0,4}(:0{0,4}){6}:0{0,3}[01]$/.test(cleanIp)) return true; // expanded :: / ::1
  if (/^fe[89ab][0-9a-f]:/.test(cleanIp)) return true; // Link-local fe80::/10
  if (cleanIp.startsWith("fc") || cleanIp.startsWith("fd")) return true; // Unique local fc00::/7
  if (cleanIp.startsWith("ff")) return true; // Multicast ff00::/8
  if (cleanIp.startsWith("2001:db8:") || cleanIp.startsWith("2001:0db8:")) return true; // Documentation
  if (cleanIp.startsWith("64:ff9b:") || cleanIp.startsWith("0064:ff9b:")) return true; // NAT64
  if (cleanIp.startsWith("2002:")) return true; // 6to4 (can embed private IPv4)

  // Check IPv4-mapped / compatible IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mappedPrefixMatch = cleanIp.match(/^(?:0{0,4}:){0,5}ffff:(.+)$/) || (cleanIp.startsWith("::ffff:") ? [cleanIp, cleanIp.slice(7)] : null);
  if (mappedPrefixMatch) {
    const rest = mappedPrefixMatch[1];
    if (rest.includes(".")) {
      return isPrivateOrInternalIp(rest);
    }
    const hexParts = rest.split(":");
    if (hexParts.length === 2) {
      const p1 = parseInt(hexParts[0], 16);
      const p2 = parseInt(hexParts[1], 16);
      if (!isNaN(p1) && !isNaN(p2)) {
        const oct1 = (p1 >> 8) & 0xff;
        const oct2 = p1 & 0xff;
        const oct3 = (p2 >> 8) & 0xff;
        const oct4 = p2 & 0xff;
        return isPrivateOrInternalIp(`${oct1}.${oct2}.${oct3}.${oct4}`);
      }
    }
    return true;
  }

  return false;
}

/**
 * Checks whether a given URL or host targets private, link-local, loopback,
 * cloud metadata, or credential-bearing addresses to prevent SSRF attacks.
 */
export function isPrivateOrInternalUrl(targetUrl: string): boolean {
  if (!targetUrl || typeof targetUrl !== "string") return true;

  let parsed: URL;
  try {
    parsed = new URL(targetUrl.trim());
  } catch {
    return true; // Malformed URLs are considered dangerous
  }

  // Only http and https protocols allowed
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return true;
  }

  // Reject embedded URL credentials (user:pass@host)
  if (parsed.username || parsed.password) {
    return true;
  }

  const hostname = parsed.hostname.toLowerCase().trim();
  if (!hostname) return true;

  // 1. Block localhost and loopback names
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "ip6-localhost" ||
    hostname === "ip6-loopback"
  ) {
    return true;
  }

  // 2. Block internal and link-local TLDs
  if (
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan") ||
    hostname.endsWith(".corp") ||
    hostname.endsWith(".home") ||
    hostname.endsWith(".arpa")
  ) {
    return true;
  }

  // 3. Block Cloud Metadata IP & hostnames
  if (
    hostname === "169.254.169.254" ||
    hostname === "169.254.170.2" ||
    hostname === "metadata.google.internal" ||
    hostname === "100.100.100.200" ||
    hostname === "instance-data"
  ) {
    return true;
  }

  // 4. Check if hostname is an IP address (rejects private, reserved, numeric/octal ambiguity)
  if (isPrivateOrInternalIp(hostname)) {
    return true;
  }

  // Reject non-dotted integer / hex IPv4 aliases like http://2130706433 or http://0x7f000001
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    return true;
  }

  return false;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface SafeUrlValidationResult {
  safe: boolean;
  error?: string;
  resolvedAddresses?: ResolvedAddress[];
}

export type DnsLookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.promises.lookup(hostname, { all: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Asynchronously validates that a user-provided URL is safe for external fetching,
 * verifying protocol, absence of credentials, static hostname checks, and resolving DNS
 * to prevent DNS rebinding and private LAN IP targets. Returns resolved public IPs so
 * callers can pin outbound TCP sockets to a validated address. Fail-closed.
 */
export async function validateSafeExternalUrl(
  targetUrl: string,
  options?: { dnsLookup?: DnsLookupFn }
): Promise<SafeUrlValidationResult> {
  if (!targetUrl || typeof targetUrl !== "string") {
    return { safe: false, error: "The provided URL is not allowed." };
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl.trim());
  } catch {
    return { safe: false, error: "The provided URL is not allowed." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, error: "The provided URL is not allowed." };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, error: "The provided URL is not allowed." };
  }

  if (isPrivateOrInternalUrl(targetUrl)) {
    return { safe: false, error: "The provided URL is not allowed." };
  }

  const hostname = parsed.hostname.toLowerCase().trim().replace(/^\[|\]$/g, "");
  const isIpv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(hostname);
  const isIpv6 = hostname.includes(":");

  if (isIpv4 || isIpv6) {
    return {
      safe: true,
      resolvedAddresses: [{ address: hostname, family: isIpv6 ? 6 : 4 }],
    };
  }

  const lookup = options?.dnsLookup ?? defaultDnsLookup;
  try {
    const addresses = await lookup(hostname);
    if (!addresses || addresses.length === 0) {
      return { safe: false, error: "The provided URL is not allowed." };
    }
    for (const addr of addresses) {
      if (isPrivateOrInternalIp(addr.address)) {
        return { safe: false, error: "The provided URL is not allowed." };
      }
    }
    return { safe: true, resolvedAddresses: addresses };
  } catch {
    return { safe: false, error: "The provided URL is not allowed." };
  }
}

/**
 * Validates search query string for safe external search submission.
 * Rejects queries that attempt direct SSRF or internal port probing.
 */
export function sanitizeSearchQuery(query: string, maxLen = 250): string {
  if (!query || typeof query !== "string") return "";
  // Strip control characters and normalize whitespace
  let clean = query.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, " ").replace(/\s+/g, " ");
  clean = clean.trim().slice(0, maxLen);

  // Strip obvious dangerous internal URLs embedded as search input
  if (/(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|169\.254\.\d+\.\d+)(:\d+)?/i.test(clean)) {
    clean = clean.replace(/(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|169\.254\.\d+\.\d+)(:\d+)?/gi, "[REDACTED_INTERNAL]");
  }

  return clean;
}

// -----------------------------------------------------------------------------
// Source Trust Classification
// -----------------------------------------------------------------------------

export function classifyDomainTrust(domainOrUrl: string): SourceTrustTier {
  if (!domainOrUrl) return "unknown";

  let hostname = domainOrUrl.toLowerCase();
  try {
    if (hostname.includes("://")) {
      hostname = new URL(hostname).hostname.toLowerCase();
    }
  } catch {}

  // Official documentation
  if (
    hostname.startsWith("docs.") ||
    hostname.startsWith("developer.") ||
    hostname.includes("learn.microsoft.com") ||
    hostname.includes("cloud.google.com") ||
    hostname.includes("aws.amazon.com") ||
    hostname.includes("kubernetes.io") ||
    hostname.includes("kafka.apache.org") ||
    hostname.includes("react.dev") ||
    hostname.includes("nodejs.org") ||
    hostname.includes("python.org") ||
    hostname.includes("typescriptlang.org")
  ) {
    return "official_docs";
  }

  // Academic
  if (
    hostname.endsWith(".edu") ||
    hostname.endsWith(".ac.uk") ||
    hostname.includes("arxiv.org") ||
    hostname.includes("researchgate.net") ||
    hostname.includes("mit.edu") ||
    hostname.includes("stanford.edu")
  ) {
    return "academic";
  }

  // Government
  if (hostname.endsWith(".gov") || hostname.endsWith(".mil")) {
    return "government";
  }

  // Reputable publication
  if (
    hostname.includes("reuters.com") ||
    hostname.includes("bloomberg.com") ||
    hostname.includes("wsj.com") ||
    hostname.includes("nytimes.com") ||
    hostname.includes("bbc.com") ||
    hostname.includes("nature.com") ||
    hostname.includes("acm.org") ||
    hostname.includes("ieee.org") ||
    hostname.includes("scientificamerican.com")
  ) {
    return "reputable_publication";
  }

  // Known Organization
  if (
    hostname.includes("github.com") ||
    hostname.includes("gitlab.com") ||
    hostname.includes("apache.org") ||
    hostname.includes("w3.org") ||
    hostname.includes("ietf.org") ||
    hostname.includes("mozilla.org") ||
    hostname.includes("linuxfoundation.org")
  ) {
    return "known_org";
  }

  // Community / Forum
  if (
    hostname.includes("stackoverflow.com") ||
    hostname.includes("reddit.com") ||
    hostname.includes("quora.com") ||
    hostname.includes("medium.com") ||
    hostname.includes("dev.to") ||
    hostname.includes("hackernews.com") ||
    hostname.includes("news.ycombinator.com")
  ) {
    return "community";
  }

  return "unknown";
}

// -----------------------------------------------------------------------------
// Live DuckDuckGo Search Provider (Zero Configuration, Zero Paid Keys)
// -----------------------------------------------------------------------------

export class DuckDuckGoSearchProvider implements WebSearchProvider {
  public readonly name = "duckduckgo";

  public async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const cleanQuery = sanitizeSearchQuery(request.query);
    if (!cleanQuery) {
      return [];
    }

    const maxResults = Math.min(Math.max(1, request.maxResults || 5), 10);
    const timeoutMs = request.timeoutMs || 8000;

    // Apply domain filtering if specified
    let effectiveQuery = cleanQuery;
    if (request.domains && request.domains.length > 0) {
      const siteFilter = request.domains.map((d) => `site:${d.trim()}`).join(" OR ");
      effectiveQuery = `${effectiveQuery} (${siteFilter})`;
    }

    try {
      const results: WebSearchResult[] = [];
      const retrievedAt = new Date().toISOString();

      const response = await axios.post(
        "https://lite.duckduckgo.com/lite/",
        `q=${encodeURIComponent(effectiveQuery)}`,
        {
          timeout: timeoutMs,
          signal: request.signal,
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          },
        }
      );

      const dom = new JSDOM(response.data);
      const doc = dom.window.document;
      const links = doc.querySelectorAll(".result-link");
      const snippets = doc.querySelectorAll(".result-snippet");

      for (let i = 0; i < links.length && results.length < maxResults; i++) {
        const linkEl = links[i];
        const snippetEl = snippets[i];
        const rawTitle = linkEl.textContent?.trim() || "";
        let rawHref = linkEl.getAttribute("href") || "";

        if (rawHref.includes("uddg=")) {
          const match = rawHref.match(/uddg=([^&]+)/);
          if (match) {
            rawHref = decodeURIComponent(match[1]);
          }
        }

        const snippet = snippetEl?.textContent?.trim() || "";
        if (!rawHref || !rawTitle) continue;
        if (isPrivateOrInternalUrl(rawHref)) continue;

        let domain = "";
        try {
          domain = new URL(rawHref).hostname.toLowerCase();
        } catch {
          domain = "unknown";
        }

        results.push({
          title: rawTitle,
          url: rawHref,
          snippet,
          sourceDomain: domain,
          retrievedAt,
          trustTier: classifyDomainTrust(domain),
        });
      }

      return results;
    } catch (err: any) {
      if (err.name === "CanceledError" || request.signal?.aborted) {
        throw new AIError("WEB_SEARCH_ABORTED", "Web search request was cancelled by client.", {
          statusCode: 499,
          retryable: false,
        });
      }
      if (err.code === "ECONNABORTED" || err.message?.includes("timeout")) {
        throw new AIError("WEB_SEARCH_TIMEOUT", `Web search timed out after ${timeoutMs}ms.`, {
          statusCode: 504,
          retryable: true,
        });
      }
      if (err.response?.status === 429) {
        throw new AIError("WEB_SEARCH_RATE_LIMITED", "Web search rate limit reached. Please retry in a moment.", {
          statusCode: 429,
          retryable: true,
        });
      }
      console.warn(`[WebSearchProvider] DuckDuckGo search failed: ${err.message}`);
      throw new AIError("WEB_SEARCH_PROVIDER_ERROR", `Web search provider error: ${err.message}`, {
        statusCode: 502,
        retryable: true,
      });
    }
  }
}

// -----------------------------------------------------------------------------
// Optional Tavily Search Provider
// -----------------------------------------------------------------------------

export class TavilySearchProvider implements WebSearchProvider {
  public readonly name = "tavily";
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  public async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const cleanQuery = sanitizeSearchQuery(request.query);
    if (!cleanQuery) return [];

    const maxResults = Math.min(Math.max(1, request.maxResults || 5), 10);
    const timeoutMs = request.timeoutMs || 8000;

    try {
      const resp = await axios.post(
        "https://api.tavily.com/search",
        {
          api_key: this.apiKey,
          query: cleanQuery,
          search_depth: "basic",
          include_domains: request.domains,
          max_results: maxResults,
        },
        {
          timeout: timeoutMs,
          signal: request.signal,
        }
      );

      const items = resp.data?.results || [];
      const retrievedAt = new Date().toISOString();
      const results: WebSearchResult[] = [];

      for (const item of items) {
        if (!item.url || isPrivateOrInternalUrl(item.url)) continue;

        let domain = "";
        try {
          domain = new URL(item.url).hostname.toLowerCase();
        } catch {
          domain = "unknown";
        }

        results.push({
          title: item.title || "",
          url: item.url,
          snippet: item.content || item.snippet || "",
          sourceDomain: domain,
          publishedAt: item.published_date,
          retrievedAt,
          trustTier: classifyDomainTrust(domain),
        });
      }

      return results;
    } catch (err: any) {
      if (err.name === "CanceledError" || request.signal?.aborted) {
        throw new AIError("WEB_SEARCH_ABORTED", "Web search request cancelled.", { statusCode: 499 });
      }
      throw new AIError("WEB_SEARCH_PROVIDER_ERROR", `Tavily search failed: ${err.message}`, { statusCode: 502 });
    }
  }
}

// -----------------------------------------------------------------------------
// Deterministic Mock Provider (For Unit & Integration Testing)
// -----------------------------------------------------------------------------

export class MockSearchProvider implements WebSearchProvider {
  public readonly name = "mock";
  private mockResults: Map<string, WebSearchResult[]> = new Map();
  private defaultResults: WebSearchResult[] = [];
  public callCount = 0;
  public lastQuery = "";

  constructor(defaultResults?: WebSearchResult[]) {
    if (defaultResults) {
      this.defaultResults = defaultResults;
    }
  }

  public setMockResults(querySubstring: string, results: WebSearchResult[]) {
    this.mockResults.set(querySubstring.toLowerCase().trim(), results);
  }

  public async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    this.callCount++;
    this.lastQuery = request.query;

    if (request.signal?.aborted) {
      throw new AIError("WEB_SEARCH_ABORTED", "Request aborted", { statusCode: 499 });
    }

    const clean = request.query.toLowerCase().trim();

    // Check specific query matches
    for (const [key, val] of this.mockResults.entries()) {
      if (clean.includes(key)) {
        // Enforce SSRF filter even on mock data
        let res = val.filter((r) => !isPrivateOrInternalUrl(r.url));
        if (request.domains && request.domains.length > 0) {
          res = res.filter((r) =>
            request.domains!.some((d) => (r.sourceDomain || (r as any).domain || "").includes(d))
          );
        }
        return res.slice(0, request.maxResults || 5);
      }
    }

    if (this.defaultResults.length > 0) {
      let res = this.defaultResults;
      if (request.domains && request.domains.length > 0) {
        res = res.filter((r) =>
          request.domains!.some((d) => (r.sourceDomain || (r as any).domain || "").includes(d))
        );
      }
      return res.slice(0, request.maxResults || 5);
    }

    // Generic fallback mock result
    return [
      {
        title: `Search results for ${request.query}`,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(request.query.slice(0, 30))}`,
        snippet: `Reliable reference overview and current documentation for ${request.query}.`,
        sourceDomain: "en.wikipedia.org",
        retrievedAt: new Date().toISOString(),
        trustTier: "academic",
      },
    ];
  }
}

// -----------------------------------------------------------------------------
// Singleton Provider Management
// -----------------------------------------------------------------------------

let activeProvider: WebSearchProvider | null = null;

export function getWebSearchProvider(): WebSearchProvider {
  if (activeProvider) {
    return activeProvider;
  }

  if (process.env.TAVILY_API_KEY) {
    activeProvider = new TavilySearchProvider(process.env.TAVILY_API_KEY);
    return activeProvider;
  }

  activeProvider = new DuckDuckGoSearchProvider();
  return activeProvider;
}

export function setWebSearchProvider(provider: WebSearchProvider | null): void {
  activeProvider = provider;
}
