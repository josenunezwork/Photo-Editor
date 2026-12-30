import { type ProcedureSkillParameterValueType } from './types';

export type ProcedureSkillOperationClassV1 = 'inspect-image' | 'set-layer-properties';
export interface ProcedureSkillProviderParameterV1 {
  readonly ref: string;
  readonly type: ProcedureSkillParameterValueType;
  readonly value: boolean | number | string;
}
export interface ProcedureSkillProviderSummaryV1 {
  readonly operationClasses: readonly ProcedureSkillOperationClassV1[];
  readonly roleCount: number;
  readonly targetSetCount: number;
  readonly worstCase: Readonly<{ readonly assertions: number; readonly executions: number; readonly inspections: number; readonly mutations: number }>;
  readonly parameters: readonly ProcedureSkillProviderParameterV1[];
}
