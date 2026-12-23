import type { ToolName, EvidenceQuality } from "../agentTypes.js";

export interface SkillTemplateStep {
  id: string;
  objective: string;
  preferredTools: ToolName[];
}

export interface SkillDefinition {
  skillId: string;
  name: string;
  description: string;
  allowedTools: ToolName[];
  maxSteps: number;
  timeoutMs: number;
  requiredEvidenceQuality: EvidenceQuality;
  templateSteps: SkillTemplateStep[];
  outputType: "comparative" | "relational" | "deep_research" | "synthesis" | "direct";
}
