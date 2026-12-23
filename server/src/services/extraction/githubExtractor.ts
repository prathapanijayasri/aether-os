import axios, { type AxiosRequestConfig, type AxiosResponse } from "axios";

const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;
const MAX_GITHUB_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB

export interface GithubExtractorOptions {
  httpGet?: (url: string, config: AxiosRequestConfig) => Promise<AxiosResponse<any>>;
}

/**
 * Strictly parses and validates a GitHub repository URL.
 */
export function parseGithubRepoUrl(url: string): { owner: string; repo: string } {
  if (!url || typeof url !== "string" || url.includes("..")) {
    throw new Error("Invalid GitHub repository URL format. Example: https://github.com/owner/repo");
  }
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error("Invalid GitHub repository URL format. Example: https://github.com/owner/repo");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Invalid GitHub repository URL protocol.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL credentials are not allowed.");
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    throw new Error("URL must point to github.com.");
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    throw new Error("Invalid GitHub repository URL format. Example: https://github.com/owner/repo");
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, "");

  if (
    !OWNER_REGEX.test(owner) ||
    !REPO_REGEX.test(repo) ||
    repo === "." ||
    repo === ".."
  ) {
    throw new Error("Invalid GitHub owner or repository name.");
  }

  return { owner, repo };
}

/**
 * Extracts README.md and repository metadata for a validated GitHub repository URL.
 * Throws explicitly when README content cannot be retrieved (never saves fake placeholder text).
 */
export async function extractGithubRepoText(
  url: string,
  options: GithubExtractorOptions = {}
): Promise<string> {
  const httpGet = options.httpGet ?? ((u, cfg) => axios.get(u, cfg));
  const { owner, repo } = parseGithubRepoUrl(url);
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);

  // Fetch Repository Details via GitHub REST API (non-fatal metadata enrichment)
  const repoApiUrl = `https://api.github.com/repos/${safeOwner}/${safeRepo}`;
  let repoMeta = `GitHub Repository: ${owner}/${repo}\n\n`;
  try {
    const metaRes = await httpGet(repoApiUrl, {
      headers: {
        "User-Agent": "AetherOS-Bot",
        Accept: "application/vnd.github+json",
      },
      timeout: 10000,
      maxRedirects: 0,
      maxContentLength: MAX_GITHUB_RESPONSE_BYTES,
      maxBodyLength: MAX_GITHUB_RESPONSE_BYTES,
    });
    const data = metaRes.data;
    if (data && typeof data === "object") {
      repoMeta = `GitHub Repository: ${data.full_name || `${owner}/${repo}`}\nDescription: ${data.description || "N/A"}\nPrimary Language: ${data.language || "N/A"}\nStars: ${data.stargazers_count ?? "N/A"} | Forks: ${data.forks_count ?? "N/A"}\n\n`;
    }
  } catch {
    // Metadata fetch is optional; README fetch below is mandatory
  }

  // Fetch README.md (mandatory — fail explicitly if unavailable)
  const rawReadmeUrl = `https://raw.githubusercontent.com/${safeOwner}/${safeRepo}/HEAD/README.md`;
  let readmeText = "";
  try {
    const readmeRes = await httpGet(rawReadmeUrl, {
      timeout: 15000,
      maxRedirects: 0,
      maxContentLength: MAX_GITHUB_RESPONSE_BYTES,
      maxBodyLength: MAX_GITHUB_RESPONSE_BYTES,
      responseType: "text",
      headers: { "User-Agent": "AetherOS-Bot", Accept: "text/plain,text/markdown,*/*;q=0.1" },
    });

    const contentType = String(
      readmeRes.headers?.["content-type"] || readmeRes.headers?.["Content-Type"] || "text/plain"
    )
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (
      contentType &&
      !contentType.startsWith("text/") &&
      contentType !== "application/octet-stream"
    ) {
      throw new Error("Unexpected content type for repository README.");
    }

    if (!readmeRes.data || typeof readmeRes.data !== "string" || !readmeRes.data.trim()) {
      throw new Error("Repository README.md is empty.");
    }

    readmeText = readmeRes.data.trim();
  } catch (err: any) {
    if (
      err?.message?.includes("Unexpected content type") ||
      err?.message?.includes("README.md is empty")
    ) {
      throw err;
    }

    // Fallback to GitHub REST /readme endpoint (handles README, readme.md, README.rst, etc.)
    try {
      const apiReadmeRes = await httpGet(
        `https://api.github.com/repos/${safeOwner}/${safeRepo}/readme`,
        {
          timeout: 15000,
          maxRedirects: 0,
          maxContentLength: MAX_GITHUB_RESPONSE_BYTES,
          maxBodyLength: MAX_GITHUB_RESPONSE_BYTES,
          responseType: "text",
          headers: {
            "User-Agent": "AetherOS-Bot",
            Accept: "application/vnd.github.raw+json",
          },
        }
      );
      if (apiReadmeRes.data && typeof apiReadmeRes.data === "string" && apiReadmeRes.data.trim()) {
        readmeText = apiReadmeRes.data.trim();
      } else {
        throw new Error("Repository README is empty.");
      }
    } catch {
      throw new Error("GitHub extraction failed: Unable to fetch repository README.md.");
    }
  }

  return `${repoMeta}--- README.md ---\n${readmeText}`.trim();
}
