import http from "http";
import https from "https";
import axios, { type AxiosRequestConfig, type AxiosResponse } from "axios";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import {
  validateSafeExternalUrl,
  type DnsLookupFn,
  type ResolvedAddress,
} from "../search/webSearchService.js";

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "application/xml",
  "text/xml",
];

export interface WebExtractorOptions {
  dnsLookup?: DnsLookupFn;
  httpGet?: (url: string, config: AxiosRequestConfig) => Promise<AxiosResponse<any>>;
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
}

/**
 * Builds a Node HTTP/HTTPS agent whose custom DNS lookup pins the outbound socket
 * strictly to an already-validated public IP address. This eliminates the
 * validate-to-connect DNS rebinding (TOCTOU) window while keeping TLS SNI/Host intact.
 */
export function createPinnedAgent(
  protocol: string,
  pinnedAddress: ResolvedAddress
): http.Agent | https.Agent {
  const customLookup = (
    _hostname: string,
    options: any,
    callback: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void
  ) => {
    if (options && options.all) {
      callback(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }]);
    } else {
      callback(null, pinnedAddress.address, pinnedAddress.family);
    }
  };

  if (protocol === "https:") {
    return new https.Agent({ lookup: customLookup as any });
  }
  return new http.Agent({ lookup: customLookup as any });
}

function isSupportedContentType(contentTypeHeader: unknown): boolean {
  if (!contentTypeHeader || typeof contentTypeHeader !== "string") {
    return false;
  }
  const mime = contentTypeHeader.split(";")[0].trim().toLowerCase();
  return ALLOWED_CONTENT_TYPES.includes(mime);
}

/**
 * Extracts clean, readable text from a public website using JSDOM and Mozilla Readability.
 * Defenses:
 * - Strict URL & credential validation + DNS resolution on every hop
 * - Automatic redirects disabled; each redirect target is manually validated
 * - Per-hop pinned IP agent closes DNS-rebinding TOCTOU window
 * - Bounded timeout, response size (5 MB), and supported Content-Type check
 */
export async function extractWebText(
  url: string,
  options: WebExtractorOptions = {}
): Promise<string> {
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const httpGet = options.httpGet ?? ((u, cfg) => axios.get(u, cfg));

  let currentUrl = url;
  let response: AxiosResponse<any> | null = null;

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const validation = await validateSafeExternalUrl(currentUrl, {
        dnsLookup: options.dnsLookup,
      });
      if (!validation.safe || !validation.resolvedAddresses?.length) {
        throw new Error("The provided URL is not allowed.");
      }

      const parsed = new URL(currentUrl);
      const pinned = validation.resolvedAddresses[0];
      const httpAgent = createPinnedAgent("http:", pinned);
      const httpsAgent = createPinnedAgent("https:", pinned);

      const res = await httpGet(currentUrl, {
        timeout: timeoutMs,
        maxRedirects: 0,
        maxContentLength: maxBytes,
        maxBodyLength: maxBytes,
        responseType: "text",
        httpAgent: parsed.protocol === "http:" ? httpAgent : undefined,
        httpsAgent: parsed.protocol === "https:" ? httpsAgent : undefined,
        validateStatus: (status) => status >= 200 && status < 400,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,text/plain,application/xml;q=0.9",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.location || res.headers?.Location;
        if (!location || typeof location !== "string") {
          throw new Error("Redirect response missing Location header.");
        }
        if (hop === maxRedirects) {
          throw new Error("Too many redirects while fetching webpage.");
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      throw new Error("Failed to retrieve webpage content.");
    }

    const contentType = response.headers?.["content-type"] || response.headers?.["Content-Type"];
    if (!isSupportedContentType(contentType)) {
      throw new Error("Unsupported content type received from webpage.");
    }

    if (!response.data || typeof response.data !== "string") {
      throw new Error("Empty or invalid response received from the webpage.");
    }

    if (Buffer.byteLength(response.data, "utf8") > maxBytes) {
      throw new Error("Webpage response exceeds maximum allowed size.");
    }

    const mime = String(contentType).split(";")[0].trim().toLowerCase();
    if (mime === "text/plain") {
      const plain = response.data.replace(/\s+/g, " ").trim();
      if (plain.length < 20) {
        throw new Error("Webpage contained insufficient readable text.");
      }
      return plain;
    }

    const dom = new JSDOM(response.data, { url: currentUrl });
    const document = dom.window.document;

    // 1. Attempt Mozilla Readability parsing
    try {
      const reader = new Readability(document.cloneNode(true) as Document);
      const article = reader.parse();
      if (article && article.textContent && article.textContent.trim().length > 100) {
        const title = article.title ? `${article.title}\n\n` : "";
        return `${title}${article.textContent.trim()}`;
      }
    } catch {
      // Fall through to DOM fallback
    }

    // 2. Fallback: Clean and extract directly from DOM
    const scriptsAndStyles = document.querySelectorAll(
      "script, style, nav, footer, header, noscript, svg, iframe, aside, .ad, .ads, #cookie-banner"
    );
    scriptsAndStyles.forEach((el) => el.remove());

    const mainElement =
      document.querySelector("main, article, #content, .content, .post-content") || document.body;
    const rawText = (mainElement?.textContent || "").replace(/\s+/g, " ").trim();

    if (!rawText || rawText.length < 50) {
      throw new Error(
        "Could not extract readable article text from the webpage. The site may require JavaScript or authentication."
      );
    }

    const pageTitle = document.title ? `${document.title}\n\n` : "";
    return `${pageTitle}${rawText}`;
  } catch (error: any) {
    if (error?.message === "The provided URL is not allowed.") {
      throw new Error("The provided URL is not allowed.");
    }
    if (error?.response?.status === 403) {
      throw new Error("Access forbidden (403): The website blocked the automated reader.");
    }
    if (error?.response?.status === 404) {
      throw new Error("Webpage not found (404).");
    }
    if (
      error?.message?.includes("Unsupported content type") ||
      error?.message?.includes("maximum allowed size") ||
      error?.message?.includes("Too many redirects") ||
      error?.message?.includes("Redirect response missing Location") ||
      error?.message?.includes("insufficient readable text") ||
      error?.message?.includes("Could not extract readable article text")
    ) {
      throw error;
    }
    throw new Error(`Web extraction failed: ${error?.name || "FetchError"}`);
  }
}
