// Server-side tool policy. Never treat a model's suggested tool as authorization.
export const TOOL_POLICY = {
  finance_summary: {persona:'financial', roles:['manager','accountant']},
  operations_summary: {persona:'operations', roles:['manager','receptionist']},
  documents_summary: {persona:'documents', roles:['manager','receptionist']},
  communication_summary: {persona:'communication', roles:['manager','receptionist']},
  player_analysis: {persona:'players', roles:['manager','coach']},
  development_analysis: {persona:'scout', roles:['manager','coach']},
  training_analysis: {persona:'training', roles:['manager','coach']},
  match_analysis: {persona:'matches', roles:['manager','coach']},
} as const;
export type CoreTool = keyof typeof TOOL_POLICY;
export type CorePersona = typeof TOOL_POLICY[CoreTool]['persona'];
export function resolveCoreTool(role: string, requested: unknown): CorePersona | null {
  if(typeof requested !== 'string' || !Object.hasOwn(TOOL_POLICY, requested)) return null;
  const policy=TOOL_POLICY[requested as CoreTool];
  return (policy.roles as readonly string[]).includes(role) ? policy.persona : null;
}
export function allowedCoreTools(role: string): CoreTool[] {
  return (Object.keys(TOOL_POLICY) as CoreTool[]).filter(tool => resolveCoreTool(role,tool)!==null);
}
