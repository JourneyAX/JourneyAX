export { mergeFacts } from './facts';
export type {
  AnswerFailure, AnswerFailureReason, BindingResult, BoundAnswer, FactSource, FactUnavailable, FactUnavailableReason, MergeBinding, MergeFactDef,
  MergeFactsInput, MergedFact, SystemLabel,
} from './facts';
export { applyStateMap, indexStateMaps } from './state-map';
export type { StateMapConversion } from './state-map';
export { valuesAgree } from './crosscheck';
export type { FactCrossCheck } from './crosscheck';
