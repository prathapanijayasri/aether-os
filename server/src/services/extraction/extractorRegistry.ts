import { ItemType } from "../../models/item.model.js";
import { extractPdfText } from "./pdfExtractor.js";
import { extractWebText } from "./webExtractor.js";
import { extractYoutubeTranscript } from "./youtubeExtractor.js";
import { extractGithubRepoText } from "./githubExtractor.js";

export interface IExtractor {
  extract(item: { storageKey?: string; originalUrl?: string; title?: string; userId?: string }): Promise<string>;
}

const extractorRegistry: Partial<Record<ItemType, IExtractor>> = {
  pdf: {
    extract: async (item) => {
      if (!item.storageKey) {
        throw new Error("No storageKey specified for PDF item");
      }
      return extractPdfText(item.storageKey, item.userId);
    },
  },
  link: {
    extract: async (item) => {
      if (!item.originalUrl) {
        throw new Error("No originalUrl specified for link item");
      }
      return extractWebText(item.originalUrl);
    },
  },
  youtube: {
    extract: async (item) => {
      if (!item.originalUrl) {
        throw new Error("No originalUrl specified for youtube item");
      }
      return extractYoutubeTranscript(item.originalUrl);
    },
  },
  github: {
    extract: async (item) => {
      if (!item.originalUrl) {
        throw new Error("No originalUrl specified for GitHub item");
      }
      return extractGithubRepoText(item.originalUrl);
    },
  },
  note: {
    extract: async (item) => {
      return item.title || "Custom Note";
    },
  },
};

/**
 * Resolves the appropriate extractor for a given item type.
 */
export function getExtractor(type: ItemType): IExtractor {
  const extractor = extractorRegistry[type];
  if (!extractor) {
    throw new Error(`No extractor registered for item type: "${type}"`);
  }
  return extractor;
}
