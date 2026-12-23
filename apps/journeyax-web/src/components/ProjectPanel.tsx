'use client';

import { useJourney } from '@/context/JourneyContext';
import ChoicePanel from './panels/ChoicePanel';
import InstallGuidePanel from './panels/InstallGuidePanel';
import ConfiguratorPanel from './panels/ConfiguratorPanel';
import CandyDesignPanel from './panels/CandyDesignPanel';
import { useStorefrontConfig } from '@/context/StorefrontConfigContext';
import ResearchPanel from './panels/ResearchPanel';
import TeamRosterPanel from './panels/TeamRosterPanel';
import SpacePlannerPanel from './panels/SpacePlannerPanel';

/** Specialized interactive surfaces. Ordinary commerce and guidance render
 * through the merchant's card templates in the conversation. */
export default function ProjectPanel() {
  const { state } = useJourney();
  const cfg = useStorefrontConfig() as any;
  // The design step is per-project: a garment opens the 3D configurator, a
  // candy opens the 2D candy designer. Driven by configurator.productType so
  // one phase serves every kind of personalised product.
  const isCandy = cfg?.configurator?.productType === 'candy';
  const showCapability = state.cards.length === 0;
  if (!['research', 'choice', 'install', 'configurator', 'teamRoster', 'teamPreview', 'spacePlanner'].includes(state.phase)) return null;

  return (
    <div className="project-panel">
      {showCapability && state.phase === 'research' && <ResearchPanel />}
      {showCapability && state.phase === 'choice' && <ChoicePanel />}
      {showCapability && state.phase === 'install' && <InstallGuidePanel />}
      {state.phase === 'configurator' && (isCandy ? <CandyDesignPanel /> : <ConfiguratorPanel />)}
      {state.phase === 'teamRoster' && <TeamRosterPanel />}
      {state.phase === 'teamPreview' && <ConfiguratorPanel />}
      {state.phase === 'spacePlanner' && (
        <SpacePlannerPanel
          // Keyed on the params themselves: a later openSpacePlanner call (the
          // customer refining "actually make it dark charcoal, trade install")
          // must re-initialize the panel's state, not silently no-op because
          // React sees the same component instance already mounted from the
          // first call.
          key={JSON.stringify(state.spacePlannerParams || {})}
          initialRoomType={state.spacePlannerParams?.roomType}
          initialWallWidthMm={state.spacePlannerParams?.wallWidthMm}
          initialInstallType={state.spacePlannerParams?.installType}
          initialFinishId={state.spacePlannerParams?.finish}
        />
      )}
    </div>
  );
}
