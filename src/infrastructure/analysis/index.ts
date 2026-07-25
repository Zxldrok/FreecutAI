/**
 * Infrastructure facade for media analysis utilities.
 * All consumers should import analysis types from here instead of @/lib/analysis.
 */

export { OpticalFlowAnalyzer } from '@/lib/analysis';
export {
  ANALYSIS_HEIGHT,
  ANALYSIS_WIDTH,
} from '@/lib/analysis';
export type { SceneCut } from '@/lib/analysis';
