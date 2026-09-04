/**
 * CR5a — the fan barrel (`.codex/cr5-the-fan.md` §6.3).
 *
 * This is the ONE value edge the Agent Run intake takes into the fan, and it is
 * reached through a dynamic `import()` in `AgentFanLazySurface.tsx`. Everything
 * behind it — the strip, the state machine, the checked commit adapter — is
 * fetched only after an eligible keyless refusal has actually happened. A run
 * that succeeds, and every provider seat, loads none of it.
 */
export {
  AGENT_FAN_ACTION_DIGEST_DOMAIN_V1,
  AgentFanController,
  AgentFanHost,
  AgentFanStrip,
  useAgentFanPortsV1,
  type AgentFanControllerPortsV1,
  type AgentFanControllerProps,
  type AgentFanStripCandidateV1,
  type AgentFanStripProps,
} from './AgentFanStrip';
export {
  AGENT_FAN_TOOL_V1,
  agentFanTargetLayerV1,
  auditionAgentFanCandidateV1,
  commitAgentFanCandidateV1,
  type AgentFanAdmittedFrameV1,
  type AgentFanCommitInputV1,
  type AgentFanCommitResultV1,
  type AgentFanPhaseV1,
} from './agentFanSession';
export { AGENT_FAN_GROUP_LABEL } from './agentFanCopy';
