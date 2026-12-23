import type { SkillDefinition } from "./skillTypes.js";
import type { TaskClass } from "../planning/planTypes.js";

export const SKILL_KNOWLEDGE_RESEARCH: SkillDefinition = {
  skillId: "knowledge_research",
  name: "Knowledge Deep Research",
  description: "Multi-aspect search across personal knowledge base with iterative refinement.",
  allowedTools: ["search_knowledge", "refine_search", "get_knowledge_item", "final_answer"],
  maxSteps: 5,
  timeoutMs: 45_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "deep_research",
  templateSteps: [
    { id: "step_1", objective: "Retrieve core evidence for the primary topic", preferredTools: ["search_knowledge"] },
    { id: "step_2", objective: "Inspect specific document details or refine query if needed", preferredTools: ["refine_search", "get_knowledge_item"] },
    { id: "step_3", objective: "Synthesize grounded research findings", preferredTools: ["final_answer"] },
  ],
};

export const SKILL_KNOWLEDGE_COMPARISON: SkillDefinition = {
  skillId: "knowledge_comparison",
  name: "Multi-Entity Knowledge Comparison",
  description: "Structured comparison between two or more concepts across personal notes and graph.",
  allowedTools: ["search_knowledge", "search_knowledge_graph", "compare_knowledge", "final_answer"],
  maxSteps: 5,
  timeoutMs: 45_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "comparative",
  templateSteps: [
    { id: "step_1", objective: "Retrieve evidence for first subject", preferredTools: ["search_knowledge"] },
    { id: "step_2", objective: "Retrieve evidence for second subject", preferredTools: ["search_knowledge"] },
    { id: "step_3", objective: "Examine relationships or structured trade-offs", preferredTools: ["search_knowledge_graph", "compare_knowledge"] },
    { id: "step_4", objective: "Synthesize structured comparison", preferredTools: ["final_answer"] },
  ],
};

export const SKILL_ARCHITECTURE_ANALYSIS: SkillDefinition = {
  skillId: "architecture_analysis",
  name: "Architecture & Risk Analysis",
  description: "Explores entity relationships, architectural components, and evaluates design trade-offs.",
  allowedTools: ["search_knowledge", "search_knowledge_graph", "search_memory", "final_answer"],
  maxSteps: 6,
  timeoutMs: 60_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "relational",
  templateSteps: [
    { id: "step_1", objective: "Retrieve architecture overview and component specifications", preferredTools: ["search_knowledge"] },
    { id: "step_2", objective: "Explore system dependencies and connected technologies in Knowledge Graph", preferredTools: ["search_knowledge_graph"] },
    { id: "step_3", objective: "Check personal preferences or architectural constraints in memory", preferredTools: ["search_memory"] },
    { id: "step_4", objective: "Analyze architectural trade-offs, bottlenecks, and risks", preferredTools: ["final_answer"] },
  ],
};

export const SKILL_DOCUMENT_SYNTHESIS: SkillDefinition = {
  skillId: "document_synthesis",
  name: "Cross-Document Synthesis",
  description: "Aggregates, cross-references, and synthesizes multiple documents into a cohesive summary.",
  allowedTools: ["list_knowledge_items", "get_knowledge_item", "search_knowledge", "final_answer"],
  maxSteps: 5,
  timeoutMs: 45_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "synthesis",
  templateSteps: [
    { id: "step_1", objective: "Discover relevant notes or documents across collections", preferredTools: ["list_knowledge_items", "search_knowledge"] },
    { id: "step_2", objective: "Extract key sections from matching documents", preferredTools: ["get_knowledge_item", "search_knowledge"] },
    { id: "step_3", objective: "Synthesize unified multi-document analysis", preferredTools: ["final_answer"] },
  ],
};

export const SKILL_STUDY_RESEARCH: SkillDefinition = {
  skillId: "study_research",
  name: "Study & Concept Breakdown",
  description: "Extracts key learning objectives, definitions, and creates educational study plans.",
  allowedTools: ["search_knowledge", "search_knowledge_graph", "final_answer"],
  maxSteps: 5,
  timeoutMs: 45_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "deep_research",
  templateSteps: [
    { id: "step_1", objective: "Retrieve core definitions and conceptual foundations", preferredTools: ["search_knowledge"] },
    { id: "step_2", objective: "Explore conceptual relationships and topic prerequisites", preferredTools: ["search_knowledge_graph"] },
    { id: "step_3", objective: "Construct structured study plan and concept breakdown", preferredTools: ["final_answer"] },
  ],
};

export const SKILL_WEB_KNOWLEDGE_COMPARISON: SkillDefinition = {
  skillId: "web_knowledge_comparison",
  name: "Hybrid Knowledge & Web Freshness Comparison",
  description: "Compares personal notes against live external documentation and current state of the art.",
  allowedTools: ["search_knowledge", "web_search", "final_answer"],
  maxSteps: 5,
  timeoutMs: 50_000,
  requiredEvidenceQuality: "sufficient",
  outputType: "comparative",
  templateSteps: [
    { id: "step_1", objective: "Retrieve baseline notes from personal knowledge base", preferredTools: ["search_knowledge"] },
    { id: "step_2", objective: "Query live web search for current documentation and releases", preferredTools: ["web_search"] },
    { id: "step_3", objective: "Synthesize hybrid answer contrasting personal notes with live findings", preferredTools: ["final_answer"] },
  ],
};

const SKILL_MAP: Record<string, SkillDefinition> = {
  knowledge_research: SKILL_KNOWLEDGE_RESEARCH,
  knowledge_comparison: SKILL_KNOWLEDGE_COMPARISON,
  architecture_analysis: SKILL_ARCHITECTURE_ANALYSIS,
  document_synthesis: SKILL_DOCUMENT_SYNTHESIS,
  study_research: SKILL_STUDY_RESEARCH,
  web_knowledge_comparison: SKILL_WEB_KNOWLEDGE_COMPARISON,
};

export function getSkill(skillId: string): SkillDefinition | undefined {
  return SKILL_MAP[skillId];
}

export function listSkills(): SkillDefinition[] {
  return Object.values(SKILL_MAP);
}

/**
 * Deterministically selects the best skill template matching the classified task and query context.
 */
export function matchSkillForTask(taskType: TaskClass, query: string): SkillDefinition {
  const q = query.toLowerCase();

  // If query explicitly demands external/live web info alongside notes
  const hasExplicitFreshOrWeb =
    /\b(latest|current|search the web|online|internet|newest|released|up to date|external docs|official docs|documentation online|cve|breaking news)\b/i.test(
      q
    );
  if (hasExplicitFreshOrWeb && (taskType === "RESEARCH" || taskType === "COMPARISON")) {
    return SKILL_WEB_KNOWLEDGE_COMPARISON;
  }

  switch (taskType) {
    case "COMPARISON":
      return SKILL_KNOWLEDGE_COMPARISON;
    case "MULTI_HOP":
    case "ANALYSIS":
      return SKILL_ARCHITECTURE_ANALYSIS;
    case "STUDY":
      return SKILL_STUDY_RESEARCH;
    case "SYNTHESIS":
    case "SINGLE_DOCUMENT":
      return SKILL_DOCUMENT_SYNTHESIS;
    case "RESEARCH":
    case "PLANNING":
    default:
      return SKILL_KNOWLEDGE_RESEARCH;
  }
}
