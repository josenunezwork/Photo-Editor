export type AdjustmentParamValue = number | number[];

export interface AdjustmentNode {
  id: string;
  type: string;
  params: Record<string, AdjustmentParamValue>;
  enabled: boolean;
}
