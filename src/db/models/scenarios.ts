import { ObjectId } from "mongodb";
import { getCollection } from "../client";
import type { SpecConventions } from "./specConventions";
import type { CueId } from "@/server/cues";
import type { AttackTypeId, PersuasionTacticId } from "@/server/attackProfiles";

export interface ScenarioLink {
  text: string;
  isSuspicious: boolean;
}

export interface ScenarioAttachment {
  name: string;
  isSuspicious: boolean;
}

export interface ScenarioCue {
  type: CueId;
  severity: number;
  explanation: string;
}

export interface ScenarioDoc extends SpecConventions {
  _id: ObjectId;
  scenarioId: ObjectId; // named PK per the shared spec -- mirrors _id
  orgId: ObjectId | null;
  vector: string;
  isPhish: boolean;
  sender: string;
  subject: string;
  body: string;
  links: ScenarioLink[];
  attachments: ScenarioAttachment[];
  cues: ScenarioCue[];
  difficulty: number; // 1-5, per the shared spec
  isOnboarding: boolean; // app-specific, spec-unlisted -- see 01-validators.js header
  /** Existing shared-schema taxonomy fields; optional on legacy/static rows. */
  emotionalLevers?: PersuasionTacticId[];
  attackType?: AttackTypeId;
  source?: "library" | "ai_generated";
  /**
   * Departments this scenario is written for; empty means anyone. Absent on
   * rows written before audience tagging. See src/server/scenarioAudience.ts.
   */
  targetRoles?: string[];
}

// orgId defaults to null (global library scenario) when omitted by callers.
export type InsertScenario = Omit<ScenarioDoc, "_id" | "orgId"> & { orgId?: ObjectId | null };

export const SCENARIOS_COLLECTION = "scenarios";

export function scenariosCollection() {
  return getCollection<ScenarioDoc>(SCENARIOS_COLLECTION);
}
